import { Role, StatusImportacao } from '@prisma/client';
import { ImportacaoService } from './importacao.service';

describe('ImportacaoService', () => {
  let service: ImportacaoService;
  let prisma: any;

  beforeEach(() => {
    prisma = {
      user: {
        findFirst: jest.fn(),
      },
      importacao: {
        create: jest.fn(),
        update: jest.fn(),
      },
      nucleo: {
        findFirst: jest.fn(),
      },
      programa: {
        findFirst: jest.fn(),
      },
      indicador: {
        findFirst: jest.fn(),
        create: jest.fn(),
      },
      indicadorRegistro: {
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      meta: {
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
    };

    service = new ImportacaoService(prisma);
  });

  it('deve exigir núcleo e programa no cabeçalho da importação', async () => {
    await expect(
      service.importarCsv(
        'indicadores.csv',
        'nomeIndicador,ano,trimestre,valorRealizado\nIndicador sem contexto,2025,Q1,42.5',
        'user-1',
        Role.ADMINISTRADOR,
      ),
    ).rejects.toThrow('Cabeçalho obrigatório: deve conter nucleo e programa');
  });

  const mockContextoValido = () => {
    prisma.user.findFirst.mockResolvedValue({
      id: 'user-1',
      perfil: Role.ADMINISTRADOR,
      nucleos: [],
    });
    prisma.importacao.create.mockResolvedValue({ id: 'importacao-1' });
    prisma.importacao.update.mockImplementation(({ data }) =>
      Promise.resolve({ id: 'importacao-1', ...data }),
    );
    prisma.nucleo.findFirst.mockResolvedValue({
      id: 'nucleo-1',
      nome: 'NEI',
      sigla: 'NEI',
      status: 'ATIVO',
      deletedAt: null,
    });
    prisma.programa.findFirst.mockResolvedValue({
      id: 'programa-1',
      nome: 'Aceleração',
      nucleoId: 'nucleo-1',
      status: 'ATIVO',
      deletedAt: null,
    });
    prisma.indicadorRegistro.findFirst.mockResolvedValue(null);
    prisma.indicadorRegistro.create.mockResolvedValue({ id: 'registro-1' });
  };

  const indicadorExistente = {
    id: 'indicador-1',
    nome: 'Startups Aceleradas',
    codigo: 'IND-001',
    status: 'ATIVO',
    deletedAt: null,
    nucleoId: 'nucleo-1',
    programaId: 'programa-1',
  };

  it('não deve criar indicador quando o indicador do CSV não existe no banco', async () => {
    mockContextoValido();
    prisma.indicador.findFirst.mockResolvedValue(null);

    const resultado = await service.importarCsv(
      'indicadores.csv',
      'nomeIndicador,nucleo,programa,ano,trimestre,valorRealizado\nIndicador Inexistente,NEI,Aceleração,2025,Q1,42.5',
      'user-1',
      Role.ADMINISTRADOR,
    );

    expect(prisma.indicador.create).not.toHaveBeenCalled();
    expect(prisma.indicadorRegistro.create).not.toHaveBeenCalled();
    expect(resultado.status).toBe(StatusImportacao.FALHA);
    expect(resultado.linhasOk).toBe(0);
    expect(resultado.erros).toEqual([
      {
        linha: 2,
        mensagem: expect.stringContaining(
          'Indicador "Indicador Inexistente" não encontrado ou inativo',
        ),
      },
    ]);
  });

  it('não deve criar indicador quando o código informado não está cadastrado', async () => {
    mockContextoValido();
    prisma.indicador.findFirst.mockResolvedValue(null);

    const resultado = await service.importarCsv(
      'indicadores.csv',
      'codigoIndicador,nucleo,programa,ano,trimestre,valorRealizado\nIND-999,NEI,Aceleração,2025,Q1,10',
      'user-1',
      Role.ADMINISTRADOR,
    );

    expect(prisma.indicador.create).not.toHaveBeenCalled();
    expect(prisma.indicador.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          codigo: 'IND-999',
          status: 'ATIVO',
          deletedAt: null,
        }),
      }),
    );
    expect(resultado.status).toBe(StatusImportacao.FALHA);
    expect(resultado.erros).toEqual([
      expect.objectContaining({
        mensagem: expect.stringContaining('IND-999'),
      }),
    ]);
  });

  it('deve registrar erro na linha inválida e continuar processando as linhas válidas', async () => {
    mockContextoValido();
    prisma.indicador.findFirst.mockImplementation(({ where }) =>
      Promise.resolve(
        where.nome?.equals === 'Startups Aceleradas'
          ? indicadorExistente
          : null,
      ),
    );

    const resultado = await service.importarCsv(
      'indicadores.csv',
      'nomeIndicador,nucleo,programa,ano,trimestre,valorRealizado\n' +
        'Indicador Fantasma,NEI,Aceleração,2025,Q1,5\n' +
        'Startups Aceleradas,NEI,Aceleração,2025,Q1,12',
      'user-1',
      Role.ADMINISTRADOR,
    );

    expect(prisma.indicador.create).not.toHaveBeenCalled();
    expect(prisma.indicadorRegistro.create).toHaveBeenCalledTimes(1);
    expect(prisma.indicadorRegistro.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          indicadorId: 'indicador-1',
          ano: 2025,
          trimestre: 'Q1',
          valorRealizado: 12,
        }),
      }),
    );
    expect(resultado.status).toBe(StatusImportacao.CONCLUIDA_COM_ERROS);
    expect(resultado.linhasOk).toBe(1);
    expect(resultado.erros).toEqual([expect.objectContaining({ linha: 2 })]);
  });

  it('deve vincular medições ao indicador existente buscado por nome, núcleo e programa', async () => {
    mockContextoValido();
    prisma.indicador.findFirst.mockResolvedValue(indicadorExistente);

    const resultado = await service.importarCsv(
      'indicadores.csv',
      'nucleo,programa,nomeIndicador,ano,trimestre,valorRealizado\nNEI,Aceleração,Startups Aceleradas,2025,Q1,42.5',
      'user-1',
      Role.ADMINISTRADOR,
    );

    expect(prisma.indicador.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          nucleoId: 'nucleo-1',
          programaId: 'programa-1',
          status: 'ATIVO',
        }),
      }),
    );
    expect(prisma.indicador.create).not.toHaveBeenCalled();
    expect(prisma.indicadorRegistro.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          indicadorId: 'indicador-1',
          valorRealizado: 42.5,
        }),
      }),
    );
    expect(resultado.status).toBe(StatusImportacao.CONCLUIDA);
  });

  it('deve reaproveitar o mesmo indicador para múltiplos trimestres sem consultar o banco novamente', async () => {
    mockContextoValido();
    prisma.indicador.findFirst.mockResolvedValue(indicadorExistente);

    const resultado = await service.importarCsv(
      'indicadores.csv',
      'nomeIndicador,nucleo,programa,ano,trimestre,valorRealizado\n' +
        'Startups Aceleradas,NEI,Aceleração,2024,Q1,10\n' +
        'Startups Aceleradas,NEI,Aceleração,2024,Q2,20\n' +
        'Startups Aceleradas,NEI,Aceleração,2024,Q3,30',
      'user-1',
      Role.ADMINISTRADOR,
    );

    expect(prisma.indicador.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.indicador.create).not.toHaveBeenCalled();
    expect(prisma.indicadorRegistro.create).toHaveBeenCalledTimes(3);
    for (const [trimestre, valorRealizado] of [
      ['Q1', 10],
      ['Q2', 20],
      ['Q3', 30],
    ]) {
      expect(prisma.indicadorRegistro.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            indicadorId: 'indicador-1',
            ano: 2024,
            trimestre,
            valorRealizado,
          }),
        }),
      );
    }
    expect(resultado.status).toBe(StatusImportacao.CONCLUIDA);
  });
});
