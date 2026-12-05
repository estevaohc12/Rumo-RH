import { describe, it, expect } from 'vitest';
import path from 'node:path';
import fs from 'node:fs/promises';
import {
  Money,
  calculateIndividualCompanyCost,
  calculateHourlyCostMetrics,
  authorizeAction,
  authorizeSectorAggregatedAccess,
  PROVISIONAL_RUBRIC_CATALOG_V1,
  resolveRubricFromCatalog,
  sanitizeSpreadsheetCell,
  reconcileImportBatch,
  type AuthSessionContext,
} from '@rumo-rh/shared';
import { validateEnv } from '../apps/api/src/config/env.js';
import {
  buildImmutableAuditRecord,
  redactSensitiveMetadata,
} from '../apps/api/src/modules/audit/audit-service.js';
import { inspectUploadedFileBuffer } from '../apps/api/src/modules/imports/file-security.js';
import {
  buildSyntheticReportForCompetency,
  buildSyntheticAnnualReport,
  generateAllSyntheticDatasets,
} from '../db/synthetic-generator/generate.js';

describe('Etapa 2 — Cálculos Financeiros, Custo por Hora Estimado e Vale-Transporte', () => {
  it('evita erro clássico de ponto flutuante (0.1 + 0.2 === 0.30) e soma centavos com exatidão', () => {
    const sum = Money.sum(['0.10', '0.20', '1999.70']);
    expect(sum.toNumericString()).toBe('2000.00');
    expect(sum.toCents()).toBe(200000);
  });

  it('mantém Vale-Transporte vazio (null) sinalizado como pendente de confirmação contábil sem inventar valor', () => {
    const result = calculateIndividualCompanyCost({
      baseSalary: '4200.00',
      additions: '310.25',
      encargos: '1176.00',
      benefits: '820.00',
      transportVoucher: null,
      otherCosts: '0.00',
      employeeDiscountsInformative: '615.80',
    });

    expect(result.totalCompanyCost).toBe('6506.25');
    expect(result.hasPendingAccountingItems).toBe(true);
    expect(result.pendingNotes[0]).toContain('Vale-Transporte vazio/sinalizado');
  });

  it('calcula hora normal, custo por hora estimado e horas extras 50%/100% com divisor 220h e rótulo "estimado"', () => {
    const metrics = calculateHourlyCostMetrics({
      baseSalary: '4400.00', // 4400 / 220 = R$ 20,00/h normal
      totalCompanyCost: '6600.00', // 6600 / 220 = R$ 30,00/h custo
      weeklyHours: 44,
      monthlyDivisorHours: 220,
      overtime50Amount: '300.00', // 300 / (20 * 1.5 = 30) = 10.00 horas
      overtime100Amount: '400.00', // 400 / (20 * 2.0 = 40) = 10.00 horas
      isPartialMonth: false,
    });

    expect(metrics.hourlyRateEstimated).toBe('20.00');
    expect(metrics.costPerHourEstimated).toBe('30.00');
    expect(metrics.overtime50HoursEstimated).toBe('10.00');
    expect(metrics.overtime100HoursEstimated).toBe('10.00');
    expect(metrics.estimationLabel).toBe('estimado');
    expect(metrics.partialMonthWarning).toBeUndefined();
  });

  it('sinaliza explicitamente mês parcial no cálculo de custo por hora estimado', () => {
    const metrics = calculateHourlyCostMetrics({
      baseSalary: '2200.00',
      totalCompanyCost: '3300.00',
      isPartialMonth: true,
      partialMonthReason: 'Férias parciais no mês (15 dias)',
    });

    expect(metrics.isPartialMonth).toBe(true);
    expect(metrics.estimationLabel).toBe('estimado (mês parcial)');
    expect(metrics.partialMonthWarning).toContain('Mês parcial sinalizado');
    expect(metrics.partialMonthWarning).toContain('Férias parciais');
  });
});

describe('Etapa 2 — Catálogo Versionado de Rubricas (Seções 2, 6 e 7)', () => {
  it('contém todas as 30 rubricas da Seção 6 com entersCost exato e todas pendentes de confirmação contábil', () => {
    expect(PROVISIONAL_RUBRIC_CATALOG_V1.rubrics).toHaveLength(30);

    // Entram no custo por padrão: Salário (8781,8870,8783), HE (150,250), VA (306)
    for (const code of ['8781', '8870', '8783', '150', '250', '306']) {
      const res = resolveRubricFromCatalog(code);
      expect(res.found).toBe(true);
      expect(res.rubric?.entersCost).toBe(true);
      expect(res.rubric?.accountingRuleStatus).toBe('pending_accounting_confirmation');
    }

    // Rubrica 232 (Desconto VT) e 937 (Desconto Adiant. Férias): desconto e entersCost=false
    for (const code of ['232', '937', '981', '998', '812', '821']) {
      const res = resolveRubricFromCatalog(code);
      expect(res.found).toBe(true);
      expect(res.rubric?.nature).toBe('desconto');
      expect(res.rubric?.entersCost).toBe(false);
    }

    // Adiantamento 980, Férias (805..8800), Adicionais (25,854,297) e Informativas (996,813,308): entersCost=false
    for (const code of ['980', '805', '806', '808', '809', '931', '932', '8112', '8190', '8198', '8417', '8800', '25', '854', '297', '996', '813', '308']) {
      const res = resolveRubricFromCatalog(code);
      expect(res.found).toBe(true);
      expect(res.rubric?.entersCost).toBe(false);
      expect(res.rubric?.accountingRuleStatus).toBe('pending_accounting_confirmation');
    }

    expect(PROVISIONAL_RUBRIC_CATALOG_V1.version).toBe(1);
  });

  it('sinaliza rubrica desconhecida para revisão manual sem inventar regra', () => {
    const unknown = resolveRubricFromCatalog('7777');
    expect(unknown.found).toBe(false);
    expect(unknown.requiresManualReview).toBe(true);
    expect(unknown.warningMessage).toContain('RUBRICA_DESCONHECIDA');
  });
});

describe('Etapa 2 — Controle de Acesso (RBAC: admin, diretora, gestora_rh, consulta_restrita) e MFA', () => {
  const diretoraMfaOk: AuthSessionContext = {
    userId: '10000000-0000-0000-0000-000000000001',
    email: 'diretora@concreteira.com.br',
    role: 'diretora',
    isActive: true,
    aal: 'aal2',
  };

  const diretoraWithoutMfa: AuthSessionContext = {
    ...diretoraMfaOk,
    aal: 'aal1',
  };

  const gestoraMfaOk: AuthSessionContext = {
    userId: '10000000-0000-0000-0000-000000000002',
    email: 'gestora@concreteira.com.br',
    role: 'gestora_rh',
    isActive: true,
    aal: 'aal2',
  };

  const consultaRestritaUsina: AuthSessionContext = {
    userId: '10000000-0000-0000-0000-000000000003',
    email: 'encarregado.usina@concreteira.com.br',
    role: 'consulta_restrita',
    sectorId: 'sector-usina-uuid',
    isActive: true,
    aal: 'aal2',
  };

  const adminMfaOk: AuthSessionContext = {
    userId: '10000000-0000-0000-0000-000000000004',
    email: 'admin@concreteira.com.br',
    role: 'admin',
    isActive: true,
    aal: 'aal2',
  };

  it('permite à diretora com MFA (aal2) ler custos individuais, por setor e gerais, mas bloqueia sem MFA', () => {
    expect(authorizeAction(diretoraMfaOk, 'costs:view_individual_salary').allowed).toBe(true);
    expect(authorizeAction(diretoraMfaOk, 'costs:view_all_sectors').allowed).toBe(true);
    expect(authorizeAction(diretoraMfaOk, 'costs:view_aggregated_dashboard').allowed).toBe(true);
    expect(authorizeAction(diretoraMfaOk, 'imports:confirm').allowed).toBe(false);

    const noMfaCheck = authorizeAction(diretoraWithoutMfa, 'costs:view_individual_salary', true);
    expect(noMfaCheck.allowed).toBe(false);
    expect(noMfaCheck.reason).toContain('MFA_OBRIGATORIO_NAO_VERIFICADO');
  });

  it('permite à gestora_rh operação completa com MFA (aal2)', () => {
    expect(authorizeAction(gestoraMfaOk, 'costs:view_individual_salary').allowed).toBe(true);
    expect(authorizeAction(gestoraMfaOk, 'imports:confirm').allowed).toBe(true);
    expect(authorizeAction(gestoraMfaOk, 'rubrics:manage').allowed).toBe(true);
    expect(authorizeAction(gestoraMfaOk, 'competency:retify_version').allowed).toBe(true);
  });

  it('restringe consulta_restrita apenas a agregados do próprio setor e bloqueia salários individuais', () => {
    expect(authorizeAction(consultaRestritaUsina, 'costs:view_individual_salary').allowed).toBe(false);
    expect(authorizeSectorAggregatedAccess(consultaRestritaUsina, 'sector-usina-uuid').allowed).toBe(true);

    const otherSectorCheck = authorizeSectorAggregatedAccess(
      consultaRestritaUsina,
      'sector-obras-uuid'
    );
    expect(otherSectorCheck.allowed).toBe(false);
    expect(otherSectorCheck.reason).toContain('ACESSO_SETOR_NEGADO');
  });

  it('impede que admin acesse salários individuais ou dados de folha', () => {
    expect(authorizeAction(adminMfaOk, 'users:manage').allowed).toBe(true);
    expect(authorizeAction(adminMfaOk, 'audit:view_logs').allowed).toBe(true);
    expect(authorizeAction(adminMfaOk, 'costs:view_individual_salary').allowed).toBe(false);
    expect(authorizeAction(adminMfaOk, 'costs:view_aggregated_dashboard').allowed).toBe(false);
  });
});

describe('Etapa 2 — Minimização LGPD no Schema SQL (Chave Natural empresa_codigo + codigo_funcionario)', () => {
  it('garante que a tabela employees não possui colunas de CPF, PIS, CTPS ou série e usa chave natural composta', async () => {
    const schemaSql = await fs.readFile(
      path.resolve(process.cwd(), 'db/migrations/0001_initial_schema.sql'),
      'utf-8'
    );

    const employeesTableMatch = schemaSql.match(
      /CREATE TABLE IF NOT EXISTS employees\s*\(([\s\S]*?)\);/i
    );
    expect(employeesTableMatch).not.toBeNull();
    const employeesBlock = employeesTableMatch![1]!;

    expect(employeesBlock).toContain('company_code VARCHAR(20)');
    expect(employeesBlock).toContain('employee_code VARCHAR(40)');
    expect(employeesBlock).toContain('UNIQUE (company_code, employee_code)');
    expect(employeesBlock.toLowerCase()).not.toMatch(/\b(cpf|pis|ctps|serie)\b/);
  });
});

describe('Etapa 2 — Reconciliação de Importação, Segurança e Gerador Sintético Mensal/Anual', () => {
  it('aprova reconciliação de lote sintético íntegro e bloqueia divergência de R$ 0,01 ou duplicidade', () => {
    const report = buildSyntheticReportForCompetency(2026, 10);
    const ok = reconcileImportBatch(report.rows, report.declaredGrandTotal);
    expect(ok.canConfirm).toBe(true);
    expect(ok.batchDiff).toBe('0.00');

    const wrongTotal = Money.from(report.declaredGrandTotal).plus('0.01').toNumericString();
    const failDiff = reconcileImportBatch(report.rows, wrongTotal);
    expect(failDiff.canConfirm).toBe(false);
    expect(failDiff.status).toBe('reconciliation_failed');

    const duplicated = [...report.rows, { ...report.rows[0]!, sourceLineNumber: 99 }];
    const failDup = reconcileImportBatch(duplicated, report.declaredGrandTotal);
    expect(failDup.canConfirm).toBe(false);
    expect(failDup.duplicateEmployeeKeys).toContain('EMP-01:00101');
  });

  it('remove salários e CPFs de logs/auditoria, neutraliza Formula Injection e bloqueia .exe disfarçado', () => {
    const sanitized = redactSensitiveMetadata({
      competency: '10/2026',
      baseSalary: '4600.00',
      cpf: '123.456.789-00',
    });
    expect(sanitized['baseSalary']).toBe('[REDACTED_LGPD_PROTECTED]');
    expect(sanitized['cpf']).toBe('[REDACTED_LGPD_PROTECTED]');

    const auditRecord = buildImmutableAuditRecord(
      {
        actorUserId: '10000000-0000-0000-0000-000000000002',
        actorRole: 'gestora_rh',
        actorIp: '127.0.0.1',
        action: 'IMPORT_CONFIRM',
        targetEntity: 'import_batches',
        targetId: 'batch-001',
        metadata: { baseSalary: '4600.00' },
      },
      'segredo_hmac_super_forte_com_mais_de_32_caracteres'
    );
    expect(auditRecord.integrityHash).toHaveLength(64);
    expect(JSON.stringify(auditRecord.metadataRedacted)).not.toContain('4600.00');

    expect(sanitizeSpreadsheetCell('=CMD|\'/C calc\'!A0')).toBe("'=CMD|'/C calc'!A0");

    const fakePdf = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);
    expect(inspectUploadedFileBuffer(fakePdf, 'ficha.pdf').valid).toBe(false);

    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        CORS_ALLOWED_ORIGIN: 'https://rh.concreteira.com.br',
        DATABASE_URL: 'postgresql://user:pass@db.concreteira.com.br:5432/rumo_rh',
        ENFORCE_MFA_AAL2: 'false',
        DATA_INTEGRITY_HMAC_SECRET: 'segredo_producao_com_pelo_menos_32_caracteres_12345',
      })
    ).toThrow(/VIOLACAO_SEGURANCA_PRODUCAO/);
  });

  it('gera relatórios mensais (setores construtora/concreteira) e Ficha Financeira ANUAL com cenários especiais', async () => {
    const sepReport = buildSyntheticReportForCompetency(2026, 9);
    const octReport = buildSyntheticReportForCompetency(2026, 10);

    // Histórico temporal: 00104 mudou de OBRAS em 09/2026 para FROTA em 10/2026
    expect(sepReport.rows.find((r) => r.employeeCode === '00104')?.sectorCode).toBe('OBRAS');
    expect(octReport.rows.find((r) => r.employeeCode === '00104')?.sectorCode).toBe('FROTA');

    const annual = buildSyntheticAnnualReport(2026);
    const scenarios = annual.employees.map((e) => e.specialScenario);
    expect(scenarios).toContain('admissao_parcial');
    expect(scenarios).toContain('demissao_parcial');
    expect(scenarios).toContain('ferias');
    expect(scenarios).toContain('afastamento_doenca');
    expect(scenarios).toContain('rubrica_desconhecida');

    const outDir = path.resolve(process.cwd(), 'db/synthetic-generator/output');
    const summary = await generateAllSyntheticDatasets(outDir);

    expect(summary.periods).toHaveLength(3);
    const annualPdfPath = path.join(outDir, summary.annualReport.pdfFilename);
    const annualPdfBuffer = await fs.readFile(annualPdfPath);
    const inspection = inspectUploadedFileBuffer(annualPdfBuffer, summary.annualReport.pdfFilename);
    expect(inspection.valid).toBe(true);
    expect(inspection.detectedFormat).toBe('pdf');
  });
});
