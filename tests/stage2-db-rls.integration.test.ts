import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import path from 'node:path';
import process from 'node:process';
import crypto from 'node:crypto';
import type pg from 'pg';
import { createPgPool, withRlsSession } from '../apps/api/src/infra/db/pool.js';

try {
  process.loadEnvFile(path.resolve(process.cwd(), '.env'));
} catch {
  // Usa variável de ambiente se .env não estiver presente
}

const DATABASE_URL = process.env['DATABASE_URL'];
if (!DATABASE_URL) {
  throw new Error('DATABASE_URL não configurada para o teste de integração real.');
}

describe('Etapa 2 (Bloqueante) — Validação Real no PostgreSQL (Supabase Dev) e RLS por Perfil', () => {
  let pool: pg.Pool;

  const testIds = {
    gestoraUserId: crypto.randomUUID(),
    diretoraUserId: crypto.randomUUID(),
    consultaUsinaUserId: crypto.randomUUID(),
    adminUserId: crypto.randomUUID(),
    usinaSectorId: '',
    obrasSectorId: '',
    empUsinaId: crypto.randomUUID(),
    empObrasId: crypto.randomUUID(),
    competencyId: crypto.randomUUID(),
    sourceFileId: crypto.randomUUID(),
    importBatchId: crypto.randomUUID(),
    stagingUsinaId: crypto.randomUUID(),
    stagingObrasId: crypto.randomUUID(),
    versionId: crypto.randomUUID(),
    summaryUsinaId: crypto.randomUUID(),
    summaryObrasId: crypto.randomUUID(),
  };

  beforeAll(async () => {
    pool = createPgPool(DATABASE_URL);

    // Busca IDs reais dos setores semeados (USINA e OBRAS)
    const secRes = await pool.query<{ id: string; code: string }>(
      `SELECT id, code FROM sectors WHERE code IN ('USINA', 'OBRAS')`
    );
    const usina = secRes.rows.find((r) => r.code === 'USINA');
    const obras = secRes.rows.find((r) => r.code === 'OBRAS');
    if (!usina || !obras) {
      throw new Error('Setores USINA/OBRAS não encontrados no seed do banco.');
    }
    testIds.usinaSectorId = usina.id;
    testIds.obrasSectorId = obras.id;

    // Insere massa sintética isolada na competência fictícia 12/2099 para não interferir em nada
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      await client.query(
        `INSERT INTO app_users (id, email, full_name, role, sector_id, is_active, mfa_enforced) VALUES
         ($1, $2, 'Gestora Teste', 'gestora_rh', NULL, TRUE, TRUE),
         ($3, $4, 'Diretora Teste', 'diretora', NULL, TRUE, TRUE),
         ($5, $6, 'Consulta Usina Teste', 'consulta_restrita', $7, TRUE, TRUE),
         ($8, $9, 'Admin Teste', 'admin', NULL, TRUE, TRUE)`,
        [
          testIds.gestoraUserId,
          `gestora.${testIds.gestoraUserId.slice(0, 8)}@teste.local`,
          testIds.diretoraUserId,
          `diretora.${testIds.diretoraUserId.slice(0, 8)}@teste.local`,
          testIds.consultaUsinaUserId,
          `usina.${testIds.consultaUsinaUserId.slice(0, 8)}@teste.local`,
          testIds.usinaSectorId,
          testIds.adminUserId,
          `admin.${testIds.adminUserId.slice(0, 8)}@teste.local`,
        ]
      );

      await client.query(
        `INSERT INTO employees (id, company_code, employee_code, full_name, bond_type, status) VALUES
         ($1, 'EMP-TEST', 'T001', 'Colaborador Sintético Usina', 'clt', 'ativo'),
         ($2, 'EMP-TEST', 'T002', 'Colaborador Sintético Obras', 'clt', 'ativo')`,
        [testIds.empUsinaId, testIds.empObrasId]
      );

      await client.query(
        `INSERT INTO competencies (id, year, month, status) VALUES ($1, 2099, 12, 'confirmed')`,
        [testIds.competencyId]
      );

      const fakeHash = crypto
        .createHash('sha256')
        .update(`test-${testIds.sourceFileId}`)
        .digest('hex');

      await client.query(
        `INSERT INTO source_files (id, original_filename, storage_provider, storage_path, mime_type, file_size_bytes, sha256_hash, uploaded_by)
         VALUES ($1, 'teste_sintetico.xlsx', 'local_encrypted', '/tmp/teste', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 1024, $2, $3)`,
        [testIds.sourceFileId, fakeHash, testIds.gestoraUserId]
      );

      await client.query(
        `INSERT INTO import_batches (id, competency_id, sheet_type, source_file_id, layout_profile_code, status, declared_total_amount, calculated_total_amount, imported_by, confirmed_by, confirmed_at)
         VALUES ($1, $2, 'folha_mensal', $3, 'LAYOUT_TESTE', 'confirmed', 11000.00, 11000.00, $4, $4, NOW())`,
        [testIds.importBatchId, testIds.competencyId, testIds.sourceFileId, testIds.gestoraUserId]
      );

      await client.query(
        `INSERT INTO staging_rows (id, import_batch_id, source_page, source_line_number, raw_data_json, parsed_company_code, parsed_employee_code, parsed_name, matched_employee_id, matched_sector_id, base_salary, declared_individual_total, calculated_individual_total, confidence_status)
         VALUES
         ($1, $3, 1, 1, '{}'::jsonb, 'EMP-TEST', 'T001', 'Colaborador Sintético Usina', $4, $5, 5000.00, 6000.00, 6000.00, 'verified'),
         ($2, $3, 1, 2, '{}'::jsonb, 'EMP-TEST', 'T002', 'Colaborador Sintético Obras', $6, $7, 4000.00, 5000.00, 5000.00, 'verified')`,
        [
          testIds.stagingUsinaId,
          testIds.stagingObrasId,
          testIds.importBatchId,
          testIds.empUsinaId,
          testIds.usinaSectorId,
          testIds.empObrasId,
          testIds.obrasSectorId,
        ]
      );

      await client.query(
        `INSERT INTO competency_versions (id, competency_id, sheet_type, version_number, import_batch_id, is_current, change_justification, created_by)
         VALUES ($1, $2, 'folha_mensal', 1, $3, TRUE, 'Carga de teste RLS', $4)`,
        [testIds.versionId, testIds.competencyId, testIds.importBatchId, testIds.gestoraUserId]
      );

      await client.query(
        `INSERT INTO employee_monthly_summaries (id, competency_version_id, employee_id, snapshot_sector_id, snapshot_job_title, base_salary, total_company_cost, source_staging_row_id)
         VALUES
         ($1, $3, $4, $5, 'Operador Teste', 5000.00, 6000.00, $6),
         ($2, $3, $7, $8, 'Mestre Teste', 4000.00, 5000.00, $9)`,
        [
          testIds.summaryUsinaId,
          testIds.summaryObrasId,
          testIds.versionId,
          testIds.empUsinaId,
          testIds.usinaSectorId,
          testIds.stagingUsinaId,
          testIds.empObrasId,
          testIds.obrasSectorId,
          testIds.stagingObrasId,
        ]
      );

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  afterAll(async () => {
    if (!pool) return;
    // Limpa estritamente os registros sintéticos de teste em ordem referencial reversa
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM employee_monthly_summaries WHERE competency_version_id = $1', [
        testIds.versionId,
      ]);
      await client.query('DELETE FROM competency_versions WHERE id = $1', [testIds.versionId]);
      await client.query('DELETE FROM staging_rows WHERE import_batch_id = $1', [
        testIds.importBatchId,
      ]);
      await client.query('DELETE FROM import_batches WHERE id = $1', [testIds.importBatchId]);
      await client.query('DELETE FROM source_files WHERE id = $1', [testIds.sourceFileId]);
      await client.query('DELETE FROM competencies WHERE id = $1', [testIds.competencyId]);
      await client.query('DELETE FROM employees WHERE id IN ($1, $2)', [
        testIds.empUsinaId,
        testIds.empObrasId,
      ]);
      await client.query('DELETE FROM app_users WHERE id IN ($1, $2, $3, $4)', [
        testIds.gestoraUserId,
        testIds.diretoraUserId,
        testIds.consultaUsinaUserId,
        testIds.adminUserId,
      ]);
      await client.query('COMMIT');
    } finally {
      client.release();
      await pool.end();
    }
  });

  it('confirma schema real: NUMERIC(14,2), chave natural (company_code, employee_code) e ausência de CPF/PIS/CTPS/série', async () => {
    const colsRes = await pool.query<{ column_name: string; data_type: string }>(
      `SELECT column_name, data_type
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'employees'`
    );
    const colNames = colsRes.rows.map((r) => r.column_name);
    expect(colNames).toContain('company_code');
    expect(colNames).toContain('employee_code');
    expect(colNames).not.toContain('cpf');
    expect(colNames).not.toContain('pis');
    expect(colNames).not.toContain('ctps');
    expect(colNames).not.toContain('serie');

    const numRes = await pool.query<{
      column_name: string;
      data_type: string;
      numeric_precision: number;
      numeric_scale: number;
    }>(
      `SELECT column_name, data_type, numeric_precision, numeric_scale
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'employee_monthly_summaries'
         AND column_name IN ('base_salary', 'total_company_cost')`
    );
    expect(numRes.rows).toHaveLength(2);
    for (const row of numRes.rows) {
      expect(row.data_type).toBe('numeric');
      expect(row.numeric_precision).toBe(14);
      expect(row.numeric_scale).toBe(2);
    }
  });

  it('confirma catálogo de rubricas semeado no banco (150 em HORAS_EXTRAS/enters_cost=true; 232/980/981/937 com enters_cost=false)', async () => {
    const rubRes = await pool.query<{
      rubric_code: string;
      nature: string;
      enters_cost: boolean;
      accounting_rule_status: string;
      category_code: string;
    }>(
      `SELECT rc.rubric_code, rc.nature, rc.enters_cost, rc.accounting_rule_status, cc.code AS category_code
       FROM rubric_catalog rc
       JOIN cost_categories cc ON cc.id = rc.cost_category_id
       WHERE rc.rubric_code IN ('150', '250', '232', '937', '980', '981')`
    );

    const byCode = new Map(rubRes.rows.map((r) => [r.rubric_code, r]));
    expect(byCode.get('150')?.category_code).toBe('HORAS_EXTRAS');
    expect(byCode.get('150')?.enters_cost).toBe(true);
    expect(byCode.get('250')?.category_code).toBe('HORAS_EXTRAS');
    expect(byCode.get('250')?.enters_cost).toBe(true);

    expect(byCode.get('232')?.nature).toBe('desconto');
    expect(byCode.get('232')?.enters_cost).toBe(false);
    expect(byCode.get('937')?.enters_cost).toBe(false);
    expect(byCode.get('980')?.enters_cost).toBe(false);
    expect(byCode.get('981')?.enters_cost).toBe(false);

    for (const row of rubRes.rows) {
      expect(row.accounting_rule_status).toBe('pending_accounting_confirmation');
    }
  });

  it('valida trigger de imutabilidade em audit_logs (bloqueia UPDATE e DELETE no PostgreSQL real)', async () => {
    const client = await pool.connect();
    const auditId = crypto.randomUUID();
    const hash = crypto.createHash('sha256').update(auditId).digest('hex');

    try {
      // Usa transação revertida no final para não deixar registro residual em audit_logs
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO audit_logs (id, actor_user_id, actor_role, actor_ip, action, target_entity, target_id, integrity_hash)
         VALUES ($1::uuid, $2::uuid, 'gestora_rh', '127.0.0.1', 'TEST_IMMUTABILITY', 'audit_logs', $3, $4)`,
        [auditId, testIds.gestoraUserId, auditId, hash]
      );

      await client.query('SAVEPOINT sp_update');
      await expect(
        client.query(`UPDATE audit_logs SET action = 'TAMPERED' WHERE id = $1::uuid`, [auditId])
      ).rejects.toThrow(/VIOLACAO_SEGURANCA_RUMO_RH/);
      await client.query('ROLLBACK TO SAVEPOINT sp_update');

      await client.query('SAVEPOINT sp_delete');
      await expect(
        client.query(`DELETE FROM audit_logs WHERE id = $1::uuid`, [auditId])
      ).rejects.toThrow(/VIOLACAO_SEGURANCA_RUMO_RH/);
      await client.query('ROLLBACK TO SAVEPOINT sp_delete');
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
  });

  it('RLS: gestora_rh (aal2) lê e gerencia dados; diretora (aal2) lê individuais e gerais mas não altera', async () => {
    const gestoraRows = await withRlsSession(
      pool,
      { userId: testIds.gestoraUserId, role: 'gestora_rh', aal: 'aal2' },
      async (client) => {
        const res = await client.query(
          `SELECT id FROM employee_monthly_summaries WHERE competency_version_id = $1`,
          [testIds.versionId]
        );
        return res.rows;
      }
    );
    expect(gestoraRows).toHaveLength(2);

    const diretoraRead = await withRlsSession(
      pool,
      { userId: testIds.diretoraUserId, role: 'diretora', aal: 'aal2' },
      async (client) => {
        const ind = await client.query(
          `SELECT id FROM employee_monthly_summaries WHERE competency_version_id = $1`,
          [testIds.versionId]
        );
        const agg = await client.query(
          `SELECT sector_code, sector_total_cost FROM vw_sector_monthly_costs WHERE year = 2099 AND month = 12`
        );
        return { ind: ind.rows, agg: agg.rows };
      }
    );
    expect(diretoraRead.ind).toHaveLength(2);
    expect(diretoraRead.agg).toHaveLength(2);

    // Diretora não pode inserir/alterar registros de folha (apenas leitura)
    await expect(
      withRlsSession(
        pool,
        { userId: testIds.diretoraUserId, role: 'diretora', aal: 'aal2' },
        async (client) => {
          await client.query(
            `INSERT INTO employees (company_code, employee_code, full_name) VALUES ('EMP-TEST', 'T999', 'Bloqueado')`
          );
        }
      )
    ).rejects.toThrow(/row-level security policy/);
  });

  it('RLS: consulta_restrita (aal2) vê apenas agregados do próprio setor (USINA) e 0 salários individuais', async () => {
    const res = await withRlsSession(
      pool,
      {
        userId: testIds.consultaUsinaUserId,
        role: 'consulta_restrita',
        sectorId: testIds.usinaSectorId,
        aal: 'aal2',
      },
      async (client) => {
        const ind = await client.query(
          `SELECT id FROM employee_monthly_summaries WHERE competency_version_id = $1`,
          [testIds.versionId]
        );
        const emps = await client.query(`SELECT id FROM employees WHERE company_code = 'EMP-TEST'`);
        const agg = await client.query<{ sector_code: string }>(
          `SELECT sector_code FROM vw_sector_monthly_costs WHERE year = 2099 AND month = 12`
        );
        const sectors = await client.query<{ code: string }>(`SELECT code FROM sectors`);
        return { ind: ind.rows, emps: emps.rows, agg: agg.rows, sectors: sectors.rows };
      }
    );

    expect(res.ind).toHaveLength(0);
    expect(res.emps).toHaveLength(0);
    expect(res.agg).toHaveLength(1);
    expect(res.agg[0]?.sector_code).toBe('USINA');
    expect(res.sectors).toHaveLength(1);
    expect(res.sectors[0]?.code).toBe('USINA');
  });

  it('RLS: admin (aal2) não acessa salários individuais nem custos agregados, mas acessa app_users', async () => {
    const res = await withRlsSession(
      pool,
      { userId: testIds.adminUserId, role: 'admin', aal: 'aal2' },
      async (client) => {
        const ind = await client.query(
          `SELECT id FROM employee_monthly_summaries WHERE competency_version_id = $1`,
          [testIds.versionId]
        );
        const agg = await client.query(
          `SELECT sector_code FROM vw_sector_monthly_costs WHERE year = 2099 AND month = 12`
        );
        const users = await client.query(`SELECT id FROM app_users WHERE id = $1`, [
          testIds.adminUserId,
        ]);
        return { ind: ind.rows, agg: agg.rows, users: users.rows };
      }
    );

    expect(res.ind).toHaveLength(0);
    expect(res.agg).toHaveLength(0);
    expect(res.users).toHaveLength(1);
  });

  it('RLS: bloqueia acesso a dados salariais e agregados quando MFA está em aal1 (exige aal2)', async () => {
    const res = await withRlsSession(
      pool,
      { userId: testIds.gestoraUserId, role: 'gestora_rh', aal: 'aal1' },
      async (client) => {
        const ind = await client.query(
          `SELECT id FROM employee_monthly_summaries WHERE competency_version_id = $1`,
          [testIds.versionId]
        );
        const agg = await client.query(
          `SELECT sector_code FROM vw_sector_monthly_costs WHERE year = 2099 AND month = 12`
        );
        const emps = await client.query(`SELECT id FROM employees WHERE company_code = 'EMP-TEST'`);
        return { ind: ind.rows, agg: agg.rows, emps: emps.rows };
      }
    );

    expect(res.ind).toHaveLength(0);
    expect(res.agg).toHaveLength(0);
    expect(res.emps).toHaveLength(0);
  });
});
