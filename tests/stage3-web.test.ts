import { describe, it, expect } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  getMonthlyRecords,
  getPeriodSummary,
} from '../apps/web/src/data/syntheticLoader.js';

describe('Etapa 3 — Dashboard Sintético, Meses Parciais e Segurança no Frontend', () => {
  it('calcula participação das horas extras (%) e mantém comparação consistente entre 08, 09 e 10/2026', () => {
    const aug = getPeriodSummary('08/2026');
    const sep = getPeriodSummary('09/2026');
    const oct = getPeriodSummary('10/2026');

    expect(aug.headcount).toBe(10);
    expect(sep.headcount).toBe(10);
    expect(oct.headcount).toBe(10);
    expect(Number(oct.horasExtrasSharePct)).toBeGreaterThan(0);
    expect(Number(oct.totalCost)).toBeGreaterThan(0);
  });

  it('filtra estritamente para o setor USINA quando restrictedSectorId é informado (consulta_restrita)', () => {
    const usinaSummary = getPeriodSummary('10/2026', 'sector-usina-uuid');
    expect(usinaSummary.headcount).toBe(2); // Apenas 00101 e 00102 são de USINA
  });

  it('não extrapola taxa horária em meses parciais e mantém Vale-Transporte vazio (null)', () => {
    const sepRecords = getMonthlyRecords('09/2026');
    const gabriela = sepRecords.find((r) => r.employeeCode === '00108');
    const sergio = sepRecords.find((r) => r.employeeCode === '00112');

    expect(gabriela?.isPartialMonth).toBe(true);
    expect(gabriela?.hourlyMetrics).toBeNull();
    expect(sergio?.isPartialMonth).toBe(true);
    expect(sergio?.hourlyMetrics).toBeNull();

    for (const r of sepRecords) {
      expect(r.valeTransporte).toBeNull();
    }
  });

  it('garante ausência de localStorage/sessionStorage no frontend e presença de manifest.webmanifest + selo de demonstração', async () => {
    const webSrcDir = path.resolve(process.cwd(), 'apps/web/src');
    const layoutContent = await fs.readFile(path.join(webSrcDir, 'components/Layout.tsx'), 'utf-8');
    expect(layoutContent).toContain('Ambiente de Demonstração — Dados Fictícios');

    const manifestRaw = await fs.readFile(
      path.resolve(process.cwd(), 'apps/web/public/manifest.webmanifest'),
      'utf-8'
    );
    const manifest = JSON.parse(manifestRaw) as { short_name: string; display: string };
    expect(manifest.short_name).toBe('Rumo RH');
    expect(manifest.display).toBe('standalone');

    const loaderContent = await fs.readFile(path.join(webSrcDir, 'data/syntheticLoader.ts'), 'utf-8');
    expect(loaderContent).not.toMatch(/localStorage|sessionStorage/);
    expect(layoutContent).not.toMatch(/localStorage|sessionStorage/);
  });

  it('garante que DashboardView, SectorsView, EmployeesView, ImportPreviewView e SettingsView consomem a API real e exibem EmptyState quando accessToken está ativo com banco vazio', async () => {
    const webSrcDir = path.resolve(process.cwd(), 'apps/web/src');

    const dashCode = await fs.readFile(path.join(webSrcDir, 'features/dashboard/DashboardView.tsx'), 'utf-8');
    expect(dashCode).toContain('/api/analytics/dashboard');
    expect(dashCode).toContain('/api/analytics/costs');
    expect(dashCode).toContain('if (accessToken && liveEmpty)');
    expect(dashCode).toContain('<EmptyState');

    const sectorsCode = await fs.readFile(path.join(webSrcDir, 'features/sectors/SectorsView.tsx'), 'utf-8');
    expect(sectorsCode).toContain('/api/analytics/dashboard');
    expect(sectorsCode).toContain('if (accessToken && liveBreakdown.length === 0)');
    expect(sectorsCode).toContain('<EmptyState');

    const empCode = await fs.readFile(path.join(webSrcDir, 'features/employees/EmployeesView.tsx'), 'utf-8');
    expect(empCode).toContain('/api/analytics/costs');
    expect(empCode).toContain('/api/employees');
    expect(empCode).toContain('/assignments');
    expect(empCode).toContain('if (accessToken && liveRows.length === 0');
    expect(empCode).toContain('<EmptyState');

    const importCode = await fs.readFile(path.join(webSrcDir, 'features/import-preview/ImportPreviewView.tsx'), 'utf-8');
    expect(importCode).toContain('/api/imports/upload');
    expect(importCode).toContain('/api/imports/batches');

    const settingsCode = await fs.readFile(path.join(webSrcDir, 'features/settings/SettingsView.tsx'), 'utf-8');
    expect(settingsCode).toContain('/api/rubrics');
    expect(settingsCode).toContain('/api/rubrics/versions');
    expect(settingsCode).toContain('/api/sectors');
    expect(settingsCode).toContain('/api/job-titles');
    expect(settingsCode).toContain('/api/schedules');
    expect(settingsCode).toContain('/api/assignments/import-sheet');
    expect(settingsCode).toMatch(/accessToken\s*\?\s*liveRubrics/);

    const appCode = await fs.readFile(path.join(webSrcDir, 'App.tsx'), 'utf-8');
    expect(appCode).toContain('if (!accessToken && !isLocalDemoActive)');
    expect(appCode).toContain('import.meta.env.DEV');
    expect(appCode).toContain('<LoginMfaView');

    const loginCode = await fs.readFile(path.join(webSrcDir, 'features/auth/LoginMfaView.tsx'), 'utf-8');
    expect(loginCode).toContain('Abrir Modo Demonstração (Somente Local)');
    expect(loginCode).toContain('{onEnterDemo &&');
  });
});
