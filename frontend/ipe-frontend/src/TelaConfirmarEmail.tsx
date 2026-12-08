import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { MailCheck, MailX } from 'lucide-react';
import { apiFetch, mensagemDeErro } from './api/cliente';
import { atualizarUsuarioSessao, lerUsuarioSessao } from './routes/sessao';
import { UsuarioAtual } from './dados/usuarios';

type Estado =
  | { tipo: 'carregando' }
  | { tipo: 'sucesso'; email: string }
  | { tipo: 'erro'; mensagem: string };

// UC005: página aberta pelo link enviado ao novo e-mail. Confirma a troca com o
// token da URL (rota pública: quem abre pode não estar logado)
export default function TelaConfirmarEmail() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token');
  const [estado, setEstado] = useState<Estado>(() =>
    token
      ? { tipo: 'carregando' }
      : { tipo: 'erro', mensagem: 'Link de confirmação inválido ou expirado.' },
  );
  // Em modo estrito o efeito roda duas vezes; o token só pode ser usado uma
  const enviado = useRef(false);

  useEffect(() => {
    if (!token || enviado.current) return;
    enviado.current = true;

    apiFetch<{ message: string; email: string; userId: string }>(
      '/users/confirmar-email',
      {
        method: 'POST',
        body: JSON.stringify({ token }),
      },
    )
      .then(({ email, userId }) => {
        // Se a sessão aberta é a do dono do e-mail, atualiza o e-mail exibido
        const sessao = lerUsuarioSessao();
        if (sessao?.id === userId) {
          atualizarUsuarioSessao({ email });
          UsuarioAtual.email = email;
        }
        setEstado({ tipo: 'sucesso', email });
      })
      .catch((erro) =>
        setEstado({ tipo: 'erro', mensagem: mensagemDeErro(erro) }),
      );
  }, [token]);

  const sucesso = estado.tipo === 'sucesso';

  return (
    <div className="min-h-screen w-full bg-gradient-to-br from-[#d38caf] via-[#b66692] to-[#8d3d6e] flex items-center justify-center p-6">
      <div className="bg-white rounded-[32px] p-8 sm:p-10 shadow-2xl w-full max-w-md text-center">
        <div className="flex justify-center mb-6">
          <div className="w-16 h-16 rounded-full bg-[#fce8f3] flex items-center justify-center text-[#9d3878]">
            {estado.tipo === 'erro' ? (
              <MailX size={30} strokeWidth={1.8} />
            ) : (
              <MailCheck size={30} strokeWidth={1.8} />
            )}
          </div>
        </div>

        <h1 className="text-2xl font-semibold text-slate-800 mb-3">
          {estado.tipo === 'carregando'
            ? 'Confirmando e-mail...'
            : sucesso
              ? 'E-mail confirmado'
              : 'Não foi possível confirmar'}
        </h1>

        <p
          role={estado.tipo === 'erro' ? 'alert' : 'status'}
          className="text-sm text-slate-600 leading-relaxed mb-7"
        >
          {estado.tipo === 'carregando' && 'Aguarde um instante.'}
          {estado.tipo === 'sucesso' && (
            <>
              Seu e-mail foi alterado para{' '}
              <strong className="break-all">{estado.email}</strong>. Use-o no
              próximo login.
            </>
          )}
          {estado.tipo === 'erro' &&
            `${estado.mensagem} Solicite um novo link em "Reenviar e-mail de verificação" no seu perfil.`}
        </p>

        {estado.tipo !== 'carregando' && (
          <Link
            to={lerUsuarioSessao() ? '/dashboard' : '/login'}
            className="inline-block w-full py-3 rounded-full bg-[#3b142f] text-white font-semibold text-sm"
          >
            {lerUsuarioSessao()
              ? 'Voltar para a plataforma'
              : 'Ir para o login'}
          </Link>
        )}
      </div>
    </div>
  );
}
