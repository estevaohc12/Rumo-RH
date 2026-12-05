import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import path from 'node:path';
import process from 'node:process';
import crypto from 'node:crypto';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { createPgPool } from '../apps/api/src/infra/db/pool.js';
import { LocalPrivateStorageAdapter } from '../apps/api/src/infra/storage/file-storage.js';
import { buildFastifyApp, defaultHeaderSessionResolver } from '../apps/api/src/app.js';

try {
  process.loadEnvFile(path.resolve(process.cwd(), '.env'));
} catch {
  // segue
}

const DATABASE_URL = process.env['DATABASE_URL'];
if (!DATABASE_URL) {
  throw new Error('DATABASE_URL não configurada.');
}

describe('Etapa 6 — Filtros Combináveis, Segurança RBAC/RLS e Exportação Auditada no Supabase Dev', () => {
  let pool: pg.Pool;
  let app: FastifyInstance;
  let diretoraUserId = '';
  let gestoraUserId = '';
  let consultaUsinaUserId = '';
  let usinaSectorId = '';
  let obrasSectorId = '';
  const sourceFileId = crypto.randomUUID();
  const empIds: string[] = [];

  beforeAll(async () => {
    pool = createPgPool(DATABASE_URL);

    // Limpeza preventiva ano 2096 / EMP-96
    await pool.query(
      `DELETE FROM cost_entries WHERE monthly_summary_id IN (
         SELECT ems.id FROM employee_monthly_summaries ems
         JOIN competency_versions cv ON cv.id = ems.competency_version_id
         JOIN competencies c ON c.id = cv.competency_id
         WHERE c.year = 2096
       )`
    );
    await pool.query(
      `DELETE FROM employee_monthly_summaries WHERE competency_version_id IN (
         SELECT cv.id FROM competency_versions cv
         JOIN competencies c ON c.id = cv.competency_id
         WHERE c.year = 2096
       )`
    );
    await pool.query(
      `DELETE FROM competency_versions WHERE competency_id IN (SELECT id FROM competencies WHERE year = 2096)`
    );
    await pool.query(
      `DELETE FROM import_batches WHERE competency_id IN (SELECT id FROM competencies WHERE year = 2096)`
    );
    await pool.query(`DELETE FROM competencies WHERE year = 2096`);
    await pool.query(`DELETE FROM employees WHERE company_code = 'EMP-96'`);

    const gRes = await pool.query<{ id: string }>(
      `INSERT INTO app_users (email, full_name, role, is_active, mfa_enforced)
       VALUES ('gestora.s6.runner@rumorh.local', 'Gestora S6', 'gestora_rh', TRUE, TRUE)
       ON CONFLICT (email) DO UPDATE SET is_active = TRUE RETURNING id`
    );
    gestoraUserId = gRes.rows[0]!.id;

    const dRes = await pool.query<{ id: string }>(
      `INSERT INTO app_users (email, full_name, role, is_active, mfa_enforced)
       VALUES ('diretora.s6.runner@rumorh.local', 'Diretora S6', 'diretora', TRUE, TRUE)
       ON CONFLICT (email) DO UPDATE SET is_active = TRUE RETURNING id`
    );
    diretoraUserId = dRes.rows[0]!.id;

    const secRes = await pool.query<{ id: string; code: string }>(
      `SELECT id, code FROM sectors WHERE code IN ('USINA', 'OBRAS')`
    );
    usinaSectorId = secRes.rows.find((r) => r.code === 'USINA')!.id;
    obrasSectorId = secRes.rows.find((r) => r.code === 'OBRAS')!.id;

    const cRes = await pool.query<{ id: string }>(
      `INSERT INTO app_users (email, full_name, role, sector_id, is_active, mfa_enforced)
       VALUES ('usina.s6.runner@rumorh.local', 'Consulta Usina S6', 'consulta_restrita', $1, TRUE, TRUE)
       ON CONFLICT (email) DO UPDATE SET sector_id = $1 RETURNING id`,
      [usinaSectorId]
    );
    consultaUsinaUserId = cRes.rows[0]!.id;

    const emp1 = await pool.query<{ id: string }>(
      `INSERT INTO employees (company_code, employee_code, full_name, status)
       VALUES ('EMP-96', 'S601', 'Carlos Filtro Usina', 'ativo') RETURNING id`
    );
    const emp2 = await pool.query<{ id: string }>(
      `INSERT INTO employees (company_code, employee_code, full_name, status)
       VALUES ('EMP-96', 'S602', 'Maria Filtro Obras', 'ativo') RETURNING id`
    );
    empIds.push(emp1.rows[0]!.id, emp2.rows[0]!.id);

    const fakeHash = crypto.createHash('sha256').update(`s6-${sourceFileId}`).digest('hex');
    await pool.query(
      `INSERT INTO source_files (id, original_filename, storage_provider, storage_path, mime_type, file_size_bytes, sha256_hash, uploaded_by)
       VALUES ($1, 'ficha_2096_s6.pdf', 'local_encrypted', '/tmp/s6', 'application/pdf', 512, $2, $3)`,
      [sourceFileId, fakeHash, gestoraUserId]
    );

    const compRes = await pool.query<{ id: string }>(
      `INSERT INTO competencies (year, month, status) VALUES (2096, 10, 'confirmed') RETURNING id`
    );
    const batchRes = await pool.query<{ id: string }>(
      `INSERT INTO import_batches (competency_id, sheet_type, source_file_id, layout_profile_code, status, imported_by, confirmed_by, confirmed_at)
       VALUES ($1, 'folha_mensal', $2, 'S6_TEST', 'confirmed', $3, $3, NOW()) RETURNING id`,
      [compRes.rows[0]!.id, sourceFileId, gestoraUserId]
    );
    const sr1 = await pool.query<{ id: string }>(
      `INSERT INTO staging_rows (import_batch_id, source_page, source_line_number, raw_data_json, parsed_company_code, parsed_employee_code, base_salary, declared_individual_total, calculated_individual_total, confidence_status)
       VALUES ($1, 1, 1, '{}'::jsonb, 'EMP-96', 'S601', 4000.00, 4400.00, 4400.00, 'verified') RETURNING id`,
      [batchRes.rows[0]!.id]
    );
    const sr2 = await pool.query<{ id: string }>(
      `INSERT INTO staging_rows (import_batch_id, source_page, source_line_number, raw_data_json, parsed_company_code, parsed_employee_code, base_salary, declared_individual_total, calculated_individual_total, confidence_status)
       VALUES ($1, 1, 2, '{}'::jsonb, 'EMP-96', 'S602', 7000.00, 7000.00, 7000.00, 'verified') RETURNING id`,
      [batchRes.rows[0]!.id]
    );
    const verRes = await pool.query<{ id: string }>(
      `INSERT INTO competency_versions (competency_id, sheet_type, version_number, import_batch_id, is_current, change_justification, created_by)
       VALUES ($1, 'folha_mensal', 1, $2, TRUE, 'Setup S6', $3) RETURNING id`,
      [compRes.rows[0]!.id, batchRes.rows[0]!.id, gestoraUserId]
    );

    const sum1 = await pool.query<{ id: string }>(
      `INSERT INTO employee_monthly_summaries (competency_version_id, employee_id, snapshot_sector_id, snapshot_job_title, base_salary, total_additions, total_company_cost, hourly_rate_estimated, cost_per_hour_estimated, source_staging_row_id)
       VALUES ($1, $2, $3, 'Operador', 4000.00, 400.00, 4400.00, 18.18, 20.00, $4) RETURNING id`,
      [verRes.rows[0]!.id, emp1.rows[0]!.id, usinaSectorId, sr1.rows[0]!.id]
    );
    const sum2 = await pool.query<{ id: string }>(
      `INSERT INTO employee_monthly_summaries (competency_version_id, employee_id, snapshot_sector_id, snapshot_job_title, base_salary, total_additions, total_company_cost, hourly_rate_estimated, cost_per_hour_estimated, source_staging_row_id)
       VALUES ($1, $2, $3, 'Engenheira', 7000.00, 0.00, 7000.00, 31.82, 31.82, $4) RETURNING id`,
      [verRes.rows[0]!.id, emp2.rows[0]!.id, obrasSectorId, sr2.rows[0]!.id]
    );

    const catSal = (await pool.query<{ id: string }>(`SELECT id FROM cost_categories WHERE code = 'SALARIO_BASE'`)).rows[0]!.id;
    const catHe = (await pool.query<{ id: string }>(`SELECT id FROM cost_categories WHERE code = 'HORAS_EXTRAS'`)).rows[0]!.id;

    await pool.query(
      `INSERT INTO cost_entries (monthly_summary_id, cost_category_id, rubric_code, rubric_description, amount, enters_cost, source_staging_row_id) VALUES
       ($1, $3, '8781', 'Salário Base', 4000.00, TRUE, $5),
       ($1, $4, '150', 'Horas Extras 50%', 400.00, TRUE, $5),
       ($2, $3, '8781', 'Salário Base', 7000.00, TRUE, $6)`,
      [sum1.rows[0]!.id, sum2.rows[0]!.id, catSal, catHe, sr1.rows[0]!.id, sr2.rows[0]!.id]
    );

    app = await buildFastifyApp({
      pool,
      storage: new LocalPrivateStorageAdapter(path.resolve(process.cwd(), 'uploads-locais/test-stage6')),
      hmacSecret: 'segredo_hmac_teste_stage6_com_pelo_menos_32_chars',
      corsAllowedOrigin: 'http://localhost:5173',
      maxUploadBytes: 15 * 1024 * 1024,
      enforceMfaAal2: true,
      resolveSession: defaultHeaderSessionResolver,
    });
  });

  afterAll(async () => {
    if (pool) {
      await pool.query(
        `DELETE FROM cost_entries WHERE monthly_summary_id IN (
           SELECT ems.id FROM employee_monthly_summaries ems
           JOIN competency_versions cv ON cv.id = ems.competency_version_id
           JOIN competencies c ON c.id = cv.competency_id
           WHERE c.year = 2096
         )`
      );
      await pool.query(
        `DELETE FROM employee_monthly_summaries WHERE competency_version_id IN (
           SELECT cv.id FROM competency_versions cv
           JOIN competencies c ON c.id = cv.competency_id
           WHERE c.year = 2096
         )`
      );
      await pool.query(
        `DELETE FROM competency_versions WHERE competency_id IN (SELECT id FROM competencies WHERE year = 2096)`
      );
      await pool.query(
        `DELETE FROM import_batches WHERE competency_id IN (SELECT id FROM competencies WHERE year = 2096)`
      );
      await pool.query(`DELETE FROM source_files WHERE id = $1`, [sourceFileId]);
      await pool.query(`DELETE FROM competencies WHERE year = 2096`);
      await pool.query(`DELETE FROM employees WHERE company_code = 'EMP-96'`);
      await pool.end();
    }
    if (app) {
      await app.close();
    }
  });

  it('executa filtros combináveis parametrizados (setor, categoria HORAS_EXTRAS e faixa de valores)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/analytics/costs?year=2096&month=10&sectorCode=USINA&categoryCode=HORAS_EXTRAS&minTotalCost=4000&maxTotalCost=5000',
      headers: {
        'x-auth-user-id': diretoraUserId,
        'x-auth-role': 'diretora',
        'x-auth-aal': 'aal2',
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { rows: Array<{ employeeCode: string }>; metrics: { totalCompanyCost: string } };
    expect(body.rows).toHaveLength(1);
    expect(body.rows[0]?.employeeCode).toBe('S601');
    expect(body.metrics.totalCompanyCost).toBe('4400.00');
  });

  it('exporta PDF e Excel auditados para diretora e grava audit_logs sem expor PII/salários', async () => {
    const pdfRes = await app.inject({
      method: 'POST',
      url: '/api/reports/export',
      headers: {
        'x-auth-user-id': diretoraUserId,
        'x-auth-role': 'diretora',
        'x-auth-aal': 'aal2',
        'content-type': 'application/json',
      },
      payload: {
        reportType: 'individual',
        format: 'pdf',
        year: 2096,
        month: 10,
        q: 'Carlos',
        minTotalCost: '4000.00',
      },
    });
    expect(pdfRes.statusCode).toBe(200);
    expect(pdfRes.headers['content-type']).toBe('application/pdf');
    expect(pdfRes.rawPayload.subarray(0, 5).toString('utf-8')).toBe('%PDF-');

    const xlsxRes = await app.inject({
      method: 'POST',
      url: '/api/reports/export',
      headers: {
        'x-auth-user-id': diretoraUserId,
        'x-auth-role': 'diretora',
        'x-auth-aal': 'aal2',
        'content-type': 'application/json',
      },
      payload: {
        reportType: 'setor',
        format: 'xlsx',
        year: 2096,
        month: 10,
      },
    });
    expect(xlsxRes.statusCode).toBe(200);
    expect(xlsxRes.headers['content-type']).toContain('spreadsheetml.sheet');

    // Confirma gravação em audit_logs sem o termo de busca 'Carlos' ou valor '4000.00'
    const auditRes = await pool.query<{ action: string; metadata_redacted: Record<string, unknown> }>(
      `SELECT action, metadata_redacted
       FROM audit_logs
       WHERE actor_user_id = $1 AND target_id IN ('individual_2096_10', 'setor_2096_10')
       ORDER BY occurred_at DESC
       LIMIT 2`,
      [diretoraUserId]
    );
    expect(auditRes.rows.length).toBeGreaterThanOrEqual(2);
    const serialized = JSON.stringify(auditRes.rows);
    expect(serialized).not.toContain('Carlos');
    expect(serialized).not.toContain('4000.00');
  });

  it('bloqueia consulta_restrita de exportar individual (403), permite apenas agregado do próprio setor, e bloqueia admin/aal1', async () => {
    const forbiddenInd = await app.inject({
      method: 'POST',
      url: '/api/reports/export',
      headers: {
        'x-auth-user-id': consultaUsinaUserId,
        'x-auth-role': 'consulta_restrita',
        'x-auth-sector-id': usinaSectorId,
        'x-auth-aal': 'aal2',
        'content-type': 'application/json',
      },
      payload: { reportType: 'individual', format: 'pdf', year: 2096, month: 10 },
    });
    expect(forbiddenInd.statusCode).toBe(403);

    const allowedAgg = await app.inject({
      method: 'GET',
      url: '/api/analytics/dashboard?year=2096&month=10',
      headers: {
        'x-auth-user-id': consultaUsinaUserId,
        'x-auth-role': 'consulta_restrita',
        'x-auth-sector-id': usinaSectorId,
        'x-auth-aal': 'aal2',
      },
    });
    expect(allowedAgg.statusCode).toBe(200);
    expect(allowedAgg.json().sectorBreakdown).toHaveLength(1);
    expect(allowedAgg.json().sectorBreakdown[0].sectorCode).toBe('USINA');

    const adminBlocked = await app.inject({
      method: 'GET',
      url: '/api/analytics/dashboard?year=2096&month=10',
      headers: {
        'x-auth-user-id': diretoraUserId,
        'x-auth-role': 'admin',
        'x-auth-aal': 'aal2',
      },
    });
    expect(adminBlocked.statusCode).toBe(403);

    const aal1Blocked = await app.inject({
      method: 'GET',
      url: '/api/analytics/dashboard?year=2096&month=10',
      headers: {
        'x-auth-user-id': diretoraUserId,
        'x-auth-role': 'diretora',
        'x-auth-aal': 'aal1',
      },
    });
    expect(aal1Blocked.statusCode).toBe(403);
  });

  it('exibe funcionário recém-importado com snapshot_sector_id NULL ("Sem Setor Definido") no Dashboard, Custos e Competências dinâmicas + /api/auth/me', async () => {
    // Insere 1 funcionário sem setor atribuído ainda na competência 11/2096
    const emp3 = await pool.query<{ id: string }>(
      `INSERT INTO employees (company_code, employee_code, full_name, status)
       VALUES ('EMP-96', 'S603', 'Colaborador Sem Setor', 'ativo') RETURNING id`
    );
    const comp11 = await pool.query<{ id: string }>(
      `INSERT INTO competencies (year, month, status) VALUES (2096, 11, 'confirmed') RETURNING id`
    );
    const batch11 = await pool.query<{ id: string }>(
      `INSERT INTO import_batches (competency_id, sheet_type, source_file_id, layout_profile_code, status, imported_by, confirmed_by, confirmed_at)
       VALUES ($1, 'folha_mensal', $2, 'S6_TEST', 'confirmed', $3, $3, NOW()) RETURNING id`,
      [comp11.rows[0]!.id, sourceFileId, gestoraUserId]
    );
    const sr3 = await pool.query<{ id: string }>(
      `INSERT INTO staging_rows (import_batch_id, source_page, source_line_number, raw_data_json, parsed_company_code, parsed_employee_code, base_salary, declared_individual_total, calculated_individual_total, confidence_status)
       VALUES ($1, 1, 1, '{}'::jsonb, 'EMP-96', 'S603', 3000.00, 3000.00, 3000.00, 'verified') RETURNING id`,
      [batch11.rows[0]!.id]
    );
    const ver11 = await pool.query<{ id: string }>(
      `INSERT INTO competency_versions (competency_id, sheet_type, version_number, import_batch_id, is_current, change_justification, created_by)
       VALUES ($1, 'folha_mensal', 1, $2, TRUE, 'Teste Sem Setor', $3) RETURNING id`,
      [comp11.rows[0]!.id, batch11.rows[0]!.id, gestoraUserId]
    );
    const sum3 = await pool.query<{ id: string }>(
      `INSERT INTO employee_monthly_summaries (competency_version_id, employee_id, snapshot_sector_id, snapshot_job_title, base_salary, total_company_cost, source_staging_row_id)
       VALUES ($1, $2, NULL, 'A Confirmar', 3000.00, 3000.00, $3) RETURNING id`,
      [ver11.rows[0]!.id, emp3.rows[0]!.id, sr3.rows[0]!.id]
    );
    const catSal = (await pool.query<{ id: string }>(`SELECT id FROM cost_categories WHERE code = 'SALARIO_BASE'`)).rows[0]!.id;
    await pool.query(
      `INSERT INTO cost_entries (monthly_summary_id, cost_category_id, rubric_code, rubric_description, amount, enters_cost, source_staging_row_id)
       VALUES ($1, $2, '8781', 'Salário Base', 3000.00, TRUE, $3)`,
      [sum3.rows[0]!.id, catSal, sr3.rows[0]!.id]
    );

    const meRes = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { 'x-auth-user-id': gestoraUserId, 'x-auth-role': 'gestora_rh', 'x-auth-aal': 'aal2' },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json().role).toBe('gestora_rh');

    const compRes = await app.inject({
      method: 'GET',
      url: '/api/analytics/competencies',
      headers: { 'x-auth-user-id': gestoraUserId, 'x-auth-role': 'gestora_rh', 'x-auth-aal': 'aal2' },
    });
    expect(compRes.statusCode).toBe(200);
    expect(compRes.json().competencies.some((c: { label: string }) => c.label === '11/2096')).toBe(true);

    const costsRes = await app.inject({
      method: 'GET',
      url: '/api/analytics/costs?year=2096&month=11',
      headers: { 'x-auth-user-id': gestoraUserId, 'x-auth-role': 'gestora_rh', 'x-auth-aal': 'aal2' },
    });
    expect(costsRes.statusCode).toBe(200);
    expect(costsRes.json().rows).toHaveLength(1);
    expect(costsRes.json().rows[0].sectorCode).toBe('SEM_SETOR');
    expect(costsRes.json().rows[0].sectorName).toBe('Sem Setor Definido');
  });
});
