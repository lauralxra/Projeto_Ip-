import {
  Injectable,
  Logger,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import nodemailer, { Transporter } from 'nodemailer';

export interface EnviarEmail {
  to: string | string[];
  subject: string;
  html: string;
  // Versão em texto puro para clientes que não exibem HTML
  text?: string;
}

export interface ConfirmacaoEmail {
  // Novo endereço: o link é enviado para ele, comprovando que o usuário tem acesso
  email: string;
  nome: string;
  link: string;
  validadeHoras: number;
}

export interface AvisoSenhaAlterada {
  email: string;
  nome: string;
  alteradaEm?: Date;
}

// Evita que dados do usuário (ex.: nome) sejam interpretados como HTML no e-mail
function escaparHtml(texto: string): string {
  return texto
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const PORTA_PADRAO = 587;
// Na 465 a conexão já começa com TLS; nas demais (587, 25) o STARTTLS é negociado depois
const PORTA_SSL = 465;
const VARIAVEIS_OBRIGATORIAS = [
  'MAIL_HOST',
  'MAIL_USER',
  'MAIL_PASS',
  'MAIL_FROM',
] as const;

// Serviço compartilhado de envio de e-mails: os módulos que enviam e-mail importam o MailModule
@Injectable()
export class MailService implements OnModuleInit {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter;
  private readonly remetente: string;

  constructor() {
    const port = Number(process.env.MAIL_PORT) || PORTA_PADRAO;

    this.remetente = `"Sistema IPÊ" <${process.env.MAIL_FROM}>`;
    this.transporter = nodemailer.createTransport({
      host: process.env.MAIL_HOST,
      port,
      secure: port === PORTA_SSL,
      auth: {
        user: process.env.MAIL_USER,
        pass: process.env.MAIL_PASS,
      },
    });
  }

  // Avisa na inicialização se o SMTP não estiver configurado, em vez de falhar só no primeiro envio
  onModuleInit() {
    const ausentes = VARIAVEIS_OBRIGATORIAS.filter(
      (variavel) => !process.env[variavel],
    );

    if (ausentes.length > 0) {
      this.logger.warn(
        `Envio de e-mails não configurado. Defina: ${ausentes.join(', ')}.`,
      );
      return;
    }

    // Sem await: um SMTP lento ou fora do ar não deve atrasar a subida da API
    void this.verificarConexao();
  }

  async sendMail({ to, subject, html, text }: EnviarEmail): Promise<void> {
    try {
      await this.transporter.sendMail({
        from: this.remetente,
        to,
        subject,
        html,
        text,
      });
      this.logger.log(`E-mail "${subject}" enviado.`);
    } catch (error) {
      this.logger.error(
        `Falha ao enviar o e-mail "${subject}".`,
        error instanceof Error ? error.stack : String(error),
      );
      throw new ServiceUnavailableException(
        'Não foi possível enviar o e-mail. Tente novamente mais tarde.',
      );
    }
  }

  // E-mail de segurança enviado após a troca de senha do próprio usuário
  async sendPasswordChanged({
    email,
    nome,
    alteradaEm = new Date(),
  }: AvisoSenhaAlterada): Promise<void> {
    const dataHora = alteradaEm.toLocaleString('pt-BR', {
      timeZone: 'America/Recife',
      dateStyle: 'short',
      timeStyle: 'short',
    });
    const nomeSeguro = escaparHtml(nome);

    await this.sendMail({
      to: email,
      subject: 'Sua senha foi alterada - Plataforma IPÊ',
      html: `
        <p>Olá, ${nomeSeguro}.</p>
        <p>A senha da sua conta na Plataforma de Indicadores do IPÊ foi alterada em <strong>${dataHora}</strong>.</p>
        <p>Se foi você, nenhuma ação é necessária.</p>
        <p>Se você <strong>não</strong> reconhece esta alteração, entre em contato imediatamente com a administração do IPÊ.</p>
        <p>Este é um e-mail automático, não responda.</p>
      `,
      text: [
        `Olá, ${nome}.`,
        `A senha da sua conta na Plataforma de Indicadores do IPÊ foi alterada em ${dataHora}.`,
        'Se foi você, nenhuma ação é necessária.',
        'Se você não reconhece esta alteração, entre em contato imediatamente com a administração do IPÊ.',
        'Este é um e-mail automático, não responda.',
      ].join('\n'),
    });
  }

  // UC02: código de recuperação de senha. O código é gerado pelo sistema (só dígitos),
  // então não precisa ser escapado
  async sendPasswordReset(to: string, codigo: string): Promise<void> {
    await this.sendMail({
      to,
      subject: 'Código de recuperação de senha - Plataforma IPÊ',
      html: `
        <p>Recebemos uma solicitação para redefinir a senha da sua conta na Plataforma de Indicadores do IPÊ.</p>
        <p>Seu código de verificação é:</p>
        <p style="font-size:24px;font-weight:bold;letter-spacing:4px">${codigo}</p>
        <p>O código é válido por <strong>15 minutos</strong> e só pode ser usado uma vez.</p>
        <p>Se você não solicitou a recuperação, ignore este e-mail: sua senha continua a mesma.</p>
        <p>Este é um e-mail automático, não responda.</p>
      `,
      text: [
        'Recebemos uma solicitação para redefinir a senha da sua conta na Plataforma de Indicadores do IPÊ.',
        `Seu código de verificação é: ${codigo}`,
        'O código é válido por 15 minutos e só pode ser usado uma vez.',
        'Se você não solicitou a recuperação, ignore este e-mail: sua senha continua a mesma.',
        'Este é um e-mail automático, não responda.',
      ].join('\n'),
    });
  }

  // UC005: link de confirmação da troca de e-mail, enviado ao novo endereço.
  // O link é montado pelo sistema, mas o nome vem do usuário e é escapado
  async sendEmailConfirmation({
    email,
    nome,
    link,
    validadeHoras,
  }: ConfirmacaoEmail): Promise<void> {
    const nomeSeguro = escaparHtml(nome);
    const linkSeguro = escaparHtml(link);

    await this.sendMail({
      to: email,
      subject: 'Confirme seu novo e-mail - Plataforma IPÊ',
      html: `
        <p>Olá, ${nomeSeguro}.</p>
        <p>Recebemos uma solicitação para alterar o e-mail da sua conta na Plataforma de Indicadores do IPÊ para este endereço.</p>
        <p><a href="${linkSeguro}">Clique aqui para confirmar o novo e-mail</a></p>
        <p>Se o botão não funcionar, copie e cole este endereço no navegador:<br>${linkSeguro}</p>
        <p>O link é válido por <strong>${validadeHoras} horas</strong>. Até a confirmação, o login continua com o e-mail atual.</p>
        <p>Se você não solicitou esta alteração, ignore este e-mail.</p>
        <p>Este é um e-mail automático, não responda.</p>
      `,
      text: [
        `Olá, ${nome}.`,
        'Recebemos uma solicitação para alterar o e-mail da sua conta na Plataforma de Indicadores do IPÊ para este endereço.',
        `Confirme o novo e-mail acessando: ${link}`,
        `O link é válido por ${validadeHoras} horas. Até a confirmação, o login continua com o e-mail atual.`,
        'Se você não solicitou esta alteração, ignore este e-mail.',
        'Este é um e-mail automático, não responda.',
      ].join('\n'),
    });
  }

  // Notificação da plataforma (avisos e lembretes de prazo). Título e mensagem vêm do
  // administrador, então são escapados antes de entrar no HTML.
  async sendNotificacao(
    to: string,
    titulo: string,
    mensagem: string,
  ): Promise<void> {
    const tituloSeguro = escaparHtml(titulo);
    const mensagemSegura = escaparHtml(mensagem).replace(/\r?\n/g, '<br>');

    await this.sendMail({
      to,
      subject: `${titulo.replace(/[\r\n]+/g, ' ')} - Plataforma IPÊ`,
      html: `
        <h2>${tituloSeguro}</h2>
        <p>${mensagemSegura}</p>
        <p>Este é um e-mail automático, não responda.</p>
      `,
      text: [
        titulo,
        '',
        mensagem,
        '',
        'Este é um e-mail automático, não responda.',
      ].join('\n'),
    });
  }

  private async verificarConexao() {
    try {
      await this.transporter.verify();
      this.logger.log('Conexão com o servidor SMTP verificada.');
    } catch (error) {
      this.logger.warn(
        `Não foi possível conectar ao servidor SMTP: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
