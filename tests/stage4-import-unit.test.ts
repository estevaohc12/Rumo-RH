import { describe, it, expect } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  parseBrazilianDecimal,
  reconcileAnnualBatch,
  type ParsedAnnualEmployeeSheet,
  type ExistingEmployeeRecord,
  type ExistingMonthlySnapshotMap,
} from '@rumo-rh/shared';
import {
  reconstructAnnualSheetsFromCoordinatePages,
  parseAnnualPdfBuffer,
  type PdfCoordinateToken,
} from '../apps/api/src/modules/imports/parsers/annual-pdf-parser.js';

describe('Etapa 4 — Normalizador pt-BR e Parser PDF por Coordenadas (X, Y)', () => {
  it('converte valores no formato brasileiro (1.733,10 / ,00 / ,35) com exatidão', () => {
    expect(parseBrazilianDecimal('1.733,10').toNumericString()).toBe('1733.10');
    expect(parseBrazilianDecimal(',00').toNumericString()).toBe('0.00');
    expect(parseBrazilianDecimal(',35').toNumericString()).toBe('0.35');
    expect(parseBrazilianDecimal('0,00').toNumericString()).toBe('0.00');
    expect(() => parseBrazilianDecimal('abc')).toThrow(/VALOR_BR_INVALIDO/);
  });

  it('reconstrói Ficha Anual no layout oficial (Empregado:, Janeiro..Dezembro, 13 Integral, Total) com tokens EMBARALHADOS e descarta CPF/PIS/CTPS/Série', () => {
    // Coordenadas X fixas das colunas: Janeiro=200 .. Total=720
    const colXs = [200, 240, 280, 320, 360, 400, 440, 480, 520, 560, 600, 640, 680, 720];
    const headers = [
      'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
      'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
      '13 Integral', 'Total',
    ];

    const orderedTokens: PdfCoordinateToken[] = [
      { text: 'Empresa: EMP-01 - Concreteira Modelo | Empregado: 00101 - Carlos <script>alert(1)</script>', x: 30, y: 780 },
      // Tokens de PII que DEVEM ser descartados na origem
      { text: 'CPF: 123.456.789-00', x: 30, y: 760 },
      { text: 'PIS: 120.55555.11-9', x: 180, y: 760 },
      { text: 'CTPS: 998877 Série: 001-SP', x: 340, y: 760 },
      { text: 'Admissão: 01/06/2026', x: 500, y: 760 },
      // Cabeçalho de colunas
      ...headers.map((h, i) => ({ text: h, x: colXs[i]!, y: 730 })),
      // Linha Rubrica 8781 (Salário Base: 1.000,00 em Jun..Dez + 500,00 13º = 7.500,00)
      { text: '8781', x: 30, y: 700 },
      { text: 'SALARIO BASE', x: 70, y: 700 },
      ...[
        ',00', ',00', ',00', ',00', ',00',
        '1.000,00', '1.000,00', '1.000,00', '1.000,00', '1.000,00', '1.000,00', '1.000,00',
        '500,00', '7.500,00',
      ].map((v, i) => ({ text: v, x: colXs[i]!, y: 700 })),
      // Linha Rubrica 232 (Desconto VT: 100,00 em Jun..Dez = 700,00)
      { text: '232', x: 30, y: 680 },
      { text: 'DESC VT', x: 70, y: 680 },
      ...[
        ',00', ',00', ',00', ',00', ',00',
        '100,00', '100,00', '100,00', '100,00', '100,00', '100,00', '100,00',
        ',00', '700,00',
      ].map((v, i) => ({ text: v, x: colXs[i]!, y: 680 })),
      // Rodapé mensal (Proventos / Descontos / Líquido)
      { text: 'Total Proventos', x: 30, y: 640 },
      ...[
        ',00', ',00', ',00', ',00', ',00',
        '1.000,00', '1.000,00', '1.000,00', '1.000,00', '1.000,00', '1.000,00', '1.000,00',
        '500,00', '7.500,00',
      ].map((v, i) => ({ text: v, x: colXs[i]!, y: 640 })),
      { text: 'Total Descontos', x: 30, y: 620 },
      ...[
        ',00', ',00', ',00', ',00', ',00',
        '100,00', '100,00', '100,00', '100,00', '100,00', '100,00', '100,00',
        ',00', '700,00',
      ].map((v, i) => ({ text: v, x: colXs[i]!, y: 620 })),
      { text: 'Líquido', x: 30, y: 600 },
      ...[
        ',00', ',00', ',00', ',00', ',00',
        '900,00', '900,00', '900,00', '900,00', '900,00', '900,00', '900,00',
        '500,00', '6.800,00',
      ].map((v, i) => ({ text: v, x: colXs[i]!, y: 600 })),
    ];

    // Embaralha completamente a ordem dos tokens no stream (simula PDF de sistema real)
    const shuffledTokens = [...orderedTokens].sort((a, b) =>
      a.text.localeCompare(b.text)
    );

    const sheets = reconstructAnnualSheetsFromCoordinatePages([
      { pageNumber: 1, tokens: shuffledTokens },
    ]);

    expect(sheets).toHaveLength(1);
    const sheet = sheets[0]!;
    expect(sheet.companyCode).toBe('EMP-01');
    expect(sheet.employeeCode).toBe('00101');
    expect(sheet.admissionDate).toBe('2026-06-01');
    // Sanitização contra XSS aplicada
    expect(sheet.fullName).not.toContain('<script>');
    expect(sheet.fullName).toContain('&lt;script&gt;');
    // PII descartado na origem
    const serialized = JSON.stringify(sheet);
    expect(serialized).not.toContain('123.456.789-00');
    expect(serialized).not.toContain('120.55555.11-9');
    expect(serialized).not.toContain('998877');

    expect(sheet.rubricLines).toHaveLength(2);
    expect(sheet.rubricLines[0]?.rubricCode).toBe('8781');
    expect(sheet.rubricLines[0]?.declaredLineTotal).toBe('7500.00');
    expect(sheet.footer.declaredLiquidoTotal).toBe('6800.00');

    // Reconciliação R1 + R2 + R3 deve passar 100% e calcular custos mensais para prévia
    const report = reconcileAnnualBatch(2026, sheets);
    expect(report.canConfirm).toBe(true);
    expect(report.blockingErrorsCount).toBe(0);
    expect(report.employeeResults[0]?.partialMonths[0]?.monthLabel).toBe('Jun');
    expect(report.employeeResults[0]?.calculatedMonthlyCosts.length).toBeGreaterThan(0);
    expect(report.employeeResults[0]?.calculatedMonthlyCosts[0]?.salario).toBe('1000.00');
  });

  it('lê o PDF real ficha_financeira_anual_2026.pdf gerado pelo gerador sintético', async () => {
    const pdfPath = path.resolve(
      process.cwd(),
      'db/synthetic-generator/output/ficha_financeira_anual_2026.pdf'
    );
    const buf = await fs.readFile(pdfPath);
    const sheets = await parseAnnualPdfBuffer(buf);

    expect(sheets).toHaveLength(5);
    const empWithUnknown = sheets.find((s) => s.employeeCode === '00105');
    expect(empWithUnknown?.rubricLines.some((l) => l.rubricCode === '7777')).toBe(true);
  });
});

describe('Etapa 4 — Reconciliações Obrigatórias, Identidade e Comparação Acumulada', () => {
  const baseSheet: ParsedAnnualEmployeeSheet = {
    sourcePage: 1,
    companyCode: 'EMP-01',
    employeeCode: '00101',
    fullName: 'Carlos Eduardo',
    admissionDate: null,
    terminationDate: null,
    rubricLines: [
      {
        sourcePage: 1,
        sourceLineNumber: 1,
        rubricCode: '8781',
        rubricDescription: 'Salário Base',
        months: [
          '1000.00', '0.00', '0.00', '0.00', '0.00', '0.00',
          '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00',
        ],
        declaredLineTotal: '1000.00',
      },
      {
        sourcePage: 1,
        sourceLineNumber: 2,
        rubricCode: '232',
        rubricDescription: 'Desc VT',
        months: [
          '100.00', '0.00', '0.00', '0.00', '0.00', '0.00',
          '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00',
        ],
        declaredLineTotal: '100.00',
      },
    ],
    footer: {
      proventosMonths: [
        '1000.00', '0.00', '0.00', '0.00', '0.00', '0.00',
        '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00',
      ],
      descontosMonths: [
        '100.00', '0.00', '0.00', '0.00', '0.00', '0.00',
        '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00',
      ],
      liquidoMonths: [
        '900.00', '0.00', '0.00', '0.00', '0.00', '0.00',
        '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00',
      ],
      declaredProventosTotal: '1000.00',
      declaredDescontosTotal: '100.00',
      declaredLiquidoTotal: '900.00',
    },
  };

  it('bloqueia quando há divergência de R$ 0,01 em R1 (horizontal) ou R2 (vertical)', () => {
    const brokenR1: ParsedAnnualEmployeeSheet = {
      ...baseSheet,
      rubricLines: [
        { ...baseSheet.rubricLines[0]!, declaredLineTotal: '1000.01' },
        baseSheet.rubricLines[1]!,
      ],
    };
    const res1 = reconcileAnnualBatch(2026, [brokenR1]);
    expect(res1.canConfirm).toBe(false);
    expect(res1.employeeResults[0]?.reconciliationErrors[0]).toContain('R1 BLOQUEANTE');

    const brokenR2: ParsedAnnualEmployeeSheet = {
      ...baseSheet,
      footer: {
        ...baseSheet.footer,
        liquidoMonths: [
          '900.01', '0.00', '0.00', '0.00', '0.00', '0.00',
          '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00',
        ],
      },
    };
    const res2 = reconcileAnnualBatch(2026, [brokenR2]);
    expect(res2.canConfirm).toBe(false);
    expect(res2.employeeResults[0]?.reconciliationErrors[0]).toContain('R2 BLOQUEANTE');
  });

  it('nunca unifica por nome parecido, sinaliza homônimo e alerta funcionários ativos ausentes', () => {
    const existingEmps: ExistingEmployeeRecord[] = [
      { id: '1', companyCode: 'EMP-01', employeeCode: '00999', fullName: 'Carlos Eduardo', status: 'ativo' },
      { id: '2', companyCode: 'EMP-01', employeeCode: '00888', fullName: 'João Ausente', status: 'ativo' },
    ];

    const res = reconcileAnnualBatch(2026, [baseSheet], undefined, existingEmps);
    expect(res.employeeResults[0]?.fieldConfidence.identity).toBe('precisa_revisao');
    expect(res.employeeResults[0]?.identityMessages[0]).toContain('POSSÍVEL HOMÔNIMO');
    expect(res.missingActiveEmployees).toHaveLength(2); // 00999 e 00888 não vieram como chave 00101
  });

  it('classifica competências como NOVO, IGUAL e ALTERADO na importação comparativa acumulada', () => {
    const snapshots: ExistingMonthlySnapshotMap = new Map([
      ['EMP-01:00101:2026-01', { proventos: '1200.00', descontos: '100.00', liquido: '1100.00' }],
    ]);

    const res = reconcileAnnualBatch(2026, [baseSheet], undefined, [], snapshots);
    expect(res.employeeResults[0]?.overallDiffStatus).toBe('ALTERADO');
    expect(res.employeeResults[0]?.monthDiffStatuses[0]?.diffStatus).toBe('ALTERADO');
  });
});
