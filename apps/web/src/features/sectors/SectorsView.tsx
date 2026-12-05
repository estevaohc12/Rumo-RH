import { useState, useEffect, useCallback } from 'react';
import { ShieldAlert, Settings } from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { Money, authorizeAction, type AuthSessionContext } from '@rumo-rh/shared';
import {
  SECTORS_LIST,
  getMonthlyRecords,
  type CompetencyKey,
} from '../../data/syntheticLoader.js';
import { EmptyState } from '../../components/EmptyState.js';
import { apiGet } from '../../lib/apiClient.js';

interface SectorsViewProps {
  session: AuthSessionContext;
  competency: CompetencyKey;
  accessToken?: string | null;
  onOpenSettings?: () => void;
}

interface SectorBreakdownRow {
  sectorCode: string;
  sectorName: string;
  headcount: number;
  totalCost: string;
  avgCostPerEmployee: string;
  horasExtras?: string;
}

export function SectorsView({
  session,
  competency,
  accessToken,
  onOpenSettings,
}: SectorsViewProps) {
  const auth = authorizeAction(session, 'costs:view_aggregated_dashboard', true);
  const canManage = authorizeAction(session, 'sectors:manage', true);

  const [liveBreakdown, setLiveBreakdown] = useState<SectorBreakdownRow[]>([]);
  const [liveError, setLiveError] = useState<string | null>(null);

  const loadLiveData = useCallback(async () => {
    if (!accessToken || !auth.allowed) return;
    setLiveError(null);
    try {
      const [mStr, yStr] = competency.split('/');
      if (!mStr || !yStr) {
        setLiveBreakdown([]);
        return;
      }
      const dashRes = await apiGet<{ sectorBreakdown: SectorBreakdownRow[] }>(
        `/api/analytics/dashboard?year=${Number(yStr)}&month=${Number(mStr)}`,
        session,
        accessToken
      );
      setLiveBreakdown(dashRes.sectorBreakdown ?? []);
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : 'Não foi possível carregar os setores.');
    }
  }, [accessToken, auth.allowed, competency, session]);

  useEffect(() => {
    if (accessToken) {
      void loadLiveData();
    }
  }, [accessToken, loadLiveData]);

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
      <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900">
        {liveError}
      </div>
    );
  }

  if (accessToken && liveBreakdown.length === 0) {
    return <EmptyState />;
  }

  const rows: SectorBreakdownRow[] = accessToken
    ? liveBreakdown
    : (() => {
        const restrictedSectorId =
          session.role === 'consulta_restrita' ? (session.sectorId ?? 'sector-usina-uuid') : null;
        const visibleSectors = restrictedSectorId
          ? SECTORS_LIST.filter((s) => s.id === restrictedSectorId)
          : SECTORS_LIST;
        const records = getMonthlyRecords(competency);
        return visibleSectors.map((sector) => {
          const secRecords = records.filter((r) => r.sectorId === sector.id);
          const total = Money.sum(secRecords.map((r) => r.totalCompanyCost));
          const he = Money.sum(secRecords.map((r) => r.horasExtrasTotal));
          const avg =
            secRecords.length > 0 ? (total.toCents() / secRecords.length / 100).toFixed(2) : '0.00';
          return {
            sectorCode: sector.code,
            sectorName: sector.name,
            headcount: secRecords.length,
            totalCost: (total.toCents() / 100).toFixed(2),
            avgCostPerEmployee: avg,
            horasExtras: (he.toCents() / 100).toFixed(2),
          };
        });
      })();

  const chartData = rows.map((r) => ({
    setor: r.sectorName || r.sectorCode,
    custoTotal: Number(r.totalCost),
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xl font-semibold tracking-tight text-slate-900">
            Custos por Setor · {competency}
          </h3>
          <p className="mt-0.5 text-sm text-slate-500">
            Distribuição consolidada de custos respeitando o setor vigente de cada competência.
          </p>
        </div>

        {canManage.allowed && onOpenSettings && (
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 shadow-2xs transition-colors hover:bg-slate-50 hover:text-slate-900"
          >
            <Settings className="h-3.5 w-3.5 text-brand-600" aria-hidden="true" />
            Gerenciar Setores e Planilha de Apoio
          </button>
        )}
      </div>

      {/* Gráfico Horizontal por Setor */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <h4 className="text-sm font-semibold text-slate-900">Comparativo entre Setores</h4>
        <div className="mt-4 h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} layout="vertical" margin={{ left: 20 }}>
              <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#f1f5f9" />
              <XAxis type="number" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#94a3b8' }} />
              <YAxis dataKey="setor" type="category" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#475569' }} width={140} />
              <Tooltip
                cursor={{ fill: '#f8fafc' }}
                contentStyle={{
                  borderRadius: '12px',
                  border: '1px solid #e2e8f0',
                  boxShadow: '0 4px 12px rgba(15,23,42,0.08)',
                  fontSize: '12px',
                }}
                formatter={(value: number) => Money.from(value).formatBRL()}
              />
              <Bar dataKey="custoTotal" name="Custo Total" fill="#6800f8" radius={[0, 8, 8, 0]} maxBarSize={28} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Tabela Consolidada */}
      <div className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-100 text-left text-xs">
            <thead className="bg-slate-50/70 font-semibold text-slate-500">
              <tr>
                <th className="px-6 py-3">Setor</th>
                <th className="px-4 py-3 text-right">Colaboradores</th>
                <th className="px-4 py-3 text-right">Custo Médio</th>
                <th className="px-6 py-3 text-right">Custo Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {rows.map((r) => (
                <tr key={r.sectorCode} className="hover:bg-slate-50/70">
                  <td className="px-6 py-3.5 font-medium text-slate-900">
                    <span className="mr-2.5 inline-flex rounded-full bg-brand-50 px-2.5 py-0.5 text-[11px] font-semibold text-brand-700">
                      {r.sectorCode}
                    </span>
                    {r.sectorName}
                  </td>
                  <td className="px-4 py-3.5 text-right text-slate-700 tabular-nums">{r.headcount}</td>
                  <td className="px-4 py-3.5 text-right text-slate-700 tabular-nums">
                    {Money.from(r.avgCostPerEmployee).formatBRL()}
                  </td>
                  <td className="px-6 py-3.5 text-right font-semibold text-slate-900 tabular-nums">
                    {Money.from(r.totalCost).formatBRL()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
