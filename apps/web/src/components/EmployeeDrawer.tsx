import { X, FileText, AlertCircle, Save } from 'lucide-react';
import { Money } from '@rumo-rh/shared';

export interface DrawerHistoryItem {
  id: string;
  competency: string;
  sectorCode: string;
  jobTitle: string;
  baseSalary: string;
  additions: string;
  totalCompanyCost: string;
  isPartialMonth?: boolean;
  partialMonthReason?: string | null;
  sourceLabel?: string;
}

interface EmployeeDrawerProps {
  open: boolean;
  onClose: () => void;
  fullName: string;
  employeeCode: string;
  companyCode: string;
  scheduleSummary?: string;
  history: DrawerHistoryItem[];
  canEditAssignment?: boolean;
  sectors?: Array<{ id: string; code: string; name: string }>;
  schedules?: Array<{ id: string; code: string; name: string }>;
  assignSector?: string;
  onChangeAssignSector?: (v: string) => void;
  assignJobTitle?: string;
  onChangeAssignJobTitle?: (v: string) => void;
  assignScheduleId?: string;
  onChangeAssignScheduleId?: (v: string) => void;
  assignComp?: string;
  onChangeAssignComp?: (v: string) => void;
  onSaveAssignment?: (e: React.FormEvent) => void;
  assignMsg?: string | null;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'RH';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

export function EmployeeDrawer({
  open,
  onClose,
  fullName,
  employeeCode,
  companyCode,
  scheduleSummary,
  history,
  canEditAssignment = false,
  sectors = [],
  schedules = [],
  assignSector = '',
  onChangeAssignSector,
  assignJobTitle = '',
  onChangeAssignJobTitle,
  assignScheduleId = '',
  onChangeAssignScheduleId,
  assignComp = '',
  onChangeAssignComp,
  onSaveAssignment,
  assignMsg,
}: EmployeeDrawerProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-[1px]">
      <div
        className="fixed inset-0"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        role="dialog"
        aria-label="Detalhamento do colaborador"
        className="relative z-10 flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl"
      >
        {/* Cabeçalho do Drawer */}
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-5">
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-100 text-sm font-bold text-brand-700">
              {getInitials(fullName)}
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-900">{fullName}</h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Matrícula {employeeCode} · Empresa {companyCode}
                {scheduleSummary ? ` · ${scheduleSummary}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar detalhamento"
            className="rounded-lg border border-slate-200 p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Corpo rolável */}
        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {assignMsg && (
            <div
              role="status"
              className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900"
            >
              {assignMsg}
            </div>
          )}

          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Histórico Mensal de Custos
            </h4>
            <div className="mt-3 overflow-hidden rounded-xl border border-slate-200">
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                  <thead className="bg-slate-50/80 font-semibold text-slate-600">
                    <tr>
                      <th className="px-3.5 py-2.5">Competência</th>
                      <th className="px-3.5 py-2.5">Setor / Cargo</th>
                      <th className="px-3.5 py-2.5 text-right">Salário</th>
                      <th className="px-3.5 py-2.5 text-right">Adicionais</th>
                      <th className="px-3.5 py-2.5 text-right">Custo Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {history.map((h) => (
                      <tr key={h.id} className="hover:bg-slate-50/70">
                        <td className="px-3.5 py-3 font-semibold text-slate-900 tabular-nums">
                          {h.competency}
                          {h.isPartialMonth && (
                            <span className="mt-1 flex items-center gap-1 text-[11px] font-medium text-amber-700">
                              <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
                              Mês parcial
                            </span>
                          )}
                        </td>
                        <td className="px-3.5 py-3">
                          <span className="inline-flex rounded-md bg-brand-50 px-2 py-0.5 text-[11px] font-medium text-brand-700">
                            {h.sectorCode}
                          </span>
                          <p className="mt-0.5 text-slate-600">{h.jobTitle}</p>
                          {h.sourceLabel && (
                            <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-slate-400">
                              <FileText className="h-3 w-3" aria-hidden="true" />
                              {h.sourceLabel}
                            </p>
                          )}
                        </td>
                        <td className="px-3.5 py-3 text-right text-slate-700 tabular-nums">
                          {Money.from(h.baseSalary).formatBRL()}
                        </td>
                        <td className="px-3.5 py-3 text-right text-slate-700 tabular-nums">
                          {Money.from(h.additions).formatBRL()}
                        </td>
                        <td className="px-3.5 py-3 text-right font-semibold text-slate-900 tabular-nums">
                          {Money.from(h.totalCompanyCost).formatBRL()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {canEditAssignment && onSaveAssignment && (
            <form
              onSubmit={onSaveAssignment}
              className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4"
            >
              <div>
                <h4 className="text-xs font-semibold text-slate-900">
                  Alterar Setor, Cargo ou Jornada
                </h4>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  A alteração passa a valer a partir da competência escolhida, preservando os meses anteriores.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600">Setor</label>
                  <select
                    value={assignSector}
                    onChange={(e) => onChangeAssignSector?.(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
                  >
                    {sectors.map((s) => (
                      <option key={s.id} value={s.code}>
                        {s.code} — {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600">Cargo</label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: Operador de Usina"
                    value={assignJobTitle}
                    onChange={(e) => onChangeAssignJobTitle?.(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600">Jornada</label>
                  <select
                    value={assignScheduleId}
                    onChange={(e) => onChangeAssignScheduleId?.(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
                  >
                    <option value="">Jornada Padrão (44h/sem)</option>
                    {schedules.map((sch) => (
                      <option key={sch.id} value={sch.id}>
                        {sch.code} — {sch.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600">
                    Válido a partir de (MM/AAAA)
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="MM/AAAA"
                    value={assignComp}
                    onChange={(e) => onChangeAssignComp?.(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
                  />
                </div>
              </div>
              <div className="pt-1">
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2"
                >
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                  Salvar Alteração
                </button>
              </div>
            </form>
          )}
        </div>
      </aside>
    </div>
  );
}
