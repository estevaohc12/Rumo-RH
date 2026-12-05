import crypto from 'node:crypto';
import type pg from 'pg';
import {
  Money,
  PROVISIONAL_RUBRIC_CATALOG_V1,
  calculateHourlyCostMetrics,
  reconcileAnnualBatch,
  type AnnualBatchReconciliationReport,
  type ExistingEmployeeRecord,
  type ExistingMonthlySnapshotMap,
  type ParsedAnnualEmployeeSheet,
  type RubricCatalogVersion,
  type RubricNature,
} from '@rumo-rh/shared';
import { withRlsSession, type DbSessionContext } from '../../infra/db/pool.js';
import type { FileStorageProvider } from '../../infra/storage/file-storage.js';
import { buildImmutableAuditRecord } from '../audit/audit-service.js';
import { inspectUploadedFileBuffer } from './file-security.js';
import { parseAnnualPdfBuffer } from './parsers/annual-pdf-parser.js';

export interface UploadAnnualPdfParams {
  pool: pg.Pool;
  storage: FileStorageProvider;
  hmacSecret: string;
  session: DbSessionContext;
  actorIp: string;
  year: number;
  originalFilename: string;
  fileBuffer: Buffer;
  maxUploadBytes: number;
}

export interface UploadAnnualPdfResult {
  batchId: string;
  sourceFileId: string;
  sha256Hash: string;
  status: 'ready_for_review' | 'reconciliation_failed';
  reconciliation: AnnualBatchReconciliationReport;
}

async function loadCatalogFromDb(client: pg.PoolClient): Promise<RubricCatalogVersion> {
  const res = await client.query<{
    version: number;
    rubric_code: string;
    description: string;
    nature: RubricNature;
    category_code: string;
    enters_cost: boolean;
    accounting_rule_status: 'confirmed' | 'pending_accounting_confirmation';
    accounting_rule_notes: string | null;
  }>(
    `SELECT rc.version, rc.rubric_code, rc.description, rc.nature, cc.code AS category_code,
            rc.enters_cost, rc.accounting_rule_status, rc.accounting_rule_notes
     FROM rubric_catalog rc
     JOIN cost_categories cc ON cc.id = rc.cost_category_id
     WHERE rc.is_active = TRUE
     ORDER BY rc.version DESC, rc.rubric_code ASC`
  );

  if (res.rows.length === 0) {
    return PROVISIONAL_RUBRIC_CATALOG_V1;
  }

  return {
    version: res.rows[0]!.version,
    effectiveFrom: '2026-01',
    status: 'pending_accounting_confirmation',
    rubrics: res.rows.map((r) => ({
      code: r.rubric_code,
      description: r.description,
      nature: r.nature,
      costCategoryCode: r.category_code as RubricCatalogVersion['rubrics'][number]['costCategoryCode'],
      entersCost: r.enters_cost,
      version: r.version,
      accountingRuleStatus: r.accounting_rule_status,
      accountingRuleNotes: r.accounting_rule_notes ?? '',
    })),
  };
}

async function loadExistingEmployees(client: pg.PoolClient): Promise<ExistingEmployeeRecord[]> {
  const res = await client.query<{
    id: string;
    company_code: string;
    employee_code: string;
    full_name: string;
    status: ExistingEmployeeRecord['status'];
  }>(
    `SELECT id, company_code, employee_code, full_name, status
     FROM employees
     WHERE deleted_at IS NULL`
  );

  return res.rows.map((r) => ({
    id: r.id,
    companyCode: r.company_code,
    employeeCode: r.employee_code,
    fullName: r.full_name,
    status: r.status,
  }));
}

async function loadExistingAnnualSnapshots(
  client: pg.PoolClient,
  year: number
): Promise<ExistingMonthlySnapshotMap> {
  const res = await client.query<{
    company_code: string;
    employee_code: string;
    month: number;
    base_salary: string;
    total_additions: string;
    total_discounts: string;
  }>(
    `SELECT e.company_code, e.employee_code, c.month,
            ems.base_salary::text, ems.total_additions::text, ems.total_discounts::text
     FROM employee_monthly_summaries ems
     JOIN employees e ON e.id = ems.employee_id
     JOIN competency_versions cv ON cv.id = ems.competency_version_id AND cv.is_current = TRUE
     JOIN competencies c ON c.id = cv.competency_id
     WHERE c.year = $1`,
    [year]
  );

  const map: ExistingMonthlySnapshotMap = new Map();
  for (const r of res.rows) {
    const key = `${r.company_code.toUpperCase()}:${r.employee_code.toUpperCase()}:${year}-${String(r.month).padStart(2, '0')}`;
    const prov = Money.sum([r.base_salary, r.total_additions]);
    const desc = Money.from(r.total_discounts);
    const liq = prov.minus(desc);
    map.set(key, {
      proventos: prov.toNumericString(),
      descontos: desc.toNumericString(),
      liquido: liq.toNumericString(),
    });
  }
  return map;
}

export async function processAnnualPdfUpload(
  params: UploadAnnualPdfParams
): Promise<UploadAnnualPdfResult> {
  const inspection = inspectUploadedFileBuffer(
    params.fileBuffer,
    params.originalFilename,
    params.maxUploadBytes
  );
  if (!inspection.valid || inspection.detectedFormat !== 'pdf') {
    throw new Error(
      inspection.errorReason ?? 'FORMATO_INVALIDO: Esperado um arquivo PDF válido.'
    );
  }

  // Parsing 100% determinístico por coordenadas (X, Y), descartando CPF/PIS/CTPS/Série
  const sheets = await parseAnnualPdfBuffer(params.fileBuffer);
  if (sheets.length === 0) {
    throw new Error(
      'PDF_SEM_FICHAS_RECONHECIDAS: Nenhuma ficha financeira anual pôde ser extraída do PDF.'
    );
  }

  const storagePath = await params.storage.savePrivateFile(
    inspection.sha256Hash,
    'pdf',
    params.fileBuffer
  );

  return withRlsSession(params.pool, params.session, async (client) => {
    // Idempotência: bloqueia reimportação de arquivo idêntico já confirmado
    const dupCheck = await client.query<{ id: string; status: string }>(
      `SELECT ib.id, ib.status
       FROM import_batches ib
       JOIN source_files sf ON sf.id = ib.source_file_id
       WHERE sf.sha256_hash = $1 AND ib.status = 'confirmed'`,
      [inspection.sha256Hash]
    );
    if (dupCheck.rows.length > 0) {
      throw new Error(
        `ARQUIVO_JA_IMPORTADO: O arquivo com hash SHA-256 ${inspection.sha256Hash.slice(0, 12)}... já foi importado e confirmado anteriormente (lote ${dupCheck.rows[0]!.id}).`
      );
    }

    const catalog = await loadCatalogFromDb(client);
    const existingEmployees = await loadExistingEmployees(client);
    const existingSnapshots = await loadExistingAnnualSnapshots(client, params.year);

    const reconciliation = reconcileAnnualBatch(
      params.year,
      sheets,
      catalog,
      existingEmployees,
      existingSnapshots
    );

    // Garante competência âncora 12/year para vincular o lote anual
    const compRes = await client.query<{ id: string }>(
      `INSERT INTO competencies (year, month, status)
       VALUES ($1, 12, 'in_review')
       ON CONFLICT (year, month) DO UPDATE SET updated_at = NOW()
       RETURNING id`,
      [params.year]
    );
    const competencyId = compRes.rows[0]!.id;

    // Reutiliza source_file se já foi enviado em tentativa anterior rejeitada, senão insere
    const existingFileRes = await client.query<{ id: string }>(
      `SELECT id FROM source_files WHERE sha256_hash = $1`,
      [inspection.sha256Hash]
    );
    let sourceFileId: string;
    if (existingFileRes.rows.length > 0) {
      sourceFileId = existingFileRes.rows[0]!.id;
    } else {
      const sfRes = await client.query<{ id: string }>(
        `INSERT INTO source_files (original_filename, storage_provider, storage_path, mime_type, file_size_bytes, sha256_hash, uploaded_by)
         VALUES ($1, 'local_encrypted', $2, 'application/pdf', $3, $4, $5)
         RETURNING id`,
        [
          params.originalFilename.slice(0, 255),
          storagePath,
          inspection.fileSizeBytes,
          inspection.sha256Hash,
          params.session.userId,
        ]
      );
      sourceFileId = sfRes.rows[0]!.id;
    }

    const totalRowsCount = sheets.reduce((acc, s) => acc + s.rubricLines.length, 0);
    const batchRes = await client.query<{ id: string }>(
      `INSERT INTO import_batches (
         competency_id, sheet_type, source_file_id, layout_profile_code, status,
         declared_total_amount, calculated_total_amount,
         rows_total_count, rows_review_count, rows_error_count,
         reconciliation_report_json, missing_active_employees_json, summary_json, imported_by
       )
       VALUES ($1, 'ficha_financeira_anual', $2, 'FICHA_ANUAL_PDF_XY_V1', $3, 0.00, 0.00, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb, $10)
       RETURNING id`,
      [
        competencyId,
        sourceFileId,
        reconciliation.status,
        totalRowsCount,
        reconciliation.reviewWarningsCount,
        reconciliation.blockingErrorsCount + reconciliation.unknownRubricCodes.length,
        JSON.stringify(reconciliation),
        JSON.stringify(reconciliation.missingActiveEmployees),
        JSON.stringify({
          year: params.year,
          employeesCount: reconciliation.employeesCount,
          unknownRubricCodes: reconciliation.unknownRubricCodes,
        }),
        params.session.userId,
      ]
    );
    const batchId = batchRes.rows[0]!.id;

    let globalLineSeq = 0;
    for (const empRes of reconciliation.employeeResults) {
      const rawSheet = sheets.find(
        (s) =>
          s.companyCode.toUpperCase() === empRes.companyCode &&
          s.employeeCode.toUpperCase() === empRes.employeeCode
      )!;

      await client.query(
        `INSERT INTO staging_annual_footers (
           import_batch_id, source_page, company_code, employee_code, employee_name,
           admission_date, termination_date,
           declared_proventos_months_json, declared_descontos_months_json, declared_liquido_months_json,
           declared_proventos_total, declared_descontos_total, declared_liquido_total,
           diff_status, field_confidence_json
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10::jsonb, $11, $12, $13, $14, $15::jsonb)`,
        [
          batchId,
          empRes.sourcePage,
          empRes.companyCode,
          empRes.employeeCode,
          empRes.fullName,
          empRes.admissionDate,
          empRes.terminationDate,
          JSON.stringify(rawSheet.footer.proventosMonths),
          JSON.stringify(rawSheet.footer.descontosMonths),
          JSON.stringify(rawSheet.footer.liquidoMonths),
          rawSheet.footer.declaredProventosTotal,
          rawSheet.footer.declaredDescontosTotal,
          rawSheet.footer.declaredLiquidoTotal,
          empRes.overallDiffStatus,
          JSON.stringify(empRes.fieldConfidence),
        ]
      );

      for (const rubRow of empRes.rubricResults) {
        globalLineSeq += 1;
        const stagingConfidence =
          rubRow.confidence === 'precisa_revisao' ? 'needs_review' : 'verified';

        await client.query(
          `INSERT INTO staging_rows (
             import_batch_id, source_page, source_line_number, raw_data_json,
             parsed_company_code, parsed_employee_code, parsed_name,
             rubric_code, rubric_description, rubric_nature, months_json, annual_total,
             declared_individual_total, calculated_individual_total,
             diff_status, field_confidence_json, confidence_status, validation_messages,
             is_partial_month, partial_month_reason
           )
           VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, $14, $15, $16::jsonb, $17, $18::jsonb, $19, $20)`,
          [
            batchId,
            rubRow.sourcePage,
            globalLineSeq,
            JSON.stringify({ rubricCode: rubRow.rubricCode, page: rubRow.sourcePage }),
            empRes.companyCode,
            empRes.employeeCode,
            empRes.fullName,
            rubRow.rubricCode,
            rubRow.rubricDescription,
            rubRow.resolvedNature === 'desconhecida' ? null : rubRow.resolvedNature,
            JSON.stringify(rubRow.months),
            rubRow.calculatedLineTotal,
            rubRow.declaredLineTotal,
            rubRow.calculatedLineTotal,
            empRes.overallDiffStatus,
            JSON.stringify({
              ...empRes.fieldConfidence,
              lineConfidence: rubRow.confidence,
            }),
            stagingConfidence,
            JSON.stringify(rubRow.messages),
            empRes.partialMonths.length > 0,
            empRes.partialMonths.map((p) => `${p.monthLabel}: ${p.reason}`).join('; ') || null,
          ]
        );
      }
    }

    const auditRec = buildImmutableAuditRecord(
      {
        actorUserId: params.session.userId,
        actorRole: params.session.role,
        actorIp: params.actorIp,
        action: 'IMPORT_UPLOAD',
        targetEntity: 'import_batches',
        targetId: batchId,
        metadata: {
          year: params.year,
          employeesCount: reconciliation.employeesCount,
          sha256Hash: inspection.sha256Hash,
          status: reconciliation.status,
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
      batchId,
      sourceFileId,
      sha256Hash: inspection.sha256Hash,
      status: reconciliation.status,
      reconciliation,
    };
  });
}

export async function classifyUnknownRubricInBatch(params: {
  pool: pg.Pool;
  hmacSecret: string;
  session: DbSessionContext;
  actorIp: string;
  batchId: string;
  rubricCode: string;
  description: string;
  nature: RubricNature;
  costCategoryCode: string;
  entersCost: boolean;
}): Promise<AnnualBatchReconciliationReport> {
  return withRlsSession(params.pool, params.session, async (client) => {
    const catRes = await client.query<{ id: string }>(
      `SELECT id FROM cost_categories WHERE code = $1`,
      [params.costCategoryCode]
    );
    if (catRes.rows.length === 0) {
      throw new Error(`CATEGORIA_NAO_ENCONTRADA: ${params.costCategoryCode}`);
    }

    await client.query(
      `INSERT INTO rubric_catalog (version, rubric_code, description, nature, cost_category_id, enters_cost, accounting_rule_status, accounting_rule_notes, created_by)
       VALUES (1, $1, $2, $3, $4, $5, 'pending_accounting_confirmation', 'Classificada manualmente na prévia (a confirmar com a contabilidade)', $6)
       ON CONFLICT (rubric_code, version) DO UPDATE SET
         description = EXCLUDED.description,
         nature = EXCLUDED.nature,
         cost_category_id = EXCLUDED.cost_category_id,
         enters_cost = EXCLUDED.enters_cost`,
      [
        params.rubricCode.trim(),
        params.description.trim(),
        params.nature,
        catRes.rows[0]!.id,
        params.entersCost,
        params.session.userId,
      ]
    );

    const batchRes = await client.query<{ summary_json: { year: number } }>(
      `SELECT summary_json FROM import_batches WHERE id = $1`,
      [params.batchId]
    );
    if (batchRes.rows.length === 0) {
      throw new Error('LOTE_NAO_ENCONTRADO');
    }
    const year = batchRes.rows[0]!.summary_json.year;

    const footersRes = await client.query<{
      source_page: number;
      company_code: string;
      employee_code: string;
      employee_name: string;
      admission_date: Date | null;
      termination_date: Date | null;
      declared_proventos_months_json: ParsedAnnualEmployeeSheet['footer']['proventosMonths'];
      declared_descontos_months_json: ParsedAnnualEmployeeSheet['footer']['descontosMonths'];
      declared_liquido_months_json: ParsedAnnualEmployeeSheet['footer']['liquidoMonths'];
      declared_proventos_total: string;
      declared_descontos_total: string;
      declared_liquido_total: string;
    }>(
      `SELECT * FROM staging_annual_footers WHERE import_batch_id = $1 ORDER BY source_page ASC`,
      [params.batchId]
    );

    const rowsRes = await client.query<{
      source_page: number;
      source_line_number: number;
      parsed_company_code: string;
      parsed_employee_code: string;
      rubric_code: string;
      rubric_description: string;
      months_json: ParsedAnnualEmployeeSheet['rubricLines'][number]['months'];
      declared_individual_total: string;
    }>(
      `SELECT source_page, source_line_number, parsed_company_code, parsed_employee_code,
              rubric_code, rubric_description, months_json, declared_individual_total::text
       FROM staging_rows WHERE import_batch_id = $1 ORDER BY source_line_number ASC`,
      [params.batchId]
    );

    const sheets: ParsedAnnualEmployeeSheet[] = footersRes.rows.map((f) => ({
      sourcePage: f.source_page,
      companyCode: f.company_code,
      employeeCode: f.employee_code,
      fullName: f.employee_name,
      admissionDate: f.admission_date ? f.admission_date.toISOString().slice(0, 10) : null,
      terminationDate: f.termination_date ? f.termination_date.toISOString().slice(0, 10) : null,
      rubricLines: rowsRes.rows
        .filter(
          (r) =>
            r.parsed_company_code === f.company_code &&
            r.parsed_employee_code === f.employee_code
        )
        .map((r) => ({
          sourcePage: r.source_page,
          sourceLineNumber: r.source_line_number,
          rubricCode: r.rubric_code,
          rubricDescription: r.rubric_description,
          months: r.months_json,
          declaredLineTotal: r.declared_individual_total,
        })),
      footer: {
        proventosMonths: f.declared_proventos_months_json,
        descontosMonths: f.declared_descontos_months_json,
        liquidoMonths: f.declared_liquido_months_json,
        declaredProventosTotal: String(f.declared_proventos_total),
        declaredDescontosTotal: String(f.declared_descontos_total),
        declaredLiquidoTotal: String(f.declared_liquido_total),
      },
    }));

    const catalog = await loadCatalogFromDb(client);
    const existingEmployees = await loadExistingEmployees(client);
    const existingSnapshots = await loadExistingAnnualSnapshots(client, year);
    const reconciliation = reconcileAnnualBatch(
      year,
      sheets,
      catalog,
      existingEmployees,
      existingSnapshots
    );

    await client.query(
      `UPDATE staging_rows
       SET rubric_nature = $2,
           confidence_status = 'verified',
           validation_messages = '["Classificada manualmente na prévia"]'::jsonb
       WHERE import_batch_id = $1 AND rubric_code = $3`,
      [params.batchId, params.nature, params.rubricCode.trim()]
    );

    await client.query(
      `UPDATE import_batches
       SET status = $2,
           rows_error_count = $3,
           reconciliation_report_json = $4::jsonb,
           updated_at = NOW()
       WHERE id = $1`,
      [
        params.batchId,
        reconciliation.status,
        reconciliation.blockingErrorsCount + reconciliation.unknownRubricCodes.length,
        JSON.stringify(reconciliation),
      ]
    );

    const auditRec = buildImmutableAuditRecord(
      {
        actorUserId: params.session.userId,
        actorRole: params.session.role,
        actorIp: params.actorIp,
        action: 'STAGING_MANUAL_EDIT',
        targetEntity: 'rubric_catalog',
        targetId: params.rubricCode.trim(),
        metadata: {
          batchId: params.batchId,
          rubricCode: params.rubricCode.trim(),
          nature: params.nature,
          entersCost: params.entersCost,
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

    return reconciliation;
  });
}

export async function confirmAnnualImportBatch(params: {
  pool: pg.Pool;
  hmacSecret: string;
  session: DbSessionContext;
  actorIp: string;
  batchId: string;
  justification: string;
  defaultSectorCode?: string;
}): Promise<{ confirmed: true; createdVersionsCount: number }> {
  return withRlsSession(params.pool, params.session, async (client) => {
    const batchRes = await client.query<{
      id: string;
      status: string;
      reconciliation_report_json: AnnualBatchReconciliationReport;
    }>(`SELECT id, status, reconciliation_report_json FROM import_batches WHERE id = $1 FOR UPDATE`, [
      params.batchId,
    ]);

    if (batchRes.rows.length === 0) {
      throw new Error('LOTE_NAO_ENCONTRADO');
    }

    const batch = batchRes.rows[0]!;
    if (batch.status === 'confirmed') {
      throw new Error('LOTE_JA_CONFIRMADO');
    }
    if (batch.status === 'rejected' || batch.status === 'cancelled') {
      throw new Error('LOTE_REJEITADO_OU_CANCELADO');
    }

    const report = batch.reconciliation_report_json;
    if (!report.canConfirm) {
      throw new Error(
        `RECONCILIACAO_PENDENTE: Existem ${report.blockingErrorsCount} erros bloqueantes ou ${report.unknownRubricCodes.length} rubricas desconhecidas.`
      );
    }

    const hasAnyAlterado = report.employeeResults.some((e) => e.overallDiffStatus === 'ALTERADO');
    if (hasAnyAlterado && params.justification.trim().length < 5) {
      throw new Error(
        'JUSTIFICATIVA_OBRIGATORIA: Retificações em competências já gravadas exigem justificativa explícita.'
      );
    }

    // Setor fallback opcional quando especificado explicitamente (senão NULL = "Sem Setor Definido")
    let explicitSectorId: string | null = null;
    if (params.defaultSectorCode) {
      const secRes = await client.query<{ id: string }>(
        `SELECT id FROM sectors WHERE code = $1 LIMIT 1`,
        [params.defaultSectorCode]
      );
      explicitSectorId = secRes.rows[0]?.id ?? null;
    }

    // Busca linhas em staging para rastreabilidade source_staging_row_id
    const stagingRowsRes = await client.query<{
      id: string;
      parsed_company_code: string;
      parsed_employee_code: string;
      rubric_code: string;
    }>(
      `SELECT id, parsed_company_code, parsed_employee_code, rubric_code
       FROM staging_rows WHERE import_batch_id = $1 ORDER BY source_line_number ASC`,
      [params.batchId]
    );

    const catRes = await client.query<{ id: string; code: string }>(
      `SELECT id, code FROM cost_categories`
    );
    const catByCode = new Map(catRes.rows.map((c) => [c.code, c.id]));

    // Descobre quais meses (1..12) têm movimento NOVO ou ALTERADO
    const monthsToPersist = new Set<number>();
    for (const emp of report.employeeResults) {
      for (const mDiff of emp.monthDiffStatuses) {
        if (mDiff.diffStatus === 'NOVO' || mDiff.diffStatus === 'ALTERADO') {
          monthsToPersist.add(mDiff.monthIndex + 1);
        }
      }
    }

    let createdVersionsCount = 0;

    for (const monthNum of Array.from(monthsToPersist).sort((a, b) => a - b)) {
      const compRes = await client.query<{ id: string }>(
        `INSERT INTO competencies (year, month, status)
         VALUES ($1, $2, 'confirmed')
         ON CONFLICT (year, month) DO UPDATE SET status = 'confirmed', updated_at = NOW()
         RETURNING id`,
        [report.year, monthNum]
      );
      const compId = compRes.rows[0]!.id;

      // Verifica versão atual anterior (se existir) para criar nova versão (v2, v3...) sem apagar v1
      const prevVerRes = await client.query<{ id: string; version_number: number }>(
        `SELECT id, version_number FROM competency_versions
         WHERE competency_id = $1 AND sheet_type = 'folha_mensal' AND is_current = TRUE`,
        [compId]
      );
      const prevVer = prevVerRes.rows[0];
      const nextVerNum = prevVer ? prevVer.version_number + 1 : 1;

      if (prevVer) {
        await client.query(
          `UPDATE competency_versions SET is_current = FALSE WHERE id = $1`,
          [prevVer.id]
        );
      }

      // Usa um UUID de import_batch único por versão mensal ou vincula ao lote quando for única;
      // como competency_versions.import_batch_id tem UNIQUE, inserimos um sub-registro ou removemos restrição se anual.
      // Na migration 0001, import_batch_id tem UNIQUE em competency_versions!
      // Para suportar 12 meses a partir de 1 lote anual, registramos um lote técnico filho ou gravamos no mês 12 se único.
      // Melhor: vamos verificar — se já existe versão ligada ao mesmo batchId, criamos lote técnico derivado?
      // Vamos checar: se apenas 1 mês mudou, usa params.batchId; se múltiplos meses, cria registro filho referenciando o mesmo source_file_id!
      let versionBatchId = params.batchId;
      if (createdVersionsCount > 0) {
        const cloneBatchRes = await client.query<{ id: string }>(
          `INSERT INTO import_batches (
             competency_id, sheet_type, source_file_id, layout_profile_code, status,
             imported_by, confirmed_by, confirmed_at
           )
           SELECT $1, 'folha_mensal', source_file_id, layout_profile_code, 'confirmed',
                  imported_by, $2, NOW()
           FROM import_batches WHERE id = $3
           RETURNING id`,
          [compId, params.session.userId, params.batchId]
        );
        versionBatchId = cloneBatchRes.rows[0]!.id;
      }

      const newVerRes = await client.query<{ id: string }>(
        `INSERT INTO competency_versions (
           competency_id, sheet_type, version_number, import_batch_id, is_current, change_justification, created_by
         )
         VALUES ($1, 'folha_mensal', $2, $3, TRUE, $4, $5)
         RETURNING id`,
        [
          compId,
          nextVerNum,
          versionBatchId,
          params.justification.trim() || 'Importação confirmada',
          params.session.userId,
        ]
      );
      const newVerId = newVerRes.rows[0]!.id;

      if (prevVer) {
        await client.query(
          `UPDATE competency_versions SET superseded_by_version_id = $1 WHERE id = $2`,
          [newVerId, prevVer.id]
        );
      }
      createdVersionsCount += 1;

      for (const emp of report.employeeResults) {
        const empDbRes = await client.query<{ id: string }>(
          `INSERT INTO employees (company_code, employee_code, full_name, admission_date, termination_date, status)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (company_code, employee_code) DO UPDATE SET
             full_name = EXCLUDED.full_name,
             updated_at = NOW()
           RETURNING id`,
          [
            emp.companyCode,
            emp.employeeCode,
            emp.fullName,
            emp.admissionDate,
            emp.terminationDate,
            emp.terminationDate ? 'desligado' : 'ativo',
          ]
        );
        const empId = empDbRes.rows[0]!.id;

        const mIdx = monthNum - 1;
        const firstStagingRow = stagingRowsRes.rows.find(
          (sr) =>
            sr.parsed_company_code === emp.companyCode &&
            sr.parsed_employee_code === emp.employeeCode
        );
        if (!firstStagingRow) continue;

        let baseSalary = Money.zero();
        let additions = Money.zero();
        let discounts = Money.zero();

        for (const rub of emp.rubricResults) {
          const val = Money.from(rub.months[mIdx] ?? '0.00');
          if (rub.entersCost && rub.rubricCode === '8781') {
            baseSalary = baseSalary.plus(val);
          } else if (rub.entersCost) {
            additions = additions.plus(val);
          } else if (rub.resolvedNature === 'desconto') {
            discounts = discounts.plus(val);
          }
        }

        const totalCompanyCost = baseSalary.plus(additions);
        const isPartial = emp.partialMonths.some((pm) => pm.monthIndex === mIdx);
        const partialReason = emp.partialMonths.find((pm) => pm.monthIndex === mIdx)?.reason ?? null;

        const hourly = calculateHourlyCostMetrics({
          baseSalary: baseSalary.toNumericString(),
          totalCompanyCost: totalCompanyCost.toNumericString(),
          isPartialMonth: isPartial,
          partialMonthReason: partialReason ?? undefined,
        });

        // Verifica se o funcionário já possui vínculo setorial vigente para (report.year, monthNum)
        const periodCode = report.year * 100 + monthNum;
        const assignRes = await client.query<{ sector_id: string; job_title: string }>(
          `SELECT sector_id, job_title
           FROM employee_assignments
           WHERE employee_id = $1
             AND (valid_from_year * 100 + valid_from_month) <= $2
             AND (valid_to_year IS NULL OR (valid_to_year * 100 + valid_to_month) >= $2)
           ORDER BY valid_from_year DESC, valid_from_month DESC
           LIMIT 1`,
          [empId, periodCode]
        );
        const resolvedSectorId = assignRes.rows[0]?.sector_id ?? explicitSectorId;
        const resolvedJobTitle = assignRes.rows[0]?.job_title ?? 'A Confirmar';

        const summaryRes = await client.query<{ id: string }>(
          `INSERT INTO employee_monthly_summaries (
             competency_version_id, employee_id, snapshot_sector_id, snapshot_job_title,
             is_partial_month, partial_month_reason,
             base_salary, total_additions, total_discounts, total_encargos, total_benefits,
             transport_voucher_amount, total_other_costs, total_company_cost,
             hourly_rate_estimated, cost_per_hour_estimated,
             has_pending_accounting_items, source_staging_row_id
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0.00, 0.00, NULL, 0.00, $10, $11, $12, TRUE, $13)
           RETURNING id`,
          [
            newVerId,
            empId,
            resolvedSectorId,
            resolvedJobTitle,
            isPartial,
            partialReason,
            baseSalary.toNumericString(),
            additions.toNumericString(),
            discounts.toNumericString(),
            totalCompanyCost.toNumericString(),
            hourly.hourlyRateEstimated,
            hourly.costPerHourEstimated,
            firstStagingRow.id,
          ]
        );
        const summaryId = summaryRes.rows[0]!.id;

        const fallbackCatId = catByCode.get('OUTROS_CUSTOS') ?? Array.from(catByCode.values())[0]!;
        for (const rub of emp.rubricResults) {
          const val = Money.from(rub.months[mIdx] ?? '0.00');
          if (val.isZero()) continue;
          const srMatch =
            stagingRowsRes.rows.find(
              (sr) =>
                sr.parsed_company_code === emp.companyCode &&
                sr.parsed_employee_code === emp.employeeCode &&
                sr.rubric_code === rub.rubricCode
            ) ?? firstStagingRow;

          const catCode =
            rub.rubricCode === '8781'
              ? 'SALARIO_BASE'
              : rub.rubricCode === '150' || rub.rubricCode === '250'
                ? 'HORAS_EXTRAS'
                : rub.resolvedNature === 'desconto'
                  ? 'DESCONTOS_FOLHA'
                  : 'INFORMATIVA_BASE';

          await client.query(
            `INSERT INTO cost_entries (
               monthly_summary_id, cost_category_id, rubric_code, rubric_description,
               amount, enters_cost, is_pending_confirmation, source_staging_row_id
             )
             VALUES ($1, $2, $3, $4, $5, $6, TRUE, $7)`,
            [
              summaryId,
              catByCode.get(catCode) ?? fallbackCatId,
              rub.rubricCode,
              rub.rubricDescription,
              val.toNumericString(),
              rub.entersCost,
              srMatch.id,
            ]
          );
        }
      }
    }

    await client.query(
      `UPDATE import_batches
       SET status = 'confirmed', confirmed_by = $2, confirmed_at = NOW(), updated_at = NOW()
       WHERE id = $1`,
      [params.batchId, params.session.userId]
    );

    const auditRec = buildImmutableAuditRecord(
      {
        actorUserId: params.session.userId,
        actorRole: params.session.role,
        actorIp: params.actorIp,
        action: hasAnyAlterado ? 'COMPETENCY_RETIFY_VERSION' : 'IMPORT_CONFIRM',
        targetEntity: 'import_batches',
        targetId: params.batchId,
        metadata: {
          year: report.year,
          createdVersionsCount,
          justification: params.justification,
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

    return { confirmed: true, createdVersionsCount };
  });
}

export async function rejectAnnualImportBatch(params: {
  pool: pg.Pool;
  hmacSecret: string;
  session: DbSessionContext;
  actorIp: string;
  batchId: string;
  reason: string;
}): Promise<{ rejected: true }> {
  return withRlsSession(params.pool, params.session, async (client) => {
    const res = await client.query(
      `UPDATE import_batches
       SET status = 'rejected', rejection_reason = $2, updated_at = NOW()
       WHERE id = $1 AND status IN ('ready_for_review', 'reconciliation_failed', 'parsed_staging')
       RETURNING id`,
      [params.batchId, params.reason.trim() || 'Rejeitado na conferência']
    );
    if (res.rows.length === 0) {
      throw new Error('LOTE_NAO_ENCONTRADO_OU_JA_FINALIZADO');
    }

    const auditRec = buildImmutableAuditRecord(
      {
        actorUserId: params.session.userId,
        actorRole: params.session.role,
        actorIp: params.actorIp,
        action: 'IMPORT_REJECT',
        targetEntity: 'import_batches',
        targetId: params.batchId,
        metadata: { reason: params.reason },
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

    return { rejected: true };
  });
}

export async function listImportBatches(pool: pg.Pool, session: DbSessionContext) {
  return withRlsSession(pool, session, async (client) => {
    const res = await client.query<{
      id: string;
      status: string;
      sheet_type: string;
      original_filename: string;
      sha256_hash: string;
      rows_total_count: number;
      rows_review_count: number;
      rows_error_count: number;
      summary_json: unknown;
      rejection_reason: string | null;
      created_at: Date;
      confirmed_at: Date | null;
    }>(
      `SELECT ib.id, ib.status, ib.sheet_type, sf.original_filename, sf.sha256_hash,
              ib.rows_total_count, ib.rows_review_count, ib.rows_error_count,
              ib.summary_json, ib.rejection_reason, ib.created_at, ib.confirmed_at
       FROM import_batches ib
       JOIN source_files sf ON sf.id = ib.source_file_id
       ORDER BY ib.created_at DESC
       LIMIT 50`
    );
    return res.rows;
  });
}

export async function getImportBatchDetail(
  pool: pg.Pool,
  session: DbSessionContext,
  batchId: string
) {
  return withRlsSession(pool, session, async (client) => {
    const res = await client.query<{
      id: string;
      status: string;
      original_filename: string;
      sha256_hash: string;
      reconciliation_report_json: AnnualBatchReconciliationReport;
      rejection_reason: string | null;
      created_at: Date;
    }>(
      `SELECT ib.id, ib.status, sf.original_filename, sf.sha256_hash,
              ib.reconciliation_report_json, ib.rejection_reason, ib.created_at
       FROM import_batches ib
       JOIN source_files sf ON sf.id = ib.source_file_id
       WHERE ib.id = $1`,
      [batchId]
    );
    if (res.rows.length === 0) {
      throw new Error('LOTE_NAO_ENCONTRADO');
    }
    return res.rows[0]!;
  });
}
