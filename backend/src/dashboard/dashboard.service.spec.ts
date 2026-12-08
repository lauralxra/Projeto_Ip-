import {
  EscopoIndicador,
  Prisma,
  Role,
  StatusAprovacao,
  StatusRegistro,
  TipoDadoIndicador,
  TrimestreEnum,
} from '@prisma/client';
import { DashboardRepository, FiltroIndicadores } from './dashboard.repository';
import { DashboardService } from './dashboard.service';

describe('DashboardService', () => {
  let service: DashboardService;
  let repository: {
    findIndicadores: jest.Mock;
    usuarioPodeAcessarFiltros: jest.Mock;
  };
  const anual = { ano: 2026 };
  const usuario = (role: Role) => ({ id: 'user-uuid', role });

  const decimal = (valor: number) => new Prisma.Decimal(valor);
  const registro = (
    trimestre: TrimestreEnum,
    valorRealizado: number | null,
    statusAprovacao: StatusAprovacao = StatusAprovacao.APROVADO,
  ) => ({
    trimestre,
    valorRealizado: valorRealizado === null ? null : decimal(valorRealizado),
    metaAplicada: decimal(300),
    statusAprovacao,
  });
  const indicador = {
    id: 'indicador-uuid',
    codigo: 'IND-001',
    nome: 'Pessoas atendidas',
    tipoDado: TipoDadoIndicador.NUMERICO,
    unidadeMedida: 'pessoas',
    escopo: EscopoIndicador.NUCLEO,
    nucleo: { id: 'nucleo-uuid', nome: 'Núcleo', sigla: 'NEA', corHex: null },
    metas: [{ valorMeta: decimal(1200), trimestre: null }] as {
      valorMeta: Prisma.Decimal;
      trimestre: TrimestreEnum | null;
    }[],
    registros: [
      registro(TrimestreEnum.Q1, 320),
      registro(TrimestreEnum.Q2, 630),
    ],
  };

  // filtro enviado ao repositório na última consulta
  const filtroUsado = () =>
    (repository.findIndicadores.mock.calls[0] as [FiltroIndicadores])[0];

  beforeEach(() => {
    repository = {
      findIndicadores: jest.fn().mockResolvedValue([]),
      usuarioPodeAcessarFiltros: jest.fn().mockResolvedValue(true),
    };
    service = new DashboardService(
      repository as unknown as DashboardRepository,
    );
  });

  describe('filtros por perfil', () => {
    it('ADMINISTRADOR vê todos os indicadores e medições em qualquer status (RN03)', async () => {
      await service.findIndicadores(anual, usuario(Role.ADMINISTRADOR));

      expect(filtroUsado()).toEqual({
        where: { deletedAt: null },
        registros: { deletedAt: null, status: StatusRegistro.ATIVO, ano: 2026 },
        ano: 2026,
        trimestreMeta: null,
      });
    });

    it.each([Role.EQUIPE_COMUNICACAO, Role.EQUIPE_GESTAO])(
      '%s só vê medições aprovadas ou publicadas e indicadores que as possuem (RN01)',
      async (role) => {
        await service.findIndicadores(anual, usuario(role));

        const registros = {
          deletedAt: null,
          status: StatusRegistro.ATIVO,
          ano: 2026,
          statusAprovacao: {
            in: [StatusAprovacao.APROVADO, StatusAprovacao.PUBLICADO],
          },
        };
        expect(filtroUsado()).toMatchObject({
          where: { deletedAt: null, registros: { some: registros } },
          registros,
        });
        expect(filtroUsado().where.nucleo).toBeUndefined();
      },
    );

    it('DIRETORES_NUCLEOS só vê indicadores dos seus núcleos (RN02)', async () => {
      await service.findIndicadores(anual, usuario(Role.DIRETORES_NUCLEOS));

      expect(filtroUsado()).toMatchObject({
        where: {
          deletedAt: null,
          nucleo: { users: { some: { userId: 'user-uuid' } } },
        },
        registros: { deletedAt: null, status: StatusRegistro.ATIVO, ano: 2026 },
      });
      expect(filtroUsado().where.registros).toBeUndefined();
    });

    it('aplica núcleo e trimestre pedidos sem remover a restrição do perfil', async () => {
      await service.findIndicadores(
        {
          ano: 2026,
          trimestre: TrimestreEnum.Q3,
          nucleoId: 'nucleo-uuid',
          indicadorId: 'indicador-uuid',
          programaId: 'programa-uuid',
          acaoId: 'acao-uuid',
        },
        usuario(Role.DIRETORES_NUCLEOS),
      );

      expect(filtroUsado()).toMatchObject({
        where: {
          nucleoId: 'nucleo-uuid',
          id: 'indicador-uuid',
          programaId: 'programa-uuid',
          acaoId: 'acao-uuid',
          nucleo: { users: { some: { userId: 'user-uuid' } } },
        },
        registros: { trimestre: TrimestreEnum.Q3 },
        trimestreMeta: TrimestreEnum.Q3,
      });
      expect(repository.usuarioPodeAcessarFiltros).toHaveBeenCalledWith(
        'user-uuid',
        {
          nucleoId: 'nucleo-uuid',
          indicadorId: 'indicador-uuid',
          programaId: 'programa-uuid',
          acaoId: 'acao-uuid',
        },
      );
    });

    it('aplica todos os filtros combinados como interseção', async () => {
      await service.findIndicadores(
        {
          ano: 2026,
          trimestre: TrimestreEnum.Q3,
          nucleoId: 'nucleo-uuid',
          indicadorId: 'indicador-uuid',
          programaId: 'programa-uuid',
          acaoId: 'acao-uuid',
          status: StatusAprovacao.APROVADO,
        },
        usuario(Role.ADMINISTRADOR),
      );

      expect(filtroUsado()).toEqual({
        where: {
          deletedAt: null,
          nucleoId: 'nucleo-uuid',
          id: 'indicador-uuid',
          programaId: 'programa-uuid',
          acaoId: 'acao-uuid',
        },
        registros: {
          deletedAt: null,
          status: StatusRegistro.ATIVO,
          ano: 2026,
          trimestre: TrimestreEnum.Q3,
          statusAprovacao: { in: [StatusAprovacao.APROVADO] },
        },
        ano: 2026,
        trimestreMeta: TrimestreEnum.Q3,
      });
    });

    it('nega ao Diretor filtro por núcleo sem vínculo', async () => {
      repository.usuarioPodeAcessarFiltros.mockResolvedValue(false);

      await expect(
        service.findIndicadores(
          { ano: 2026, nucleoId: 'outro-nucleo-uuid' },
          usuario(Role.DIRETORES_NUCLEOS),
        ),
      ).rejects.toMatchObject({ status: 403 });
      expect(repository.findIndicadores).not.toHaveBeenCalled();
    });

    it('restringe status de revisão aos administradores', async () => {
      await expect(
        service.findIndicadores(
          { ano: 2026, status: StatusAprovacao.PENDENTE },
          usuario(Role.DIRETORES_NUCLEOS),
        ),
      ).rejects.toMatchObject({ status: 403 });
      expect(repository.findIndicadores).not.toHaveBeenCalled();
    });

    it('respeita status aprovado explicitamente para perfis de leitura restrita', async () => {
      await service.findIndicadores(
        { ano: 2026, status: StatusAprovacao.APROVADO },
        usuario(Role.EQUIPE_GESTAO),
      );

      expect(filtroUsado().registros.statusAprovacao).toEqual({
        in: [StatusAprovacao.APROVADO],
      });
    });
  });

  describe('agregação', () => {
    it('sem indicadores disponíveis devolve coleção vazia', async () => {
      await expect(
        service.findIndicadores(anual, usuario(Role.EQUIPE_COMUNICACAO)),
      ).resolves.toEqual({
        ano: 2026,
        trimestre: null,
        total: 0,
        indicadores: [],
      });
    });

    it('soma o realizado e compara com a meta', async () => {
      repository.findIndicadores.mockResolvedValue([indicador]);

      const { total, indicadores } = await service.findIndicadores(
        anual,
        usuario(Role.ADMINISTRADOR),
      );

      expect(total).toBe(1);
      expect(indicadores[0]).toEqual({
        id: 'indicador-uuid',
        codigo: 'IND-001',
        nome: 'Pessoas atendidas',
        tipoDado: TipoDadoIndicador.NUMERICO,
        unidadeMedida: 'pessoas',
        escopo: EscopoIndicador.NUCLEO,
        nucleo: indicador.nucleo,
        meta: 1200,
        realizado: 950,
        percentualAtingido: 79.2,
        registros: [
          {
            trimestre: TrimestreEnum.Q1,
            valorRealizado: 320,
            metaAplicada: null,
            statusAprovacao: StatusAprovacao.APROVADO,
          },
          {
            trimestre: TrimestreEnum.Q2,
            valorRealizado: 630,
            metaAplicada: null,
            statusAprovacao: StatusAprovacao.APROVADO,
          },
        ],
      });
    });

    it('devolve os mesmos dados de série sem acoplar a resposta a um tipo de gráfico', async () => {
      repository.findIndicadores.mockResolvedValue([indicador]);

      const resposta = await service.findIndicadores(
        anual,
        usuario(Role.ADMINISTRADOR),
      );

      expect(resposta.indicadores[0]).toMatchObject({
        realizado: 950,
        registros: [
          { trimestre: TrimestreEnum.Q1, valorRealizado: 320 },
          { trimestre: TrimestreEnum.Q2, valorRealizado: 630 },
        ],
      });
      expect(resposta).not.toHaveProperty('tipoGrafico');
      expect(resposta.indicadores[0]).not.toHaveProperty('tipoGrafico');
      expect(repository.findIndicadores).toHaveBeenCalledTimes(1);
    });

    it('para indicador percentual usa a última medição informada', async () => {
      repository.findIndicadores.mockResolvedValue([
        {
          ...indicador,
          tipoDado: TipoDadoIndicador.PERCENTUAL,
          metas: [{ valorMeta: decimal(80), trimestre: null }],
          registros: [
            registro(TrimestreEnum.Q1, 60),
            registro(TrimestreEnum.Q2, 70),
            registro(TrimestreEnum.Q3, null),
          ],
        },
      ]);

      const { indicadores } = await service.findIndicadores(
        anual,
        usuario(Role.ADMINISTRADOR),
      );

      expect(indicadores[0]).toMatchObject({
        realizado: 70,
        percentualAtingido: 87.5,
      });
    });

    it('sem meta anual consolida as metas trimestrais vigentes (CT-051.04)', async () => {
      repository.findIndicadores.mockResolvedValue([
        {
          ...indicador,
          metas: [
            { valorMeta: decimal(500), trimestre: TrimestreEnum.Q2 },
            { valorMeta: decimal(400), trimestre: TrimestreEnum.Q1 },
            // meta antiga do Q1 (as metas chegam por createdAt desc)
            { valorMeta: decimal(999), trimestre: TrimestreEnum.Q1 },
          ],
        },
      ]);

      const { indicadores } = await service.findIndicadores(
        anual,
        usuario(Role.ADMINISTRADOR),
      );

      expect(indicadores[0]).toMatchObject({
        meta: 900,
        realizado: 950,
        percentualAtingido: 105.6,
        registros: [
          { trimestre: TrimestreEnum.Q1, metaAplicada: 400 },
          { trimestre: TrimestreEnum.Q2, metaAplicada: 500 },
        ],
      });
    });

    it('com trimestre filtrado compara com a meta do trimestre', async () => {
      repository.findIndicadores.mockResolvedValue([
        {
          ...indicador,
          metas: [{ valorMeta: decimal(500), trimestre: TrimestreEnum.Q2 }],
          registros: [registro(TrimestreEnum.Q2, 250)],
        },
      ]);

      const { indicadores } = await service.findIndicadores(
        { ano: 2026, trimestre: TrimestreEnum.Q2 },
        usuario(Role.ADMINISTRADOR),
      );

      expect(indicadores[0]).toMatchObject({
        meta: 500,
        realizado: 250,
        percentualAtingido: 50,
      });
    });

    it('meta removida não aparece: sem metas vigentes o indicador fica "Sem meta" (CT-051.04)', async () => {
      // A medição ainda guarda a cópia da meta (metaAplicada 300), mas não há meta vigente
      repository.findIndicadores.mockResolvedValue([
        { ...indicador, metas: [] },
      ]);

      const { indicadores } = await service.findIndicadores(
        anual,
        usuario(Role.ADMINISTRADOR),
      );

      expect(indicadores[0].meta).toBeNull();
      expect(indicadores[0].percentualAtingido).toBeNull();
      expect(indicadores[0].registros.map((r) => r.metaAplicada)).toEqual([
        null,
        null,
      ]);
    });

    it('sem meta ou sem medições não calcula o percentual', async () => {
      repository.findIndicadores.mockResolvedValue([
        { ...indicador, metas: [] },
        { ...indicador, id: 'sem-registros', registros: [] },
      ]);

      const { indicadores } = await service.findIndicadores(
        anual,
        usuario(Role.ADMINISTRADOR),
      );

      expect(indicadores[0]).toMatchObject({
        meta: null,
        realizado: 950,
        percentualAtingido: null,
      });
      expect(indicadores[1]).toMatchObject({
        meta: 1200,
        realizado: null,
        percentualAtingido: null,
        registros: [],
      });
    });
  });
});
