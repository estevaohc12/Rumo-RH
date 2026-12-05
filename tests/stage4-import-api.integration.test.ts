import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import path from 'node:path';
import process from 'node:process';
import crypto from 'node:crypto';
import PDFDocument from 'pdfkit';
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

async function buildTestAnnualPdfBuffer(options: {
  year: number;
  employeeCode: string;
  janSalary: string;
  includeUnknown7777?: boolean;
}): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 24 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));

    doc.fontSize(12).text('CONCRETEIRA TESTE E2E');
    doc.fontSize(9).text(`FICHA FINANCEIRA ANUAL ${options.year} | Empresa: EMP-99 | Funcionário: ${options.employeeCode} - Colaborador E2E`);
    doc.fontSize(6.5).text('RUBR | DESCRICAO | JAN | FEV | MAR | ABR | MAI | JUN | JUL | AGO | SET | OUT | NOV | DEZ | 13º INT | TOTAL');

    const zeros = Array(11).fill('0,00').join(' | ');
    doc.text(`8781 | Salario Base | ${options.janSalary} | ${zeros} | 0,00 | ${options.janSalary}`);

    let totalProv = options.janSalary;
    if (options.includeUnknown7777) {
      doc.text(`7777 | Rubrica Nova | 100,00 | ${zeros} | 0,00 | 100,00`);
      const numVal = Number(options.janSalary.replace('.', '').replace(',', '.')) + 100;
      totalProv = numVal.toFixed(2).replace('.', ',');
    }

    doc.text(`RODAPÉ FICHA ANUAL — Total Proventos: R$ ${totalProv}   |   Total Descontos: R$ 0,00   |   Líquido: R$ ${totalProv}`);
    doc.end();
  });
}

function buildMultipartPayload(filename: string, buffer: Buffer, year: number) {
  const boundary = '----RumoRhTestBoundary12345';
  const head = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="year"\r\n\r\n${year}\r\n` +
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
      `Content-Type: application/pdf\r\n\r\n`
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    boundary,
    payload: Buffer.concat([head, buffer, tail]),
  };
}

describe('Etapa 4 — Testes HTTP Fastify (Segurança/RBAC/MFA) e Fluxo Real no Supabase Dev', () => {
  let pool: pg.Pool;
  let app: FastifyInstance;
  let gestoraUserId = '';
  const createdBatchIds: string[] = [];

  beforeAll(async () => {
    pool = createPgPool(DATABASE_URL);
    // Garante ambiente limpo caso execução anterior tenha sido interrompida
    await pool.query(
      `DELETE FROM cost_entries WHERE monthly_summary_id IN (
         SELECT ems.id FROM employee_monthly_summaries ems
         JOIN competency_versions cv ON cv.id = ems.competency_version_id
         JOIN competencies c ON c.id = cv.competency_id
         WHERE c.year = 2098
       )`
    );
    await pool.query(
      `DELETE FROM employee_monthly_summaries WHERE competency_version_id IN (
         SELECT cv.id FROM competency_versions cv
         JOIN competencies c ON c.id = cv.competency_id
         WHERE c.year = 2098
       )`
    );
    await pool.query(
      `DELETE FROM competency_versions WHERE competency_id IN (SELECT id FROM competencies WHERE year = 2098)`
    );
    await pool.query(
      `DELETE FROM import_batches WHERE competency_id IN (SELECT id FROM competencies WHERE year = 2098)`
    );
    await pool.query(`DELETE FROM competencies WHERE year = 2098`);
    await pool.query(`DELETE FROM employees WHERE company_code = 'EMP-99'`);
    await pool.query(`DELETE FROM rubric_catalog WHERE rubric_code = '7777'`);

    const userRes = await pool.query<{ id: string }>(
      `INSERT INTO app_users (email, full_name, role, is_active, mfa_enforced)
       VALUES ('gestora.e2e.runner@rumorh.local', 'Gestora Stage 4 E2E', 'gestora_rh', TRUE, TRUE)
       ON CONFLICT (email) DO UPDATE SET is_active = TRUE
       RETURNING id`
    );
    gestoraUserId = userRes.rows[0]!.id;

    app = await buildFastifyApp({
      pool,
      storage: new LocalPrivateStorageAdapter(path.resolve(process.cwd(), 'uploads-locais/test-stage4')),
      hmacSecret: 'segredo_hmac_teste_stage4_com_pelo_menos_32_chars',
      corsAllowedOrigin: 'http://localhost:5173',
      maxUploadBytes: 15 * 1024 * 1024,
      enforceMfaAal2: true,
      resolveSession: defaultHeaderSessionResolver,
    });
  });

  afterAll(async () => {
    if (pool) {
      // Limpeza rigorosa da massa de teste (competência ano 2098)
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          `DELETE FROM cost_entries WHERE monthly_summary_id IN (
             SELECT ems.id FROM employee_monthly_summaries ems
             JOIN competency_versions cv ON cv.id = ems.competency_version_id
             JOIN competencies c ON c.id = cv.competency_id
             WHERE c.year = 2098
           )`
        );
        await client.query(
          `DELETE FROM employee_monthly_summaries WHERE competency_version_id IN (
             SELECT cv.id FROM competency_versions cv
             JOIN competencies c ON c.id = cv.competency_id
             WHERE c.year = 2098
           )`
        );
        await client.query(
          `DELETE FROM competency_versions WHERE competency_id IN (SELECT id FROM competencies WHERE year = 2098)`
        );
        await client.query(`DELETE FROM staging_annual_footers WHERE import_batch_id = ANY($1::uuid[])`, [
          createdBatchIds,
        ]);
        await client.query(`DELETE FROM staging_rows WHERE import_batch_id = ANY($1::uuid[])`, [
          createdBatchIds,
        ]);
        await client.query(`DELETE FROM import_batches WHERE competency_id IN (SELECT id FROM competencies WHERE year = 2098)`);
        await client.query(`DELETE FROM source_files WHERE uploaded_by = $1`, [gestoraUserId]);
        await client.query(`DELETE FROM competencies WHERE year = 2098`);
        await client.query(`DELETE FROM employees WHERE company_code = 'EMP-99'`);
        await client.query(`DELETE FROM rubric_catalog WHERE rubric_code = '7777'`);
        await client.query('COMMIT');
      } finally {
        client.release();
      }
      await pool.end();
    }
    if (app) {
      await app.close();
    }
  });

  it('HTTP Segurança: bloqueia sem auth (401), aal1 (403), diretora/admin/consulta_restrita (403) e permite gestora_rh (aal2)', async () => {
    const noAuth = await app.inject({ method: 'GET', url: '/api/imports/batches' });
    expect(noAuth.statusCode).toBe(401);

    const aal1 = await app.inject({
      method: 'GET',
      url: '/api/imports/batches',
      headers: { 'x-auth-user-id': gestoraUserId, 'x-auth-role': 'gestora_rh', 'x-auth-aal': 'aal1' },
    });
    expect(aal1.statusCode).toBe(403);

    for (const role of ['diretora', 'admin', 'consulta_restrita']) {
      const res = await app.inject({
        method: 'GET',
        url: '/api/imports/batches',
        headers: { 'x-auth-user-id': gestoraUserId, 'x-auth-role': role, 'x-auth-aal': 'aal2' },
      });
      expect(res.statusCode).toBe(403);
    }

    const ok = await app.inject({
      method: 'GET',
      url: '/api/imports/batches',
      headers: { 'x-auth-user-id': gestoraUserId, 'x-auth-role': 'gestora_rh', 'x-auth-aal': 'aal2' },
    });
    expect(ok.statusCode).toBe(200);
  });

  it('Fluxo E2E Real: upload com rubrica 7777 bloqueia -> classifica -> confirma ACID -> bloqueia SHA-256 duplicado -> retifica gerando v2', async () => {
    const pdf1 = await buildTestAnnualPdfBuffer({
      year: 2098,
      employeeCode: 'E9901',
      janSalary: '2500,00',
      includeUnknown7777: true,
    });
    const mp1 = buildMultipartPayload('ficha_2098_v1.pdf', pdf1, 2098);

    const up1 = await app.inject({
      method: 'POST',
      url: '/api/imports/upload',
      headers: {
        'x-auth-user-id': gestoraUserId,
        'x-auth-role': 'gestora_rh',
        'x-auth-aal': 'aal2',
        'content-type': `multipart/form-data; boundary=${mp1.boundary}`,
      },
      payload: mp1.payload,
    });
    expect(up1.statusCode).toBe(201);
    const body1 = up1.json() as { batchId: string; status: string; reconciliation: { unknownRubricCodes: string[] } };
    createdBatchIds.push(body1.batchId);
    expect(body1.status).toBe('reconciliation_failed');
    expect(body1.reconciliation.unknownRubricCodes).toContain('7777');

    // Tentar confirmar lote bloqueado deve falhar
    const failConfirm = await app.inject({
      method: 'POST',
      url: `/api/imports/batches/${body1.batchId}/confirm`,
      headers: {
        'x-auth-user-id': gestoraUserId,
        'x-auth-role': 'gestora_rh',
        'x-auth-aal': 'aal2',
        'content-type': 'application/json',
      },
      payload: { justification: 'Teste' },
    });
    expect(failConfirm.statusCode).toBe(400);

    // Gestora classifica rubrica desconhecida 7777
    const classifyRes = await app.inject({
      method: 'POST',
      url: `/api/imports/batches/${body1.batchId}/classify-rubric`,
      headers: {
        'x-auth-user-id': gestoraUserId,
        'x-auth-role': 'gestora_rh',
        'x-auth-aal': 'aal2',
        'content-type': 'application/json',
      },
      payload: {
        rubricCode: '7777',
        description: 'Adicional E2E Classificado',
        nature: 'provento',
        costCategoryCode: 'ADICIONAIS',
        entersCost: true,
      },
    });
    expect(classifyRes.statusCode).toBe(200);
    expect(classifyRes.json().reconciliation.canConfirm).toBe(true);

    // Confirma em transação única ACID
    const confirm1 = await app.inject({
      method: 'POST',
      url: `/api/imports/batches/${body1.batchId}/confirm`,
      headers: {
        'x-auth-user-id': gestoraUserId,
        'x-auth-role': 'gestora_rh',
        'x-auth-aal': 'aal2',
        'content-type': 'application/json',
      },
      payload: { justification: 'Carga inicial 2098' },
    });
    expect(confirm1.statusCode).toBe(200);
    expect(confirm1.json().confirmed).toBe(true);

    // Reimportar arquivo idêntico (mesmo SHA-256) deve retornar 409 Conflict
    const dupUpload = await app.inject({
      method: 'POST',
      url: '/api/imports/upload',
      headers: {
        'x-auth-user-id': gestoraUserId,
        'x-auth-role': 'gestora_rh',
        'x-auth-aal': 'aal2',
        'content-type': `multipart/form-data; boundary=${mp1.boundary}`,
      },
      payload: mp1.payload,
    });
    expect(dupUpload.statusCode).toBe(409);

    // Upload de arquivo retificador (Jan alterado de 2500,00 para 2700,00) -> gera versão 2 preservando v1
    const pdf2 = await buildTestAnnualPdfBuffer({
      year: 2098,
      employeeCode: 'E9901',
      janSalary: '2700,00',
      includeUnknown7777: false,
    });
    const mp2 = buildMultipartPayload('ficha_2098_retificadora.pdf', pdf2, 2098);

    const up2 = await app.inject({
      method: 'POST',
      url: '/api/imports/upload',
      headers: {
        'x-auth-user-id': gestoraUserId,
        'x-auth-role': 'gestora_rh',
        'x-auth-aal': 'aal2',
        'content-type': `multipart/form-data; boundary=${mp2.boundary}`,
      },
      payload: mp2.payload,
    });
    expect(up2.statusCode).toBe(201);
    const body2 = up2.json() as { batchId: string; reconciliation: { employeeResults: Array<{ overallDiffStatus: string }> } };
    createdBatchIds.push(body2.batchId);
    expect(body2.reconciliation.employeeResults[0]?.overallDiffStatus).toBe('ALTERADO');

    const confirm2 = await app.inject({
      method: 'POST',
      url: `/api/imports/batches/${body2.batchId}/confirm`,
      headers: {
        'x-auth-user-id': gestoraUserId,
        'x-auth-role': 'gestora_rh',
        'x-auth-aal': 'aal2',
        'content-type': 'application/json',
      },
      payload: { justification: 'Retificação enviada pela contabilidade' },
    });
    expect(confirm2.statusCode).toBe(200);

    // Verifica no banco que existem v1 (is_current=false) e v2 (is_current=true) para 01/2098
    const versRes = await pool.query<{ version_number: number; is_current: boolean }>(
      `SELECT cv.version_number, cv.is_current
       FROM competency_versions cv
       JOIN competencies c ON c.id = cv.competency_id
       WHERE c.year = 2098 AND c.month = 1
       ORDER BY cv.version_number ASC`
    );
    expect(versRes.rows).toHaveLength(2);
    expect(versRes.rows[0]).toEqual({ version_number: 1, is_current: false });
    expect(versRes.rows[1]).toEqual({ version_number: 2, is_current: true });
  });
});
