import type pg from 'pg';
import {
  Money,
  computeAggregatedDashboardMetrics,
  type AggregatedMetricsResult,
  type MetricEmployeeRecord,
} from '@rumo-rh/shared';
import { withRlsSession, type DbSessionContext } from '../../infra/db/pool.js';

export interface AnalyticsFilterInput {
  year: number;
  month: number;
  q?: string;
  sectorCode?: string;
  jobTitle?: string;
  categoryCode?: string;
  minTotalCost?: string;
  maxTotalCost?: string;
}

export interface IndividualCostRowDTO extends MetricEmployeeRecord {
  summaryId: string;
  fullName: string;
  jobTitle: string;
  totalCompanyCost: string;
  hourlyRateEstimated: string | null;
  costPerHourEstimated: string | null;
  partialMonthReason: string | null;
  transportVoucherStatus: 'VAZIO — A confirmar com a contabilidade';
}

export async function queryFilteredIndividualCosts(
  pool: pg.Pool,
  session: DbSessionContext,
  filters: AnalyticsFilterInput
): Promise<{ rows: IndividualCostRowDTO[]; metrics: AggregatedMetricsResult }> {
  return withRlsSession(pool, session, async (client) => {
    const res = await client.query<{
      summary_id: string;
      company_code: string;
      employee_code: string;
      full_name: string;
      sector_code: string;
      sector_name: string;
      job_title: string;
      is_partial_month: boolean;
      partial_month_reason: string | null;
      monthly_divisor_hours: string;
      base_salary: string;
      total_company_cost: string;
      hourly_rate_estimated: string;
      cost_per_hour_estimated: string;
      overtime_50_hours_estimated: string | null;
      overtime_100_hours_estimated: string | null;
    }>(
      `SELECT ems.id AS summary_id,
              e.company_code, e.employee_code, e.full_name,
              COALESCE(s.code, 'SEM_SETOR') AS sector_code,
              COALESCE(s.name, 'Sem Setor Definido') AS sector_name,
              ems.snapshot_job_title AS job_title,
              ems.is_partial_month, ems.partial_month_reason,
              ems.snapshot_monthly_divisor_hours::text AS monthly_divisor_hours,
              ems.base_salary::text, ems.total_company_cost::text,
              ems.hourly_rate_estimated::text, ems.cost_per_hour_estimated::text,
              ems.overtime_50_hours_estimated::text, ems.overtime_100_hours_estimated::text
       FROM employee_monthly_summaries ems
       JOIN competency_versions cv ON cv.id = ems.competency_version_id AND cv.is_current = TRUE
       JOIN competencies c ON c.id = cv.competency_id
       JOIN employees e ON e.id = ems.employee_id
       LEFT JOIN sectors s ON s.id = ems.snapshot_sector_id
       WHERE c.year = $1
         AND c.month = $2
         AND ($3::text IS NULL OR e.full_name ILIKE '%' || $3 || '%' OR e.employee_code ILIKE '%' || $3 || '%' OR (e.company_code || ':' || e.employee_code) ILIKE '%' || $3 || '%')
         AND ($4::text IS NULL OR s.code = $4)
         AND ($5::text IS NULL OR ems.snapshot_job_title ILIKE '%' || $5 || '%')
         AND ($6::numeric IS NULL OR ems.total_company_cost >= $6::numeric)
         AND ($7::numeric IS NULL OR ems.total_company_cost <= $7::numeric)
         AND ($8::text IS NULL OR EXISTS (
           SELECT 1 FROM cost_entries ce
           JOIN cost_categories cc ON cc.id = ce.cost_category_id
           WHERE ce.monthly_summary_id = ems.id
             AND cc.code = $8
             AND ce.enters_cost = TRUE
             AND ce.amount > 0
         ))
       ORDER BY e.full_name ASC`,
      [
        filters.year,
        filters.month,
        filters.q?.trim() || null,
        filters.sectorCode?.trim().toUpperCase() || null,
        filters.jobTitle?.trim() || null,
        filters.minTotalCost?.trim() || null,
        filters.maxTotalCost?.trim() || null,
        filters.categoryCode?.trim().toUpperCase() || null,
      ]
    );

    const summaryIds = res.rows.map((r) => r.summary_id);
    const entriesRes =
      summaryIds.length > 0
        ? await client.query<{
            monthly_summary_id: string;
            category_code: string;
            category_name: string;
            amount: string;
            enters_cost: boolean;
          }>(
            `SELECT ce.monthly_summary_id, cc.code AS category_code, cc.name AS category_name,
                    ce.amount::text, ce.enters_cost
             FROM cost_entries ce
             JOIN cost_categories cc ON cc.id = ce.cost_category_id
             WHERE ce.monthly_summary_id = ANY($1::uuid[])`,
            [summaryIds]
          )
        : { rows: [] };

    const rows: IndividualCostRowDTO[] = res.rows.map((r) => {
      const empEntries = entriesRes.rows
        .filter((e) => e.monthly_summary_id === r.summary_id)
        .map((e) => ({
          categoryCode: e.category_code,
          categoryName: e.category_name,
          amount: e.amount,
          entersCost: e.enters_cost,
        }));

      const horasExtrasSum = Money.sum(
        empEntries
          .filter((e) => e.entersCost && e.categoryCode === 'HORAS_EXTRAS')
          .map((e) => e.amount)
      ).toNumericString();

      return {
        summaryId: r.summary_id,
        companyCode: r.company_code,
        employeeCode: r.employee_code,
        fullName: r.full_name,
        sectorCode: r.sector_code,
        sectorName: r.sector_name,
        jobTitle: r.job_title,
        isPartialMonth: r.is_partial_month,
        partialMonthReason: r.partial_month_reason,
        monthlyDivisorHours: Number(r.monthly_divisor_hours),
        baseSalary: r.base_salary,
        horasExtrasTotal: horasExtrasSum,
        overtime50HoursEstimated: r.overtime_50_hours_estimated,
        overtime100HoursEstimated: r.overtime_100_hours_estimated,
        totalCompanyCost: r.total_company_cost,
        hourlyRateEstimated: r.is_partial_month ? null : r.hourly_rate_estimated,
        costPerHourEstimated: r.is_partial_month ? null : r.cost_per_hour_estimated,
        transportVoucherStatus: 'VAZIO — A confirmar com a contabilidade',
        costEntries: empEntries,
      };
    });

    const metrics = computeAggregatedDashboardMetrics(rows);
    return { rows, metrics };
  });
}

export async function queryAggregatedDashboard(
  pool: pg.Pool,
  session: DbSessionContext,
  year: number,
  month: number
) {
  if (session.role === 'consulta_restrita') {
    return withRlsSession(pool, session, async (client) => {
      const res = await client.query<{
        sector_code: string;
        sector_name: string;
        headcount: string;
        sector_total_cost: string;
        avg_cost_per_employee: string;
      }>(
        `SELECT sector_code, sector_name, headcount::text,
                sector_total_cost::text, avg_cost_per_employee::text
         FROM vw_sector_monthly_costs
         WHERE year = $1 AND month = $2`,
        [year, month]
      );

      const total = Money.sum(res.rows.map((r) => r.sector_total_cost)).toNumericString();
      return {
        restrictedToOwnSector: true,
        year,
        month,
        totalCompanyCost: total,
        sectorBreakdown: res.rows.map((r) => ({
          sectorCode: r.sector_code,
          sectorName: r.sector_name,
          headcount: Number(r.headcount),
          totalCost: r.sector_total_cost,
          avgCostPerEmployee: r.avg_cost_per_employee,
        })),
        transportVoucherStatus: 'VAZIO — A confirmar com a contabilidade',
      };
    });
  }

  const { metrics } = await queryFilteredIndividualCosts(pool, session, { year, month });
  return {
    restrictedToOwnSector: false,
    year,
    month,
    ...metrics,
  };
}

export async function listAvailableCompetencies(
  pool: pg.Pool,
  session: DbSessionContext
): Promise<Array<{ year: number; month: number; label: string }>> {
  return withRlsSession(pool, session, async (client) => {
    const query =
      session.role === 'consulta_restrita'
        ? `SELECT DISTINCT year, month
           FROM vw_sector_monthly_costs
           ORDER BY year DESC, month DESC`
        : `SELECT DISTINCT c.year, c.month
           FROM competencies c
           JOIN competency_versions cv ON cv.competency_id = c.id AND cv.is_current = TRUE
           JOIN employee_monthly_summaries ems ON ems.competency_version_id = cv.id
           WHERE c.status IN ('confirmed', 'closed')
           ORDER BY c.year DESC, c.month DESC`;

    const res = await client.query<{ year: number; month: number }>(query);
    return res.rows.map((r) => ({
      year: r.year,
      month: r.month,
      label: `${String(r.month).padStart(2, '0')}/${r.year}`,
    }));
  });
}
