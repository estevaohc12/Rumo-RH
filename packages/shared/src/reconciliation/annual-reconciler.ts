import { Money, calculateHourlyCostMetrics } from '../money/index.js';
import {
  PROVISIONAL_RUBRIC_CATALOG_V1,
  resolveRubricFromCatalog,
  type RubricCatalogVersion,
  type RubricNature,
} from '../rubrics/index.js';

export type FieldConfidenceLevel = 'identificado' | 'precisa_revisao';
export type DiffStatus = 'NOVO' | 'IGUAL' | 'ALTERADO';

/** 13 colunas monetárias: Jan(0)..Dez(11) + 13º Integral(12) */
export type ThirteenMonthsArray = [
  string, string, string, string, string, string,
  string, string, string, string, string, string,
  string
];

export interface ParsedAnnualRubricLine {
  sourcePage: number;
  sourceLineNumber: number;
  rubricCode: string;
  rubricDescription: string;
  /** Natureza declarada ou inferida da seção do PDF, se disponível */
  declaredNature?: RubricNature;
  months: ThirteenMonthsArray;
  declaredLineTotal: string;
}

export interface ParsedAnnualFooter {
  proventosMonths: ThirteenMonthsArray;
  descontosMonths: ThirteenMonthsArray;
  liquidoMonths: ThirteenMonthsArray;
  declaredProventosTotal: string;
  declaredDescontosTotal: string;
  declaredLiquidoTotal: string;
}

export interface ParsedAnnualEmployeeSheet {
  sourcePage: number;
  companyCode: string;
  employeeCode: string;
  fullName: string;
  admissionDate?: string | null; // ISO YYYY-MM-DD
  terminationDate?: string | null; // ISO YYYY-MM-DD
  rubricLines: ParsedAnnualRubricLine[];
  footer: ParsedAnnualFooter;
}

export interface ExistingEmployeeRecord {
  id: string;
  companyCode: string;
  employeeCode: string;
  fullName: string;
  status: 'ativo' | 'afastado' | 'ferias' | 'desligado';
}

/** Mapa de totais já confirmados no banco: chave "EMP-01:00101:2026-08" -> totalProventos/totalDescontos */
export type ExistingMonthlySnapshotMap = Map<
  string,
  { proventos: string; descontos: string; liquido: string }
>;

export interface ReconciledAnnualRubricRow {
  sourcePage: number;
  sourceLineNumber: number;
  rubricCode: string;
  rubricDescription: string;
  resolvedNature: RubricNature | 'desconhecida';
  entersCost: boolean;
  isUnknownRubric: boolean;
  months: ThirteenMonthsArray;
  declaredLineTotal: string;
  calculatedLineTotal: string;
  horizontalDiff: string;
  confidence: FieldConfidenceLevel;
  messages: string[];
}

export interface ReconciledAnnualEmployeeResult {
  sourcePage: number;
  companyCode: string;
  employeeCode: string;
  naturalKey: string;
  fullName: string;
  admissionDate: string | null;
  terminationDate: string | null;
  fieldConfidence: {
    identity: FieldConfidenceLevel;
    fullName: FieldConfidenceLevel;
    rubrics: FieldConfidenceLevel;
    totals: FieldConfidenceLevel;
  };
  identityMessages: string[];
  partialMonths: Array<{ monthIndex: number; monthLabel: string; reason: string }>;
  monthDiffStatuses: Array<{
    monthIndex: number;
    monthLabel: string;
    diffStatus: DiffStatus;
    previousLiquido?: string;
    newLiquido: string;
  }>;
  overallDiffStatus: DiffStatus;
  rubricResults: ReconciledAnnualRubricRow[];
  unknownRubricCodes: string[];
  reconciliationErrors: string[];
  canConfirmEmployee: boolean;
  calculatedMonthlyCosts: Array<{
    monthIndex: number;
    monthLabel: string;
    salario: string;
    valeAlimentacao: string;
    horasExtras: string;
    totalCompanyCost: string;
    costPerHourEstimated: string | null;
    isPartialMonth: boolean;
  }>;
}

export interface AnnualBatchReconciliationReport {
  year: number;
  canConfirm: boolean;
  status: 'ready_for_review' | 'reconciliation_failed';
  employeesCount: number;
  unknownRubricCodes: string[];
  missingActiveEmployees: Array<{
    companyCode: string;
    employeeCode: string;
    fullName: string;
    warning: string;
  }>;
  blockingErrorsCount: number;
  reviewWarningsCount: number;
  employeeResults: ReconciledAnnualEmployeeResult[];
}

const MONTH_LABELS = [
  'Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun',
  'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez', '13º Int.',
];

function normalizeNameForHomonymCheck(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function reconcileAnnualBatch(
  year: number,
  sheets: ReadonlyArray<ParsedAnnualEmployeeSheet>,
  catalog: RubricCatalogVersion = PROVISIONAL_RUBRIC_CATALOG_V1,
  existingEmployees: ReadonlyArray<ExistingEmployeeRecord> = [],
  existingSnapshots: ExistingMonthlySnapshotMap = new Map()
): AnnualBatchReconciliationReport {
  const employeeResults: ReconciledAnnualEmployeeResult[] = [];
  const allUnknownRubrics = new Set<string>();
  const seenKeysInBatch = new Set<string>();

  let blockingErrorsCount = 0;
  let reviewWarningsCount = 0;

  for (const sheet of sheets) {
    const comp = sheet.companyCode.trim().toUpperCase();
    const empCode = sheet.employeeCode.trim().toUpperCase();
    const naturalKey = `${comp}:${empCode}`;
    const identityMessages: string[] = [];
    const reconciliationErrors: string[] = [];

    let identityConfidence: FieldConfidenceLevel = 'identificado';
    let fullNameConfidence: FieldConfidenceLevel = 'identificado';

    if (seenKeysInBatch.has(naturalKey)) {
      identityConfidence = 'precisa_revisao';
      reconciliationErrors.push(
        `ERRO BLOQUEANTE: Funcionário duplicado na ficha (${naturalKey}).`
      );
    }
    seenKeysInBatch.add(naturalKey);

    // Identificação estrita por empresa_codigo + codigo_funcionario (NUNCA por nome)
    const exactMatch = existingEmployees.find(
      (e) =>
        e.companyCode.trim().toUpperCase() === comp &&
        e.employeeCode.trim().toUpperCase() === empCode
    );

    if (exactMatch) {
      if (
        normalizeNameForHomonymCheck(exactMatch.fullName) !==
        normalizeNameForHomonymCheck(sheet.fullName)
      ) {
        fullNameConfidence = 'precisa_revisao';
        identityMessages.push(
          `Nome na ficha ("${sheet.fullName}") diverge do cadastro ("${exactMatch.fullName}") para a chave ${naturalKey}. Revisão humana necessária.`
        );
        reviewWarningsCount++;
      }
    } else {
      // Verifica se existe nome parecido no cadastro — JAMAIS unifica automaticamente
      const normalizedNew = normalizeNameForHomonymCheck(sheet.fullName);
      const possibleHomonym = existingEmployees.find(
        (e) => normalizeNameForHomonymCheck(e.fullName) === normalizedNew
      );
      if (possibleHomonym) {
        identityConfidence = 'precisa_revisao';
        identityMessages.push(
          `POSSÍVEL HOMÔNIMO / RECONTRATAÇÃO: Nome igual ao cadastro ${possibleHomonym.companyCode}:${possibleHomonym.employeeCode}, porém chave natural ${naturalKey} é nova. Decisão humana obrigatória.`
        );
        reviewWarningsCount++;
      } else {
        identityConfidence = 'precisa_revisao';
        identityMessages.push(
          `Novo funcionário detectado (${naturalKey}) — confirmar inclusão no cadastro.`
        );
        reviewWarningsCount++;
      }
    }

    // Reconciliação das linhas (R1 Horizontal + R4 Catálogo)
    const rubricResults: ReconciledAnnualRubricRow[] = [];
    const unknownCodesInEmp = new Set<string>();
    const proventosByMonth: Money[][] = Array.from({ length: 13 }, () => []);
    const descontosByMonth: Money[][] = Array.from({ length: 13 }, () => []);
    let rubricsConfidence: FieldConfidenceLevel = 'identificado';

    for (const line of sheet.rubricLines) {
      const lineMessages: string[] = [];
      const resolved = resolveRubricFromCatalog(line.rubricCode, catalog);

      let resolvedNature: RubricNature | 'desconhecida' = 'desconhecida';
      let entersCost = false;
      let isUnknown = false;

      if (!resolved.found || !resolved.rubric) {
        isUnknown = true;
        rubricsConfidence = 'precisa_revisao';
        unknownCodesInEmp.add(line.rubricCode);
        allUnknownRubrics.add(line.rubricCode);
        lineMessages.push(
          `RUBRICA DESCONHECIDA (${line.rubricCode}): Classificação obrigatória pela Gestora de RH antes de confirmar.`
        );
        reconciliationErrors.push(
          `Rubrica desconhecida ${line.rubricCode} na página ${line.sourcePage} (${naturalKey}).`
        );
      } else {
        resolvedNature = resolved.rubric.nature;
        entersCost = resolved.rubric.entersCost;
        if (resolved.requiresManualReview) {
          lineMessages.push('Regra contábil pendente de confirmação com a contabilidade.');
        }
      }

      // R1: Total da linha == soma(Jan..Dez + 13º Integral)
      const calcLineTotal = Money.sum(line.months);
      const declLineTotal = Money.from(line.declaredLineTotal);
      const horizDiff = calcLineTotal.minus(declLineTotal);

      let lineConfidence: FieldConfidenceLevel = isUnknown ? 'precisa_revisao' : 'identificado';
      if (!horizDiff.isZero()) {
        lineConfidence = 'precisa_revisao';
        rubricsConfidence = 'precisa_revisao';
        const msg = `R1 BLOQUEANTE (Linha ${line.rubricCode}): Soma dos meses (${calcLineTotal.formatBRL()}) != Total da linha (${declLineTotal.formatBRL()}). Diferença: ${horizDiff.formatBRL()}.`;
        lineMessages.push(msg);
        reconciliationErrors.push(msg);
      }

      if (resolvedNature === 'provento') {
        line.months.forEach((m, idx) => {
          proventosByMonth[idx]!.push(Money.from(m));
        });
      } else if (resolvedNature === 'desconto') {
        line.months.forEach((m, idx) => {
          descontosByMonth[idx]!.push(Money.from(m));
        });
      }

      rubricResults.push({
        sourcePage: line.sourcePage,
        sourceLineNumber: line.sourceLineNumber,
        rubricCode: line.rubricCode,
        rubricDescription: line.rubricDescription,
        resolvedNature,
        entersCost,
        isUnknownRubric: isUnknown,
        months: line.months,
        declaredLineTotal: declLineTotal.toNumericString(),
        calculatedLineTotal: calcLineTotal.toNumericString(),
        horizontalDiff: horizDiff.toNumericString(),
        confidence: lineConfidence,
        messages: lineMessages,
      });
    }

    // R2 (Vertical: Proventos - Descontos == Líquido por mês e no total)
    // R3 (Catálogo: Soma proventos/descontos das rubricas == Rodapé declarado)
    let totalsConfidence: FieldConfidenceLevel = 'identificado';

    const hasMonthlyFooter =
      sheet.footer.proventosMonths.some((v) => !Money.from(v).isZero()) ||
      sheet.footer.descontosMonths.some((v) => !Money.from(v).isZero()) ||
      sheet.footer.liquidoMonths.some((v) => !Money.from(v).isZero());

    if (hasMonthlyFooter) {
      for (let idx = 0; idx < 13; idx++) {
        const declProv = Money.from(sheet.footer.proventosMonths[idx]!);
        const declDesc = Money.from(sheet.footer.descontosMonths[idx]!);
        const declLiq = Money.from(sheet.footer.liquidoMonths[idx]!);

        const expectedLiq = declProv.minus(declDesc);
        if (!expectedLiq.equals(declLiq)) {
          totalsConfidence = 'precisa_revisao';
          reconciliationErrors.push(
            `R2 BLOQUEANTE (${MONTH_LABELS[idx]} - ${naturalKey}): Proventos (${declProv.formatBRL()}) - Descontos (${declDesc.formatBRL()}) != Líquido (${declLiq.formatBRL()}).`
          );
        }

        const calcProvCat = Money.sum(proventosByMonth[idx]!);
        const calcDescCat = Money.sum(descontosByMonth[idx]!);

        if (!calcProvCat.equals(declProv)) {
          totalsConfidence = 'precisa_revisao';
          reconciliationErrors.push(
            `R3 BLOQUEANTE (${MONTH_LABELS[idx]} - ${naturalKey}): Soma das rubricas 'provento' (${calcProvCat.formatBRL()}) != Total Proventos declarado (${declProv.formatBRL()}).`
          );
        }

        if (!calcDescCat.equals(declDesc)) {
          totalsConfidence = 'precisa_revisao';
          reconciliationErrors.push(
            `R3 BLOQUEANTE (${MONTH_LABELS[idx]} - ${naturalKey}): Soma das rubricas 'desconto' (${calcDescCat.formatBRL()}) != Total Descontos declarado (${declDesc.formatBRL()}).`
          );
        }
      }
    }

    // R2 e R3 no Total Anual do Rodapé (sempre obrigatório)
    const totalProvDecl = Money.from(sheet.footer.declaredProventosTotal);
    const totalDescDecl = Money.from(sheet.footer.declaredDescontosTotal);
    const totalLiqDecl = Money.from(sheet.footer.declaredLiquidoTotal);
    if (!totalProvDecl.minus(totalDescDecl).equals(totalLiqDecl)) {
      totalsConfidence = 'precisa_revisao';
      reconciliationErrors.push(
        `R2 BLOQUEANTE (Total Anual - ${naturalKey}): Total Proventos - Total Descontos != Líquido Anual.`
      );
    }

    const totalProvCatAnual = Money.sum(proventosByMonth.flat());
    const totalDescCatAnual = Money.sum(descontosByMonth.flat());
    if (!totalProvCatAnual.equals(totalProvDecl)) {
      totalsConfidence = 'precisa_revisao';
      reconciliationErrors.push(
        `R3 BLOQUEANTE (Total Anual - ${naturalKey}): Soma anual de 'provento' (${totalProvCatAnual.formatBRL()}) != Total Proventos declarado (${totalProvDecl.formatBRL()}).`
      );
    }
    if (!totalDescCatAnual.equals(totalDescDecl)) {
      totalsConfidence = 'precisa_revisao';
      reconciliationErrors.push(
        `R3 BLOQUEANTE (Total Anual - ${naturalKey}): Soma anual de 'desconto' (${totalDescCatAnual.formatBRL()}) != Total Descontos declarado (${totalDescDecl.formatBRL()}).`
      );
    }

    // Detecção de meses parciais por data de admissão/demissão no ano
    const partialMonths: Array<{ monthIndex: number; monthLabel: string; reason: string }> = [];
    if (sheet.admissionDate && sheet.admissionDate.startsWith(`${year}-`)) {
      const admMonth = Number(sheet.admissionDate.slice(5, 7));
      if (admMonth >= 1 && admMonth <= 12) {
        partialMonths.push({
          monthIndex: admMonth - 1,
          monthLabel: MONTH_LABELS[admMonth - 1]!,
          reason: `Admissão em ${sheet.admissionDate}`,
        });
      }
    }
    if (sheet.terminationDate && sheet.terminationDate.startsWith(`${year}-`)) {
      const termMonth = Number(sheet.terminationDate.slice(5, 7));
      if (termMonth >= 1 && termMonth <= 12) {
        partialMonths.push({
          monthIndex: termMonth - 1,
          monthLabel: MONTH_LABELS[termMonth - 1]!,
          reason: `Demissão em ${sheet.terminationDate}`,
        });
      }
    }

    // Comparação Acumulada (NOVO / IGUAL / ALTERADO) contra competências já gravadas
    const monthDiffStatuses: ReconciledAnnualEmployeeResult['monthDiffStatuses'] = [];
    let hasAlterado = false;
    let hasNovo = false;

    for (let idx = 0; idx < 12; idx++) {
      const compSuffix = `${year}-${String(idx + 1).padStart(2, '0')}`;
      const snapshotKey = `${naturalKey}:${compSuffix}`;
      const existingSnap = existingSnapshots.get(snapshotKey);

      const newProvMoney = Money.sum(proventosByMonth[idx]!);
      const newDescMoney = Money.sum(descontosByMonth[idx]!);
      const newProv = newProvMoney.toNumericString();
      const newDesc = newDescMoney.toNumericString();
      const newLiq = newProvMoney.minus(newDescMoney).toNumericString();

      if (!existingSnap) {
        // Só marca como NOVO se houver movimento no mês (proventos > 0 ou descontos > 0)
        if (!Money.from(newProv).isZero() || !Money.from(newDesc).isZero()) {
          hasNovo = true;
          monthDiffStatuses.push({
            monthIndex: idx,
            monthLabel: MONTH_LABELS[idx]!,
            diffStatus: 'NOVO',
            newLiquido: newLiq,
          });
        }
      } else if (
        existingSnap.proventos === newProv &&
        existingSnap.descontos === newDesc &&
        existingSnap.liquido === newLiq
      ) {
        monthDiffStatuses.push({
          monthIndex: idx,
          monthLabel: MONTH_LABELS[idx]!,
          diffStatus: 'IGUAL',
          previousLiquido: existingSnap.liquido,
          newLiquido: newLiq,
        });
      } else {
        hasAlterado = true;
        monthDiffStatuses.push({
          monthIndex: idx,
          monthLabel: MONTH_LABELS[idx]!,
          diffStatus: 'ALTERADO',
          previousLiquido: existingSnap.liquido,
          newLiquido: newLiq,
        });
      }
    }

    const overallDiffStatus: DiffStatus = hasAlterado
      ? 'ALTERADO'
      : hasNovo
        ? 'NOVO'
        : 'IGUAL';

    // Custos já calculados pelo motor único por mês válido (para exibição imediata na prévia)
    const calculatedMonthlyCosts: ReconciledAnnualEmployeeResult['calculatedMonthlyCosts'] = [];
    for (let idx = 0; idx < 12; idx++) {
      let sal = Money.zero();
      let va = Money.zero();
      let he = Money.zero();
      let outros = Money.zero();

      for (const line of sheet.rubricLines) {
        const resolved = resolveRubricFromCatalog(line.rubricCode, catalog);
        if (!resolved.found || !resolved.rubric || !resolved.rubric.entersCost) continue;
        const val = Money.from(line.months[idx]!);
        if (val.isZero()) continue;
        if (resolved.rubric.costCategoryCode === 'SALARIO_BASE') sal = sal.plus(val);
        else if (resolved.rubric.costCategoryCode === 'BENEFICIOS_GERAIS') va = va.plus(val);
        else if (resolved.rubric.costCategoryCode === 'HORAS_EXTRAS') he = he.plus(val);
        else outros = outros.plus(val);
      }

      const totalMonth = Money.sum([sal, va, he, outros]);
      if (totalMonth.isZero()) continue;

      const isPartial = partialMonths.some((p) => p.monthIndex === idx);
      const hourly = isPartial
        ? null
        : calculateHourlyCostMetrics({
            baseSalary: sal.toNumericString(),
            totalCompanyCost: totalMonth.toNumericString(),
            isPartialMonth: false,
          });

      calculatedMonthlyCosts.push({
        monthIndex: idx,
        monthLabel: MONTH_LABELS[idx]!,
        salario: sal.toNumericString(),
        valeAlimentacao: va.toNumericString(),
        horasExtras: he.toNumericString(),
        totalCompanyCost: totalMonth.toNumericString(),
        costPerHourEstimated: hourly ? hourly.costPerHourEstimated : null,
        isPartialMonth: isPartial,
      });
    }

    if (reconciliationErrors.length > 0) {
      blockingErrorsCount += reconciliationErrors.length;
    }

    employeeResults.push({
      sourcePage: sheet.sourcePage,
      companyCode: comp,
      employeeCode: empCode,
      naturalKey,
      fullName: sheet.fullName,
      admissionDate: sheet.admissionDate ?? null,
      terminationDate: sheet.terminationDate ?? null,
      fieldConfidence: {
        identity: identityConfidence,
        fullName: fullNameConfidence,
        rubrics: rubricsConfidence,
        totals: totalsConfidence,
      },
      identityMessages,
      partialMonths,
      monthDiffStatuses,
      overallDiffStatus,
      rubricResults,
      unknownRubricCodes: Array.from(unknownCodesInEmp),
      reconciliationErrors,
      canConfirmEmployee: reconciliationErrors.length === 0,
      calculatedMonthlyCosts,
    });
  }

  // Alerta de funcionários ativos no cadastro que NÃO vieram na ficha importada
  const missingActiveEmployees = existingEmployees
    .filter(
      (e) =>
        e.status === 'ativo' &&
        !seenKeysInBatch.has(`${e.companyCode.trim().toUpperCase()}:${e.employeeCode.trim().toUpperCase()}`)
    )
    .map((e) => ({
      companyCode: e.companyCode,
      employeeCode: e.employeeCode,
      fullName: e.fullName,
      warning: `Funcionário ativo no cadastro (${e.companyCode}:${e.employeeCode}) não consta nesta ficha anual.`,
    }));

  if (missingActiveEmployees.length > 0) {
    reviewWarningsCount += missingActiveEmployees.length;
  }

  const canConfirm =
    sheets.length > 0 && blockingErrorsCount === 0 && allUnknownRubrics.size === 0;

  return {
    year,
    canConfirm,
    status: canConfirm ? 'ready_for_review' : 'reconciliation_failed',
    employeesCount: sheets.length,
    unknownRubricCodes: Array.from(allUnknownRubrics),
    missingActiveEmployees,
    blockingErrorsCount,
    reviewWarningsCount,
    employeeResults,
  };
}
