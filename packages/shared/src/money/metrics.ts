import Decimal from 'decimal.js';
import { Money } from './index.js';

export interface MetricCostItem {
  categoryCode: string;
  categoryName: string;
  amount: string;
  entersCost: boolean;
}

export interface MetricEmployeeRecord {
  companyCode: string;
  employeeCode: string;
  sectorCode: string;
  sectorName: string;
  isPartialMonth: boolean;
  monthlyDivisorHours: number;
  baseSalary: string;
  horasExtrasTotal: string;
  overtime50HoursEstimated?: string | null;
  overtime100HoursEstimated?: string | null;
  costEntries: MetricCostItem[];
}

export interface AggregatedMetricsResult {
  headcount: number;
  partialMonthsCount: number;
  totalCompanyCost: string;
  avgCostPerEmployee: string;
  /** Custo médio por hora estimado (calculado apenas sobre colaboradores de mês integral) */
  avgCostPerHourEstimated: string | null;
  hourlyEstimationLabel: 'estimado';
  horasExtrasTotal: string;
  horasExtrasSharePct: string;
  totalOvertime50HoursEstimated: string;
  totalOvertime100HoursEstimated: string;
  transportVoucherStatus: 'VAZIO — A confirmar com a contabilidade';
  categoryDistribution: Array<{
    categoryCode: string;
    categoryName: string;
    totalAmount: string;
    sharePct: string;
  }>;
  sectorBreakdown: Array<{
    sectorCode: string;
    sectorName: string;
    headcount: number;
    totalCost: string;
    avgCostPerEmployee: string;
    avgCostPerHourEstimated: string | null;
  }>;
}

/**
 * Fonte Única de Métricas e Custo por Hora (Seção 7).
 * - Soma exclusivamente itens com entersCost = true (sem misturar encargos/adiantamentos desligados).
 * - Mantém Vale-Transporte vazio/sinalizado ("A confirmar com a contabilidade").
 * - Exclui meses parciais da média horária para nunca extrapolar taxa horária.
 */
export function computeAggregatedDashboardMetrics(
  records: ReadonlyArray<MetricEmployeeRecord>
): AggregatedMetricsResult {
  const categoryTotals = new Map<string, { name: string; cents: number }>();
  const sectorTotals = new Map<
    string,
    {
      name: string;
      headcount: number;
      cents: number;
      fullMonthHourlyRates: Decimal[];
    }
  >();

  let grandTotalCents = 0;
  let heTotalCents = 0;
  let ot50HoursAcc = new Decimal(0);
  let ot100HoursAcc = new Decimal(0);
  let partialMonthsCount = 0;
  const fullMonthHourlyRates: Decimal[] = [];

  for (const rec of records) {
    if (rec.isPartialMonth) {
      partialMonthsCount += 1;
    }

    let empCostCents = 0;
    for (const entry of rec.costEntries) {
      if (!entry.entersCost) continue;
      const cents = Money.from(entry.amount).toCents();
      empCostCents += cents;

      const catAcc = categoryTotals.get(entry.categoryCode) ?? {
        name: entry.categoryName,
        cents: 0,
      };
      catAcc.cents += cents;
      categoryTotals.set(entry.categoryCode, catAcc);
    }

    grandTotalCents += empCostCents;
    heTotalCents += Money.from(rec.horasExtrasTotal).toCents();

    if (rec.overtime50HoursEstimated) {
      ot50HoursAcc = ot50HoursAcc.plus(rec.overtime50HoursEstimated);
    }
    if (rec.overtime100HoursEstimated) {
      ot100HoursAcc = ot100HoursAcc.plus(rec.overtime100HoursEstimated);
    }

    const secAcc = sectorTotals.get(rec.sectorCode) ?? {
      name: rec.sectorName,
      headcount: 0,
      cents: 0,
      fullMonthHourlyRates: [],
    };
    secAcc.headcount += 1;
    secAcc.cents += empCostCents;

    if (!rec.isPartialMonth && rec.monthlyDivisorHours > 0) {
      const empCostDec = new Decimal(empCostCents).div(100);
      const hourlyRate = empCostDec.div(rec.monthlyDivisorHours);
      fullMonthHourlyRates.push(hourlyRate);
      secAcc.fullMonthHourlyRates.push(hourlyRate);
    }

    sectorTotals.set(rec.sectorCode, secAcc);
  }

  const headcount = records.length;
  const totalMoney = Money.from((grandTotalCents / 100).toFixed(2));
  const avgEmp =
    headcount > 0
      ? new Decimal(grandTotalCents).div(100).div(headcount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)
      : '0.00';

  const avgHourly =
    fullMonthHourlyRates.length > 0
      ? fullMonthHourlyRates
          .reduce((a, b) => a.plus(b), new Decimal(0))
          .div(fullMonthHourlyRates.length)
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
          .toFixed(2)
      : null;

  const heMoney = Money.from((heTotalCents / 100).toFixed(2));
  const heSharePct =
    grandTotalCents > 0
      ? new Decimal(heTotalCents).div(grandTotalCents).times(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)
      : '0.00';

  const categoryDistribution = Array.from(categoryTotals.entries()).map(([code, val]) => ({
    categoryCode: code,
    categoryName: val.name,
    totalAmount: (val.cents / 100).toFixed(2),
    sharePct:
      grandTotalCents > 0
        ? new Decimal(val.cents).div(grandTotalCents).times(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)
        : '0.00',
  }));

  const sectorBreakdown = Array.from(sectorTotals.entries()).map(([code, val]) => {
    const secAvgEmp =
      val.headcount > 0
        ? new Decimal(val.cents).div(100).div(val.headcount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)
        : '0.00';
    const secAvgHourly =
      val.fullMonthHourlyRates.length > 0
        ? val.fullMonthHourlyRates
            .reduce((a, b) => a.plus(b), new Decimal(0))
            .div(val.fullMonthHourlyRates.length)
            .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
            .toFixed(2)
        : null;

    return {
      sectorCode: code,
      sectorName: val.name,
      headcount: val.headcount,
      totalCost: (val.cents / 100).toFixed(2),
      avgCostPerEmployee: secAvgEmp,
      avgCostPerHourEstimated: secAvgHourly,
    };
  });

  return {
    headcount,
    partialMonthsCount,
    totalCompanyCost: totalMoney.toNumericString(),
    avgCostPerEmployee: avgEmp,
    avgCostPerHourEstimated: avgHourly,
    hourlyEstimationLabel: 'estimado',
    horasExtrasTotal: heMoney.toNumericString(),
    horasExtrasSharePct: heSharePct,
    totalOvertime50HoursEstimated: ot50HoursAcc.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
    totalOvertime100HoursEstimated: ot100HoursAcc.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
    transportVoucherStatus: 'VAZIO — A confirmar com a contabilidade',
    categoryDistribution,
    sectorBreakdown,
  };
}

export function compareTwoPeriods(
  previousTotalCost: string,
  currentTotalCost: string
): { diffAmount: string; diffPct: string } {
  const prev = new Decimal(previousTotalCost);
  const curr = new Decimal(currentTotalCost);
  const diff = curr.minus(prev);
  const pct = prev.gt(0)
    ? diff.div(prev).times(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)
    : '0.00';

  return {
    diffAmount: diff.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
    diffPct: pct,
  };
}
