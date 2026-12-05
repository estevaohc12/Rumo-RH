import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import path from 'node:path';
import process from 'node:process';
import crypto from 'node:crypto';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { calculateWorkScheduleMetrics } from '@rumo-rh/shared';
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

function buildCsvMultipart(filename: string, csvContent: string) {
  const boundary = '----RumoRhCsvBoundary98765';
  const payload = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
      `Content-Type: text/csv\r\n\r\n` +
      csvContent +
      `\r\n--${boundary}--\r\n`,
    'utf-8'
  );
  return { boundary, payload };
}

describe('Etapa 5 — Jornada Configurável, Imutabilidade Histórica, Catálogo Versionado e Segurança HTTP', () => {
  let pool: pg.Pool;
  let app: FastifyInstance;
  let gestoraUserId = '';
  let usinaSectorId = '';
  let obrasSectorId = '';
  let employeeId = '';
  const sourceFileId = crypto.randomUUID();
  const batchIds: string[] = [];

  beforeAll(async () => {
    pool = createPgPool(DATABASE_URL);

    // Limpeza preventiva de massa 2097 / EMP-95
    await pool.query(
      `DELETE FROM cost_entries WHERE monthly_summary_id IN (
         SELECT ems.id FROM employee_monthly_summaries ems
         JOIN competency_versions cv ON cv.id = ems.competency_version_id
         JOIN competencies c ON c.id = cv.competency_id
         WHERE c.year = 2097
       )`
    );
    await pool.query(
      `DELETE FROM employee_monthly_summaries WHERE competency_version_id IN (
         SELECT cv.id FROM competency_versions cv
         JOIN competencies c ON c.id = cv.competency_id
         WHERE c.year = 2097
       )`
    );
    await pool.query(
      `DELETE FROM competency_versions WHERE competency_id IN (SELECT id FROM competencies WHERE year = 2097)`
    );
    await pool.query(
      `DELETE FROM import_batches WHERE competency_id IN (SELECT id FROM competencies WHERE year = 2097)`
    );
    await pool.query(`DELETE FROM competencies WHERE year = 2097`);
    await pool.query(
      `DELETE FROM employee_assignments WHERE employee_id IN (SELECT id FROM employees WHERE company_code = 'EMP-95')`
    );
    await pool.query(`DELETE FROM employees WHERE company_code = 'EMP-95'`);
    await pool.query(`DELETE FROM work_schedules WHERE code = 'TURNO_TESTE_36H'`);
    await pool.query(`DELETE FROM rubric_catalog WHERE rubric_code = '8888'`);

    const userRes = await pool.query<{ id: string }>(
      `INSERT INTO app_users (email, full_name, role, is_active, mfa_enforced)
       VALUES ('gestora.s5.runner@rumorh.local', 'Gestora Stage 5', 'gestora_rh', TRUE, TRUE)
       ON CONFLICT (email) DO UPDATE SET is_active = TRUE
       RETURNING id`
    );
    gestoraUserId = userRes.rows[0]!.id;

    const secRes = await pool.query<{ id: string; code: string }>(
      `SELECT id, code FROM sectors WHERE code IN ('USINA', 'OBRAS')`
    );
    usinaSectorId = secRes.rows.find((r) => r.code === 'USINA')!.id;
    obrasSectorId = secRes.rows.find((r) => r.code === 'OBRAS')!.id;

    const empRes = await pool.query<{ id: string }>(
      `INSERT INTO employees (company_code, employee_code, full_name, status)
       VALUES ('EMP-95', 'E9501', 'Colaborador Histórico S5', 'ativo')
       RETURNING id`
    );
    employeeId = empRes.rows[0]!.id;

    const fakeHash = crypto.createHash('sha256').update(`s5-${sourceFileId}`).digest('hex');
    await pool.query(
      `INSERT INTO source_files (id, original_filename, storage_provider, storage_path, mime_type, file_size_bytes, sha256_hash, uploaded_by)
       VALUES ($1, 'ficha_2097_s5.pdf', 'local_encrypted', '/tmp/s5', 'application/pdf', 512, $2, $3)`,
      [sourceFileId, fakeHash, gestoraUserId]
    );

    const catSalRes = await pool.query<{ id: string }>(
      `SELECT id FROM cost_categories WHERE code = 'SALARIO_BASE'`
    );
    const catAdicRes = await pool.query<{ id: string }>(
      `SELECT id FROM cost_categories WHERE code = 'ADICIONAIS'`
    );

    // Cria meses 08, 09 e 10 de 2097 inicialmente em OBRAS
    for (const m of [8, 9, 10]) {
      const compRes = await pool.query<{ id: string }>(
        `INSERT INTO competencies (year, month, status) VALUES (2097, $1, 'confirmed') RETURNING id`,
        [m]
      );
      const batchRes = await pool.query<{ id: string }>(
        `INSERT INTO import_batches (competency_id, sheet_type, source_file_id, layout_profile_code, status, imported_by, confirmed_by, confirmed_at)
         VALUES ($1, 'folha_mensal', $2, 'S5_TEST', 'confirmed', $3, $3, NOW()) RETURNING id`,
        [compRes.rows[0]!.id, sourceFileId, gestoraUserId]
      );
      batchIds.push(batchRes.rows[0]!.id);

      const srRes = await pool.query<{ id: string }>(
        `INSERT INTO staging_rows (import_batch_id, source_page, source_line_number, raw_data_json, parsed_company_code, parsed_employee_code, base_salary, declared_individual_total, calculated_individual_total, confidence_status)
         VALUES ($1, 1, 1, '{}'::jsonb, 'EMP-95', 'E9501', 4000.00, 4500.00, 4500.00, 'verified') RETURNING id`,
        [batchRes.rows[0]!.id]
      );
      const verRes = await pool.query<{ id: string }>(
        `INSERT INTO competency_versions (competency_id, sheet_type, version_number, import_batch_id, is_current, change_justification, created_by)
         VALUES ($1, 'folha_mensal', 1, $2, TRUE, 'Setup S5', $3) RETURNING id`,
        [compRes.rows[0]!.id, batchRes.rows[0]!.id, gestoraUserId]
      );
      const sumRes = await pool.query<{ id: string }>(
        `INSERT INTO employee_monthly_summaries (competency_version_id, employee_id, snapshot_sector_id, snapshot_job_title, base_salary, total_additions, total_company_cost, source_staging_row_id)
         VALUES ($1, $2, $3, 'Auxiliar de Obras', 4000.00, 500.00, 4500.00, $4) RETURNING id`,
        [verRes.rows[0]!.id, employeeId, obrasSectorId, srRes.rows[0]!.id]
      );
      await pool.query(
        `INSERT INTO cost_entries (monthly_summary_id, cost_category_id, rubric_code, rubric_description, amount, enters_cost, source_staging_row_id)
         VALUES
         ($1, $2, '8781', 'Salário Base', 4000.00, TRUE, $4),
         ($1, $3, '8888', 'Rubrica Teste Catalogo', 500.00, TRUE, $4)`,
        [sumRes.rows[0]!.id, catSalRes.rows[0]!.id, catAdicRes.rows[0]!.id, srRes.rows[0]!.id]
      );
    }

    app = await buildFastifyApp({
      pool,
      storage: new LocalPrivateStorageAdapter(path.resolve(process.cwd(), 'uploads-locais/test-stage5')),
      hmacSecret: 'segredo_hmac_teste_stage5_com_pelo_menos_32_chars',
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
           WHERE c.year = 2097
         )`
      );
      await pool.query(
        `DELETE FROM employee_monthly_summaries WHERE competency_version_id IN (
           SELECT cv.id FROM competency_versions cv
           JOIN competencies c ON c.id = cv.competency_id
           WHERE c.year = 2097
         )`
      );
      await pool.query(
        `DELETE FROM competency_versions WHERE competency_id IN (SELECT id FROM competencies WHERE year = 2097)`
      );
      await pool.query(
        `DELETE FROM import_batches WHERE competency_id IN (SELECT id FROM competencies WHERE year = 2097)`
      );
      await pool.query(`DELETE FROM source_files WHERE id = $1`, [sourceFileId]);
      await pool.query(`DELETE FROM competencies WHERE year = 2097`);
      await pool.query(`DELETE FROM employee_assignments WHERE employee_id = $1`, [employeeId]);
      await pool.query(`DELETE FROM employees WHERE id = $1`, [employeeId]);
      await pool.query(`DELETE FROM work_schedules WHERE code = 'TURNO_TESTE_36H'`);
      await pool.query(`DELETE FROM rubric_catalog WHERE rubric_code = '8888'`);
      await pool.end();
    }
    if (app) {
      await app.close();
    }
  });

  it('calcula deterministicamente a jornada padrão (07:00 às 16:48, 1h almoço = 8h48/dia, 44h/sem, 220h)', () => {
    const m = calculateWorkScheduleMetrics({
      entryTime: '07:00',
      exitTime: '16:48',
      breakMinutes: 60,
      daysPerWeek: 5,
      monthlyDivisorHours: 220,
    });

    expect(m.dailyHoursFormatted).toBe('08h48');
    expect(m.dailyHoursDecimal).toBe('8.80');
    expect(m.weeklyHoursDecimal).toBe('44.00');
    expect(m.monthlyDivisorHours).toBe('220.00');
  });

  it('preserva imutabilidade histórica: troca de setor/cargo em 10/2097 não altera 08/2097 nem 09/2097 e encerra vigência sem sobreposição', async () => {
    // 1. Vigência inicial em 08/2097 -> OBRAS
    const a1 = await app.inject({
      method: 'POST',
      url: `/api/employees/${employeeId}/assignments`,
      headers: {
        'x-auth-user-id': gestoraUserId,
        'x-auth-role': 'gestora_rh',
        'x-auth-aal': 'aal2',
        'content-type': 'application/json',
      },
      payload: {
        sectorCode: 'OBRAS',
        jobTitle: 'Auxiliar de Obras',
        validFromYear: 2097,
        validFromMonth: 8,
      },
    });
    expect(a1.statusCode).toBe(200);

    // 2. Nova vigência a partir de 10/2097 -> FROTA
    const a2 = await app.inject({
      method: 'POST',
      url: `/api/employees/${employeeId}/assignments`,
      headers: {
        'x-auth-user-id': gestoraUserId,
        'x-auth-role': 'gestora_rh',
        'x-auth-aal': 'aal2',
        'content-type': 'application/json',
      },
      payload: {
        sectorCode: 'FROTA',
        jobTitle: 'Motorista de Betoneira',
        validFromYear: 2097,
        validFromMonth: 10,
      },
    });
    expect(a2.statusCode).toBe(200);

    const profileRes = await app.inject({
      method: 'GET',
      url: `/api/employees/${employeeId}/profile`,
      headers: { 'x-auth-user-id': gestoraUserId, 'x-auth-role': 'gestora_rh', 'x-auth-aal': 'aal2' },
    });
    expect(profileRes.statusCode).toBe(200);
    const profile = profileRes.json() as {
      assignments: Array<{ sector_code: string; valid_from_month: number; valid_to_month: number | null }>;
      monthlyHistory: Array<{ month: number; sector_code: string; job_title: string; source_filename: string }>;
    };

    // Vigência anterior (08/2097) deve ter sido encerrada em 09/2097 (sem sobreposição)
    const oldAssign = profile.assignments.find((a) => a.valid_from_month === 8);
    expect(oldAssign?.valid_to_month).toBe(9);

    // Histórico mensal: 08 e 09 permanecem OBRAS; 10 mudou para FROTA; rastreabilidade presente
    const m08 = profile.monthlyHistory.find((m) => m.month === 8);
    const m09 = profile.monthlyHistory.find((m) => m.month === 9);
    const m10 = profile.monthlyHistory.find((m) => m.month === 10);
    expect(m08?.sector_code).toBe('OBRAS');
    expect(m09?.sector_code).toBe('OBRAS');
    expect(m10?.sector_code).toBe('FROTA');
    expect(m10?.job_title).toBe('Motorista de Betoneira');
    expect(m10?.source_filename).toBe('ficha_2097_s5.pdf');
  });

  it('importa planilha de apoio CSV sanitizando XSS e aplicando setor apenas a partir da competência informada', async () => {
    const csv = [
      'EMPRESA_CODIGO;CODIGO_FUNCIONARIO;SETOR_CODIGO;CARGO;COMPETENCIA_INICIO',
      'EMP-95;E9501;USINA;<script>Operador Usina</script>;10/2097',
    ].join('\n');
    const mp = buildCsvMultipart('apoio_setores.csv', csv);

    const res = await app.inject({
      method: 'POST',
      url: '/api/assignments/import-sheet',
      headers: {
        'x-auth-user-id': gestoraUserId,
        'x-auth-role': 'gestora_rh',
        'x-auth-aal': 'aal2',
        'content-type': `multipart/form-data; boundary=${mp.boundary}`,
      },
      payload: mp.payload,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().appliedCount).toBe(1);

    const profile = (
      await app.inject({
        method: 'GET',
        url: `/api/employees/${employeeId}/profile`,
        headers: { 'x-auth-user-id': gestoraUserId, 'x-auth-role': 'gestora_rh', 'x-auth-aal': 'aal2' },
      })
    ).json() as { monthlyHistory: Array<{ month: number; sector_code: string; job_title: string }> };

    expect(profile.monthlyHistory.find((m) => m.month === 9)?.sector_code).toBe('OBRAS');
    const m10 = profile.monthlyHistory.find((m) => m.month === 10);
    expect(m10?.sector_code).toBe('USINA');
    expect(m10?.job_title).not.toContain('<script>');
  });

  it('versiona catálogo de rubricas (POST /api/rubrics/versions) e recalcula totais pela Fonte Única de Totais', async () => {
    // Cria v1 com entersCost=true e depois v2 desligando entersCost=false para rubrica 8888
    const v1 = await app.inject({
      method: 'POST',
      url: '/api/rubrics/versions',
      headers: {
        'x-auth-user-id': gestoraUserId,
        'x-auth-role': 'gestora_rh',
        'x-auth-aal': 'aal2',
        'content-type': 'application/json',
      },
      payload: {
        rubricCode: '8888',
        description: 'Rubrica Teste Versionamento',
        nature: 'provento',
        costCategoryCode: 'ADICIONAIS',
        entersCost: true,
      },
    });
    expect(v1.statusCode).toBe(201);

    const v2 = await app.inject({
      method: 'POST',
      url: '/api/rubrics/versions',
      headers: {
        'x-auth-user-id': gestoraUserId,
        'x-auth-role': 'gestora_rh',
        'x-auth-aal': 'aal2',
        'content-type': 'application/json',
      },
      payload: {
        rubricCode: '8888',
        description: 'Rubrica Teste Desligada na v2',
        nature: 'informativa',
        costCategoryCode: 'INFORMATIVA_BASE',
        entersCost: false,
      },
    });
    expect(v2.statusCode).toBe(201);
    expect(v2.json().version).toBe(2);
    expect(v2.json().recalculatedSummariesCount).toBe(3);

    // Total da empresa para 10/2097 deve ter caído de 4500.00 para 4000.00 (Fonte Única de Totais)
    const profile = (
      await app.inject({
        method: 'GET',
        url: `/api/employees/${employeeId}/profile`,
        headers: { 'x-auth-user-id': gestoraUserId, 'x-auth-role': 'gestora_rh', 'x-auth-aal': 'aal2' },
      })
    ).json() as { monthlyHistory: Array<{ month: number; total_company_cost: string }> };

    expect(profile.monthlyHistory.find((m) => m.month === 10)?.total_company_cost).toBe('4000.00');
  });

  it('aplica RBAC + RLS nas novas rotas: diretora só lê (403 em escrita), consulta_restrita vê só próprio setor e admin/aal1 são bloqueados', async () => {
    // Diretora (aal2) lê perfil e rubricas (200), mas é bloqueada (403) ao tentar criar jornada ou alterar rubrica
    const dirRead = await app.inject({
      method: 'GET',
      url: '/api/rubrics',
      headers: { 'x-auth-user-id': gestoraUserId, 'x-auth-role': 'diretora', 'x-auth-aal': 'aal2' },
    });
    expect(dirRead.statusCode).toBe(200);

    const dirWrite = await app.inject({
      method: 'POST',
      url: '/api/schedules',
      headers: {
        'x-auth-user-id': gestoraUserId,
        'x-auth-role': 'diretora',
        'x-auth-aal': 'aal2',
        'content-type': 'application/json',
      },
      payload: { code: 'TURNO_TESTE_36H', name: 'Teste', entryTime: '08:00', exitTime: '15:12', breakMinutes: 60 },
    });
    expect(dirWrite.statusCode).toBe(403);

    // consulta_restrita (USINA, aal2) é bloqueada em /api/employees (403) e vê apenas USINA em /api/sectors (200)
    const consEmp = await app.inject({
      method: 'GET',
      url: '/api/employees',
      headers: {
        'x-auth-user-id': gestoraUserId,
        'x-auth-role': 'consulta_restrita',
        'x-auth-sector-id': usinaSectorId,
        'x-auth-aal': 'aal2',
      },
    });
    expect(consEmp.statusCode).toBe(403);

    const consSec = await app.inject({
      method: 'GET',
      url: '/api/sectors',
      headers: {
        'x-auth-user-id': gestoraUserId,
        'x-auth-role': 'consulta_restrita',
        'x-auth-sector-id': usinaSectorId,
        'x-auth-aal': 'aal2',
      },
    });
    expect(consSec.statusCode).toBe(200);
    expect(consSec.json().sectors).toHaveLength(1);
    expect(consSec.json().sectors[0].code).toBe('USINA');

    // admin e aal1 bloqueados
    const adminEmp = await app.inject({
      method: 'GET',
      url: '/api/employees',
      headers: { 'x-auth-user-id': gestoraUserId, 'x-auth-role': 'admin', 'x-auth-aal': 'aal2' },
    });
    expect(adminEmp.statusCode).toBe(403);

    const aal1Emp = await app.inject({
      method: 'GET',
      url: '/api/employees',
      headers: { 'x-auth-user-id': gestoraUserId, 'x-auth-role': 'gestora_rh', 'x-auth-aal': 'aal1' },
    });
    expect(aal1Emp.statusCode).toBe(403);
  });
});
