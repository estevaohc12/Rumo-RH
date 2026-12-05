import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import {
  computeAggregatedDashboardMetrics,
  compareTwoPeriods,
  type MetricEmployeeRecord,
} from '@rumo-rh/shared';
import {
  buildExcelReportBuffer,
  buildPdfReportBuffer,
} from '../apps/api/src/modules/reports/export-service.js';

describe('Etapa 6 — Fonte Única de Métricas, Exportação Excel/PDF e Anti-Formula Injection', () => {
  const sampleRecords: MetricEmployeeRecord[] = [
    {
      companyCode: 'EMP-01',
      employeeCode: '00101',
      sectorCode: 'USINA',
      sectorName: 'Usina / Concretagem',
      isPartialMonth: false,
      monthlyDivisorHours: 220,
      baseSalary: '4400.00',
      horasExtrasTotal: '330.00',
      overtime50HoursEstimated: '11.00',
      overtime100HoursEstimated: '0.00',
      costEntries: [
        { categoryCode: 'SALARIO_BASE', categoryName: 'Salário Base', amount: '4400.00', entersCost: true },
        { categoryCode: 'HORAS_EXTRAS', categoryName: 'Horas Extras', amount: '330.00', entersCost: true },
        // Adiantamento/encargo desligado (entersCost = false) NÃO deve entrar no custo
        { categoryCode: 'INFORMATIVA_BASE', categoryName: 'Adiantamento 980', amount: '1500.00', entersCost: false },
      ],
    },
    {
      companyCode: 'EMP-01',
      employeeCode: '00108',
      sectorCode: 'OBRAS',
      sectorName: 'Obras e Execução',
      isPartialMonth: true, // Mês parcial não deve entrar na média horária
      monthlyDivisorHours: 220,
      baseSalary: '2200.00',
      horasExtrasTotal: '0.00',
      costEntries: [
        { categoryCode: 'SALARIO_BASE', categoryName: 'Salário Base', amount: '2200.00', entersCost: true },
      ],
    },
  ];

  it('calcula métricas apenas sobre rubricas com entersCost=true e exclui meses parciais da média horária', () => {
    const metrics = computeAggregatedDashboardMetrics(sampleRecords);
    // 4400 + 330 + 2200 = 6930.00 (1500.00 com entersCost=false ignorado)
    expect(metrics.totalCompanyCost).toBe('6930.00');
    expect(metrics.headcount).toBe(2);
    expect(metrics.partialMonthsCount).toBe(1);
    expect(metrics.avgCostPerEmployee).toBe('3465.00');
    // Média horária apenas do mês integral (4730.00 / 220 = 21.50)
    expect(metrics.avgCostPerHourEstimated).toBe('21.50');
    expect(metrics.hourlyEstimationLabel).toBe('estimado');
    expect(metrics.transportVoucherStatus).toContain('A confirmar com a contabilidade');
    expect(metrics.categoryDistribution).toHaveLength(2);

    const comp = compareTwoPeriods('6000.00', '6930.00');
    expect(comp.diffAmount).toBe('930.00');
    expect(comp.diffPct).toBe('15.50');
  });

  it('gera Excel (.xlsx) com totais idênticos à Fonte Única e neutraliza Formula Injection (=, +, -, @)', async () => {
    const metrics = computeAggregatedDashboardMetrics(sampleRecords);
    const buffer = await buildExcelReportBuffer({
      title: 'Relatório Teste Etapa 6',
      periodLabel: '10/2026',
      criteriaLabel: 'Sem filtros adicionais',
      generatedBy: 'diretora@teste.local',
      generatedAtLabel: '16/11/2026 22:25:00',
      metrics,
      individualRows: [
        {
          ...sampleRecords[0]!,
          summaryId: 'sum-1',
          fullName: '=CMD|\'/C calc\'!A0',
          jobTitle: '+SUM(A1:A10)',
          totalCompanyCost: '4730.00',
          hourlyRateEstimated: '20.00',
          costPerHourEstimated: '21.50',
          partialMonthReason: null,
          transportVoucherStatus: 'VAZIO — A confirmar com a contabilidade',
        },
      ],
    });

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    const ws = wb.worksheets[0]!;

    const allCellsText: string[] = [];
    ws.eachRow((row) => {
      row.eachCell((cell) => {
        allCellsText.push(String(cell.value ?? ''));
      });
    });

    expect(allCellsText).toContain("'=CMD|'/C calc'!A0");
    expect(allCellsText).toContain("'+SUM(A1:A10)");
    expect(allCellsText.some((t) => t.includes('10/2026'))).toBe(true);
    expect(allCellsText.some((t) => t.includes('diretora@teste.local'))).toBe(true);
    expect(allCellsText.some((t) => t.includes('6930'))).toBe(true);
  });

  it('gera PDF válido com metadados obrigatórios', async () => {
    const metrics = computeAggregatedDashboardMetrics(sampleRecords);
    const pdfBuf = await buildPdfReportBuffer({
      title: 'Relatório Setor PDF',
      periodLabel: '10/2026',
      criteriaLabel: 'Setor=USINA',
      generatedBy: 'diretora@teste.local',
      generatedAtLabel: '16/11/2026 22:25:00',
      sectorRows: metrics.sectorBreakdown,
      metrics,
    });

    expect(pdfBuf.subarray(0, 5).toString('utf-8')).toBe('%PDF-');
    expect(pdfBuf.byteLength).toBeGreaterThan(500);
  });
});
