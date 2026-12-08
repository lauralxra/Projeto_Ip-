import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AcaoAuditoria, Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import { AuditService } from '../audit/audit.service';
import { AutorAcao } from '../common/interfaces/autor-acao.interface';
import { parseCorsOrigins } from '../common/cors-origins';

export const VALIDADE_CONFIRMACAO_HORAS = 24;
// Intervalo mínimo entre envios para o mesmo usuário (evita spam no novo endereço)
export const INTERVALO_REENVIO_SEGUNDOS = 60;
export const MENSAGEM_CONFIRMACAO_ENVIADA =
  'Um e-mail de confirmação foi enviado para o novo endereço.';
const EMAIL_EM_USO = 'Já existe um usuário cadastrado com este e-mail.';
const LINK_INVALIDO = 'Link de confirmação inválido ou expirado.';

const hashDoToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

// Página do frontend que recebe o token. FRONTEND_URL tem prioridade; sem ela,
// usa a primeira origem liberada no CORS (o próprio frontend)
const urlDoFrontend = () =>
  (process.env.FRONTEND_URL ?? '').trim().replace(/\/+$/, '') ||
  parseCorsOrigins(process.env.CORS_ORIGIN)[0];

// UC005: a troca de e-mail do próprio perfil só é aplicada depois que o usuário
// confirma o link enviado ao novo endereço (CT-005.01, CT-005.05)
@Injectable()
export class EmailConfirmacaoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {}

  async solicitar(userId: string, nome: string, novoEmail: string) {
    await this.garantirEmailDisponivel(novoEmail, userId);

    const token = randomBytes(32).toString('base64url');
    const expiraEm = new Date(
      Date.now() + VALIDADE_CONFIRMACAO_HORAS * 60 * 60 * 1000,
    );

    // Só o último link pedido vale: os anteriores são invalidados
    const [, criado] = await this.prisma.$transaction([
      this.prisma.emailChangeToken.updateMany({
        where: { userId, usado: false },
        data: { usado: true },
      }),
      this.prisma.emailChangeToken.create({
        data: { userId, novoEmail, tokenHash: hashDoToken(token), expiraEm },
        select: { id: true },
      }),
    ]);

    try {
      await this.mail.sendEmailConfirmation({
        email: novoEmail,
        nome,
        link: `${urlDoFrontend()}/confirmar-email?token=${token}`,
        validadeHoras: VALIDADE_CONFIRMACAO_HORAS,
      });
    } catch (erro) {
      // Sem o e-mail o link não chega ao usuário: descarta o token gerado
      await this.prisma.emailChangeToken.update({
        where: { id: criado.id },
        data: { usado: true },
      });
      throw erro;
    }

    return {
      message: MENSAGEM_CONFIRMACAO_ENVIADA,
      emailPendente: novoEmail,
      expiraEm,
    };
  }

  // Troca pendente (não usada e dentro da validade), ou null
  async pendente(userId: string) {
    const pendente = await this.prisma.emailChangeToken.findFirst({
      where: { userId, usado: false, expiraEm: { gt: new Date() } },
      select: { novoEmail: true, expiraEm: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });

    return pendente
      ? { emailPendente: pendente.novoEmail, expiraEm: pendente.expiraEm }
      : null;
  }

  // CT-005.05: reenvia a confirmação da última troca solicitada (gera novo link)
  async reenviar(userId: string) {
    const ultimo = await this.prisma.emailChangeToken.findFirst({
      where: { userId, usado: false },
      select: { novoEmail: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
    if (!ultimo) {
      throw new BadRequestException(
        'Não há alteração de e-mail pendente de confirmação.',
      );
    }

    const segundosDesdeEnvio = (Date.now() - ultimo.createdAt.getTime()) / 1000;
    if (segundosDesdeEnvio < INTERVALO_REENVIO_SEGUNDOS) {
      throw new HttpException(
        `Aguarde ${Math.ceil(INTERVALO_REENVIO_SEGUNDOS - segundosDesdeEnvio)} segundos para reenviar o e-mail de verificação.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const usuario = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { nome: true },
    });
    if (!usuario) {
      throw new NotFoundException('Usuário não encontrado.');
    }

    return this.solicitar(userId, usuario.nome, ultimo.novoEmail);
  }

  // Aplica a troca quando o link é aberto (rota pública: o token comprova a posse do e-mail)
  async confirmar(token: string, ip?: string) {
    const registro = await this.prisma.emailChangeToken.findFirst({
      where: {
        tokenHash: hashDoToken(token),
        usado: false,
        expiraEm: { gt: new Date() },
      },
      select: {
        id: true,
        novoEmail: true,
        user: { select: { id: true, email: true, deletedAt: true } },
      },
    });
    if (!registro || registro.user.deletedAt) {
      throw new BadRequestException(LINK_INVALIDO);
    }

    const { user, novoEmail } = registro;
    await this.garantirEmailDisponivel(novoEmail, user.id);

    try {
      await this.prisma.$transaction(async (tx) => {
        // Marca como usado só se ainda não foi: impede confirmar duas vezes
        const { count } = await tx.emailChangeToken.updateMany({
          where: { id: registro.id, usado: false },
          data: { usado: true },
        });
        if (count === 0) {
          throw new BadRequestException(LINK_INVALIDO);
        }
        await tx.user.update({
          where: { id: user.id },
          data: { email: novoEmail },
        });
      });
    } catch (error) {
      // Índice único de e-mail: outro usuário usou o endereço no meio tempo
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(EMAIL_EM_USO);
      }
      throw error;
    }

    const autor: AutorAcao = { id: user.id, ip };
    await this.audit.registrarAcao({
      userId: autor.id,
      acao: AcaoAuditoria.ATUALIZAR,
      entidade: 'User',
      entidadeId: user.id,
      dadosAntigos: { email: user.email },
      dadosNovos: { email: novoEmail },
      ip: autor.ip,
    });

    // userId permite ao frontend atualizar a sessão aberta só se for do mesmo usuário
    return {
      message: 'E-mail confirmado com sucesso.',
      email: novoEmail,
      userId: user.id,
    };
  }

  private async garantirEmailDisponivel(email: string, userId: string) {
    const existente = await this.prisma.user.findFirst({
      where: { email, deletedAt: null, id: { not: userId } },
      select: { id: true },
    });
    if (existente) {
      throw new ConflictException(EMAIL_EM_USO);
    }
  }
}
