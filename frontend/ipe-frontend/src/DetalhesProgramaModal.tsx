import { useEffect, useState } from 'react';
import { BarChart3, History, ListChecks, Pencil, X } from 'lucide-react';
import { apiFetch, mensagemDeErro } from './api/cliente';
import { type Programa } from './dados/programas';

interface DetalhesProgramaApi {
  id: string;
  indicadores?: {
    id: string;
    nome: string;
    codigo?: string | null;
    unidadeMedida?: string | null;
  }[];
  acoes?: { id: string; nome: string; status: string }[];
  historico?: {
    id: string;
    acao: string;
    dadosAntigos?: Record<string, unknown> | null;
    dadosNovos?: Record<string, unknown> | null;
    createdAt: string;
    user?: { id: string; nome: string } | null;
  }[];
}

const DESCRICAO_ACAO: Record<string, string> = {
  CRIAR: 'Programa criado',
  ATUALIZAR: 'Dados atualizados',
  DESATIVAR: 'Programa desativado',
  ARQUIVAR: 'Programa arquivado',
  EXCLUIR_LOGICO: 'Programa excluído',
  RESTAURAR: 'Programa reativado',
};

const NOME_CAMPO: Record<string, string> = {
  nome: 'nome',
  descricao: 'descrição',
  nucleoId: 'núcleo',
  responsavelId: 'responsável',
  dataInicio: 'data de início',
  participanteIds: 'participantes',
  status: 'status',
};

const camposAlterados = (dados?: Record<string, unknown> | null) =>
  Object.keys(dados ?? {})
    .map((campo) => NOME_CAMPO[campo] ?? campo)
    .join(', ');

// UC029: detalhes do programa (dados gerais, indicadores, ações e histórico)
export function DetalhesProgramaModal({
  programa,
  podeEditar,
  onEditar,
  onClose,
}: {
  programa: Programa;
  podeEditar: boolean;
  onEditar: () => void;
  onClose: () => void;
}) {
  const [detalhes, setDetalhes] = useState<DetalhesProgramaApi | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    let ativo = true;
    apiFetch<DetalhesProgramaApi>(`/programas/${programa.id}`)
      .then((dados) => {
        if (ativo) setDetalhes(dados);
      })
      .catch((e) => {
        if (ativo) {
          setErro(
            'Não foi possível carregar os detalhes do programa: ' +
              mensagemDeErro(e),
          );
        }
      })
      .finally(() => {
        if (ativo) setCarregando(false);
      });
    return () => {
      ativo = false;
    };
  }, [programa.id]);

  useEffect(() => {
    const fecharComEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', fecharComEsc);
    return () => document.removeEventListener('keydown', fecharComEsc);
  }, [onClose]);

  const indicadores = detalhes?.indicadores ?? [];
  const acoes = detalhes?.acoes ?? [];
  const historico = detalhes?.historico ?? [];
  const totalIndicadores = detalhes
    ? indicadores.length
    : (programa.totalIndicadores ?? 0);

  return (
    <div
      className="fixed inset-0 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 z-50"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="titulo-detalhes-programa"
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-[32px] w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl relative px-6 sm:px-10 py-7"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar detalhes"
          className="absolute top-5 right-5 text-slate-400 hover:text-[#3b142f] p-1 rounded-lg transition-colors cursor-pointer"
        >
          <X size={20} />
        </button>

        {/* Informações gerais */}
        <div className="flex flex-col gap-1 pr-8">
          <div className="flex items-center gap-2 flex-wrap">
            <h2
              id="titulo-detalhes-programa"
              className="text-2xl font-bold text-[#3b142f] break-words"
            >
              {programa.nome}
            </h2>
            <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-[#f2eff4] text-[#3b142f]">
              {programa.status}
            </span>
          </div>
          <p className="text-xs font-bold text-[#664666]">
            {programa.nucleo
              ? `${programa.nucleo.nome} (${programa.nucleo.sigla})`
              : 'Programa institucional'}
          </p>
        </div>

        {programa.descricao && (
          <p className="text-sm text-slate-700 mt-3 leading-relaxed break-words">
            {programa.descricao}
          </p>
        )}

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 mt-4 text-xs text-slate-700">
          <div>
            <dt className="font-semibold text-slate-500">Início</dt>
            <dd>
              {new Date(programa.dataDeInicio).toLocaleDateString('pt-BR')}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-slate-500">Responsável</dt>
            <dd>{programa.responsavel?.nome ?? 'Não definido'}</dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="font-semibold text-slate-500">
              Participantes ({programa.participantes.length})
            </dt>
            <dd>
              {programa.participantes.length > 0
                ? programa.participantes.map((u) => u.nome).join(', ')
                : 'Nenhum participante'}
            </dd>
          </div>
        </dl>

        {carregando && (
          <p className="text-sm text-slate-500 mt-6" role="status">
            Carregando detalhes...
          </p>
        )}
        {erro && (
          <p
            className="text-sm text-[#7a1f2b] bg-[#f8d7da] rounded-xl px-4 py-3 mt-6"
            role="alert"
          >
            {erro}
          </p>
        )}

        {!carregando && !erro && (
          <>
            {/* Indicadores vinculados */}
            <section className="mt-6">
              <h3 className="flex items-center gap-2 text-sm font-bold text-[#3b142f] mb-2">
                <BarChart3 size={16} className="text-[#832b62]" />
                Indicadores vinculados ({totalIndicadores})
              </h3>
              {indicadores.length === 0 ? (
                <p className="text-xs text-slate-500 bg-slate-50 rounded-xl px-4 py-3">
                  Nenhum indicador vinculado a este programa.
                </p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {indicadores.map((ind) => (
                    <li
                      key={ind.id}
                      className="flex items-center justify-between gap-3 text-xs bg-[#f8edf5] rounded-xl px-4 py-2"
                    >
                      <span className="font-semibold text-[#3b142f] break-words">
                        {ind.codigo ? `${ind.codigo} — ` : ''}
                        {ind.nome}
                      </span>
                      {ind.unidadeMedida && (
                        <span className="text-slate-500 shrink-0">
                          {ind.unidadeMedida}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Ações relacionadas */}
            <section className="mt-5">
              <h3 className="flex items-center gap-2 text-sm font-bold text-[#3b142f] mb-2">
                <ListChecks size={16} className="text-[#832b62]" />
                Ações relacionadas ({acoes.length})
              </h3>
              {acoes.length === 0 ? (
                <p className="text-xs text-slate-500 bg-slate-50 rounded-xl px-4 py-3">
                  Nenhuma ação vinculada a este programa.
                </p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {acoes.map((acao) => (
                    <li
                      key={acao.id}
                      className="flex items-center justify-between gap-3 text-xs bg-slate-50 rounded-xl px-4 py-2"
                    >
                      <span className="text-slate-800 break-words">
                        {acao.nome}
                      </span>
                      <span className="text-slate-500 shrink-0">
                        {acao.status}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Histórico de alterações */}
            <section className="mt-5">
              <h3 className="flex items-center gap-2 text-sm font-bold text-[#3b142f] mb-2">
                <History size={16} className="text-[#832b62]" />
                Histórico de alterações
              </h3>
              {historico.length === 0 ? (
                <p className="text-xs text-slate-500 bg-slate-50 rounded-xl px-4 py-3">
                  Nenhuma alteração registrada.
                </p>
              ) : (
                <ol className="flex flex-col gap-2 border-l-2 border-[#832b62]/20 pl-4">
                  {historico.map((evento) => {
                    const campos =
                      evento.acao === 'ATUALIZAR'
                        ? camposAlterados(evento.dadosNovos)
                        : '';
                    return (
                      <li key={evento.id} className="text-xs text-slate-700">
                        <p className="font-semibold text-[#3b142f]">
                          {DESCRICAO_ACAO[evento.acao] ?? evento.acao}
                          {campos && (
                            <span className="font-normal text-slate-600">
                              {' '}
                              ({campos})
                            </span>
                          )}
                        </p>
                        <p className="text-slate-500">
                          {new Date(evento.createdAt).toLocaleString('pt-BR')}
                          {evento.user?.nome ? ` · ${evento.user.nome}` : ''}
                        </p>
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          </>
        )}

        <div className="flex gap-3 mt-7">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-full border-2 border-[#3b142f] text-[#3b142f] font-semibold text-xs cursor-pointer"
          >
            Fechar
          </button>
          {podeEditar && (
            <button
              type="button"
              onClick={onEditar}
              className="flex-1 py-2.5 rounded-full bg-[#3b142f] text-white font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer"
            >
              <Pencil size={14} />
              Editar programa
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
