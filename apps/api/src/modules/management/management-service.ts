import ExcelJS from 'exceljs';
import type pg from 'pg';
import {
  Money,
  calculateHourlyCostMetrics,
  calculateWorkScheduleMetrics,
  sanitizeSpreadsheetCell,
  sanitizeUntrustedText,
  type RubricNature,
} from '@rumo-rh/shared';
import { withRlsSession, type DbSessionContext } from '../../infra/db/pool.js';
import { buildImmutableAuditRecord } from '../audit/audit-service.js';
import { inspectUploadedFileBuffer } from '../imports/file-security.js';

function getPreviousCompetency(year: number, month: number): { year: number; month: number } {
  if (month === 1) {
    return { year: year - 1, month: 12 };
  }
  return { year, month: month - 1 };
}

export async function searchEmployees(
  pool: pg.Pool,
  session: DbSessionContext,
  filters: { q?: string; sectorCode?: string; jobTitle?: string; status?: string }
) {
  return withRlsSession(pool, session, async (client) => {
    const res = await client.query<{
      id: string;
      company_code: string;
      employee_code: string;
      full_name: string;
      status: string;
      weekly_hours: string;
      monthly_divisor_hours: string;
      admission_date: Date | null;
      termination_date: Date | null;
      latest_sector_code: string | null;
      latest_sector_name: string | null;
      latest_job_title: string | null;
    }>(
      `SELECT e.id, e.company_code, e.employee_code, e.full_name, e.status,
              e.weekly_hours::text, e.monthly_divisor_hours::text,
              e.admission_date, e.termination_date,
              s.code AS latest_sector_code, s.name AS latest_sector_name,
              ea.job_title AS latest_job_title
       FROM employees e
       LEFT JOIN LATERAL (
         SELECT sector_id, job_title
         FROM employee_assignments
         WHERE employee_id = e.id
         ORDER BY valid_from_year DESC, valid_from_month DESC
         LIMIT 1
       ) ea ON TRUE
       LEFT JOIN sectors s ON s.id = ea.sector_id
       WHERE e.deleted_at IS NULL
         AND ($1::text IS NULL OR e.full_name ILIKE '%' || $1 || '%' OR e.employee_code ILIKE '%' || $1 || '%' OR (e.company_code || ':' || e.employee_code) ILIKE '%' || $1 || '%')
         AND ($2::text IS NULL OR s.code = $2)
         AND ($3::text IS NULL OR ea.job_title ILIKE '%' || $3 || '%')
         AND ($4::text IS NULL OR e.status::text = $4)
       ORDER BY e.full_name ASC`,
      [
        filters.q?.trim() || null,
        filters.sectorCode?.trim() || null,
        filters.jobTitle?.trim() || null,
        filters.status?.trim() || null,
      ]
    );
    return res.rows;
  });
}

export async function getEmployeeProfile(
  pool: pg.Pool,
  session: DbSessionContext,
  employeeId: string
) {
  return withRlsSession(pool, session, async (client) => {
    const empRes = await client.query<{
      id: string;
      company_code: string;
      employee_code: string;
      full_name: string;
      bond_type: string;
      status: string;
      weekly_hours: string;
      monthly_divisor_hours: string;
      admission_date: Date | null;
      termination_date: Date | null;
    }>(
      `SELECT id, company_code, employee_code, full_name, bond_type, status,
              weekly_hours::text, monthly_divisor_hours::text, admission_date, termination_date
       FROM employees
       WHERE id = $1 AND deleted_at IS NULL`,
      [employeeId]
    );

    if (empRes.rows.length === 0) {
      throw new Error('FUNCIONARIO_NAO_ENCONTRADO');
    }

    const assignmentsRes = await client.query<{
      id: string;
      sector_code: string;
      sector_name: string;
      job_title: string;
      weekly_hours: string;
      monthly_divisor_hours: string;
      valid_from_year: number;
      valid_from_month: number;
      valid_to_year: number | null;
      valid_to_month: number | null;
    }>(
      `SELECT ea.id, s.code AS sector_code, s.name AS sector_name, ea.job_title,
              ea.weekly_hours::text, ea.monthly_divisor_hours::text,
              ea.valid_from_year, ea.valid_from_month, ea.valid_to_year, ea.valid_to_month
       FROM employee_assignments ea
       JOIN sectors s ON s.id = ea.sector_id
       WHERE ea.employee_id = $1
       ORDER BY ea.valid_from_year DESC, ea.valid_from_month DESC`,
      [employeeId]
    );

    const historyRes = await client.query<{
      summary_id: string;
      year: number;
      month: number;
      version_number: number;
      sector_code: string;
      sector_name: string;
      job_title: string;
      weekly_hours: string;
      monthly_divisor_hours: string;
      is_partial_month: boolean;
      partial_month_reason: string | null;
      base_salary: string;
      total_additions: string;
      total_discounts: string;
      total_company_cost: string;
      hourly_rate_estimated: string;
      cost_per_hour_estimated: string;
      source_filename: string;
      source_page: number;
      source_line_number: number;
    }>(
      `SELECT ems.id AS summary_id, c.year, c.month, cv.version_number,
              COALESCE(s.code, 'SEM_SETOR') AS sector_code,
              COALESCE(s.name, 'Sem Setor Definido') AS sector_name,
              ems.snapshot_job_title AS job_title,
              ems.snapshot_weekly_hours::text AS weekly_hours,
              ems.snapshot_monthly_divisor_hours::text AS monthly_divisor_hours,
              ems.is_partial_month, ems.partial_month_reason,
              ems.base_salary::text, ems.total_additions::text, ems.total_discounts::text,
              ems.total_company_cost::text,
              ems.hourly_rate_estimated::text, ems.cost_per_hour_estimated::text,
              sf.original_filename AS source_filename,
              sr.source_page, sr.source_line_number
       FROM employee_monthly_summaries ems
       JOIN competency_versions cv ON cv.id = ems.competency_version_id AND cv.is_current = TRUE
       JOIN competencies c ON c.id = cv.competency_id
       LEFT JOIN sectors s ON s.id = ems.snapshot_sector_id
       JOIN staging_rows sr ON sr.id = ems.source_staging_row_id
       JOIN import_batches ib ON ib.id = sr.import_batch_id
       JOIN source_files sf ON sf.id = ib.source_file_id
       WHERE ems.employee_id = $1
       ORDER BY c.year DESC, c.month DESC`,
      [employeeId]
    );

    const entriesRes = await client.query<{
      monthly_summary_id: string;
      rubric_code: string | null;
      rubric_description: string;
      category_code: string;
      category_name: string;
      amount: string;
      enters_cost: boolean;
    }>(
      `SELECT ce.monthly_summary_id, ce.rubric_code, ce.rubric_description,
              cc.code AS category_code, cc.name AS category_name,
              ce.amount::text, ce.enters_cost
       FROM cost_entries ce
       JOIN cost_categories cc ON cc.id = ce.cost_category_id
       WHERE ce.monthly_summary_id = ANY($1::uuid[])
       ORDER BY cc.display_order ASC, ce.rubric_code ASC`,
      [historyRes.rows.map((h) => h.summary_id)]
    );

    return {
      employee: empRes.rows[0]!,
      assignments: assignmentsRes.rows,
      monthlyHistory: historyRes.rows.map((h) => ({
        ...h,
        costEntries: entriesRes.rows.filter((e) => e.monthly_summary_id === h.summary_id),
      })),
    };
  });
}

async function applyAssignmentWithinClient(
  client: pg.PoolClient,
  params: {
    actorUserId: string;
    employeeId: string;
    sectorCode: string;
    jobTitle: string;
    validFromYear: number;
    validFromMonth: number;
    scheduleId?: string;
  }
) {
  const secRes = await client.query<{ id: string }>(
    `SELECT id FROM sectors WHERE code = $1 AND deleted_at IS NULL`,
    [params.sectorCode.trim().toUpperCase()]
  );
  if (secRes.rows.length === 0) {
    throw new Error(`SETOR_NAO_ENCONTRADO: ${params.sectorCode}`);
  }
  const sectorId = secRes.rows[0]!.id;

  let weeklyHours = 44;
  let monthlyDivisor = 220;
  let resolvedScheduleId: string | null = params.scheduleId ?? null;

  if (resolvedScheduleId) {
    const schRes = await client.query<{ weekly_hours: string; monthly_divisor_hours: string }>(
      `SELECT weekly_hours::text, monthly_divisor_hours::text FROM work_schedules WHERE id = $1`,
      [resolvedScheduleId]
    );
    if (schRes.rows.length === 0) {
      throw new Error('JORNADA_NAO_ENCONTRADA');
    }
    weeklyHours = Number(schRes.rows[0]!.weekly_hours);
    monthlyDivisor = Number(schRes.rows[0]!.monthly_divisor_hours);
  } else {
    const defSchRes = await client.query<{
      id: string;
      weekly_hours: string;
      monthly_divisor_hours: string;
    }>(
      `SELECT id, weekly_hours::text, monthly_divisor_hours::text
       FROM work_schedules WHERE is_default = TRUE LIMIT 1`
    );
    if (defSchRes.rows[0]) {
      resolvedScheduleId = defSchRes.rows[0].id;
      weeklyHours = Number(defSchRes.rows[0].weekly_hours);
      monthlyDivisor = Number(defSchRes.rows[0].monthly_divisor_hours);
    }
  }

  const prev = getPreviousCompetency(params.validFromYear, params.validFromMonth);
  const startCode = params.validFromYear * 100 + params.validFromMonth;

  // Remove vigências futuras que começam na mesma data ou após o novo início para evitar sobreposição
  await client.query(
    `DELETE FROM employee_assignments
     WHERE employee_id = $1
       AND (valid_from_year * 100 + valid_from_month) >= $2`,
    [params.employeeId, startCode]
  );

  // Encerra vigência anterior exatamente na competência imediatamente anterior (sem sobreposição)
  await client.query(
    `UPDATE employee_assignments
     SET valid_to_year = $2, valid_to_month = $3
     WHERE employee_id = $1
       AND (valid_from_year * 100 + valid_from_month) < $4
       AND (valid_to_year IS NULL OR (valid_to_year * 100 + valid_to_month) >= $4)`,
    [params.employeeId, prev.year, prev.month, startCode]
  );

  const safeJobTitle = sanitizeUntrustedText(params.jobTitle);
  await client.query(
    `INSERT INTO employee_assignments (
       employee_id, sector_id, job_title, schedule_id,
       weekly_hours, monthly_divisor_hours,
       valid_from_year, valid_from_month, created_by
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      params.employeeId,
      sectorId,
      safeJobTitle,
      resolvedScheduleId,
      weeklyHours,
      monthlyDivisor,
      params.validFromYear,
      params.validFromMonth,
      params.actorUserId,
    ]
  );

  // Atualiza APENAS competências >= (validFromYear, validFromMonth) que não estejam fechadas.
  // Competências anteriores (ex: 08/2026, 09/2026) são JAMAIS alteradas retroativamente.
  const summariesToUpdate = await client.query<{
    id: string;
    base_salary: string;
    total_company_cost: string;
    is_partial_month: boolean;
    partial_month_reason: string | null;
  }>(
    `SELECT ems.id, ems.base_salary::text, ems.total_company_cost::text,
            ems.is_partial_month, ems.partial_month_reason
     FROM employee_monthly_summaries ems
     JOIN competency_versions cv ON cv.id = ems.competency_version_id AND cv.is_current = TRUE
     JOIN competencies c ON c.id = cv.competency_id
     WHERE ems.employee_id = $1
       AND (c.year * 100 + c.month) >= $2
       AND c.status != 'closed'`,
    [params.employeeId, startCode]
  );

  for (const s of summariesToUpdate.rows) {
    const hourly = calculateHourlyCostMetrics({
      baseSalary: s.base_salary,
      totalCompanyCost: s.total_company_cost,
      weeklyHours,
      monthlyDivisorHours: monthlyDivisor,
      isPartialMonth: s.is_partial_month,
      partialMonthReason: s.partial_month_reason ?? undefined,
    });

    await client.query(
      `UPDATE employee_monthly_summaries
       SET snapshot_sector_id = $2,
           snapshot_job_title = $3,
           snapshot_weekly_hours = $4,
           snapshot_monthly_divisor_hours = $5,
           hourly_rate_estimated = $6,
           cost_per_hour_estimated = $7
       WHERE id = $1`,
      [
        s.id,
        sectorId,
        safeJobTitle,
        weeklyHours,
        monthlyDivisor,
        hourly.hourlyRateEstimated,
        hourly.costPerHourEstimated,
      ]
    );
  }
}

export async function assignEmployeePeriod(params: {
  pool: pg.Pool;
  hmacSecret: string;
  session: DbSessionContext;
  actorIp: string;
  employeeId: string;
  sectorCode: string;
  jobTitle: string;
  validFromYear: number;
  validFromMonth: number;
  scheduleId?: string;
}) {
  return withRlsSession(params.pool, params.session, async (client) => {
    await applyAssignmentWithinClient(client, {
      actorUserId: params.session.userId,
      employeeId: params.employeeId,
      sectorCode: params.sectorCode,
      jobTitle: params.jobTitle,
      validFromYear: params.validFromYear,
      validFromMonth: params.validFromMonth,
      scheduleId: params.scheduleId,
    });

    const auditRec = buildImmutableAuditRecord(
      {
        actorUserId: params.session.userId,
        actorRole: params.session.role,
        actorIp: params.actorIp,
        action: 'SECTOR_CONFIG_CHANGE',
        targetEntity: 'employee_assignments',
        targetId: params.employeeId,
        metadata: {
          sectorCode: params.sectorCode,
          validFrom: `${String(params.validFromMonth).padStart(2, '0')}/${params.validFromYear}`,
        },
      },
      params.hmacSecret
    );

    await client.query(
      `INSERT INTO audit_logs (id, occurred_at, actor_user_id, actor_role, actor_ip, action, target_entity, target_id, metadata_redacted, integrity_hash)
       VALUES ($1::uuid, $2::timestamptz, $3::uuid, $4, $5, $6, $7, $8, $9::jsonb, $10)`,
      [
        auditRec.id,
        auditRec.occurredAt,
        auditRec.actorUserId,
        auditRec.actorRole,
        auditRec.actorIp,
        auditRec.action,
        auditRec.targetEntity,
        auditRec.targetId,
        JSON.stringify(auditRec.metadataRedacted),
        auditRec.integrityHash,
      ]
    );

    return { updated: true };
  });
}

export async function importAssignmentsSupportSheet(params: {
  pool: pg.Pool;
  hmacSecret: string;
  session: DbSessionContext;
  actorIp: string;
  filename: string;
  buffer: Buffer;
  maxUploadBytes: number;
}) {
  const inspection = inspectUploadedFileBuffer(
    params.buffer,
    params.filename,
    params.maxUploadBytes
  );
  if (!inspection.valid || (inspection.detectedFormat !== 'xlsx' && inspection.detectedFormat !== 'csv')) {
    throw new Error(
      inspection.errorReason ?? 'FORMATO_INVALIDO: Planilha de apoio deve ser XLSX ou CSV válido.'
    );
  }

  const workbook = new ExcelJS.Workbook();
  if (inspection.detectedFormat === 'xlsx') {
    await workbook.xlsx.load(params.buffer as unknown as ArrayBuffer);
  } else {
    const ws = workbook.addWorksheet('Apoio');
    for (const line of params.buffer.toString('utf-8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      ws.addRow(line.split(';'));
    }
  }

  const sheet = workbook.worksheets[0];
  if (!sheet) {
    throw new Error('PLANILHA_APOIO_VAZIA');
  }

  const parsedLines: Array<{
    companyCode: string;
    employeeCode: string;
    sectorCode: string;
    jobTitle: string;
    year: number;
    month: number;
  }> = [];

  let headerIdx = -1;
  const colMap = new Map<string, number>();

  sheet.eachRow((row, rowNumber) => {
    const values = (row.values as Array<unknown>).slice(1).map((v) =>
      sanitizeSpreadsheetCell(sanitizeUntrustedText(String(v ?? '')))
    );
    const upper = values.join(' ').toUpperCase();
    if (headerIdx === -1 && upper.includes('CODIGO_FUNCIONARIO') && upper.includes('SETOR')) {
      headerIdx = rowNumber;
      values.forEach((col, i) => colMap.set(col.toUpperCase().trim(), i));
      return;
    }

    if (headerIdx > 0 && rowNumber > headerIdx) {
      const comp = (values[colMap.get('EMPRESA_CODIGO') ?? 0] ?? '').trim().toUpperCase();
      const emp = (values[colMap.get('CODIGO_FUNCIONARIO') ?? 1] ?? '').trim().toUpperCase();
      const sec = (values[colMap.get('SETOR_CODIGO') ?? 2] ?? '').trim().toUpperCase();
      const job = (values[colMap.get('CARGO') ?? 3] ?? '').trim();
      const compStr = (values[colMap.get('COMPETENCIA_INICIO') ?? 4] ?? '').trim();
      if (!comp || !emp || !sec || !job) return;

      const m = compStr.match(/^(\d{2})\/(\d{4})$/);
      if (!m) {
        throw new Error(`COMPETENCIA_INICIO_INVALIDA na linha ${rowNumber}: "${compStr}". Use MM/AAAA.`);
      }

      parsedLines.push({
        companyCode: comp,
        employeeCode: emp,
        sectorCode: sec,
        jobTitle: job,
        month: Number(m[1]),
        year: Number(m[2]),
      });
    }
  });

  return withRlsSession(params.pool, params.session, async (client) => {
    let appliedCount = 0;

    for (const line of parsedLines) {
      const empRes = await client.query<{ id: string }>(
        `SELECT id FROM employees WHERE company_code = $1 AND employee_code = $2 AND deleted_at IS NULL`,
        [line.companyCode, line.employeeCode]
      );
      if (empRes.rows.length === 0) {
        throw new Error(
          `FUNCIONARIO_NAO_ENCONTRADO na planilha de apoio: ${line.companyCode}:${line.employeeCode}`
        );
      }

      await applyAssignmentWithinClient(client, {
        actorUserId: params.session.userId,
        employeeId: empRes.rows[0]!.id,
        sectorCode: line.sectorCode,
        jobTitle: line.jobTitle,
        validFromYear: line.year,
        validFromMonth: line.month,
      });
      appliedCount++;
    }

    return { appliedCount };
  });
}

export async function listWorkSchedules(pool: pg.Pool, session: DbSessionContext) {
  return withRlsSession(pool, session, async (client) => {
    const res = await client.query(
      `SELECT id, code, name, entry_time::text, exit_time::text, break_minutes,
              days_per_week, daily_hours::text, weekly_hours::text,
              monthly_divisor_hours::text, is_default, is_active
       FROM work_schedules
       WHERE is_active = TRUE
       ORDER BY is_default DESC, name ASC`
    );
    return res.rows;
  });
}

export async function createWorkSchedule(params: {
  pool: pg.Pool;
  session: DbSessionContext;
  code: string;
  name: string;
  entryTime: string;
  exitTime: string;
  breakMinutes: number;
  daysPerWeek?: number;
  monthlyDivisorHours?: number;
}) {
  const metrics = calculateWorkScheduleMetrics({
    entryTime: params.entryTime,
    exitTime: params.exitTime,
    breakMinutes: params.breakMinutes,
    daysPerWeek: params.daysPerWeek,
    monthlyDivisorHours: params.monthlyDivisorHours,
  });

  return withRlsSession(params.pool, params.session, async (client) => {
    const res = await client.query(
      `INSERT INTO work_schedules (
         code, name, entry_time, exit_time, break_minutes, days_per_week,
         daily_hours, weekly_hours, monthly_divisor_hours, is_default
       )
       VALUES ($1, $2, $3::time, $4::time, $5, $6, $7, $8, $9, FALSE)
       RETURNING id, code, name, daily_hours::text, weekly_hours::text, monthly_divisor_hours::text`,
      [
        params.code.trim().toUpperCase(),
        sanitizeUntrustedText(params.name),
        params.entryTime,
        params.exitTime,
        params.breakMinutes,
        params.daysPerWeek ?? 5,
        metrics.dailyHoursDecimal,
        metrics.weeklyHoursDecimal,
        metrics.monthlyDivisorHours,
      ]
    );
    return { schedule: res.rows[0], metrics };
  });
}

export async function listRubricCatalog(pool: pg.Pool, session: DbSessionContext) {
  return withRlsSession(pool, session, async (client) => {
    const res = await client.query(
      `SELECT rc.id, rc.version, rc.rubric_code, rc.description, rc.nature,
              cc.code AS category_code, cc.name AS category_name,
              rc.enters_cost, rc.accounting_rule_status, rc.accounting_rule_notes,
              rc.is_active, rc.created_at
       FROM rubric_catalog rc
       JOIN cost_categories cc ON cc.id = rc.cost_category_id
       ORDER BY rc.is_active DESC, rc.rubric_code ASC, rc.version DESC`
    );
    return res.rows;
  });
}

/**
 * Cadastra nova rubrica ou publica nova versão de rubrica existente (ligando/desligando enters_cost),
 * recalculando os resumos de competências não-fechadas pela Fonte Única de Totais.
 */
export async function upsertRubricVersion(params: {
  pool: pg.Pool;
  hmacSecret: string;
  session: DbSessionContext;
  actorIp: string;
  rubricCode: string;
  description: string;
  nature: RubricNature;
  costCategoryCode: string;
  entersCost: boolean;
  accountingRuleStatus?: 'confirmed' | 'pending_accounting_confirmation';
  accountingRuleNotes?: string;
}) {
  return withRlsSession(params.pool, params.session, async (client) => {
    const code = params.rubricCode.trim();
    const catRes = await client.query<{ id: string }>(
      `SELECT id FROM cost_categories WHERE code = $1`,
      [params.costCategoryCode.trim().toUpperCase()]
    );
    if (catRes.rows.length === 0) {
      throw new Error(`CATEGORIA_NAO_ENCONTRADA: ${params.costCategoryCode}`);
    }
    const categoryId = catRes.rows[0]!.id;

    const verRes = await client.query<{ max_ver: number | null }>(
      `SELECT MAX(version) AS max_ver FROM rubric_catalog WHERE rubric_code = $1`,
      [code]
    );
    const nextVersion = (verRes.rows[0]?.max_ver ?? 0) + 1;

    await client.query(
      `UPDATE rubric_catalog SET is_active = FALSE WHERE rubric_code = $1 AND is_active = TRUE`,
      [code]
    );

    const insRes = await client.query<{ id: string; version: number }>(
      `INSERT INTO rubric_catalog (
         version, rubric_code, description, nature, cost_category_id,
         enters_cost, accounting_rule_status, accounting_rule_notes, is_active, created_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE, $9)
       RETURNING id, version`,
      [
        nextVersion,
        code,
        sanitizeUntrustedText(params.description),
        params.nature,
        categoryId,
        params.entersCost,
        params.accountingRuleStatus ?? 'pending_accounting_confirmation',
        sanitizeUntrustedText(
          params.accountingRuleNotes ?? 'A confirmar com a contabilidade (alterado via catálogo)'
        ),
        params.session.userId,
      ]
    );

    // Fonte Única de Totais: sincroniza cost_entries e recalcula resumos de competências não-fechadas
    const affectedSummariesRes = await client.query<{ monthly_summary_id: string }>(
      `UPDATE cost_entries ce
       SET enters_cost = $2, cost_category_id = $3
       FROM employee_monthly_summaries ems
       JOIN competency_versions cv ON cv.id = ems.competency_version_id AND cv.is_current = TRUE
       JOIN competencies c ON c.id = cv.competency_id
       WHERE ce.monthly_summary_id = ems.id
         AND ce.rubric_code = $1
         AND c.status != 'closed'
       RETURNING ce.monthly_summary_id`,
      [code, params.entersCost, categoryId]
    );

    const uniqueSummaryIds = Array.from(
      new Set(affectedSummariesRes.rows.map((r) => r.monthly_summary_id))
    );

    for (const summaryId of uniqueSummaryIds) {
      const entriesRes = await client.query<{
        rubric_code: string | null;
        amount: string;
        enters_cost: boolean;
        category_code: string;
      }>(
        `SELECT ce.rubric_code, ce.amount::text, ce.enters_cost, cc.code AS category_code
         FROM cost_entries ce
         JOIN cost_categories cc ON cc.id = ce.cost_category_id
         WHERE ce.monthly_summary_id = $1`,
        [summaryId]
      );

      let baseSalary = Money.zero();
      let additions = Money.zero();
      let discounts = Money.zero();

      for (const e of entriesRes.rows) {
        const val = Money.from(e.amount);
        if (e.enters_cost && e.category_code === 'SALARIO_BASE') {
          baseSalary = baseSalary.plus(val);
        } else if (e.enters_cost) {
          additions = additions.plus(val);
        } else if (e.category_code === 'DESCONTOS_FOLHA') {
          discounts = discounts.plus(val);
        }
      }

      const totalCompanyCost = baseSalary.plus(additions);

      const sumMetaRes = await client.query<{
        snapshot_weekly_hours: string;
        snapshot_monthly_divisor_hours: string;
        is_partial_month: boolean;
        partial_month_reason: string | null;
      }>(
        `SELECT snapshot_weekly_hours::text, snapshot_monthly_divisor_hours::text,
                is_partial_month, partial_month_reason
         FROM employee_monthly_summaries WHERE id = $1`,
        [summaryId]
      );
      const meta = sumMetaRes.rows[0]!;
      const hourly = calculateHourlyCostMetrics({
        baseSalary: baseSalary.toNumericString(),
        totalCompanyCost: totalCompanyCost.toNumericString(),
        weeklyHours: Number(meta.snapshot_weekly_hours),
        monthlyDivisorHours: Number(meta.snapshot_monthly_divisor_hours),
        isPartialMonth: meta.is_partial_month,
        partialMonthReason: meta.partial_month_reason ?? undefined,
      });

      await client.query(
        `UPDATE employee_monthly_summaries
         SET base_salary = $2,
             total_additions = $3,
             total_discounts = $4,
             total_company_cost = $5,
             hourly_rate_estimated = $6,
             cost_per_hour_estimated = $7
         WHERE id = $1`,
        [
          summaryId,
          baseSalary.toNumericString(),
          additions.toNumericString(),
          discounts.toNumericString(),
          totalCompanyCost.toNumericString(),
          hourly.hourlyRateEstimated,
          hourly.costPerHourEstimated,
        ]
      );
    }

    const auditRec = buildImmutableAuditRecord(
      {
        actorUserId: params.session.userId,
        actorRole: params.session.role,
        actorIp: params.actorIp,
        action: 'STAGING_MANUAL_EDIT',
        targetEntity: 'rubric_catalog',
        targetId: code,
        metadata: {
          version: nextVersion,
          entersCost: params.entersCost,
          costCategoryCode: params.costCategoryCode,
          recalculatedSummariesCount: uniqueSummaryIds.length,
        },
      },
      params.hmacSecret
    );

    await client.query(
      `INSERT INTO audit_logs (id, occurred_at, actor_user_id, actor_role, actor_ip, action, target_entity, target_id, metadata_redacted, integrity_hash)
       VALUES ($1::uuid, $2::timestamptz, $3::uuid, $4, $5, $6, $7, $8, $9::jsonb, $10)`,
      [
        auditRec.id,
        auditRec.occurredAt,
        auditRec.actorUserId,
        auditRec.actorRole,
        auditRec.actorIp,
        auditRec.action,
        auditRec.targetEntity,
        auditRec.targetId,
        JSON.stringify(auditRec.metadataRedacted),
        auditRec.integrityHash,
      ]
    );

    return {
      rubricId: insRes.rows[0]!.id,
      rubricCode: code,
      version: insRes.rows[0]!.version,
      recalculatedSummariesCount: uniqueSummaryIds.length,
    };
  });
}
