import { useState } from 'react';
import { MailCheck } from 'lucide-react';
import { apiFetch, mensagemDeErro } from './api/cliente';

export interface EmailPendente {
  emailPendente: string;
  expiraEm: string;
}

// UC005 (CT-005.01, CT-005.05): troca de e-mail aguardando confirmação pelo link
// enviado ao novo endereço, com a opção de reenviar o e-mail de verificação
export function EmailPendenteAviso({
  pendente,
  mensagemInicial,
  onReenviado,
}: {
  pendente: EmailPendente;
  mensagemInicial?: string | null;
  onReenviado: (pendente: EmailPendente) => void;
}) {
  const [reenviando, setReenviando] = useState(false);
  const [mensagem, setMensagem] = useState<{
    tipo: 'sucesso' | 'erro';
    texto: string;
  } | null>(
    mensagemInicial ? { tipo: 'sucesso', texto: mensagemInicial } : null,
  );

  const reenviar = async () => {
    setReenviando(true);
    setMensagem(null);
    try {
      const resposta = await apiFetch<EmailPendente & { message: string }>(
        '/users/profile/email/reenviar',
        { method: 'POST' },
      );
      onReenviado(resposta);
      setMensagem({ tipo: 'sucesso', texto: resposta.message });
    } catch (erro) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErro(erro) });
    } finally {
      setReenviando(false);
    }
  };

  return (
    <div
      role="status"
      className="mt-5 w-full rounded-2xl border border-[#f5e1ed] bg-[#fcf2f7] px-4 py-3 text-xs text-[#3b142f]"
    >
      <div className="flex items-start gap-2">
        <MailCheck size={16} className="mt-0.5 shrink-0 text-[#832b62]" />
        <p className="leading-relaxed">
          Confirme o novo e-mail{' '}
          <strong className="break-all">{pendente.emailPendente}</strong> pelo
          link que enviamos. Até lá, o login continua com o e-mail atual.
        </p>
      </div>

      {mensagem && (
        <p
          role={mensagem.tipo === 'erro' ? 'alert' : undefined}
          className={`mt-2 font-semibold ${
            mensagem.tipo === 'erro' ? 'text-rose-700' : 'text-emerald-700'
          }`}
        >
          {mensagem.texto}
        </p>
      )}

      <button
        type="button"
        onClick={reenviar}
        disabled={reenviando}
        className="mt-2.5 w-full rounded-full border border-[#832b62] py-1.5 font-semibold text-[#832b62] transition-colors hover:bg-[#832b62] hover:text-white disabled:opacity-60 cursor-pointer"
      >
        {reenviando ? 'Reenviando...' : 'Reenviar e-mail de verificação'}
      </button>
    </div>
  );
}
