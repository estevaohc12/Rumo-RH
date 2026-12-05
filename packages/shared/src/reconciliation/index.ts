import { Money, calculateIndividualCompanyCost } from '../money/index.js';
import type { StagingRowInput } from '../schemas/index.js';

export type StagingConfidenceStatus =
  | 'verified'
  | 'needs_review'
  | 'pending_accounting_rule'
  | 'error_blocking';

export interface ReconciledRowResult {
  lineNumber: number;
  naturalKey: string; // Ex: "EMP-01:00101"
  companyCode: string;
  employeeCode: string;
  fullName: string;
  declaredTotal: string;
  calculatedTotal: string;
  diff: string;
  confidenceStatus: StagingConfidenceStatus;
  messages: string[];
}

export interface BatchReconciliationReport {
  canConfirm: boolean;
  status: 'ready_for_review' | 'reconciliation_failed';
  declaredBatchTotal: string;
  calculatedBatchTotal: string;
  batchDiff: string;
  totalRows: number;
  verifiedRowsCount: number;
  reviewRowsCount: number;
  blockingErrorRowsCount: number;
  duplicateEmployeeKeys: string[];
  rowResults: ReconciledRowResult[];
}

export function formatEmployeeNaturalKey(companyCode: string, employeeCode: string): string {
  return `${companyCode.trim().toUpperCase()}:${employeeCode.trim().toUpperCase()}`;
}

/**
 * Motor determinístico de validação e reconciliação de lotes de importação.
 * - Identifica funcionário pela chave natural: empresa_codigo + codigo_funcionario.
 * - Verifica duplicidade dessa chave no mesmo relatório.
 * - Confere se a soma das rubricas de cada funcionário bate com o total individual declarado.
 * - Confere se a soma dos custos individuais bate com o total geral declarado no rodapé do relatório.
 * - Sinaliza o Vale-Transporte vazio como 'pending_accounting_rule' ("A confirmar com a contabilidade").
 * - Bloqueia confirmação se houver divergência de R$ 0,01 ou erro bloqueante.
 */
export function reconcileImportBatch(
  rows: ReadonlyArray<StagingRowInput>,
  declaredBatchTotalAmount: string
): BatchReconciliationReport {
  const seenKeys = new Map<string, number>();
  const duplicateEmployeeKeys = new Set<string>();

  for (const row of rows) {
    const key = formatEmployeeNaturalKey(row.companyCode, row.employeeCode);
    const count = seenKeys.get(key) ?? 0;
    seenKeys.set(key, count + 1);
    if (count >= 1) {
      duplicateEmployeeKeys.add(key);
    }
  }

  const rowResults: ReconciledRowResult[] = [];
  const calculatedRowTotals: Money[] = [];

  let verifiedRowsCount = 0;
  let reviewRowsCount = 0;
  let blockingErrorRowsCount = 0;

  for (const row of rows) {
    const messages: string[] = [];
    let isBlocking = false;
    let isPendingAccounting = false;

    const comp = row.companyCode.trim().toUpperCase();
    const emp = row.employeeCode.trim().toUpperCase();
    const naturalKey = formatEmployeeNaturalKey(comp, emp);

    if (!comp || !emp) {
      isBlocking = true;
      messages.push('ERRO BLOQUEANTE: Chave natural (empresa_codigo + codigo_funcionario) incompleta.');
    }

    if (duplicateEmployeeKeys.has(naturalKey)) {
      isBlocking = true;
      messages.push(`ERRO BLOQUEANTE: Chave natural duplicada (${naturalKey}) no mesmo arquivo.`);
    }

    const individualCalc = calculateIndividualCompanyCost({
      baseSalary: row.baseSalary,
      additions: row.additions,
      encargos: row.encargos,
      benefits: row.benefits,
      transportVoucher: row.transportVoucher,
      otherCosts: row.otherCosts,
      employeeDiscountsInformative: row.discounts,
    });

    if (individualCalc.hasPendingAccountingItems) {
      isPendingAccounting = true;
      messages.push(...individualCalc.pendingNotes);
    }

    if (row.isPartialMonth) {
      messages.push(
        `AVISO MÊS PARCIAL: ${row.partialMonthReason ?? 'admissão/demissão/férias/afastamento'} — custo/hora estimado.`
      );
    }

    const declaredInd = Money.from(row.declaredIndividualTotal);
    const calcInd = Money.from(individualCalc.totalCompanyCost);
    const diffInd = calcInd.minus(declaredInd);

    calculatedRowTotals.push(calcInd);

    if (!diffInd.isZero()) {
      isBlocking = true;
      messages.push(
        `ERRO BLOQUEANTE: Divergência na linha ${row.sourceLineNumber} (${naturalKey}). Soma calculada (${calcInd.formatBRL()}) != Total declarado na linha (${declaredInd.formatBRL()}). Diferença: ${diffInd.formatBRL()}.`
      );
    }

    let confidenceStatus: StagingConfidenceStatus = 'verified';
    if (isBlocking) {
      confidenceStatus = 'error_blocking';
      blockingErrorRowsCount++;
    } else if (isPendingAccounting) {
      confidenceStatus = 'pending_accounting_rule';
      reviewRowsCount++;
    } else {
      verifiedRowsCount++;
    }

    rowResults.push({
      lineNumber: row.sourceLineNumber,
      naturalKey,
      companyCode: comp,
      employeeCode: emp,
      fullName: row.fullName,
      declaredTotal: declaredInd.toNumericString(),
      calculatedTotal: calcInd.toNumericString(),
      diff: diffInd.toNumericString(),
      confidenceStatus,
      messages,
    });
  }

  const declaredBatch = Money.from(declaredBatchTotalAmount);
  const calculatedBatch = Money.sum(calculatedRowTotals);
  const batchDiff = calculatedBatch.minus(declaredBatch);

  const hasBatchDiff = !batchDiff.isZero();
  const canConfirm = !hasBatchDiff && blockingErrorRowsCount === 0 && rows.length > 0;

  return {
    canConfirm,
    status: canConfirm ? 'ready_for_review' : 'reconciliation_failed',
    declaredBatchTotal: declaredBatch.toNumericString(),
    calculatedBatchTotal: calculatedBatch.toNumericString(),
    batchDiff: batchDiff.toNumericString(),
    totalRows: rows.length,
    verifiedRowsCount,
    reviewRowsCount,
    blockingErrorRowsCount,
    duplicateEmployeeKeys: Array.from(duplicateEmployeeKeys),
    rowResults,
  };
}
