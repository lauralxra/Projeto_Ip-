import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AcaoAuditoria } from '@prisma/client';
import { createHash } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import { AuditService } from '../audit/audit.service';
import {
  EmailConfirmacaoService,
  MENSAGEM_CONFIRMACAO_ENVIADA,
} from './email-confirmacao.service';

const sha256 = (texto: string) =>
  createHash('sha256').update(texto).digest('hex');

describe('EmailConfirmacaoService', () => {
  const envOriginal = process.env;
  let service: EmailConfirmacaoService;
  let prisma: {
    emailChangeToken: {
      updateMany: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      findFirst: jest.Mock;
    };
    user: { findFirst: jest.Mock; update: jest.Mock };
    $transaction: jest.Mock;
  };
  let mail: { sendEmailConfirmation: jest.Mock };
  let audit: { registrarAcao: jest.Mock };

  beforeEach(() => {
    process.env = { ...envOriginal, FRONTEND_URL: 'https://ipe.exemplo.org/' };
    prisma = {
      emailChangeToken: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockResolvedValue({ id: 'token-uuid' }),
        update: jest.fn().mockResolvedValue({}),
        findFirst: jest.fn(),
      },
      user: {
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockResolvedValue({}),
      },
      // Aceita a forma em lote (array) e a interativa (callback)
      $transaction: jest.fn((arg: unknown) =>
        typeof arg === 'function'
          ? (arg as (tx: unknown) => Promise<unknown>)(prisma)
          : Promise.all(arg as Promise<unknown>[]),
      ),
    };
    mail = { sendEmailConfirmation: jest.fn().mockResolvedValue(undefined) };
    audit = { registrarAcao: jest.fn().mockResolvedValue({}) };
    service = new EmailConfirmacaoService(
      prisma as unknown as PrismaService,
      mail as unknown as MailService,
      audit as unknown as AuditService,
    );
  });

  afterEach(() => {
    process.env = envOriginal;
  });

  describe('solicitar', () => {
    it('gera token, guarda só o hash e envia o link ao novo e-mail (CT-005.01)', async () => {
      const resultado = await service.solicitar(
        'user-uuid',
        'Maria',
        'nova@exemplo.com',
      );

      expect(resultado).toMatchObject({
        message: MENSAGEM_CONFIRMACAO_ENVIADA,
        emailPendente: 'nova@exemplo.com',
      });
      expect(prisma.emailChangeToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 'user-uuid', usado: false },
        data: { usado: true },
      });

      const [{ link }] = mail.sendEmailConfirmation.mock.calls[0] as [
        { link: string },
      ];
      expect(link).toMatch(
        /^https:\/\/ipe\.exemplo\.org\/confirmar-email\?token=[\w-]{43}$/,
      );
      const token = new URL(link).searchParams.get('token') ?? '';
      const [{ data }] = prisma.emailChangeToken.create.mock.calls[0] as [
        { data: { tokenHash: string; novoEmail: string } },
      ];
      expect(data.novoEmail).toBe('nova@exemplo.com');
      expect(data.tokenHash).toBe(sha256(token));
      expect(data.tokenHash).not.toBe(token);
    });

    it('recusa e-mail já usado por outro usuário sem enviar nada', async () => {
      prisma.user.findFirst.mockResolvedValue({ id: 'outro-uuid' });

      await expect(
        service.solicitar('user-uuid', 'Maria', 'ocupado@exemplo.com'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.emailChangeToken.create).not.toHaveBeenCalled();
      expect(mail.sendEmailConfirmation).not.toHaveBeenCalled();
    });

    it('descarta o token quando o envio do e-mail falha', async () => {
      mail.sendEmailConfirmation.mockRejectedValue(
        new ServiceUnavailableException(),
      );

      await expect(
        service.solicitar('user-uuid', 'Maria', 'nova@exemplo.com'),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(prisma.emailChangeToken.update).toHaveBeenCalledWith({
        where: { id: 'token-uuid' },
        data: { usado: true },
      });
    });
  });

  describe('reenviar (CT-005.05)', () => {
    it('gera um novo link para a última troca pendente', async () => {
      prisma.emailChangeToken.findFirst.mockResolvedValue({
        novoEmail: 'nova@exemplo.com',
        createdAt: new Date(Date.now() - 5 * 60 * 1000),
      });
      prisma.user.findFirst
        .mockResolvedValueOnce({ nome: 'Maria' })
        .mockResolvedValueOnce(null);

      const resultado = await service.reenviar('user-uuid');

      expect(resultado.emailPendente).toBe('nova@exemplo.com');
      expect(mail.sendEmailConfirmation).toHaveBeenCalledWith(
        expect.objectContaining({ email: 'nova@exemplo.com', nome: 'Maria' }),
      );
    });

    it('recusa quando não há troca pendente', async () => {
      prisma.emailChangeToken.findFirst.mockResolvedValue(null);

      await expect(service.reenviar('user-uuid')).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('limita reenvios em sequência', async () => {
      prisma.emailChangeToken.findFirst.mockResolvedValue({
        novoEmail: 'nova@exemplo.com',
        createdAt: new Date(),
      });

      const erro = await service.reenviar('user-uuid').catch((e: unknown) => e);

      expect(erro).toBeInstanceOf(HttpException);
      expect((erro as HttpException).getStatus()).toBe(
        HttpStatus.TOO_MANY_REQUESTS,
      );
      expect(mail.sendEmailConfirmation).not.toHaveBeenCalled();
    });
  });

  describe('confirmar', () => {
    const registro = {
      id: 'token-uuid',
      novoEmail: 'nova@exemplo.com',
      user: { id: 'user-uuid', email: 'antiga@exemplo.com', deletedAt: null },
    };

    it('aplica o novo e-mail, invalida o token e audita', async () => {
      prisma.emailChangeToken.findFirst.mockResolvedValue(registro);

      const resultado = await service.confirmar('token-claro', '203.0.113.7');

      expect(prisma.emailChangeToken.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tokenHash: sha256('token-claro'),
            usado: false,
          }) as unknown,
        }),
      );
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'user-uuid' },
        data: { email: 'nova@exemplo.com' },
      });
      expect(audit.registrarAcao).toHaveBeenCalledWith(
        expect.objectContaining({
          acao: AcaoAuditoria.ATUALIZAR,
          dadosAntigos: { email: 'antiga@exemplo.com' },
          dadosNovos: { email: 'nova@exemplo.com' },
        }),
      );
      expect(resultado).toMatchObject({
        email: 'nova@exemplo.com',
        userId: 'user-uuid',
      });
    });

    it('recusa token inválido ou expirado', async () => {
      prisma.emailChangeToken.findFirst.mockResolvedValue(null);

      await expect(service.confirmar('qualquer')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('recusa token já usado em requisição concorrente', async () => {
      prisma.emailChangeToken.findFirst.mockResolvedValue(registro);
      prisma.emailChangeToken.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.confirmar('token-claro')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(audit.registrarAcao).not.toHaveBeenCalled();
    });
  });
});
