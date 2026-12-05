import { useState, useMemo, useEffect, useCallback } from 'react';
import { Search, ShieldAlert, AlertCircle, RotateCcw } from 'lucide-react';
import { Money, authorizeAction, type AuthSessionContext } from '@rumo-rh/shared';
import {
  SECTORS_LIST,
  getMonthlyRecords,
  type CompetencyKey,
  type DemoEmployeeMonthlyRecord,
} from '../../data/syntheticLoader.js';
import { EmptyState } from '../../components/EmptyState.js';
import {
  EmployeeDrawer,
  getInitials,
  type DrawerHistoryItem,
} from '../../components/EmployeeDrawer.js';
import { apiGet, apiPost } from '../../lib/apiClient.js';

interface EmployeesViewProps {
  session: AuthSessionContext;
  competency: CompetencyKey;
  availableCompetencies?: string[];
  onChangeCompetency: (comp: CompetencyKey) => void;
  accessToken?: string | null;
}

type CategoryFilter = 'ALL' | 'SALARIO_BASE' | 'HORAS_EXTRAS' | 'BENEFICIOS_GERAIS' | 'ENCARGOS_PATRONAIS';

interface LiveCostRow {
  summaryId: string;
  companyCode: string;
  employeeCode: string;
  fullName: string;
  sectorCode: string;
  sectorName: string;
  jobTitle: string;
  isPartialMonth: boolean;
  partialMonthReason: string | null;
  monthlyDivisorHours: number;
  baseSalary: string;
  horasExtrasTotal: string;
  valeAlimentacaoBeneficios?: string;
  totalCompanyCost: string;
  costPerHourEstimated: string | null;
}

interface LiveEmployeeProfile {
  employee: {
    id: string;
    company_code: string;
    employee_code: string;
    full_name: string;
    weekly_hours: string;
    monthly_divisor_hours: string;
  };
  monthlyHistory: Array<{
    summary_id: string;
    year: number;
    month: number;
    sector_code: string;
    job_title: string;
    base_salary: string;
    total_additions: string;
    total_company_cost: string;
    is_partial_month: boolean;
    partial_month_reason: string | null;
    source_filename: string;
    source_page: number;
    source_line_number: number;
  }>;
}

export function EmployeesView({
  session,
  competency,
  availableCompetencies = ['08/2026', '09/2026', '10/2026'],
  onChangeCompetency,
  accessToken,
}: EmployeesViewProps) {
  const auth = authorizeAction(session, 'costs:view_individual_salary', true);
  const canManage = authorizeAction(session, 'sectors:manage', true);

  const [searchQuery, setSearchQuery] = useState('');
  const [sectorFilter, setSectorFilter] = useState('ALL');
  const [jobTitleFilter, setJobTitleFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('ALL');
  const [minValue, setMinValue] = useState('');
  const [maxValue, setMaxValue] = useState('');
  const [selectedEmpCode, setSelectedEmpCode] = useState<string | null>(null);

  const [liveRows, setLiveRows] = useState<LiveCostRow[]>([]);
  const [liveTotalCost, setLiveTotalCost] = useState('0.00');
  const [liveSectors, setLiveSectors] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [liveSchedules, setLiveSchedules] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [liveProfile, setLiveProfile] = useState<LiveEmployeeProfile | null>(null);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [assignMsg, setAssignMsg] = useState<string | null>(null);

  const [assignSector, setAssignSector] = useState('');
  const [assignJobTitle, setAssignJobTitle] = useState('');
  const [assignScheduleId, setAssignScheduleId] = useState('');
  const [assignComp, setAssignComp] = useState<string>(competency);

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      sectorFilter !== 'ALL' ||
      jobTitleFilter.trim() ||
      categoryFilter !== 'ALL' ||
      minValue ||
      maxValue
  );

  const loadLiveCosts = useCallback(async () => {
    if (!accessToken || !auth.allowed) return;
    setLiveError(null);
    try {
      const [mStr, yStr] = competency.split('/');
      if (!mStr || !yStr) {
        setLiveRows([]);
        return;
      }
      const qs = new URLSearchParams({
        year: String(Number(yStr)),
        month: String(Number(mStr)),
      });
      if (searchQuery.trim()) qs.set('q', searchQuery.trim());
      if (sectorFilter !== 'ALL') qs.set('sectorCode', sectorFilter);
      if (jobTitleFilter.trim()) qs.set('jobTitle', jobTitleFilter.trim());
      if (categoryFilter !== 'ALL') qs.set('categoryCode', categoryFilter);
      if (minValue) qs.set('minTotalCost', minValue);
      if (maxValue) qs.set('maxTotalCost', maxValue);

      const [costsRes, secRes, schRes] = await Promise.all([
        apiGet<{ rows: LiveCostRow[]; metrics: { totalCompanyCost: string } }>(
          `/api/analytics/costs?${qs.toString()}`,
          session,
          accessToken
        ),
        apiGet<{ sectors: Array<{ id: string; code: string; name: string }> }>(
          '/api/sectors',
          session,
          accessToken
        ),
        apiGet<{ schedules: Array<{ id: string; code: string; name: string }> }>(
          '/api/schedules',
          session,
          accessToken
        ),
      ]);

      setLiveRows(costsRes.rows);
      setLiveTotalCost(costsRes.metrics.totalCompanyCost);
      setLiveSectors(secRes.sectors);
      setLiveSchedules(schRes.schedules);
      if (!assignSector && secRes.sectors[0]) {
        setAssignSector(secRes.sectors[0].code);
      }
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : 'Não foi possível carregar os colaboradores.');
    }
  }, [
    accessToken,
    auth.allowed,
    competency,
    searchQuery,
    sectorFilter,
    jobTitleFilter,
    categoryFilter,
    minValue,
    maxValue,
    session,
    assignSector,
  ]);

  useEffect(() => {
    if (accessToken && auth.allowed) {
      void loadLiveCosts();
    }
  }, [accessToken, auth.allowed, loadLiveCosts]);

  const handleOpenProfile = async (employeeCode: string) => {
    if (!accessToken) {
      setSelectedEmpCode(employeeCode);
      return;
    }
    setLiveError(null);
    setAssignMsg(null);
    try {
      const empSearch = await apiGet<{ employees: Array<{ id: string }> }>(
        `/api/employees?q=${encodeURIComponent(employeeCode)}`,
        session,
        accessToken
      );
      const empId = empSearch.employees[0]?.id;
      if (!empId) return;
      const profile = await apiGet<LiveEmployeeProfile>(
        `/api/employees/${empId}/profile`,
        session,
        accessToken
      );
      setLiveProfile(profile);
      setAssignComp(competency);
      setSelectedEmpCode(employeeCode);
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : 'Erro ao abrir detalhamento do colaborador.');
    }
  };

  const handleSaveAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessToken || !liveProfile) return;
    const match = assignComp.trim().match(/^(\d{2})\/(\d{4})$/);
    if (!match) {
      setLiveError('Informe a competência de início no formato MM/AAAA.');
      return;
    }
    setLiveError(null);
    setAssignMsg(null);
    try {
      await apiPost(
        `/api/employees/${liveProfile.employee.id}/assignments`,
        session,
        {
          sectorCode: assignSector,
          jobTitle: assignJobTitle,
          validFromMonth: Number(match[1]),
          validFromYear: Number(match[2]),
          ...(assignScheduleId ? { scheduleId: assignScheduleId } : {}),
        },
        accessToken
      );
      setAssignMsg(`Vínculo atualizado a partir de ${assignComp} sem alterar meses anteriores.`);
      await handleOpenProfile(liveProfile.employee.employee_code);
      await loadLiveCosts();
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : 'Erro ao atualizar vínculo.');
    }
  };

  const demoRecords = useMemo(
    () => (accessToken ? [] : getMonthlyRecords(competency)),
    [accessToken, competency]
  );

  const demoFilteredRecords = useMemo(() => {
    if (accessToken) return [];
    return demoRecords.filter((rec) => {
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        if (
          !rec.fullName.toLowerCase().includes(q) &&
          !rec.employeeCode.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      if (sectorFilter !== 'ALL' && rec.sectorCode !== sectorFilter) return false;
      if (jobTitleFilter.trim() && !rec.jobTitle.toLowerCase().includes(jobTitleFilter.trim().toLowerCase())) {
        return false;
      }
      if (categoryFilter === 'HORAS_EXTRAS' && Money.from(rec.horasExtrasTotal).isZero()) return false;
      if (categoryFilter === 'BENEFICIOS_GERAIS' && Money.from(rec.valeAlimentacaoBeneficios).isZero()) return false;
      if (categoryFilter === 'ENCARGOS_PATRONAIS' && Money.from(rec.encargosPatronais).isZero()) return false;

      const targetAmount =
        categoryFilter === 'SALARIO_BASE'
          ? Number(rec.baseSalary)
          : categoryFilter === 'HORAS_EXTRAS'
            ? Number(rec.horasExtrasTotal)
            : categoryFilter === 'BENEFICIOS_GERAIS'
              ? Number(rec.valeAlimentacaoBeneficios)
              : categoryFilter === 'ENCARGOS_PATRONAIS'
                ? Number(rec.encargosPatronais)
                : Number(rec.totalCompanyCost);

      if (minValue !== '' && !Number.isNaN(Number(minValue)) && targetAmount < Number(minValue)) return false;
      if (maxValue !== '' && !Number.isNaN(Number(maxValue)) && targetAmount > Number(maxValue)) return false;
      return true;
    });
  }, [accessToken, demoRecords, searchQuery, sectorFilter, jobTitleFilter, categoryFilter, minValue, maxValue]);

  const demoHistory = useMemo(() => {
    if (accessToken || !selectedEmpCode) return [] as DemoEmployeeMonthlyRecord[];
    const keys: CompetencyKey[] = ['08/2026', '09/2026', '10/2026'];
    return keys
      .map((k) => getMonthlyRecords(k).find((r) => r.employeeCode === selectedEmpCode))
      .filter((r): r is DemoEmployeeMonthlyRecord => Boolean(r));
  }, [accessToken, selectedEmpCode]);

  if (!auth.allowed) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-red-900">
        <div className="flex items-center gap-2 font-semibold">
          <ShieldAlert className="h-5 w-5 text-red-600" aria-hidden="true" />
          Acesso restrito para este perfil
        </div>
        <p className="mt-2 text-sm text-red-800">{auth.reason}</p>
      </div>
    );
  }

  const clearFilters = () => {
    setSearchQuery('');
    setSectorFilter('ALL');
    setJobTitleFilter('');
    setCategoryFilter('ALL');
    setMinValue('');
    setMaxValue('');
  };

  if (accessToken && liveRows.length === 0 && !hasActiveFilters && !liveError) {
    return <EmptyState />;
  }

  const activeSectorsList = accessToken ? liveSectors : SECTORS_LIST;
  const displayedTotal = accessToken
    ? Money.from(liveTotalCost).formatBRL()
    : Money.sum(demoFilteredRecords.map((r) => r.totalCompanyCost)).formatBRL();

  const drawerHistory: DrawerHistoryItem[] =
    accessToken && liveProfile
      ? liveProfile.monthlyHistory.map((h) => ({
          id: h.summary_id,
          competency: `${String(h.month).padStart(2, '0')}/${h.year}`,
          sectorCode: h.sector_code,
          jobTitle: h.job_title,
          baseSalary: h.base_salary,
          additions: h.total_additions,
          totalCompanyCost: h.total_company_cost,
          isPartialMonth: h.is_partial_month,
          partialMonthReason: h.partial_month_reason,
          sourceLabel: `${h.source_filename} · Pág. ${h.source_page}`,
        }))
      : demoHistory.map((h) => ({
          id: `${h.competency}-${h.employeeCode}`,
          competency: h.competency,
          sectorCode: h.sectorCode,
          jobTitle: h.jobTitle,
          baseSalary: h.baseSalary,
          additions: h.horasExtrasTotal,
          totalCompanyCost: h.totalCompanyCost,
          isPartialMonth: h.isPartialMonth,
          partialMonthReason: h.partialMonthReason,
        }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xl font-semibold tracking-tight text-slate-900">Colaboradores</h3>
          <p className="mt-0.5 text-sm text-slate-500">
            Consulte custos individuais, filtre por setor ou faixa salarial e acompanhe o histórico.
          </p>
        </div>
        {hasActiveFilters && (
          <button
            type="button"
            onClick={clearFilters}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Limpar Filtros
          </button>
        )}
      </div>

      {liveError && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900">
          {liveError}
        </div>
      )}

      {/* Filtros Limpos */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <div>
            <label htmlFor="flt-search" className="block text-[11px] font-semibold text-slate-500">
              Nome ou Matrícula
            </label>
            <div className="relative mt-1">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-slate-400" />
              <input
                id="flt-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar..."
                className="w-full rounded-xl border border-slate-200 py-2 pr-3 pl-8.5 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="flt-sector" className="block text-[11px] font-semibold text-slate-500">
              Setor
            </label>
            <select
              id="flt-sector"
              value={sectorFilter}
              onChange={(e) => setSectorFilter(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
            >
              <option value="ALL">Todos os setores</option>
              {activeSectorsList.map((s) => (
                <option key={s.id} value={s.code}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="flt-job" className="block text-[11px] font-semibold text-slate-500">
              Cargo
            </label>
            <input
              id="flt-job"
              type="text"
              value={jobTitleFilter}
              onChange={(e) => setJobTitleFilter(e.target.value)}
              placeholder="Ex: Motorista"
              className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="flt-cat" className="block text-[11px] font-semibold text-slate-500">
              Categoria
            </label>
            <select
              id="flt-cat"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as CategoryFilter)}
              className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
            >
              <option value="ALL">Todas as categorias</option>
              <option value="SALARIO_BASE">Salário Base</option>
              <option value="HORAS_EXTRAS">Horas Extras</option>
              <option value="BENEFICIOS_GERAIS">Vale-Alimentação / Benefícios</option>
            </select>
          </div>

          <div>
            <label htmlFor="flt-period" className="block text-[11px] font-semibold text-slate-500">
              Competência
            </label>
            <select
              id="flt-period"
              value={competency}
              onChange={(e) => onChangeCompetency(e.target.value as CompetencyKey)}
              className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs tabular-nums focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
            >
              {availableCompetencies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <span className="block text-[11px] font-semibold text-slate-500">Faixa de Valor (R$)</span>
            <div className="mt-1 flex gap-1.5">
              <input
                type="number"
                aria-label="Valor mínimo"
                value={minValue}
                onChange={(e) => setMinValue(e.target.value)}
                placeholder="Mín"
                className="w-1/2 rounded-xl border border-slate-200 px-2.5 py-2 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
              />
              <input
                type="number"
                aria-label="Valor máximo"
                value={maxValue}
                onChange={(e) => setMaxValue(e.target.value)}
                placeholder="Máx"
                className="w-1/2 rounded-xl border border-slate-200 px-2.5 py-2 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between border-t border-slate-100 pt-3.5 text-xs text-slate-500">
          <span>
            Exibindo <strong className="text-slate-900">{accessToken ? liveRows.length : demoFilteredRecords.length}</strong> colaboradores em <strong className="text-slate-900">{competency}</strong>
          </span>
          <span className="tabular-nums">
            Total filtrado: <strong className="text-slate-900">{displayedTotal}</strong>
          </span>
        </div>
      </div>

      {/* Tabela de Colaboradores */}
      <div className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-100 text-left text-xs">
            <thead className="bg-slate-50/70 font-semibold text-slate-500">
              <tr>
                <th className="px-6 py-3">Colaborador</th>
                <th className="px-4 py-3">Setor / Cargo</th>
                <th className="px-4 py-3 text-right">Salário</th>
                <th className="px-4 py-3 text-right">Horas Extras</th>
                <th className="px-4 py-3 text-right">Custo/Hora (est.)</th>
                <th className="px-6 py-3 text-right">Custo Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {(accessToken ? liveRows : demoFilteredRecords).map((rec) => {
                const hourly = accessToken
                  ? (rec as LiveCostRow).costPerHourEstimated
                  : (rec as DemoEmployeeMonthlyRecord).hourlyMetrics?.costPerHourEstimated;

                return (
                  <tr
                    key={`${rec.companyCode}-${rec.employeeCode}`}
                    onClick={() => void handleOpenProfile(rec.employeeCode)}
                    className="cursor-pointer transition-colors hover:bg-slate-50/80"
                  >
                    <td className="px-6 py-3.5">
                      <div className="flex items-center gap-3">
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-50 text-[11px] font-bold text-brand-700">
                          {getInitials(rec.fullName)}
                        </div>
                        <div>
                          <p className="font-medium text-slate-900">{rec.fullName}</p>
                          <p className="text-[11px] text-slate-400">Matrícula {rec.employeeCode}</p>
                          {rec.isPartialMonth && (
                            <span
                              role="status"
                              className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800"
                            >
                              <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
                              Mês parcial
                            </span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <span className="inline-flex rounded-full bg-brand-50 px-2.5 py-0.5 text-[11px] font-medium text-brand-700">
                        {rec.sectorName || rec.sectorCode}
                      </span>
                      <p className="mt-0.5 text-slate-500">{rec.jobTitle}</p>
                    </td>
                    <td className="px-4 py-3.5 text-right text-slate-700 tabular-nums">
                      {Money.from(rec.baseSalary).formatBRL()}
                    </td>
                    <td className="px-4 py-3.5 text-right text-amber-700 tabular-nums">
                      {Money.from(rec.horasExtrasTotal).formatBRL()}
                    </td>
                    <td className="px-4 py-3.5 text-right tabular-nums">
                      {rec.isPartialMonth || !hourly ? (
                        <span className="text-[11px] text-amber-700">Mês parcial</span>
                      ) : (
                        <span className="font-medium text-slate-700">
                          {Money.from(hourly).formatBRL()}/h
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-3.5 text-right font-semibold text-slate-900 tabular-nums">
                      {Money.from(rec.totalCompanyCost).formatBRL()}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Drawer Lateral de Perfil & Alteração de Vínculo */}
      <EmployeeDrawer
        open={Boolean(selectedEmpCode) && drawerHistory.length > 0}
        onClose={() => {
          setSelectedEmpCode(null);
          setLiveProfile(null);
          setAssignMsg(null);
        }}
        fullName={
          accessToken && liveProfile
            ? liveProfile.employee.full_name
            : demoHistory[0]?.fullName ?? ''
        }
        employeeCode={
          accessToken && liveProfile
            ? liveProfile.employee.employee_code
            : demoHistory[0]?.employeeCode ?? ''
        }
        companyCode={
          accessToken && liveProfile
            ? liveProfile.employee.company_code
            : demoHistory[0]?.companyCode ?? ''
        }
        scheduleSummary={
          accessToken && liveProfile
            ? `${liveProfile.employee.weekly_hours}h/sem · divisor ${liveProfile.employee.monthly_divisor_hours}h`
            : '44h/sem · divisor 220h'
        }
        history={drawerHistory}
        canEditAssignment={Boolean(accessToken && canManage.allowed)}
        sectors={liveSectors}
        schedules={liveSchedules}
        assignSector={assignSector}
        onChangeAssignSector={setAssignSector}
        assignJobTitle={assignJobTitle}
        onChangeAssignJobTitle={setAssignJobTitle}
        assignScheduleId={assignScheduleId}
        onChangeAssignScheduleId={setAssignScheduleId}
        assignComp={assignComp}
        onChangeAssignComp={setAssignComp}
        onSaveAssignment={handleSaveAssignment}
        assignMsg={assignMsg}
      />
    </div>
  );
}
