import { useState, useEffect, useCallback } from 'react';
import type { AuthSessionContext, UserRole } from '@rumo-rh/shared';
import { Layout, type NavTab } from './components/Layout.js';
import { EmptyState } from './components/EmptyState.js';
import { DashboardView } from './features/dashboard/DashboardView.js';
import { SectorsView } from './features/sectors/SectorsView.js';
import { EmployeesView } from './features/employees/EmployeesView.js';
import { ImportPreviewView } from './features/import-preview/ImportPreviewView.js';
import { ReportsView } from './features/reports/ReportsView.js';
import { SettingsView } from './features/settings/SettingsView.js';
import { LoginMfaView } from './features/auth/LoginMfaView.js';
import { getSupabaseAuthClient } from './lib/supabaseClient.js';
import { apiGet } from './lib/apiClient.js';
import { DEMO_COMPETENCIES, type CompetencyKey } from './data/syntheticLoader.js';

const INACTIVITY_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutos

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [competency, setCompetency] = useState<CompetencyKey>('10/2026');
  const [isEmptyDbMode, setIsEmptyDbMode] = useState(false);

  const [role, setRole] = useState<UserRole>('diretora');
  const [sectorId, setSectorId] = useState<string | null>(null);
  const [userId, setUserId] = useState<string>('demo-user-uuid');
  const [aal, setAal] = useState<'aal1' | 'aal2'>('aal2');
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [authEmail, setAuthEmail] = useState<string | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const [liveCompetencies, setLiveCompetencies] = useState<string[]>([]);

  const handleLogout = useCallback(async () => {
    const sb = getSupabaseAuthClient();
    if (sb) {
      await sb.auth.signOut().catch(() => undefined);
    }
    setAccessToken(null);
    setAuthEmail(null);
    setDemoMode(false);
    setLiveCompetencies([]);
    setCompetency('10/2026');
  }, []);

  const loadAuthenticatedContext = useCallback(async (token: string) => {
    try {
      const dummySession: AuthSessionContext = {
        userId: 'loading',
        email: '',
        role: 'diretora',
        isActive: true,
        aal: 'aal2',
      };
      const me = await apiGet<{
        userId: string;
        email: string;
        role: UserRole;
        sectorId: string | null;
        aal: 'aal1' | 'aal2';
      }>('/api/auth/me', dummySession, token);

      setUserId(me.userId);
      setAuthEmail(me.email);
      setRole(me.role);
      setSectorId(me.sectorId);
      setAal(me.aal);

      if (me.role !== 'admin' && me.aal === 'aal2') {
        const compRes = await apiGet<{ competencies: Array<{ label: string }> }>(
          '/api/analytics/competencies',
          { ...me, isActive: true },
          token
        );
        const labels = compRes.competencies.map((c) => c.label);
        setLiveCompetencies(labels);
        if (labels[0]) {
          setCompetency(labels[0]);
        }
      }
    } catch {
      // Mantém estado seguro caso o backend ainda esteja inicializando
    }
  }, []);

  useEffect(() => {
    if (accessToken) {
      void loadAuthenticatedContext(accessToken);
    }
  }, [accessToken, loadAuthenticatedContext]);

  // Expiração automática de sessão por inatividade (15 minutos)
  useEffect(() => {
    if (!accessToken) return;
    let timer = window.setTimeout(() => {
      void handleLogout();
    }, INACTIVITY_TIMEOUT_MS);

    const resetTimer = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void handleLogout();
      }, INACTIVITY_TIMEOUT_MS);
    };

    const events = ['mousedown', 'keydown', 'scroll', 'touchstart'] as const;
    events.forEach((ev) => window.addEventListener(ev, resetTimer));
    return () => {
      window.clearTimeout(timer);
      events.forEach((ev) => window.removeEventListener(ev, resetTimer));
    };
  }, [accessToken, handleLogout]);

  const session: AuthSessionContext = {
    userId,
    email: authEmail ?? `${role}@empresa-demo.com.br`,
    role,
    sectorId: accessToken ? sectorId : role === 'consulta_restrita' ? 'sector-usina-uuid' : null,
    isActive: true,
    aal,
  };

  const availableCompetencies = accessToken ? liveCompetencies : DEMO_COMPETENCIES;

  const isLocalDemoActive = Boolean(import.meta.env.DEV && demoMode && !accessToken);

  // Sem sessão autenticada: tela inicial obrigatória = Login Corporativo
  if (!accessToken && !isLocalDemoActive) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50/80 px-4 py-12">
        <div className="w-full max-w-md">
          <LoginMfaView
            onAuthenticated={(token, email) => {
              setAccessToken(token);
              setAuthEmail(email);
              setDemoMode(false);
            }}
            onEnterDemo={import.meta.env.DEV ? () => setDemoMode(true) : undefined}
          />
        </div>
      </div>
    );
  }

  return (
    <Layout
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      session={session}
      onChangeRole={setRole}
      onToggleMfa={() => setAal((prev) => (prev === 'aal2' ? 'aal1' : 'aal2'))}
      competency={competency}
      availableCompetencies={availableCompetencies}
      onChangeCompetency={setCompetency}
      isEmptyDbMode={isEmptyDbMode}
      onToggleEmptyDbMode={() => setIsEmptyDbMode((v) => !v)}
      isAuthenticated={Boolean(accessToken)}
      authEmail={authEmail}
      onOpenLogin={() => setDemoMode(false)}
      onLogout={() => void handleLogout()}
    >
      {isEmptyDbMode ? (
        <EmptyState
          onLoadDemo={() => setIsEmptyDbMode(false)}
          onImportClick={role === 'gestora_rh' ? () => { setIsEmptyDbMode(false); setActiveTab('import_preview'); } : undefined}
        />
      ) : activeTab === 'dashboard' ? (
        <DashboardView
          session={session}
          competency={competency}
          accessToken={accessToken}
          onNavigateTab={setActiveTab}
        />
      ) : activeTab === 'sectors' ? (
        <SectorsView
          session={session}
          competency={competency}
          accessToken={accessToken}
          onOpenSettings={() => setActiveTab('settings')}
        />
      ) : activeTab === 'employees' ? (
        <EmployeesView
          session={session}
          competency={competency}
          availableCompetencies={availableCompetencies}
          onChangeCompetency={setCompetency}
          accessToken={accessToken}
        />
      ) : activeTab === 'import_preview' ? (
        <ImportPreviewView
          session={session}
          accessToken={accessToken}
          onNavigateTab={setActiveTab}
          onImportConfirmed={() => {
            if (accessToken) void loadAuthenticatedContext(accessToken);
          }}
        />
      ) : activeTab === 'settings' ? (
        <SettingsView session={session} accessToken={accessToken} />
      ) : (
        <ReportsView session={session} competency={competency} accessToken={accessToken} />
      )}
    </Layout>
  );
}
