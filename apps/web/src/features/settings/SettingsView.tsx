import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Search,
  Clock,
  Building2,
  BookOpen,
  PlusCircle,
  UploadCloud,
  AlertTriangle,
  ShieldAlert,
} from 'lucide-react';
import {
  PROVISIONAL_RUBRIC_CATALOG_V1,
  authorizeAction,
  type AuthSessionContext,
} from '@rumo-rh/shared';
import { SECTORS_LIST } from '../../data/syntheticLoader.js';
import { apiGet, apiPost, apiUploadFormData } from '../../lib/apiClient.js';

interface SettingsViewProps {
  session: AuthSessionContext;
  accessToken?: string | null;
}

type SettingsSubTab = 'rubrics' | 'schedules' | 'sectors';

interface LiveRubric {
  id: string;
  version: number;
  rubric_code: string;
  description: string;
  nature: 'provento' | 'desconto' | 'informativa';
  category_code: string;
  enters_cost: boolean;
  accounting_rule_status: string;
  is_active: boolean;
}

interface LiveSector {
  id: string;
  code: string;
  name: string;
}

interface LiveSchedule {
  id: string;
  code: string;
  name: string;
  entry_time: string;
  exit_time: string;
  break_minutes: number;
  daily_hours: string;
  weekly_hours: string;
  monthly_divisor_hours: string;
}

const CATEGORY_LABELS: Record<string, string> = {
  SALARIO_BASE: 'Salário Base',
  HORAS_EXTRAS: 'Horas Extras',
  BENEFICIOS_GERAIS: 'Benefícios',
  DESCONTOS_FOLHA: 'Descontos',
  INFORMATIVA_BASE: 'Informativa',
  ENCARGOS_PATRONAIS: 'Encargos',
};

export function SettingsView({ session, accessToken }: SettingsViewProps) {
  const canReadCatalog = authorizeAction(session, 'costs:view_individual_salary', true).allowed;
  const canManageRubrics = authorizeAction(session, 'rubrics:manage', true).allowed;
  const canManageSectors = authorizeAction(session, 'sectors:manage', true).allowed;

  const [subTab, setSubTab] = useState<SettingsSubTab>('rubrics');
  const [rubricSearch, setRubricSearch] = useState('');
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Estado real
  const [liveRubrics, setLiveRubrics] = useState<LiveRubric[]>([]);
  const [liveSectors, setLiveSectors] = useState<LiveSector[]>([]);
  const [liveSchedules, setLiveSchedules] = useState<LiveSchedule[]>([]);

  // Formulário Rubrica
  const [rubCode, setRubCode] = useState('');
  const [rubDesc, setRubDesc] = useState('');
  const [rubNature, setRubNature] = useState<'provento' | 'desconto' | 'informativa'>('provento');
  const [rubCategory, setRubCategory] = useState('HORAS_EXTRAS');
  const [rubEntersCost, setRubEntersCost] = useState(true);

  // Formulário Setor / Cargo / Planilha
  const [newSecCode, setNewSecCode] = useState('');
  const [newSecName, setNewSecName] = useState('');
  const [newJobCode, setNewJobCode] = useState('');
  const [newJobName, setNewJobName] = useState('');
  const [supportFile, setSupportFile] = useState<File | null>(null);

  // Formulário Jornada
  const [schCode, setSchCode] = useState('');
  const [schName, setSchName] = useState('');
  const [schEntry, setSchEntry] = useState('07:00');
  const [schExit, setSchExit] = useState('16:48');
  const [schBreak, setSchBreak] = useState('60');

  const loadSettingsData = useCallback(async () => {
    if (!accessToken || !canReadCatalog) return;
    setErrorMsg(null);
    try {
      const [rubRes, secRes, schRes] = await Promise.all([
        apiGet<{ rubrics: LiveRubric[] }>('/api/rubrics', session, accessToken),
        apiGet<{ sectors: LiveSector[] }>('/api/sectors', session, accessToken),
        apiGet<{ schedules: LiveSchedule[] }>('/api/schedules', session, accessToken),
      ]);
      setLiveRubrics(rubRes.rubrics.filter((r) => r.is_active));
      setLiveSectors(secRes.sectors);
      setLiveSchedules(schRes.schedules);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Não foi possível carregar as configurações.');
    }
  }, [accessToken, canReadCatalog, session]);

  useEffect(() => {
    if (accessToken) {
      void loadSettingsData();
    }
  }, [accessToken, loadSettingsData]);

  const displayedRubrics = useMemo(() => {
    const base = accessToken
      ? liveRubrics.map((r) => ({
          code: r.rubric_code,
          description: r.description,
          nature: r.nature,
          costCategoryCode: r.category_code,
          entersCost: r.enters_cost,
        }))
      : PROVISIONAL_RUBRIC_CATALOG_V1.rubrics;

    if (!rubricSearch.trim()) return base;
    const q = rubricSearch.trim().toLowerCase();
    return base.filter(
      (r) =>
        r.code.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        (CATEGORY_LABELS[r.costCategoryCode] ?? r.costCategoryCode).toLowerCase().includes(q)
    );
  }, [accessToken, liveRubrics, rubricSearch]);

  if (!canReadCatalog) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-red-900">
        <div className="flex items-center gap-2 font-semibold">
          <ShieldAlert className="h-5 w-5 text-red-600" aria-hidden="true" />
          Acesso restrito para este perfil
        </div>
        <p className="mt-2 text-sm text-red-800">
          As configurações de rubricas, jornadas e setores estão disponíveis apenas para Diretoria e Gestão de RH.
        </p>
      </div>
    );
  }

  const handleToggleRubricEntersCost = async (rub: {
    code: string;
    description: string;
    nature: 'provento' | 'desconto' | 'informativa';
    costCategoryCode: string;
    entersCost: boolean;
  }) => {
    if (!accessToken || !canManageRubrics) return;
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      await apiPost(
        '/api/rubrics/versions',
        session,
        {
          rubricCode: rub.code,
          description: rub.description,
          nature: rub.nature,
          costCategoryCode: rub.costCategoryCode,
          entersCost: !rub.entersCost,
        },
        accessToken
      );
      setFeedbackMsg(
        `Regra da rubrica ${rub.code} atualizada com sucesso (${!rub.entersCost ? 'entra no custo' : 'fora do custo'}).`
      );
      await loadSettingsData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao atualizar regra da rubrica.');
    }
  };

  const handleSaveRubric = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessToken) return;
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      await apiPost(
        '/api/rubrics/versions',
        session,
        {
          rubricCode: rubCode,
          description: rubDesc,
          nature: rubNature,
          costCategoryCode: rubCategory,
          entersCost: rubEntersCost,
        },
        accessToken
      );
      setRubCode('');
      setRubDesc('');
      setFeedbackMsg('Rubrica salva e atualizada no catálogo.');
      await loadSettingsData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar rubrica.');
    }
  };

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessToken) return;
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      await apiPost(
        '/api/schedules',
        session,
        {
          code: schCode,
          name: schName,
          entryTime: schEntry,
          exitTime: schExit,
          breakMinutes: Number(schBreak),
        },
        accessToken
      );
      setSchCode('');
      setSchName('');
      setFeedbackMsg('Jornada cadastrada com sucesso.');
      await loadSettingsData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao cadastrar jornada.');
    }
  };

  const handleCreateSector = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessToken) return;
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      await apiPost('/api/sectors', session, { code: newSecCode, name: newSecName }, accessToken);
      setNewSecCode('');
      setNewSecName('');
      setFeedbackMsg('Setor cadastrado com sucesso.');
      await loadSettingsData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao cadastrar setor.');
    }
  };

  const handleCreateJobTitle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessToken) return;
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      await apiPost('/api/job-titles', session, { code: newJobCode, name: newJobName }, accessToken);
      setNewJobCode('');
      setNewJobName('');
      setFeedbackMsg('Cargo cadastrado com sucesso.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao cadastrar cargo.');
    }
  };

  const handleUploadSupportSheet = async () => {
    if (!accessToken || !supportFile) return;
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      const fd = new FormData();
      fd.append('file', supportFile);
      const res = await apiUploadFormData<{ appliedCount: number }>(
        '/api/assignments/import-sheet',
        session,
        fd,
        accessToken
      );
      setSupportFile(null);
      setFeedbackMsg(`Planilha aplicada com sucesso (${res.appliedCount} vínculos atualizados).`);
      await loadSettingsData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao aplicar planilha de apoio.');
    }
  };

  const sectorsToDisplay = accessToken ? liveSectors : SECTORS_LIST;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-xl font-semibold tracking-tight text-slate-900">Configurações</h3>
          <p className="mt-0.5 text-sm text-slate-500">
            Regras de rubricas, jornadas de trabalho e estrutura de setores e cargos.
          </p>
        </div>

        {/* Sub-abas organizadas */}
        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-2xs">
          {[
            { id: 'rubrics' as const, label: 'Rubricas', icon: BookOpen },
            { id: 'schedules' as const, label: 'Jornadas', icon: Clock },
            { id: 'sectors' as const, label: 'Setores & Planilha de Apoio', icon: Building2 },
          ].map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  active ? 'bg-brand-600 text-white shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {t.label}
              </button>
            );
          })}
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

      {/* Sub-aba 1: Rubricas */}
      {subTab === 'rubrics' && (
        <div className="space-y-5">
          {accessToken && canManageRubrics && (
            <form
              onSubmit={handleSaveRubric}
              className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
            >
              <h4 className="text-sm font-semibold text-slate-900">
                Adicionar ou Atualizar Rubrica
              </h4>
              <p className="mt-0.5 text-xs text-slate-500">
                Defina como cada evento da folha compõe o custo total da empresa.
              </p>
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-5">
                <input
                  type="text"
                  required
                  placeholder="Código (ex: 150)"
                  value={rubCode}
                  onChange={(e) => setRubCode(e.target.value)}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
                />
                <input
                  type="text"
                  required
                  placeholder="Descrição da rubrica"
                  value={rubDesc}
                  onChange={(e) => setRubDesc(e.target.value)}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none sm:col-span-2"
                />
                <select
                  value={rubNature}
                  onChange={(e) => setRubNature(e.target.value as 'provento' | 'desconto' | 'informativa')}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
                >
                  <option value="provento">Provento</option>
                  <option value="desconto">Desconto</option>
                  <option value="informativa">Informativa</option>
                </select>
                <select
                  value={rubCategory}
                  onChange={(e) => setRubCategory(e.target.value)}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
                >
                  <option value="SALARIO_BASE">Salário Base</option>
                  <option value="HORAS_EXTRAS">Horas Extras</option>
                  <option value="BENEFICIOS_GERAIS">Benefícios</option>
                  <option value="DESCONTOS_FOLHA">Descontos</option>
                  <option value="INFORMATIVA_BASE">Informativa</option>
                </select>
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={rubEntersCost}
                    onChange={(e) => setRubEntersCost(e.target.checked)}
                    className="h-4 w-4 rounded accent-brand-600"
                  />
                  Incluir no cálculo do Custo Total da Empresa
                </label>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-brand-700"
                >
                  <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  Salvar Rubrica
                </button>
              </div>
            </form>
          )}

          <div className="rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-6 py-4">
              <div>
                <h4 className="text-sm font-semibold text-slate-900">
                  Catálogo de Rubricas ({displayedRubrics.length})
                </h4>
                <p className="mt-0.5 text-xs text-slate-500">
                  Ligue ou desligue o botão para definir se a rubrica entra no custo total.
                </p>
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={rubricSearch}
                  onChange={(e) => setRubricSearch(e.target.value)}
                  placeholder="Buscar por código ou descrição..."
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2 pr-3 pl-8.5 text-xs focus:border-brand-600 focus:bg-white focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-100 text-left text-xs">
                <thead className="bg-slate-50/70 font-semibold text-slate-500">
                  <tr>
                    <th className="px-6 py-3">Código</th>
                    <th className="px-4 py-3">Descrição</th>
                    <th className="px-4 py-3">Tipo</th>
                    <th className="px-4 py-3">Categoria</th>
                    <th className="px-4 py-3 text-center">Entra no Custo</th>
                    <th className="px-6 py-3">Validação Contábil</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {displayedRubrics.map((rub) => {
                    const toggleDisabled = !accessToken || !canManageRubrics;
                    return (
                      <tr key={rub.code} className="hover:bg-slate-50/70">
                        <td className="px-6 py-3 font-mono font-semibold text-slate-900">{rub.code}</td>
                        <td className="px-4 py-3 text-slate-800">{rub.description}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ${
                              rub.nature === 'provento'
                                ? 'bg-emerald-50 text-emerald-700'
                                : rub.nature === 'desconto'
                                  ? 'bg-rose-50 text-rose-700'
                                  : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {rub.nature}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          {CATEGORY_LABELS[rub.costCategoryCode] ?? rub.costCategoryCode}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={rub.entersCost}
                            aria-label={`Alternar entrada no custo da rubrica ${rub.code}`}
                            disabled={toggleDisabled}
                            onClick={() => void handleToggleRubricEntersCost(rub)}
                            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 ${
                              rub.entersCost ? 'bg-brand-600' : 'bg-slate-200'
                            } ${toggleDisabled ? 'cursor-default opacity-75' : 'cursor-pointer'}`}
                          >
                            <span
                              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                                rub.entersCost ? 'translate-x-4.5' : 'translate-x-1'
                              }`}
                            />
                          </button>
                        </td>
                        <td className="px-6 py-3">
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800">
                            <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                            Pendente com a contabilidade
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Sub-aba 2: Jornadas */}
      {subTab === 'schedules' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <h4 className="text-sm font-semibold text-slate-900">Jornadas Cadastradas</h4>
            <p className="mt-0.5 text-xs text-slate-500">
              Utilizadas para calcular o custo estimado por hora de cada colaborador.
            </p>
            <ul className="mt-4 space-y-2.5 text-xs">
              {(accessToken ? liveSchedules : []).length === 0 ? (
                <li className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-slate-600">
                  <span className="font-semibold text-slate-900">Padrão 44h</span> — Segunda a Sexta (07:00 às 16:48, 60 min intervalo · divisor <strong>220h</strong>)
                </li>
              ) : (
                liveSchedules.map((sch) => (
                  <li
                    key={sch.id}
                    className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-4 py-3 text-slate-700"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900">{sch.name}</span>
                      <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700">
                        {sch.weekly_hours}h/sem · {sch.monthly_divisor_hours}h/mês
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">
                      Código {sch.code} · {sch.entry_time.slice(0, 5)} às {sch.exit_time.slice(0, 5)} ({sch.break_minutes} min de intervalo)
                    </p>
                  </li>
                ))
              )}
            </ul>
          </div>

          {accessToken && canManageSectors && (
            <form
              onSubmit={handleCreateSchedule}
              className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
            >
              <h4 className="text-sm font-semibold text-slate-900">Cadastrar Nova Jornada</h4>
              <p className="mt-0.5 text-xs text-slate-500">
                A carga semanal e o divisor mensal são calculados automaticamente.
              </p>
              <div className="mt-4 space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <input
                    type="text"
                    required
                    placeholder="Código (ex: TURNO_B)"
                    value={schCode}
                    onChange={(e) => setSchCode(e.target.value)}
                    className="rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Nome da jornada"
                    value={schName}
                    onChange={(e) => setSchName(e.target.value)}
                    className="rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500">Entrada</label>
                    <input
                      type="time"
                      required
                      value={schEntry}
                      onChange={(e) => setSchEntry(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500">Saída</label>
                    <input
                      type="time"
                      required
                      value={schExit}
                      onChange={(e) => setSchExit(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500">Intervalo (min)</label>
                    <input
                      type="number"
                      required
                      value={schBreak}
                      onChange={(e) => setSchBreak(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-brand-700"
                >
                  <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  Salvar Jornada
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Sub-aba 3: Setores & Planilha de Apoio */}
      {subTab === 'sectors' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <h4 className="text-sm font-semibold text-slate-900">
              Setores Cadastrados ({sectorsToDisplay.length})
            </h4>
            <ul className="mt-3 space-y-2 text-xs">
              {sectorsToDisplay.map((s) => (
                <li
                  key={s.id}
                  className="flex items-center gap-2.5 rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-2.5"
                >
                  <span className="rounded-md bg-brand-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-brand-700">
                    {s.code}
                  </span>
                  <span className="font-medium text-slate-800">{s.name}</span>
                </li>
              ))}
            </ul>

            {accessToken && canManageSectors && (
              <div className="mt-5 space-y-4 border-t border-slate-100 pt-5">
                <form onSubmit={handleCreateSector} className="space-y-2.5">
                  <p className="text-xs font-semibold text-slate-800">Novo Setor</p>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      required
                      placeholder="Código (ex: LOGISTICA)"
                      value={newSecCode}
                      onChange={(e) => setNewSecCode(e.target.value)}
                      className="w-1/3 rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
                    />
                    <input
                      type="text"
                      required
                      placeholder="Nome do setor"
                      value={newSecName}
                      onChange={(e) => setNewSecName(e.target.value)}
                      className="w-2/3 rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700"
                  >
                    <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    Cadastrar Setor
                  </button>
                </form>

                <form onSubmit={handleCreateJobTitle} className="space-y-2.5 border-t border-slate-100 pt-4">
                  <p className="text-xs font-semibold text-slate-800">Novo Cargo</p>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      required
                      placeholder="Código (ex: OP_USINA)"
                      value={newJobCode}
                      onChange={(e) => setNewJobCode(e.target.value)}
                      className="w-1/3 rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
                    />
                    <input
                      type="text"
                      required
                      placeholder="Nome do cargo"
                      value={newJobName}
                      onChange={(e) => setNewJobName(e.target.value)}
                      className="w-2/3 rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700"
                  >
                    <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    Cadastrar Cargo
                  </button>
                </form>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <h4 className="text-sm font-semibold text-slate-900">
              Planilha de Apoio (Setor e Cargo em Lote)
            </h4>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              Envie uma planilha CSV ou Excel com matrícula, setor, cargo e competência de início para classificar vários colaboradores de uma só vez, sem alterar meses anteriores.
            </p>

            {accessToken && canManageSectors ? (
              <div className="mt-5 space-y-4">
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-5 text-center">
                  <input
                    type="file"
                    accept=".csv,.xlsx"
                    aria-label="Planilha de apoio de setores"
                    onChange={(e) => setSupportFile(e.target.files?.[0] ?? null)}
                    className="text-xs text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-brand-700 hover:file:bg-brand-100"
                  />
                </div>
                <button
                  type="button"
                  disabled={!supportFile}
                  onClick={() => void handleUploadSupportSheet()}
                  className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-brand-700 disabled:opacity-50"
                >
                  <UploadCloud className="h-4 w-4" aria-hidden="true" />
                  Aplicar Planilha de Apoio
                </button>
              </div>
            ) : (
              <p className="mt-4 rounded-xl bg-slate-50 px-4 py-3 text-xs text-slate-500">
                Entre com perfil de Gestão de RH para enviar planilhas de apoio.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
