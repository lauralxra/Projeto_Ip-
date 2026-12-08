import { ForbiddenException, Injectable } from '@nestjs/common';
import {
  Prisma,
  Role,
  StatusAprovacao,
  StatusRegistro,
  TrimestreEnum,
} from '@prisma/client';
import { AuthenticatedUser } from '../auth/interface/request.interface';
import { calcularRealizado, percentualAtingido } from '../common/realizado';
import { FilterDashboardDto } from './dto/filter-dashboard.dto';
import {
  DashboardIndicadorDto,
  DashboardIndicadoresResponseDto,
} from './dto/dashboard-indicadores-response.dto';
import {
  DashboardRepository,
  IndicadorDashboard,
} from './dashboard.repository';

// RN01: Equipe de Comunicação e Equipe de Gestão só enxergam medições aprovadas ou publicadas
const PERFIS_SOMENTE_APROVADOS: Role[] = [
  Role.EQUIPE_COMUNICACAO,
  Role.EQUIPE_GESTAO,
];
const STATUS_VISIVEIS: StatusAprovacao[] = [
  StatusAprovacao.APROVADO,
  StatusAprovacao.PUBLICADO,
];
const STATUS_RESTRITOS_ADMIN: StatusAprovacao[] = [
  StatusAprovacao.PENDENTE,
  StatusAprovacao.EM_PREENCHIMENTO,
  StatusAprovacao.NECESSITA_CORRECAO,
];

const paraNumero = (valor: Prisma.Decimal | null) =>
  valor === null ? null : valor.toNumber();

@Injectable()
export class DashboardService {
  constructor(private readonly dashboardRepository: DashboardRepository) {}

  async findIndicadores(
    filtros: FilterDashboardDto,
    usuario: AuthenticatedUser,
  ): Promise<DashboardIndicadoresResponseDto> {
    const {
      ano,
      trimestre,
      nucleoId,
      indicadorId,
      programaId,
      acaoId,
      status,
    } = filtros;
    const somenteAprovados = PERFIS_SOMENTE_APROVADOS.includes(usuario.role);
    const statusVisiveis = somenteAprovados
      ? status
        ? STATUS_VISIVEIS.filter((statusVisivel) => statusVisivel === status)
        : STATUS_VISIVEIS
      : status
        ? [status]
        : undefined;

    if (
      status &&
      STATUS_RESTRITOS_ADMIN.includes(status) &&
      usuario.role !== Role.ADMINISTRADOR
    ) {
      throw new ForbiddenException(
        'Somente a Administração pode filtrar medições por este status.',
      );
    }

    if (
      usuario.role === Role.DIRETORES_NUCLEOS &&
      (nucleoId || indicadorId || programaId || acaoId) &&
      !(await this.dashboardRepository.usuarioPodeAcessarFiltros(usuario.id, {
        nucleoId,
        indicadorId,
        programaId,
        acaoId,
      }))
    ) {
      throw new ForbiddenException(
        'Você não possui acesso aos indicadores deste núcleo.',
      );
    }

    // RN06: dado inativo fica no histórico, fora dos cálculos do dashboard
    const registros: Prisma.IndicadorRegistroWhereInput = {
      deletedAt: null,
      status: StatusRegistro.ATIVO,
      ano,
      ...(trimestre && { trimestre }),
      ...(statusVisiveis && { statusAprovacao: { in: statusVisiveis } }),
    };

    // RN03: a Administradora não tem restrição além dos filtros pedidos
    const where: Prisma.IndicadorWhereInput = {
      deletedAt: null,
      ...(nucleoId && { nucleoId }),
      ...(indicadorId && { id: indicadorId }),
      ...(programaId && { programaId }),
      ...(acaoId && { acaoId }),
    };

    // RN02: Diretores de Núcleo só veem indicadores dos núcleos aos quais estão vinculados
    if (usuario.role === Role.DIRETORES_NUCLEOS) {
      where.nucleo = { users: { some: { userId: usuario.id } } };
    }

    // RN01: sem medição aprovada ou publicada no período, o indicador não aparece
    if (somenteAprovados) {
      where.registros = { some: registros };
    }

    const indicadores = await this.dashboardRepository.findIndicadores({
      where,
      registros,
      ano,
      trimestreMeta: trimestre ?? null,
    });

    return {
      ano,
      trimestre: trimestre ?? null,
      total: indicadores.length,
      indicadores: indicadores.map((indicador) =>
        consolidar(indicador, trimestre ?? null),
      ),
    };
  }
}

type MetaDashboard = IndicadorDashboard['metas'][number];

// Meta vigente de cada período (a mais recente, pois as metas vêm por createdAt desc);
// a chave null é a meta anual
function metasPorPeriodo(metas: MetaDashboard[]) {
  const porPeriodo = new Map<TrimestreEnum | null, Prisma.Decimal>();
  for (const meta of metas) {
    if (!porPeriodo.has(meta.trimestre)) {
      porPeriodo.set(meta.trimestre, meta.valorMeta);
    }
  }
  return porPeriodo;
}

// Meta do período consultado. Com trimestre, a do trimestre. Sem trimestre, a anual;
// se só houver metas trimestrais (as criadas na tela de Indicadores), consolida-as
// com a mesma regra do realizado. Sem nenhuma meta vigente, null ("Sem meta").
function metaDoPeriodo(
  indicador: IndicadorDashboard,
  porPeriodo: Map<TrimestreEnum | null, Prisma.Decimal>,
  trimestre: TrimestreEnum | null,
): number | null {
  if (trimestre) return paraNumero(porPeriodo.get(trimestre) ?? null);

  const anual = porPeriodo.get(null);
  if (anual) return anual.toNumber();

  const trimestrais = Object.values(TrimestreEnum)
    .map((t) => porPeriodo.get(t) ?? null)
    .filter((valor) => valor !== null);
  return trimestrais.length > 0
    ? calcularRealizado(indicador.tipoDado, trimestrais)
    : null;
}

// Compara o realizado no período com a meta (anual ou do trimestre filtrado)
function consolidar(
  indicador: IndicadorDashboard,
  trimestre: TrimestreEnum | null,
): DashboardIndicadorDto {
  const { metas, registros, ...dados } = indicador;
  const porPeriodo = metasPorPeriodo(metas);
  const meta = metaDoPeriodo(indicador, porPeriodo, trimestre);
  const realizado = calcularRealizado(
    indicador.tipoDado,
    registros.map((registro) => registro.valorRealizado),
  );

  return {
    ...dados,
    meta,
    realizado,
    percentualAtingido: percentualAtingido(realizado, meta),
    registros: registros.map((registro) => ({
      ...registro,
      valorRealizado: paraNumero(registro.valorRealizado),
      // Meta vigente do trimestre: a cópia gravada na medição fica desatualizada
      // quando a meta é alterada ou removida (CT-051.04)
      metaAplicada: paraNumero(porPeriodo.get(registro.trimestre) ?? null),
    })),
  };
}
