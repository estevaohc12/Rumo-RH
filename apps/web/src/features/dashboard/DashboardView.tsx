import { useState, useEffect, useMemo } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Legend,
} from 'recharts';
import {
  TrendingUp,
  TrendingDown,
  Users,
  Clock,
  DollarSign,
  ShieldAlert,
  FileUp,
  FileDown,
  Search,
  Gauge,
  Info,
} from 'lucide-react';
import { Money, authorizeAction, type AuthSessionContext } from '@rumo-rh/shared';
import {
  getMonthlyRecords,
  getPeriodSummary,
  type CompetencyKey,
  type DemoEmployeeMonthlyRecord,
} from '../../data/syntheticLoader.js';
import { EmptyState } from '../../components/EmptyState.js';
import {
  EmployeeDrawer,
  getInitials,
  type DrawerHistoryItem,
} from '../../components/EmployeeDrawer.js';
import { apiGet } from '../../lib/apiClient.js';
import type { NavTab } from '../../components/Layout.js';

interface DashboardViewProps {
  session: AuthSessionContext;
  competency: CompetencyKey;
  accessToken?: string | null;
  onNavigateTab?: (tab: NavTab) => void;
}

interface LiveDashboardPayload {
  headcount?: number;
  totalCompanyCost: string;
  avgCostPerEmployee?: string;
  horasExtrasTotal?: string;
  horasExtrasSharePct?: string;
  baseSalaryTotal?: string;
  valeAlimentacaoTotal?: string;
  sectorBreakdown: Array<{
    sectorCode: string;
    sectorName: string;
    totalCost: string;
    headcount: number;
  }>;
}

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

const CATEGORY_COLORS = ['#6800f8', '#f59e0b', '#9d5cff', '#94a3b8'];

export function DashboardView({
  session,
  competency,
  accessToken,
  onNavigateTab,
}: DashboardViewProps) {
  const auth = authorizeAction(session, 'costs:view_aggregated_dashboard', true);
  const canViewIndividual = authorizeAction(session, 'costs:view_individual_salary', true).allowed;
  const canImport = authorizeAction(session, 'imports:upload', true).allowed;

  const [sectorFilter, setSectorFilter] = useState('ALL');
  const [tableSearch, setTableSearch] = useState('');

  // Estado real (quando accessToken !== null)
  const [liveEmpty, setLiveEmpty] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveDash, setLiveDash] = useState<LiveDashboardPayload | null>(null);
  const [liveRows, setLiveRows] = useState<LiveCostRow[]>([]);

  // Drawer de colaborador
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerEmp, setDrawerEmp] = useState<{
    fullName: string;
    employeeCode: string;
    companyCode: string;
    scheduleSummary?: string;
    history: DrawerHistoryItem[];
  } | null>(null);

  useEffect(() => {
    if (!accessToken || !auth.allowed) {
      setLiveDash(null);
      setLiveRows([]);
      setLiveEmpty(false);
      setLiveError(null);
      return;
    }
    const [mStr, yStr] = competency.split('/');
    if (!mStr || !yStr) {
      setLiveEmpty(true);
      setLiveDash(null);
      setLiveRows([]);
      return;
    }

    const dashUrl = `/api/analytics/dashboard?year=${Number(yStr)}&month=${Number(mStr)}`;
    const costsUrl = `/api/analytics/costs?year=${Number(yStr)}&month=${Number(mStr)}`;

    Promise.all([
      apiGet<LiveDashboardPayload>(dashUrl, session, accessToken),
      canViewIndividual
        ? apiGet<{ rows: LiveCostRow[] }>(costsUrl, session, accessToken).catch(() => ({ rows: [] }))
        : Promise.resolve({ rows: [] as LiveCostRow[] }),
    ])
      .then(([dashData, costsData]) => {
        setLiveError(null);
        if (
          !dashData ||
          dashData.sectorBreakdown.length === 0 ||
          (dashData.headcount !== undefined && dashData.headcount === 0)
        ) {
          setLiveEmpty(true);
          setLiveDash(null);
          setLiveRows([]);
        } else {
          setLiveEmpty(false);
          setLiveDash(dashData);
          setLiveRows(costsData.rows ?? []);
        }
      })
      .catch((err) => {
        setLiveError(err instanceof Error ? err.message : 'Não foi possível carregar os indicadores.');
      });
  }, [accessToken, auth.allowed, canViewIndividual, competency, session]);

  const handleOpenEmployeeDrawer = async (employeeCode: string) => {
    if (accessToken) {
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
        setDrawerEmp({
          fullName: profile.employee.full_name,
          employeeCode: profile.employee.employee_code,
          companyCode: profile.employee.company_code,
          scheduleSummary: `${profile.employee.weekly_hours}h/sem · divisor ${profile.employee.monthly_divisor_hours}h`,
          history: profile.monthlyHistory.map((h) => ({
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
          })),
        });
        setDrawerOpen(true);
      } catch {
        // Silencioso em caso de indisponibilidade pontual
      }
      return;
    }

    // Modo Demonstração
    const keys: CompetencyKey[] = ['08/2026', '09/2026', '10/2026'];
    const hist = keys
      .map((k) => getMonthlyRecords(k).find((r) => r.employeeCode === employeeCode))
      .filter((r): r is DemoEmployeeMonthlyRecord => Boolean(r));
    if (hist.length === 0) return;

    const first = hist[0]!;
    setDrawerEmp({
      fullName: first.fullName,
      employeeCode: first.employeeCode,
      companyCode: first.companyCode,
      scheduleSummary: '44h/sem · divisor 220h',
      history: hist.map((h) => ({
        id: `${h.competency}-${h.employeeCode}`,
        competency: h.competency,
        sectorCode: h.sectorCode,
        jobTitle: h.jobTitle,
        baseSalary: h.baseSalary,
        additions: h.horasExtrasTotal,
        totalCompanyCost: h.totalCompanyCost,
        isPartialMonth: h.isPartialMonth,
        partialMonthReason: h.partialMonthReason,
      })),
    });
    setDrawerOpen(true);
  };

  // Preparação unificada dos dados da tabela executiva
  const unifiedRows = useMemo(() => {
    if (accessToken) {
      return liveRows.map((r) => ({
        key: `${r.companyCode}:${r.employeeCode}`,
        companyCode: r.companyCode,
        employeeCode: r.employeeCode,
        fullName: r.fullName,
        sectorCode: r.sectorCode,
        sectorName: r.sectorName,
        jobTitle: r.jobTitle,
        baseSalary: r.baseSalary,
        valeAlimentacao: r.valeAlimentacaoBeneficios ?? '0.00',
        horasExtras: r.horasExtrasTotal,
        totalCost: r.totalCompanyCost,
        costPerHour: r.costPerHourEstimated,
        isPartialMonth: r.isPartialMonth,
      }));
    }
    const restrictedSectorId =
      session.role === 'consulta_restrita' ? (session.sectorId ?? 'sector-usina-uuid') : null;
    let demo = getMonthlyRecords(competency);
    if (restrictedSectorId) {
      demo = demo.filter((r) => r.sectorId === restrictedSectorId);
    }
    return demo.map((r) => ({
      key: `${r.companyCode}:${r.employeeCode}`,
      companyCode: r.companyCode,
      employeeCode: r.employeeCode,
      fullName: r.fullName,
      sectorCode: r.sectorCode,
      sectorName: r.sectorName,
      jobTitle: r.jobTitle,
      baseSalary: r.baseSalary,
      valeAlimentacao: r.valeAlimentacaoBeneficios,
      horasExtras: r.horasExtrasTotal,
      totalCost: r.totalCompanyCost,
      costPerHour: r.hourlyMetrics?.costPerHourEstimated ?? null,
      isPartialMonth: r.isPartialMonth,
    }));
  }, [accessToken, competency, liveRows, session.role, session.sectorId]);

  const availableSectors = useMemo(() => {
    if (accessToken && liveDash) {
      return liveDash.sectorBreakdown.map((s) => ({ code: s.sectorCode, name: s.sectorName }));
    }
    const map = new Map<string, string>();
    for (const r of unifiedRows) {
      map.set(r.sectorCode, r.sectorName);
    }
    return Array.from(map.entries()).map(([code, name]) => ({ code, name }));
  }, [accessToken, liveDash, unifiedRows]);

  const filteredRows = useMemo(() => {
    return unifiedRows.filter((r) => {
      if (sectorFilter !== 'ALL' && r.sectorCode !== sectorFilter) return false;
      if (tableSearch.trim()) {
        const q = tableSearch.trim().toLowerCase();
        if (
          !r.fullName.toLowerCase().includes(q) &&
          !r.employeeCode.toLowerCase().includes(q) &&
          !r.sectorName.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [unifiedRows, sectorFilter, tableSearch]);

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

  if (accessToken && liveError) {
    return (
      <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-900">
        {liveError}
      </div>
    );
  }

  if (accessToken && liveEmpty) {
    return (
      <EmptyState
        onImportClick={canImport && onNavigateTab ? () => onNavigateTab('import_preview') : undefined}
      />
    );
  }

  const formatBRL = (val: string | number) => Money.from(val).formatBRL();

  // KPIs unificados (Real quando accessToken !== null; Demo quando sem login)
  let totalCostStr = '0.00';
  let headcount = 0;
  let avgCostStr = '0.00';
  let heTotalStr = '0.00';
  let heSharePct = '0.0';
  let baseSalaryTotalNum = 0;
  let vaTotalNum = 0;
  let encargosOutrosNum = 0;
  let variationPct: string | null = null;
  let variationPositive = false;

  if (accessToken && liveDash) {
    const sectorRows =
      sectorFilter === 'ALL'
        ? filteredRows
        : unifiedRows.filter((r) => r.sectorCode === sectorFilter);

    if (sectorFilter !== 'ALL' && sectorRows.length > 0) {
      const totalCents = Money.sum(sectorRows.map((r) => r.totalCost)).toCents();
      const heCents = Money.sum(sectorRows.map((r) => r.horasExtras)).toCents();
      totalCostStr = (totalCents / 100).toFixed(2);
      headcount = sectorRows.length;
      avgCostStr = (totalCents / headcount / 100).toFixed(2);
      heTotalStr = (heCents / 100).toFixed(2);
      heSharePct = totalCents > 0 ? ((heCents / totalCents) * 100).toFixed(1) : '0.0';
      baseSalaryTotalNum = Money.sum(sectorRows.map((r) => r.baseSalary)).toCents() / 100;
      vaTotalNum = Money.sum(sectorRows.map((r) => r.valeAlimentacao)).toCents() / 100;
      encargosOutrosNum = Math.max(0, totalCents / 100 - baseSalaryTotalNum - heCents / 100 - vaTotalNum);
    } else {
      totalCostStr = liveDash.totalCompanyCost;
      headcount =
        liveDash.headcount ??
        liveDash.sectorBreakdown.reduce((acc, s) => acc + s.headcount, 0);
      avgCostStr =
        liveDash.avgCostPerEmployee ??
        (headcount > 0 ? (Money.from(totalCostStr).toCents() / headcount / 100).toFixed(2) : '0.00');
      heTotalStr =
        liveDash.horasExtrasTotal ??
        (Money.sum(liveRows.map((r) => r.horasExtrasTotal)).toCents() / 100).toFixed(2);
      const totalCents = Money.from(totalCostStr).toCents();
      const heCents = Money.from(heTotalStr).toCents();
      heSharePct =
        liveDash.horasExtrasSharePct ??
        (totalCents > 0 ? ((heCents / totalCents) * 100).toFixed(1) : '0.0');
      baseSalaryTotalNum = liveDash.baseSalaryTotal
        ? Number(liveDash.baseSalaryTotal)
        : Money.sum(liveRows.map((r) => r.baseSalary)).toCents() / 100;
      vaTotalNum = liveDash.valeAlimentacaoTotal
        ? Number(liveDash.valeAlimentacaoTotal)
        : Money.sum(liveRows.map((r) => r.valeAlimentacaoBeneficios ?? '0.00')).toCents() / 100;
      encargosOutrosNum = Math.max(0, totalCents / 100 - baseSalaryTotalNum - heCents / 100 - vaTotalNum);
    }
  } else {
    const restrictedSectorId =
      session.role === 'consulta_restrita' ? (session.sectorId ?? 'sector-usina-uuid') : null;
    const demoSummary = getPeriodSummary(competency, restrictedSectorId);
    if (sectorFilter !== 'ALL') {
      const secRows = unifiedRows.filter((r) => r.sectorCode === sectorFilter);
      const totalCents = Money.sum(secRows.map((r) => r.totalCost)).toCents();
      const heCents = Money.sum(secRows.map((r) => r.horasExtras)).toCents();
      totalCostStr = (totalCents / 100).toFixed(2);
      headcount = secRows.length;
      avgCostStr = headcount > 0 ? (totalCents / headcount / 100).toFixed(2) : '0.00';
      heTotalStr = (heCents / 100).toFixed(2);
      heSharePct = totalCents > 0 ? ((heCents / totalCents) * 100).toFixed(1) : '0.0';
      baseSalaryTotalNum = Money.sum(secRows.map((r) => r.baseSalary)).toCents() / 100;
      vaTotalNum = Money.sum(secRows.map((r) => r.valeAlimentacao)).toCents() / 100;
      encargosOutrosNum = Math.max(0, totalCents / 100 - baseSalaryTotalNum - heCents / 100 - vaTotalNum);
    } else {
      totalCostStr = demoSummary.totalCost;
      headcount = demoSummary.headcount;
      avgCostStr = demoSummary.avgCost;
      heTotalStr = demoSummary.horasExtrasTotal;
      heSharePct = demoSummary.horasExtrasSharePct;
      baseSalaryTotalNum = Number(demoSummary.baseSalaryTotal);
      vaTotalNum = Number(demoSummary.valeAlimentacaoTotal);
      encargosOutrosNum = Number(demoSummary.encargosEOutrosTotal);

      const prevComp: CompetencyKey | null =
        competency === '10/2026' ? '09/2026' : competency === '09/2026' ? '08/2026' : null;
      if (prevComp) {
        const prevSummary = getPeriodSummary(prevComp, restrictedSectorId);
        const currCents = Money.from(demoSummary.totalCost).toCents();
        const prevCents = Money.from(prevSummary.totalCost).toCents();
        if (prevCents > 0) {
          const diffPct = ((currCents - prevCents) / prevCents) * 100;
          variationPositive = diffPct >= 0;
          variationPct = `${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(1)}% vs ${prevComp}`;
        }
      }
    }
  }

  // Custo Médio por Hora (Estimado) a partir de colaboradores sem mês parcial
  const hourlyEligible = filteredRows.filter((r) => !r.isPartialMonth && r.costPerHour);
  const avgHourlyEstimated =
    hourlyEligible.length > 0
      ? (
          hourlyEligible.reduce((acc, r) => acc + Number(r.costPerHour), 0) /
          hourlyEligible.length
        ).toFixed(2)
      : null;

  // Dados dos gráficos
  const periodComparisonData = accessToken
    ? [
        {
          competencia: competency,
          custoTotal: Number(totalCostStr),
          horasExtras: Number(heTotalStr),
        },
      ]
    : (['08/2026', '09/2026', '10/2026'] as CompetencyKey[]).map((p) => {
        const restrictedSectorId =
          session.role === 'consulta_restrita' ? (session.sectorId ?? 'sector-usina-uuid') : null;
        const s = getPeriodSummary(p, restrictedSectorId);
        return {
          competencia: p,
          custoTotal: Number(s.totalCost),
          horasExtras: Number(s.horasExtrasTotal),
        };
      });

  const categoryDistributionData = [
    { name: 'Salário Base', value: Number(baseSalaryTotalNum.toFixed(2)) },
    { name: 'Horas Extras', value: Number(heTotalStr) },
    { name: 'Benefícios / VA', value: Number(vaTotalNum.toFixed(2)) },
    { name: 'Encargos e Outros', value: Number(encargosOutrosNum.toFixed(2)) },
  ].filter((d) => d.value > 0);

  return (
    <div className="space-y-6">
      {/* Barra Executiva de Contexto e Ação Rápida */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xl font-semibold tracking-tight text-slate-900">
            Resumo Executivo · {competency || 'Competência'}
          </h3>
          <p className="mt-0.5 text-sm text-slate-500">
            Consolidado de custos de pessoal, composição de folha e indicadores por colaborador.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {availableSectors.length > 1 && (
            <select
              aria-label="Filtrar visão geral por setor"
              value={sectorFilter}
              onChange={(e) => setSectorFilter(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 shadow-2xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
            >
              <option value="ALL">Todos os setores</option>
              {availableSectors.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.name}
                </option>
              ))}
            </select>
          )}

          {onNavigateTab && (
            <button
              type="button"
              onClick={() => onNavigateTab(canImport ? 'import_preview' : 'reports')}
              className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2"
            >
              {canImport ? (
                <>
                  <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                  Importar Ficha
                </>
              ) : (
                <>
                  <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                  Exportar Relatório
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {session.role === 'consulta_restrita' && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 shadow-2xs">
          Exibindo indicadores consolidados exclusivamente para o seu setor autorizado.
        </div>
      )}

      {/* 4 KPI Cards de Alto Padrão */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* KPI 1: Custo Total */}
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Custo Total</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
              <DollarSign className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-3 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {formatBRL(totalCostStr)}
          </p>
          <div className="mt-2 flex items-center gap-2">
            {variationPct ? (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  variationPositive
                    ? 'bg-amber-50 text-amber-700'
                    : 'bg-emerald-50 text-emerald-700'
                }`}
              >
                {variationPositive ? (
                  <TrendingUp className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <TrendingDown className="h-3 w-3" aria-hidden="true" />
                )}
                {variationPct}
              </span>
            ) : (
              <span className="text-xs text-slate-400">Competência {competency}</span>
            )}
          </div>
        </div>

        {/* KPI 2: Colaboradores Ativos */}
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Colaboradores Ativos</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
              <Users className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-3 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {headcount}
          </p>
          <p className="mt-2 text-xs text-slate-500 tabular-nums">
            Média de <strong className="font-semibold text-slate-700">{formatBRL(avgCostStr)}</strong> / colaborador
          </p>
        </div>

        {/* KPI 3: Custo Médio por Hora (Estimado) */}
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500">
              Custo Médio por Hora
              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                Estimado
              </span>
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
              <Gauge className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-3 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {avgHourlyEstimated ? `${formatBRL(avgHourlyEstimated)}/h` : '—'}
          </p>
          <p className="mt-2 text-xs text-slate-500">
            Baseado na jornada mensal (exclui meses parciais)
          </p>
        </div>

        {/* KPI 4: Participação de Horas Extras */}
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Participação de Horas Extras</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
              <Clock className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mt-3 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {heSharePct}%
          </p>
          <p className="mt-2 text-xs text-slate-500 tabular-nums">
            Total em horas extras: <strong className="font-semibold text-amber-700">{formatBRL(heTotalStr)}</strong>
          </p>
        </div>
      </div>

      {/* Gráficos */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Evolução de Custos */}
        <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] lg:col-span-7">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-sm font-semibold text-slate-900">Evolução de Custos</h4>
              <p className="mt-0.5 text-xs text-slate-500">
                Comparativo entre custo total da folha e parcela de horas extras
              </p>
            </div>
          </div>
          <div className="mt-5 h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={periodComparisonData} barGap={8}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis dataKey="competencia" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#64748b' }} />
                <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#94a3b8' }} />
                <Tooltip
                  cursor={{ fill: '#f8fafc' }}
                  contentStyle={{
                    borderRadius: '12px',
                    border: '1px solid #e2e8f0',
                    boxShadow: '0 4px 12px rgba(15,23,42,0.08)',
                    fontSize: '12px',
                  }}
                  formatter={(value: number) => formatBRL(value)}
                />
                <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '12px' }} />
                <Bar dataKey="custoTotal" name="Custo Total" fill="#6800f8" radius={[8, 8, 0, 0]} maxBarSize={48} />
                <Bar dataKey="horasExtras" name="Horas Extras" fill="#f59e0b" radius={[8, 8, 0, 0]} maxBarSize={48} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Donut Composição do Custo */}
        <div className="flex flex-col rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] lg:col-span-5">
          <div>
            <h4 className="text-sm font-semibold text-slate-900">Composição do Custo</h4>
            <p className="mt-0.5 text-xs text-slate-500">
              Distribuição proporcional da competência {competency}
            </p>
          </div>
          <div className="mt-4 h-64 w-full flex-1">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={categoryDistributionData}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={58}
                  outerRadius={86}
                  paddingAngle={3}
                >
                  {categoryDistributionData.map((entry, idx) => (
                    <Cell key={entry.name} fill={CATEGORY_COLORS[idx % CATEGORY_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    borderRadius: '12px',
                    border: '1px solid #e2e8f0',
                    boxShadow: '0 4px 12px rgba(15,23,42,0.08)',
                    fontSize: '12px',
                  }}
                  formatter={(value: number) => formatBRL(value)}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-3 flex items-center gap-1.5 rounded-xl bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
            <Info className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden="true" />
            <span>Vale-Transporte: pendente com a contabilidade</span>
          </div>
        </div>
      </div>

      {/* Tabela Executiva Direta: Resumo por Colaborador */}
      {canViewIndividual && (
        <div className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-6 py-4">
            <div>
              <h4 className="text-sm font-semibold text-slate-900">
                Resumo por Colaborador
              </h4>
              <p className="mt-0.5 text-xs text-slate-500">
                Clique em qualquer linha para abrir o histórico e detalhamento completo
              </p>
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={tableSearch}
                onChange={(e) => setTableSearch(e.target.value)}
                placeholder="Buscar colaborador ou matrícula..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2 pr-3 pl-8.5 text-xs text-slate-900 transition-colors focus:border-brand-600 focus:bg-white focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-100 text-left text-xs">
              <thead className="bg-slate-50/70 font-semibold text-slate-500">
                <tr>
                  <th className="px-6 py-3">Colaborador</th>
                  <th className="px-4 py-3">Setor</th>
                  <th className="px-4 py-3 text-right">Salário</th>
                  <th className="px-4 py-3 text-right">Vale-Alimentação</th>
                  <th className="px-4 py-3 text-right">Horas Extras</th>
                  <th className="px-4 py-3 text-right">Custo Total</th>
                  <th className="px-6 py-3 text-right">Custo/Hora (est.)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-8 text-center text-slate-400">
                      Nenhum colaborador encontrado com os filtros aplicados.
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row) => (
                    <tr
                      key={row.key}
                      onClick={() => void handleOpenEmployeeDrawer(row.employeeCode)}
                      className="cursor-pointer transition-colors hover:bg-slate-50/80"
                    >
                      <td className="px-6 py-3.5">
                        <div className="flex items-center gap-3">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-50 text-[11px] font-bold text-brand-700">
                            {getInitials(row.fullName)}
                          </div>
                          <div>
                            <p className="font-medium text-slate-900">{row.fullName}</p>
                            <p className="text-[11px] text-slate-400">Matrícula {row.employeeCode}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <span className="inline-flex rounded-full bg-brand-50 px-2.5 py-0.5 text-[11px] font-medium text-brand-700">
                          {row.sectorName || row.sectorCode}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-right text-slate-700 tabular-nums">
                        {formatBRL(row.baseSalary)}
                      </td>
                      <td className="px-4 py-3.5 text-right text-slate-700 tabular-nums">
                        {formatBRL(row.valeAlimentacao)}
                      </td>
                      <td className="px-4 py-3.5 text-right text-amber-700 tabular-nums">
                        {formatBRL(row.horasExtras)}
                      </td>
                      <td className="px-4 py-3.5 text-right font-semibold text-slate-900 tabular-nums">
                        {formatBRL(row.totalCost)}
                      </td>
                      <td className="px-6 py-3.5 text-right tabular-nums">
                        {row.isPartialMonth || !row.costPerHour ? (
                          <span className="inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">
                            Mês parcial
                          </span>
                        ) : (
                          <span className="font-medium text-slate-700">
                            {formatBRL(row.costPerHour)}/h
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Slide-over Drawer de Detalhamento do Colaborador */}
      <EmployeeDrawer
        open={drawerOpen && Boolean(drawerEmp)}
        onClose={() => setDrawerOpen(false)}
        fullName={drawerEmp?.fullName ?? ''}
        employeeCode={drawerEmp?.employeeCode ?? ''}
        companyCode={drawerEmp?.companyCode ?? ''}
        scheduleSummary={drawerEmp?.scheduleSummary}
        history={drawerEmp?.history ?? []}
      />
    </div>
  );
}
