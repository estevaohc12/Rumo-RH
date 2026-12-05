import { useState } from 'react';
import {
  LayoutDashboard,
  Users,
  Building2,
  FileUp,
  FileDown,
  Settings,
  ShieldCheck,
  Menu,
  X,
  LogOut,
  LogIn,
  DatabaseZap,
} from 'lucide-react';
import { authorizeAction, type AuthSessionContext, type UserRole } from '@rumo-rh/shared';
import type { CompetencyKey } from '../data/syntheticLoader.js';

export type NavTab =
  | 'dashboard'
  | 'employees'
  | 'sectors'
  | 'reports'
  | 'import_preview'
  | 'settings';

interface LayoutProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  session: AuthSessionContext;
  onChangeRole: (role: UserRole) => void;
  onToggleMfa: () => void;
  competency: CompetencyKey;
  availableCompetencies: string[];
  onChangeCompetency: (comp: CompetencyKey) => void;
  isEmptyDbMode: boolean;
  onToggleEmptyDbMode: () => void;
  isAuthenticated?: boolean;
  authEmail?: string | null;
  onOpenLogin?: () => void;
  onLogout?: () => void;
  children: React.ReactNode;
}

interface NavItem {
  id: NavTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  group: 'analise' | 'gestao';
  gestoraOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Visão Geral', icon: LayoutDashboard, group: 'analise' },
  { id: 'employees', label: 'Colaboradores', icon: Users, group: 'analise' },
  { id: 'sectors', label: 'Setores', icon: Building2, group: 'analise' },
  { id: 'reports', label: 'Relatórios', icon: FileDown, group: 'analise' },
  { id: 'import_preview', label: 'Importar Ficha', icon: FileUp, group: 'gestao', gestoraOnly: true },
  { id: 'settings', label: 'Configurações', icon: Settings, group: 'gestao' },
];

const ROLE_LABELS: Record<UserRole, string> = {
  diretora: 'Diretoria',
  gestora_rh: 'Gestão de RH',
  consulta_restrita: 'Gestão de Setor',
  admin: 'Administração TI',
};

export function Layout({
  activeTab,
  onSelectTab,
  session,
  onChangeRole,
  onToggleMfa,
  competency,
  availableCompetencies,
  onChangeCompetency,
  isEmptyDbMode,
  onToggleEmptyDbMode,
  isAuthenticated = false,
  authEmail,
  onOpenLogin,
  onLogout,
  children,
}: LayoutProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const canImport = authorizeAction(session, 'imports:upload', true).allowed;

  const visibleNavItems = NAV_ITEMS.filter((item) => !item.gestoraOnly || canImport);
  const analiseItems = visibleNavItems.filter((i) => i.group === 'analise');
  const gestaoItems = visibleNavItems.filter((i) => i.group === 'gestao');

  const activeNavLabel = NAV_ITEMS.find((i) => i.id === activeTab)?.label ?? 'Visão Geral';

  return (
    <div className="min-h-screen bg-slate-50/60 text-slate-900">
      {/* Selo discreto apenas no Modo Demonstração */}
      {!isAuthenticated && (
        <div className="border-b border-amber-200/80 bg-amber-50/90 px-4 py-1.5 text-center text-xs font-medium text-amber-900">
          Ambiente de Demonstração — Dados Fictícios para avaliação visual
        </div>
      )}

      <div className="flex min-h-screen">
        {/* Menu Lateral Desktop */}
        <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-800/80 bg-slate-900 text-slate-100 lg:flex">
          <div className="border-b border-slate-800/80 px-5 py-6">
            <div className="flex flex-col items-start">
              <h1 className="sr-only">Rumo RH</h1>
              <img
                src="/logo.png"
                alt="Rumo RH"
                className="h-14 w-auto max-w-full object-contain"
              />
              <p className="mt-2 text-xs font-medium text-slate-400">
                Gestão de Custos de Pessoal
              </p>
            </div>
          </div>

          <nav aria-label="Navegação principal" className="flex-1 space-y-6 px-3.5 py-5">
            <div>
              <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Análise
              </p>
              <div className="mt-2 space-y-1">
                {analiseItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectTab(item.id)}
                      aria-current={isActive ? 'page' : undefined}
                      className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition-all focus:outline-none focus:ring-2 focus:ring-brand-400 ${
                        isActive
                          ? 'bg-brand-600 text-white shadow-sm'
                          : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {gestaoItems.length > 0 && (
              <div>
                <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Gestão
                </p>
                <div className="mt-2 space-y-1">
                  {gestaoItems.map((item) => {
                    const Icon = item.icon;
                    const isActive = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onSelectTab(item.id)}
                        aria-current={isActive ? 'page' : undefined}
                        className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition-all focus:outline-none focus:ring-2 focus:ring-brand-400 ${
                          isActive
                            ? 'bg-brand-600 text-white shadow-sm'
                            : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </nav>

          <div className="border-t border-slate-800/80 p-4 text-xs text-slate-400">
            <div className="flex items-center gap-2 font-medium text-brand-300">
              <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Ambiente Protegido (LGPD)</span>
            </div>
            <p className="mt-1 leading-relaxed text-slate-400/90">
              Documentos pessoais descartados na origem. Sem gravação em armazenamento local.
            </p>
          </div>
        </aside>

        {/* Área Principal */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Cabeçalho Executivo Limpo */}
          <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 px-4 py-3.5 backdrop-blur-xs sm:px-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen((v) => !v)}
                  aria-label="Abrir menu"
                  className="rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-100 lg:hidden"
                >
                  {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
                </button>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Rumo RH · Gestão de Custos de Pessoal
                  </p>
                  <h2 className="text-lg font-semibold tracking-tight text-slate-900">
                    {activeNavLabel}
                  </h2>
                </div>
              </div>

              {/* Controles de Cabeçalho */}
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
                  <span className="hidden sm:inline">Competência</span>
                  <select
                    aria-label="Selecionar competência"
                    value={competency}
                    onChange={(e) => onChangeCompetency(e.target.value as CompetencyKey)}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 shadow-2xs tabular-nums focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
                  >
                    {availableCompetencies.length === 0 ? (
                      <option value="">Sem competências</option>
                    ) : (
                      availableCompetencies.map((comp) => (
                        <option key={comp} value={comp}>
                          {comp}
                        </option>
                      ))
                    )}
                  </select>
                </label>

                {isAuthenticated ? (
                  <div className="flex items-center gap-2">
                    <div className="hidden items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs sm:flex">
                      <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
                      <span className="font-semibold text-slate-800">{ROLE_LABELS[session.role]}</span>
                      {authEmail && (
                        <span className="text-slate-500">· {authEmail}</span>
                      )}
                    </div>
                    {onLogout && (
                      <button
                        type="button"
                        onClick={onLogout}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900"
                      >
                        <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                        Sair
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Simular perfil de acesso"
                      value={session.role}
                      onChange={(e) => onChangeRole(e.target.value as UserRole)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
                    >
                      <option value="diretora">Perfil: Diretoria</option>
                      <option value="gestora_rh">Perfil: Gestão de RH</option>
                      <option value="consulta_restrita">Perfil: Gestão de Setor</option>
                      <option value="admin">Perfil: Administração TI</option>
                    </select>

                    <button
                      type="button"
                      onClick={onToggleMfa}
                      title="Alternar verificação em duas etapas na demonstração"
                      className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                        session.aal === 'aal2'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          : 'border-red-200 bg-red-50 text-red-800 hover:bg-red-100'
                      }`}
                    >
                      {session.aal === 'aal2' ? 'Verificação Ativa' : 'Verificação Pendente'}
                    </button>

                    <button
                      type="button"
                      onClick={onToggleEmptyDbMode}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                        isEmptyDbMode
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <DatabaseZap className="h-3.5 w-3.5" aria-hidden="true" />
                      {isEmptyDbMode ? 'Base Vazia' : 'Simular Base Vazia'}
                    </button>

                    {onOpenLogin && (
                      <button
                        type="button"
                        onClick={onOpenLogin}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2"
                      >
                        <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                        Entrar
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Menu Mobile */}
            {mobileMenuOpen && (
              <nav
                aria-label="Navegação mobile"
                className="mt-3 space-y-1 border-t border-slate-200 pt-3 lg:hidden"
              >
                {visibleNavItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onSelectTab(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium ${
                        isActive
                          ? 'bg-brand-600 text-white'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <Icon className="h-4 w-4" aria-hidden="true" />
                      {item.label}
                    </button>
                  );
                })}
              </nav>
            )}
          </header>

          {/* Conteúdo Principal */}
          <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-8 sm:py-7">
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
