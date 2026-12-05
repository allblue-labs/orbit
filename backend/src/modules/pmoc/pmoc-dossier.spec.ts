import {
  csv,
  dossierBounds,
  dossierPeriod,
  fileSlug,
  readme,
  zonedDayStart,
} from './pmoc-dossier';

const agora = new Date('2026-12-05T15:00:00.000Z');

describe('dossiê do PMOC · regras', () => {
  it('aceita período válido e recusa o resto', () => {
    expect(
      dossierPeriod(
        { from: '2026-01-01', to: '2026-12-05' },
        'America/Recife',
        agora,
      ),
    ).toEqual({ from: '2026-01-01', to: '2026-12-05' });
    for (const errado of [
      { from: '2026-02-30', to: '2026-03-01' },
      { from: '2026-03-02', to: '2026-03-01' },
      { from: '2026-01-01', to: '2026-12-06' },
      { from: '2020-01-01', to: '2026-12-01' },
      { from: 20260101, to: '2026-12-01' },
    ])
      expect(() => dossierPeriod(errado, 'America/Recife', agora)).toThrow();
  });

  it('delimita os dias no fuso da unidade', () => {
    expect(zonedDayStart('2026-03-01', 'America/Recife').toISOString()).toBe(
      '2026-03-01T03:00:00.000Z',
    );
    expect(
      dossierBounds(
        { from: '2026-03-01', to: '2026-03-31' },
        'America/Sao_Paulo',
      ),
    ).toEqual({
      start: new Date('2026-03-01T03:00:00.000Z'),
      end: new Date('2026-04-01T03:00:00.000Z'),
    });
  });

  it('CSV com ; e BOM, sem abrir porta para fórmula', () => {
    const texto = csv(
      ['a', 'b'],
      [
        ['=SOMA(A1)', 'linha "com" aspas; e ponto e vírgula'],
        [null, 3],
      ],
    ).toString('utf8');
    expect(texto.startsWith('﻿a;b\r\n')).toBe(true);
    expect(texto).toContain(
      `'=SOMA(A1);"linha ""com"" aspas; e ponto e vírgula"`,
    );
    expect(texto).toContain('\r\n;3\r\n');
  });

  it('nomes de arquivo portáteis', () => {
    expect(fileSlug('Manutenção 3 — Split Sala/Recepção')).toBe(
      'Manutencao-3-Split-Sala-Recepcao',
    );
    expect(fileSlug('***')).toBe('arquivo');
  });

  it('o LEIA-ME declara período, conteúdo e pendências', () => {
    const texto = readme({
      plan: { code: 'PMOC-1', name: 'Matriz' },
      customer: 'Clínica',
      installation: 'Rua A, 10',
      technicalResponsible: 'Marcos',
      period: { from: '2026-01-01', to: '2026-06-30' },
      timeZone: 'America/Recife',
      generatedAt: agora,
      generatedBy: 'Ana',
      counts: {
        cycles: 6,
        executions: 5,
        reports: 4,
        assessments: 1,
        attachments: 1,
        returns: 0,
      },
      gaps: ['Manutenção 3 de Split sem relatório emitido'],
    }).toString('utf8');
    expect(texto).toContain('Período: 01/01/2026 a 30/06/2026');
    expect(texto).toContain('4 relatório(s) emitido(s)');
    expect(texto).toContain('- Manutenção 3 de Split sem relatório emitido');
  });
});
