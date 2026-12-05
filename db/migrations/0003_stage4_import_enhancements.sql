-- ============================================================================
-- RUMO RH — MIGRATION 0003: SUPORTE À IMPORTAÇÃO ANUAL COMPARATIVA (ETAPA 4)
-- Migration incremental (não altera 0001 nem 0002 já aplicadas).
-- ============================================================================

BEGIN;

-- 1. Novos campos em import_batches para reconciliação detalhada e alertas
ALTER TABLE import_batches
    ADD COLUMN IF NOT EXISTS reconciliation_report_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS missing_active_employees_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS summary_json JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 2. Novos campos em staging_rows para grade anual (Jan-Dez + 13º), diff e confiança por campo
ALTER TABLE staging_rows
    ADD COLUMN IF NOT EXISTS rubric_code VARCHAR(40),
    ADD COLUMN IF NOT EXISTS rubric_description VARCHAR(180),
    ADD COLUMN IF NOT EXISTS rubric_nature rubric_nature_type,
    ADD COLUMN IF NOT EXISTS months_json JSONB,
    ADD COLUMN IF NOT EXISTS annual_total NUMERIC(14,2),
    ADD COLUMN IF NOT EXISTS diff_status VARCHAR(24)
        CHECK (diff_status IN ('NOVO', 'IGUAL', 'ALTERADO')),
    ADD COLUMN IF NOT EXISTS field_confidence_json JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 3. Tabela de rodapés declarados por funcionário/página na Ficha Anual (R2 e R3)
CREATE TABLE IF NOT EXISTS staging_annual_footers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    import_batch_id UUID NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
    source_page INTEGER NOT NULL DEFAULT 1,
    company_code VARCHAR(20) NOT NULL,
    employee_code VARCHAR(40) NOT NULL,
    employee_name VARCHAR(180) NOT NULL,
    admission_date DATE,
    termination_date DATE,
    declared_proventos_months_json JSONB NOT NULL,
    declared_descontos_months_json JSONB NOT NULL,
    declared_liquido_months_json JSONB NOT NULL,
    declared_proventos_total NUMERIC(14,2) NOT NULL,
    declared_descontos_total NUMERIC(14,2) NOT NULL,
    declared_liquido_total NUMERIC(14,2) NOT NULL,
    diff_status VARCHAR(24) NOT NULL DEFAULT 'NOVO'
        CHECK (diff_status IN ('NOVO', 'IGUAL', 'ALTERADO')),
    field_confidence_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (import_batch_id, company_code, employee_code)
);

-- Ativar RLS e conceder acesso controlado à role de execução sem bypass
ALTER TABLE staging_annual_footers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS policy_staging_annual_footers_select ON staging_annual_footers;
CREATE POLICY policy_staging_annual_footers_select ON staging_annual_footers
    FOR SELECT USING (can_read_individual_salary());

DROP POLICY IF EXISTS policy_staging_annual_footers_write ON staging_annual_footers;
CREATE POLICY policy_staging_annual_footers_write ON staging_annual_footers
    FOR ALL USING (can_manage_rh_operations());

GRANT SELECT, INSERT, UPDATE, DELETE ON staging_annual_footers TO rumo_rls_exec;

COMMIT;
