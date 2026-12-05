import { useState, useEffect, useCallback } from 'react';
import {
  UploadCloud,
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  XCircle,
  FileSpreadsheet,
  ArrowRight,
  ArrowLeft,
  Clock,
} from 'lucide-react';
import {
  Money,
  authorizeAction,
  type AuthSessionContext,
  type AnnualBatchReconciliationReport,
} from '@rumo-rh/shared';
import { apiGet, apiPost, apiUploadFormData } from '../../lib/apiClient.js';
import { getInitials } from '../../components/EmployeeDrawer.js';
import type { NavTab } from '../../components/Layout.js';

interface ImportPreviewViewProps {
  session: AuthSessionContext;
  accessToken?: string | null;
  onNavigateTab?: (tab: NavTab) => void;
  onImportConfirmed?: () => void;
}

interface BatchHistoryItem {
  id: string;
  status: string;
  sheet_type: string;
  original_filename: string;
  rows_total_count: number;
  rows_review_count: number;
  rows_error_count: number;
  rejection_reason: string | null;
  created_at: string;
  confirmed_at: string | null;
}

const STATUS_LABELS: Record<string, { label: string; style: string }> = {
  confirmed: { label: 'Confirmado', style: 'bg-emerald-50 text-emerald-700' },
  ready_for_review: { label: 'Em revisão', style: 'bg-amber-50 text-amber-800' },
  reconciliation_failed: { label: 'Revisão pendente', style: 'bg-red-50 text-red-700' },
  parsed_staging: { label: 'Em análise', style: 'bg-brand-50 text-brand-700' },
  rejected: { label: 'Rejeitado', style: 'bg-slate-100 text-slate-600' },
};

function formatDateTimeBR(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

export function ImportPreviewView({
  session,
  accessToken,
  onNavigateTab,
  onImportConfirmed,
}: ImportPreviewViewProps) {
  const canUpload = authorizeAction(session, 'imports:upload', true);
  const canConfirm = authorizeAction(session, 'imports:confirm', true);

  const [subView, setSubView] = useState<'wizard' | 'history'>('wizard');
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [isDragging, setIsDragging] = useState(false);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [apiReport, setApiReport] = useState<AnnualBatchReconciliationReport | null>(null);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [batchesHistory, setBatchesHistory] = useState<BatchHistoryItem[]>([]);

  const loadBatchesHistory = useCallback(async () => {
    if (!accessToken || !canUpload.allowed) return;
    try {
      const res = await apiGet<{ batches: BatchHistoryItem[] }>(
        '/api/imports/batches',
        session,
        accessToken
      );
      setBatchesHistory(res.batches);
    } catch {
      // Silencioso caso não autorizado
    }
  }, [accessToken, canUpload.allowed, session]);

  useEffect(() => {
    if (accessToken) {
      void loadBatchesHistory();
    }
  }, [accessToken, loadBatchesHistory]);

  if (!canUpload.allowed) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-red-900">
        <div className="flex items-center gap-2 font-semibold">
          <ShieldAlert className="h-5 w-5 text-red-600" aria-hidden="true" />
          Acesso restrito à Gestão de RH
        </div>
        <p className="mt-2 text-sm text-red-800">{canUpload.reason}</p>
      </div>
    );
  }

  const handleUpload = async () => {
    if (!selectedFile) return;
    setIsLoading(true);
    setErrorMsg(null);
    setFeedbackMsg(null);

    try {
      const formData = new FormData();
      formData.append('year', String(new Date().getFullYear()));
      formData.append('file', selectedFile);

      const data = await apiUploadFormData<{
        batchId: string;
        reconciliation: AnnualBatchReconciliationReport;
      }>('/api/imports/upload', session, formData, accessToken);

      setBatchId(data.batchId);
      setApiReport(data.reconciliation);
      setStep(2);
      void loadBatchesHistory();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Não foi possível processar o arquivo no momento. Verifique se o servidor está ativo.'
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleConfirm = async () => {
    if (!batchId) return;
    setIsLoading(true);
    setErrorMsg(null);
    try {
      await apiPost<{ createdVersionsCount: number }>(
        `/api/imports/batches/${batchId}/confirm`,
        session,
        { justification: 'Confirmação via fluxo guiado pela Gestão de RH' },
        accessToken
      );
      setFeedbackMsg('Ficha confirmada com sucesso! O painel foi atualizado.');
      if (onImportConfirmed) onImportConfirmed();
      void loadBatchesHistory();
      if (onNavigateTab) {
        onNavigateTab('dashboard');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Não foi possível confirmar a importação.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleReject = async (targetBatchId?: string) => {
    const idToReject = targetBatchId ?? batchId;
    if (!idToReject) return;
    setIsLoading(true);
    setErrorMsg(null);
    try {
      await apiPost(
        `/api/imports/batches/${idToReject}/reject`,
        session,
        { reason: 'Descartado na conferência pela Gestão de RH' },
        accessToken
      );
      setFeedbackMsg('Envio descartado e registrado no histórico.');
      if (!targetBatchId || targetBatchId === batchId) {
        setApiReport(null);
        setBatchId(null);
        setSelectedFile(null);
        setStep(1);
      }
      void loadBatchesHistory();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Não foi possível descartar o envio.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) setSelectedFile(file);
  };

  const extractedMonths = apiReport
    ? Array.from(
        new Set(
          apiReport.employeeResults.flatMap((e) =>
            e.calculatedMonthlyCosts.map((m) => m.monthLabel)
          )
        )
      )
    : [];

  return (
    <div className="space-y-6">
      {/* Cabeçalho + Seletor Nova Importação / Histórico */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-xl font-semibold tracking-tight text-slate-900">
            Importar Ficha Financeira
          </h3>
          <p className="mt-0.5 text-sm text-slate-500">
            Envie o relatório da contabilidade, confira os custos calculados e atualize o painel.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-2xs">
          <button
            type="button"
            onClick={() => setSubView('wizard')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              subView === 'wizard'
                ? 'bg-brand-600 text-white shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Nova Importação
          </button>
          <button
            type="button"
            onClick={() => setSubView('history')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              subView === 'history'
                ? 'bg-brand-600 text-white shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            Histórico de Envios
            {batchesHistory.length > 0 && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                  subView === 'history'
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                {batchesHistory.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900">
          {errorMsg}
        </div>
      )}
      {feedbackMsg && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
          {feedbackMsg}
        </div>
      )}

      {subView === 'wizard' ? (
        <div className="space-y-6">
          {/* Stepper Visual em 3 Passos */}
          <ol className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[
              { num: 1, title: 'Enviar Arquivo', desc: 'PDF ou planilha da contabilidade' },
              { num: 2, title: 'Conferir Custos', desc: 'Revisão dos valores extraídos' },
              { num: 3, title: 'Confirmar e Atualizar', desc: 'Publicação no painel executivo' },
            ].map((s) => {
              const isActive = step === s.num;
              const isDone = step > s.num;
              return (
                <li
                  key={s.num}
                  className={`flex items-center gap-3 rounded-2xl border px-4 py-3.5 transition-colors ${
                    isActive
                      ? 'border-brand-300 bg-brand-50/60'
                      : isDone
                        ? 'border-emerald-200 bg-white'
                        : 'border-slate-200/80 bg-white'
                  }`}
                >
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                      isActive
                        ? 'bg-brand-600 text-white'
                        : isDone
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {isDone ? <CheckCircle2 className="h-4 w-4" /> : s.num}
                  </span>
                  <div>
                    <p
                      className={`text-xs font-semibold ${
                        isActive ? 'text-brand-900' : 'text-slate-900'
                      }`}
                    >
                      {s.title}
                    </p>
                    <p className="text-[11px] text-slate-500">{s.desc}</p>
                  </div>
                </li>
              );
            })}
          </ol>

          {/* Passo 1: Enviar Arquivo (Drag & Drop) */}
          {step === 1 && (
            <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-8">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-12 text-center transition-colors ${
                  isDragging
                    ? 'border-brand-500 bg-brand-50/50'
                    : 'border-slate-200 bg-slate-50/50 hover:border-brand-300'
                }`}
              >
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">
                  <UploadCloud className="h-7 w-7" aria-hidden="true" />
                </div>
                <h4 className="mt-4 text-base font-semibold text-slate-900">
                  Arraste a Ficha Financeira aqui ou escolha do computador
                </h4>
                <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
                  Aceita Ficha Financeira Anual em <strong>PDF</strong> ou planilhas <strong>Excel / CSV</strong>. Dados pessoais como CPF, PIS e CTPS são descartados automaticamente na leitura.
                </p>

                <label className="mt-5 inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 shadow-2xs transition-colors hover:bg-slate-50">
                  <FileSpreadsheet className="h-4 w-4 text-brand-600" aria-hidden="true" />
                  Selecionar Arquivo
                  <input
                    type="file"
                    accept=".pdf,.xlsx,.xls,.csv"
                    aria-label="Selecionar arquivo contábil"
                    onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                    className="sr-only"
                  />
                </label>

                {selectedFile && (
                  <div className="mt-4 inline-flex items-center gap-2 rounded-full border border-brand-200 bg-brand-50 px-3.5 py-1.5 text-xs font-medium text-brand-800">
                    <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{selectedFile.name}</span>
                    <span className="text-brand-600">
                      ({(selectedFile.size / 1024).toFixed(0)} KB)
                    </span>
                  </div>
                )}
              </div>

              <div className="mt-6 flex justify-end">
                <button
                  type="button"
                  disabled={!selectedFile || isLoading}
                  onClick={() => void handleUpload()}
                  className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-5 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isLoading ? 'Lendo e calculando custos...' : 'Processar Ficha'}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {/* Passo 2: Conferir Custos Extraídos */}
          {step === 2 && apiReport && (
            <div className="space-y-5 rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
                <div>
                  <h4 className="text-base font-semibold text-slate-900">
                    {apiReport.employeesCount} colaboradores encontrados
                    {extractedMonths.length > 0 && (
                      <span className="font-normal text-slate-500">
                        {' '}
                        · Competências: {extractedMonths.join(', ')}
                      </span>
                    )}
                  </h4>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Confira os valores calculados antes de atualizar o painel da empresa.
                  </p>
                </div>

                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                    apiReport.canConfirm
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-red-50 text-red-700'
                  }`}
                >
                  {apiReport.canConfirm ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Valores conferidos e prontos
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                      Revisão obrigatória antes de confirmar
                    </>
                  )}
                </span>
              </div>

              {apiReport.missingActiveEmployees.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-4 text-xs text-amber-950">
                  <p className="font-semibold">
                    Atenção: colaboradores ativos não encontrados nesta ficha:
                  </p>
                  <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-amber-900">
                    {apiReport.missingActiveEmployees.map((m) => (
                      <li key={`${m.companyCode}:${m.employeeCode}`}>
                        {m.fullName} (Matrícula {m.employeeCode})
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="overflow-hidden rounded-xl border border-slate-200">
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                    <thead className="bg-slate-50/80 font-semibold text-slate-500">
                      <tr>
                        <th className="px-4 py-3">Colaborador</th>
                        <th className="px-4 py-3">Situação</th>
                        <th className="px-4 py-3 text-right">Salário</th>
                        <th className="px-4 py-3 text-right">Vale-Alimentação</th>
                        <th className="px-4 py-3 text-right">Horas Extras</th>
                        <th className="px-4 py-3 text-right">Custo Total</th>
                        <th className="px-4 py-3 text-right">Custo/Hora (est.)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {apiReport.employeeResults.map((emp) => {
                        const latest = emp.calculatedMonthlyCosts[emp.calculatedMonthlyCosts.length - 1];
                        const hasIssue = emp.reconciliationErrors.length > 0;
                        return (
                          <tr key={emp.naturalKey} className="hover:bg-slate-50/70">
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-2.5">
                                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-50 text-[10px] font-bold text-brand-700">
                                  {getInitials(emp.fullName)}
                                </div>
                                <div>
                                  <p className="font-medium text-slate-900">{emp.fullName}</p>
                                  <p className="text-[11px] text-slate-400">
                                    Pág. {emp.sourcePage} · {latest?.monthLabel ?? 'Sem lançamento'}
                                  </p>
                                  {hasIssue && (
                                    <p className="mt-1 text-[11px] font-medium text-red-700">
                                      {emp.reconciliationErrors.join(' · ')}
                                    </p>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                  emp.overallDiffStatus === 'NOVO'
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : emp.overallDiffStatus === 'ALTERADO'
                                      ? 'bg-amber-50 text-amber-800'
                                      : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {emp.overallDiffStatus === 'NOVO'
                                  ? 'Novo'
                                  : emp.overallDiffStatus === 'ALTERADO'
                                    ? 'Atualizado'
                                    : 'Sem alteração'}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right text-slate-700 tabular-nums">
                              {latest ? Money.from(latest.salario).formatBRL() : '—'}
                            </td>
                            <td className="px-4 py-3 text-right text-slate-700 tabular-nums">
                              {latest ? Money.from(latest.valeAlimentacao).formatBRL() : '—'}
                            </td>
                            <td className="px-4 py-3 text-right text-amber-700 tabular-nums">
                              {latest ? Money.from(latest.horasExtras).formatBRL() : '—'}
                            </td>
                            <td className="px-4 py-3 text-right font-semibold text-slate-900 tabular-nums">
                              {latest ? Money.from(latest.totalCompanyCost).formatBRL() : '—'}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums">
                              {latest?.costPerHourEstimated ? (
                                <span className="font-medium text-slate-700">
                                  {Money.from(latest.costPerHourEstimated).formatBRL()}/h
                                </span>
                              ) : (
                                <span className="text-[11px] text-amber-700">Mês parcial</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => void handleReject()}
                  disabled={isLoading}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-white px-4 py-2 text-xs font-semibold text-red-700 transition-colors hover:bg-red-50"
                >
                  <XCircle className="h-4 w-4" aria-hidden="true" />
                  Descartar Envio
                </button>

                <button
                  type="button"
                  disabled={!apiReport.canConfirm || isLoading}
                  onClick={() => setStep(3)}
                  className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-5 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Avançar para Confirmação
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {/* Passo 3: Confirmar e Atualizar Painel */}
          {step === 3 && apiReport && (
            <div className="rounded-2xl border border-slate-200/80 bg-white p-8 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
                <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
              </div>
              <h4 className="mt-4 text-lg font-semibold text-slate-900">
                Tudo pronto para atualizar o painel
              </h4>
              <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
                Ao confirmar, os custos conferidos de <strong>{apiReport.employeesCount} colaboradores</strong> serão gravados com segurança e ficarão disponíveis imediatamente na Visão Geral, Colaboradores e Relatórios.
              </p>

              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  disabled={isLoading}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  Voltar à Conferência
                </button>

                {canConfirm.allowed && (
                  <button
                    type="button"
                    disabled={isLoading || !apiReport.canConfirm}
                    onClick={() => void handleConfirm()}
                    className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-6 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    {isLoading ? 'Salvando...' : 'Confirmar e Atualizar Painel'}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Aba Secundária: Histórico de Envios */
        <div className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          <div className="border-b border-slate-100 px-6 py-4">
            <h4 className="text-sm font-semibold text-slate-900">Histórico de Envios</h4>
            <p className="mt-0.5 text-xs text-slate-500">
              Acompanhe arquivos confirmados, em revisão ou descartados.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-100 text-left text-xs">
              <thead className="bg-slate-50/70 font-semibold text-slate-500">
                <tr>
                  <th className="px-6 py-3">Arquivo</th>
                  <th className="px-4 py-3">Situação</th>
                  <th className="px-4 py-3 text-right">Registros</th>
                  <th className="px-4 py-3">Enviado em</th>
                  <th className="px-6 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {batchesHistory.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-6 py-10 text-center text-slate-400">
                      Nenhum arquivo enviado até o momento.
                    </td>
                  </tr>
                ) : (
                  batchesHistory.map((b) => {
                    const st = STATUS_LABELS[b.status] ?? {
                      label: b.status,
                      style: 'bg-slate-100 text-slate-600',
                    };
                    const isPending =
                      b.status === 'ready_for_review' ||
                      b.status === 'reconciliation_failed' ||
                      b.status === 'parsed_staging';

                    return (
                      <tr key={b.id} className="hover:bg-slate-50/70">
                        <td className="px-6 py-3.5 font-medium text-slate-900">
                          {b.original_filename}
                        </td>
                        <td className="px-4 py-3.5">
                          <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${st.style}`}>
                            {st.label}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 text-right text-slate-600 tabular-nums">
                          {b.rows_total_count}
                        </td>
                        <td className="px-4 py-3.5 text-slate-500 tabular-nums">
                          {formatDateTimeBR(b.created_at)}
                        </td>
                        <td className="px-6 py-3.5 text-right">
                          <div className="inline-flex gap-2">
                            <button
                              type="button"
                              onClick={async () => {
                                if (!accessToken) return;
                                try {
                                  const detail = await apiGet<{
                                    id: string;
                                    reconciliation_report_json: AnnualBatchReconciliationReport;
                                  }>(`/api/imports/batches/${b.id}`, session, accessToken);
                                  setBatchId(detail.id);
                                  setApiReport(detail.reconciliation_report_json);
                                  setSubView('wizard');
                                  setStep(2);
                                } catch (err) {
                                  setErrorMsg(
                                    err instanceof Error
                                      ? err.message
                                      : 'Não foi possível abrir a conferência deste envio.'
                                  );
                                }
                              }}
                              className="rounded-lg border border-brand-200 px-2.5 py-1 text-[11px] font-semibold text-brand-700 hover:bg-brand-50"
                            >
                              Conferir
                            </button>
                            {isPending && (
                              <button
                                type="button"
                                onClick={() => void handleReject(b.id)}
                                className="rounded-lg border border-red-200 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                              >
                                Descartar
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
