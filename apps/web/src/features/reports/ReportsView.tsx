import { useState } from 'react';
import { FileDown, FileSpreadsheet, ShieldAlert, CheckCircle2, FileText } from 'lucide-react';
import { authorizeAction, type AuthSessionContext } from '@rumo-rh/shared';
import { apiDownloadReport } from '../../lib/apiClient.js';
import { SECTORS_LIST, type CompetencyKey } from '../../data/syntheticLoader.js';

interface ReportsViewProps {
  session: AuthSessionContext;
  competency: CompetencyKey;
  accessToken?: string | null;
}

type ReportType =
  | 'individual'
  | 'geral'
  | 'setor'
  | 'categoria'
  | 'comparacao_mensal'
  | 'historico_evolucao'
  | 'custo_hora';

export function ReportsView({ session, competency, accessToken }: ReportsViewProps) {
  const canExportAgg = authorizeAction(session, 'reports:export_aggregated', true);
  const canExportInd = authorizeAction(session, 'reports:export_individual_salary', true);

  const [reportType, setReportType] = useState<ReportType>(
    canExportInd.allowed ? 'individual' : 'setor'
  );
  const [format, setFormat] = useState<'pdf' | 'xlsx'>('pdf');
  const [sectorCode, setSectorCode] = useState('');
  const [categoryCode, setCategoryCode] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  if (!canExportAgg.allowed) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-red-900">
        <div className="flex items-center gap-2 font-semibold">
          <ShieldAlert className="h-5 w-5 text-red-600" aria-hidden="true" />
          Acesso restrito para este perfil
        </div>
        <p className="mt-2 text-sm text-red-800">{canExportAgg.reason}</p>
      </div>
    );
  }

  const [monthStr, yearStr] = competency.split('/');

  const handleExport = async () => {
    setIsExporting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const { blob, filename } = await apiDownloadReport(
        session,
        {
          reportType,
          format,
          year: Number(yearStr),
          month: Number(monthStr),
          sectorCode: sectorCode || undefined,
          categoryCode: categoryCode || undefined,
        },
        accessToken
      );

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMsg(`Relatório "${filename}" gerado com sucesso e registrado no histórico de segurança.`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Para exportar relatórios reais, entre com sua conta corporativa.'
      );
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-xl font-semibold tracking-tight text-slate-900">Relatórios</h3>
        <p className="mt-0.5 text-sm text-slate-500">
          Gere documentos prontos para reuniões de diretoria em PDF ou planilha Excel.
        </p>
      </div>

      <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        {/* Seleção visual de formato */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setFormat('pdf')}
            className={`flex items-center gap-3.5 rounded-2xl border p-4 text-left transition-all ${
              format === 'pdf'
                ? 'border-brand-500 bg-brand-50/50 ring-1 ring-brand-500'
                : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
              <FileText className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900">Documento PDF Executivo</p>
              <p className="text-xs text-slate-500">Ideal para apresentações e diretoria</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setFormat('xlsx')}
            className={`flex items-center gap-3.5 rounded-2xl border p-4 text-left transition-all ${
              format === 'xlsx'
                ? 'border-brand-500 bg-brand-50/50 ring-1 ring-brand-500'
                : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
              <FileSpreadsheet className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900">Planilha Excel (.xlsx)</p>
              <p className="text-xs text-slate-500">Ideal para conferências e cruzamentos</p>
            </div>
          </button>
        </div>

        {/* Filtros do Relatório */}
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="rep-type" className="block text-xs font-medium text-slate-700">
              Tipo de Relatório
            </label>
            <select
              id="rep-type"
              value={reportType}
              onChange={(e) => setReportType(e.target.value as ReportType)}
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
            >
              {canExportInd.allowed && <option value="individual">Detalhado por Colaborador</option>}
              {canExportInd.allowed && <option value="custo_hora">Custo por Hora (Estimado)</option>}
              <option value="geral">Resumo Geral Consolidado</option>
              <option value="setor">Consolidado por Setor</option>
              <option value="categoria">Por Categoria de Custo</option>
              <option value="comparacao_mensal">Comparativo Mensal</option>
              <option value="historico_evolucao">Histórico e Evolução</option>
            </select>
          </div>

          <div>
            <label htmlFor="rep-sector" className="block text-xs font-medium text-slate-700">
              Setor
            </label>
            <select
              id="rep-sector"
              value={sectorCode}
              onChange={(e) => setSectorCode(e.target.value)}
              disabled={session.role === 'consulta_restrita'}
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none disabled:bg-slate-100"
            >
              <option value="">
                {session.role === 'consulta_restrita' ? 'Apenas meu setor' : 'Todos os setores'}
              </option>
              {SECTORS_LIST.map((s) => (
                <option key={s.id} value={s.code}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="rep-cat" className="block text-xs font-medium text-slate-700">
              Categoria de Custo
            </label>
            <select
              id="rep-cat"
              value={categoryCode}
              onChange={(e) => setCategoryCode(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
            >
              <option value="">Todas as categorias</option>
              <option value="SALARIO_BASE">Salário Base</option>
              <option value="HORAS_EXTRAS">Horas Extras</option>
              <option value="BENEFICIOS_GERAIS">Vale-Alimentação / Benefícios</option>
            </select>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5">
          <p className="text-xs text-slate-500">
            Inclui período de referência, critérios aplicados e identificação de valores estimados.
          </p>
          <button
            type="button"
            disabled={isExporting}
            onClick={() => void handleExport()}
            className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-5 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 disabled:opacity-50"
          >
            {format === 'pdf' ? (
              <FileDown className="h-4 w-4" aria-hidden="true" />
            ) : (
              <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
            )}
            {isExporting ? 'Gerando documento...' : `Exportar ${format.toUpperCase()} (${competency})`}
          </button>
        </div>

        {statusMsg && (
          <div role="status" className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
            {statusMsg}
          </div>
        )}
        {errorMsg && (
          <div role="alert" className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
            {errorMsg}
          </div>
        )}
      </div>
    </div>
  );
}
