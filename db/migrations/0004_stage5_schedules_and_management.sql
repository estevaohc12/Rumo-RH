-- ============================================================================
-- RUMO RH — MIGRATION 0004: JORNADAS CONFIGURÁVEIS, CARGOS E GESTÃO (ETAPA 5)
-- Migration incremental (não altera 0001, 0002 ou 0003 já aplicadas).
-- ============================================================================

BEGIN;

-- 1. Cadastro de Jornadas Configuráveis (Seção 7.1)
CREATE TABLE IF NOT EXISTS work_schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(40) NOT NULL UNIQUE,
    name VARCHAR(120) NOT NULL,
    entry_time TIME NOT NULL,
    exit_time TIME NOT NULL,
    break_minutes SMALLINT NOT NULL DEFAULT 60 CHECK (break_minutes >= 0 AND break_minutes <= 240),
    days_per_week SMALLINT NOT NULL DEFAULT 5 CHECK (days_per_week BETWEEN 1 AND 7),
    daily_hours NUMERIC(5,2) NOT NULL CHECK (daily_hours > 0),
    weekly_hours NUMERIC(5,2) NOT NULL CHECK (weekly_hours > 0),
    monthly_divisor_hours NUMERIC(6,2) NOT NULL DEFAULT 220.00 CHECK (monthly_divisor_hours > 0),
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed da jornada padrão da empresa: 07:00 às 16:48 com 1h (60 min) almoço = 8h48/dia (8.80h), 44h/sem, divisor 220h
INSERT INTO work_schedules (
    code, name, entry_time, exit_time, break_minutes, days_per_week,
    daily_hours, weekly_hours, monthly_divisor_hours, is_default
) VALUES (
    'PADRAO_44H_220',
    'Padrão Administrativo/Operacional (07:00 às 16:48, 1h almoço)',
    '07:00:00',
    '16:48:00',
    60,
    5,
    8.80,
    44.00,
    220.00,
    TRUE
) ON CONFLICT (code) DO NOTHING;

-- 2. Cadastro de Cargos Configuráveis
CREATE TABLE IF NOT EXISTS job_titles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(40) NOT NULL UNIQUE,
    name VARCHAR(140) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Vínculo de Jornada em employee_assignments + Política de UPDATE em employee_monthly_summaries para gestora_rh
ALTER TABLE employee_assignments
    ADD COLUMN IF NOT EXISTS schedule_id UUID REFERENCES work_schedules(id) ON DELETE RESTRICT;

-- 4. RLS nas novas tabelas
ALTER TABLE work_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_titles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS policy_work_schedules_select ON work_schedules;
CREATE POLICY policy_work_schedules_select ON work_schedules
    FOR SELECT USING (can_read_individual_salary());

DROP POLICY IF EXISTS policy_work_schedules_write ON work_schedules;
CREATE POLICY policy_work_schedules_write ON work_schedules
    FOR ALL USING (can_manage_rh_operations());

DROP POLICY IF EXISTS policy_job_titles_select ON job_titles;
CREATE POLICY policy_job_titles_select ON job_titles
    FOR SELECT USING (can_read_individual_salary());

DROP POLICY IF EXISTS policy_job_titles_write ON job_titles;
CREATE POLICY policy_job_titles_write ON job_titles
    FOR ALL USING (can_manage_rh_operations());

-- Permite que gestora_rh atualize snapshots futuros/vigentes e recálculos de catálogo
DROP POLICY IF EXISTS policy_summaries_update_gestora ON employee_monthly_summaries;
CREATE POLICY policy_summaries_update_gestora ON employee_monthly_summaries
    FOR UPDATE USING (can_manage_rh_operations());

DROP POLICY IF EXISTS policy_cost_entries_update_gestora ON cost_entries;
CREATE POLICY policy_cost_entries_update_gestora ON cost_entries
    FOR UPDATE USING (can_manage_rh_operations());

GRANT SELECT, INSERT, UPDATE, DELETE ON work_schedules TO rumo_rls_exec;
GRANT SELECT, INSERT, UPDATE, DELETE ON job_titles TO rumo_rls_exec;

COMMIT;
