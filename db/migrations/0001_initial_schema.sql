-- ============================================================================
-- RUMO RH — MIGRATION 0001: ESQUEMA INICIAL, CATÁLOGO DE RUBRICAS,
-- JORNADA/CUSTO-HORA E MINIMIZAÇÃO LGPD
-- Compatível com PostgreSQL 15+ (Supabase ou Servidor Linux Independente)
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. TIPOS ENUMERADOS (DOMÍNIOS CONTROLADOS)
-- ----------------------------------------------------------------------------
DO $$ BEGIN
    CREATE TYPE user_role_type AS ENUM (
        'admin',             -- Administração técnica e auditoria (sem acesso a salários individuais)
        'diretora',          -- Leitura de custos individuais, por setor e gerais + auditoria (MFA aal2)
        'gestora_rh',        -- Operação completa: importa, prévia, confirma, retifica, lê e exporta
        'consulta_restrita'  -- Visão estritamente agregada do próprio setor (bloqueado para salários individuais)
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE employee_status_type AS ENUM (
        'ativo',
        'afastado',
        'ferias',
        'desligado'
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE employment_bond_type AS ENUM (
        'clt',
        'pro_labore',      -- Sócio/Diretoria separado para não distorcer média salarial CLT
        'estagio',
        'aprendiz',
        'autonomo'
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE competency_status_type AS ENUM (
        'empty',           -- Sem dados confirmados
        'in_review',       -- Possui lote em staging aguardando conferência
        'confirmed',       -- Dados validados e disponíveis no dashboard
        'closed'           -- Período trancado (exige justificativa da gestora para nova versão)
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE payroll_sheet_type AS ENUM (
        'folha_mensal',
        'ficha_financeira_anual',
        'decimo_terceiro_1a',
        'decimo_terceiro_2a',
        'ferias',
        'rescisao',
        'beneficios_complementares'
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE import_batch_status_type AS ENUM (
        'uploaded',
        'parsed_staging',
        'reconciliation_failed',
        'ready_for_review',
        'confirmed',
        'rejected',
        'cancelled'
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE staging_confidence_type AS ENUM (
        'verified',                -- Identificado com segurança
        'needs_review',            -- Precisa de revisão humana (ex: rubrica desconhecida, mês parcial)
        'pending_accounting_rule', -- A confirmar com a contabilidade (campo sem regra inventada)
        'error_blocking'           -- Erro bloqueante (ex: soma não bate ou chave natural ausente)
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE cost_category_nature_type AS ENUM (
        'provento_base',           -- Salário Base / Pró-labore
        'adicional_remuneratorio', -- Horas extras, adicional noturno, insalubridade, comissões
        'encargo_patronal',        -- INSS Patronal, FGTS, RAT/FAP, Provisões
        'beneficio',               -- Benefícios / Vale-Transporte (a confirmar)
        'outro_custo_empresa',     -- Outros custos patronais
        'desconto_informativo'     -- INSS retido, IRRF, Adiantamento, Desconto VT (232)
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE rubric_nature_type AS ENUM (
        'provento',
        'desconto',
        'informativa'
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ----------------------------------------------------------------------------
-- 2. SETORES E USUÁRIOS (COM VÍNCULO DE SETOR PARA CONSULTA_RESTRITA)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sectors (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(40) NOT NULL UNIQUE,      -- Ex: 'USINA', 'OBRAS', 'FROTA', 'ADMINISTRATIVO'
    accounting_code VARCHAR(40),           -- Código equivalente no sistema da contabilidade (De/Para)
    name VARCHAR(120) NOT NULL,
    description TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS app_users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    external_auth_id UUID UNIQUE, -- Vinculado ao auth.users do provedor JWT
    email VARCHAR(255) NOT NULL UNIQUE,
    full_name VARCHAR(150) NOT NULL,
    role user_role_type NOT NULL DEFAULT 'consulta_restrita',
    sector_id UUID REFERENCES sectors(id) ON DELETE RESTRICT, -- Obrigatório para consulta_restrita
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    mfa_enforced BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 3. FUNCIONÁRIOS (MINIMIZAÇÃO LGPD ESTRITA)
-- Chave natural: empresa_codigo + codigo_funcionario
-- PROIBIDO armazenar CPF, PIS, CTPS ou série nesta tabela.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS employees (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_code VARCHAR(20) NOT NULL,     -- empresa_codigo
    employee_code VARCHAR(40) NOT NULL,    -- codigo_funcionario
    full_name VARCHAR(180) NOT NULL,
    bond_type employment_bond_type NOT NULL DEFAULT 'clt',
    status employee_status_type NOT NULL DEFAULT 'ativo',
    weekly_hours NUMERIC(5,2) NOT NULL DEFAULT 44.00 CHECK (weekly_hours > 0),
    monthly_divisor_hours NUMERIC(6,2) NOT NULL DEFAULT 220.00 CHECK (monthly_divisor_hours > 0),
    admission_date DATE,
    termination_date DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ,
    UNIQUE (company_code, employee_code)
);

CREATE INDEX IF NOT EXISTS idx_employees_natural_key ON employees(company_code, employee_code);
CREATE INDEX IF NOT EXISTS idx_employees_status ON employees(status) WHERE deleted_at IS NULL;

-- ----------------------------------------------------------------------------
-- 4. HISTÓRICO TEMPORAL DE VÍNCULO (SETOR, CARGO E JORNADA POR VIGÊNCIA)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS employee_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
    sector_id UUID NOT NULL REFERENCES sectors(id) ON DELETE RESTRICT,
    job_title VARCHAR(140) NOT NULL,
    weekly_hours NUMERIC(5,2) NOT NULL DEFAULT 44.00 CHECK (weekly_hours > 0),
    monthly_divisor_hours NUMERIC(6,2) NOT NULL DEFAULT 220.00 CHECK (monthly_divisor_hours > 0),
    valid_from_year SMALLINT NOT NULL CHECK (valid_from_year BETWEEN 2000 AND 2100),
    valid_from_month SMALLINT NOT NULL CHECK (valid_from_month BETWEEN 1 AND 12),
    valid_to_year SMALLINT CHECK (valid_to_year BETWEEN 2000 AND 2100),
    valid_to_month SMALLINT CHECK (valid_to_month BETWEEN 1 AND 12),
    created_by UUID REFERENCES app_users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_assignments_employee_period
    ON employee_assignments(employee_id, valid_from_year, valid_from_month);

-- ----------------------------------------------------------------------------
-- 5. COMPETÊNCIAS, CATEGORIAS DE CUSTO E CATÁLOGO VERSIONADO DE RUBRICAS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS competencies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    year SMALLINT NOT NULL CHECK (year BETWEEN 2000 AND 2100),
    month SMALLINT NOT NULL CHECK (month BETWEEN 1 AND 12),
    status competency_status_type NOT NULL DEFAULT 'empty',
    closed_at TIMESTAMPTZ,
    closed_by UUID REFERENCES app_users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (year, month)
);

CREATE TABLE IF NOT EXISTS cost_categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(50) NOT NULL UNIQUE,
    name VARCHAR(120) NOT NULL,
    nature cost_category_nature_type NOT NULL,
    impacts_company_total BOOLEAN NOT NULL DEFAULT TRUE,
    accounting_rule_status VARCHAR(40) NOT NULL DEFAULT 'confirmed'
        CHECK (accounting_rule_status IN ('confirmed', 'pending_accounting_confirmation')),
    accounting_rule_notes TEXT,
    display_order SMALLINT NOT NULL DEFAULT 10,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rubric_catalog (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    rubric_code VARCHAR(40) NOT NULL,
    description VARCHAR(180) NOT NULL,
    nature rubric_nature_type NOT NULL,
    cost_category_id UUID NOT NULL REFERENCES cost_categories(id) ON DELETE RESTRICT,
    enters_cost BOOLEAN NOT NULL DEFAULT FALSE,
    accounting_rule_status VARCHAR(40) NOT NULL DEFAULT 'pending_accounting_confirmation'
        CHECK (accounting_rule_status IN ('confirmed', 'pending_accounting_confirmation')),
    accounting_rule_notes TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by UUID REFERENCES app_users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (rubric_code, version)
);

-- ----------------------------------------------------------------------------
-- 6. ARQUIVOS DE ORIGEM, LOTES DE IMPORTAÇÃO E STAGING
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS source_files (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    original_filename VARCHAR(255) NOT NULL,
    storage_provider VARCHAR(40) NOT NULL,
    storage_path TEXT NOT NULL,
    mime_type VARCHAR(120) NOT NULL,
    file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes > 0),
    sha256_hash CHAR(64) NOT NULL UNIQUE,
    uploaded_by UUID NOT NULL REFERENCES app_users(id),
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS import_batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    competency_id UUID NOT NULL REFERENCES competencies(id) ON DELETE RESTRICT,
    sheet_type payroll_sheet_type NOT NULL DEFAULT 'folha_mensal',
    source_file_id UUID NOT NULL REFERENCES source_files(id) ON DELETE RESTRICT,
    layout_profile_code VARCHAR(80) NOT NULL,
    status import_batch_status_type NOT NULL DEFAULT 'uploaded',
    declared_total_amount NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    calculated_total_amount NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    reconciliation_diff NUMERIC(14,2) GENERATED ALWAYS AS (calculated_total_amount - declared_total_amount) STORED,
    rows_total_count INTEGER NOT NULL DEFAULT 0,
    rows_review_count INTEGER NOT NULL DEFAULT 0,
    rows_error_count INTEGER NOT NULL DEFAULT 0,
    imported_by UUID NOT NULL REFERENCES app_users(id),
    confirmed_by UUID REFERENCES app_users(id),
    confirmed_at TIMESTAMPTZ,
    rejection_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS staging_rows (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    import_batch_id UUID NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
    source_page INTEGER NOT NULL DEFAULT 1,
    source_line_number INTEGER NOT NULL,
    raw_data_json JSONB NOT NULL,
    parsed_company_code VARCHAR(20),
    parsed_employee_code VARCHAR(40),
    parsed_name VARCHAR(180),
    matched_employee_id UUID REFERENCES employees(id),
    parsed_sector_code VARCHAR(40),
    matched_sector_id UUID REFERENCES sectors(id),
    parsed_job_title VARCHAR(140),
    is_partial_month BOOLEAN NOT NULL DEFAULT FALSE,
    partial_month_reason VARCHAR(160),
    base_salary NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    additions_amount NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    discounts_amount NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    encargos_amount NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    benefits_amount NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    transport_voucher_amount NUMERIC(14,2),
    transport_voucher_status VARCHAR(40) NOT NULL DEFAULT 'pending_accounting_confirmation',
    other_costs_amount NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    declared_individual_total NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    calculated_individual_total NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    confidence_status staging_confidence_type NOT NULL DEFAULT 'needs_review',
    validation_messages JSONB NOT NULL DEFAULT '[]'::jsonb,
    manual_overrides_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (import_batch_id, source_line_number)
);

-- ----------------------------------------------------------------------------
-- 7. VERSÕES CONSOLIDADAS DA COMPETÊNCIA E LANÇAMENTOS FINAIS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS competency_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    competency_id UUID NOT NULL REFERENCES competencies(id) ON DELETE RESTRICT,
    sheet_type payroll_sheet_type NOT NULL DEFAULT 'folha_mensal',
    version_number INTEGER NOT NULL CHECK (version_number >= 1),
    import_batch_id UUID NOT NULL UNIQUE REFERENCES import_batches(id) ON DELETE RESTRICT,
    is_current BOOLEAN NOT NULL DEFAULT TRUE,
    superseded_by_version_id UUID REFERENCES competency_versions(id),
    change_justification TEXT NOT NULL,
    created_by UUID NOT NULL REFERENCES app_users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (competency_id, sheet_type, version_number)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_current_competency_version
    ON competency_versions(competency_id, sheet_type)
    WHERE is_current = TRUE;

CREATE TABLE IF NOT EXISTS employee_monthly_summaries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    competency_version_id UUID NOT NULL REFERENCES competency_versions(id) ON DELETE RESTRICT,
    employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
    snapshot_sector_id UUID NOT NULL REFERENCES sectors(id) ON DELETE RESTRICT,
    snapshot_job_title VARCHAR(140) NOT NULL,
    snapshot_bond_type employment_bond_type NOT NULL DEFAULT 'clt',
    snapshot_weekly_hours NUMERIC(5,2) NOT NULL DEFAULT 44.00,
    snapshot_monthly_divisor_hours NUMERIC(6,2) NOT NULL DEFAULT 220.00,
    is_partial_month BOOLEAN NOT NULL DEFAULT FALSE,
    partial_month_reason VARCHAR(160),
    base_salary NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (base_salary >= 0),
    total_additions NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (total_additions >= 0),
    total_discounts NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (total_discounts >= 0),
    total_encargos NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (total_encargos >= 0),
    total_benefits NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (total_benefits >= 0),
    transport_voucher_amount NUMERIC(14,2),
    total_other_costs NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (total_other_costs >= 0),
    total_company_cost NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (total_company_cost >= 0),
    hourly_rate_estimated NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (hourly_rate_estimated >= 0),
    cost_per_hour_estimated NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (cost_per_hour_estimated >= 0),
    overtime_50_hours_estimated NUMERIC(8,2),
    overtime_100_hours_estimated NUMERIC(8,2),
    has_pending_accounting_items BOOLEAN NOT NULL DEFAULT TRUE,
    source_staging_row_id UUID NOT NULL REFERENCES staging_rows(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (competency_version_id, employee_id)
);

CREATE INDEX IF NOT EXISTS idx_summaries_version_sector
    ON employee_monthly_summaries(competency_version_id, snapshot_sector_id);
CREATE INDEX IF NOT EXISTS idx_summaries_employee
    ON employee_monthly_summaries(employee_id);

CREATE TABLE IF NOT EXISTS cost_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    monthly_summary_id UUID NOT NULL REFERENCES employee_monthly_summaries(id) ON DELETE CASCADE,
    cost_category_id UUID NOT NULL REFERENCES cost_categories(id) ON DELETE RESTRICT,
    rubric_id UUID REFERENCES rubric_catalog(id) ON DELETE RESTRICT,
    rubric_code VARCHAR(40),
    rubric_description VARCHAR(160) NOT NULL,
    amount NUMERIC(14,2) NOT NULL,
    enters_cost BOOLEAN NOT NULL DEFAULT FALSE,
    is_pending_confirmation BOOLEAN NOT NULL DEFAULT TRUE,
    source_staging_row_id UUID NOT NULL REFERENCES staging_rows(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 8. LOG DE AUDITORIA IMUTÁVEL
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actor_user_id UUID REFERENCES app_users(id),
    actor_role user_role_type,
    actor_ip VARCHAR(64),
    action VARCHAR(80) NOT NULL,
    target_entity VARCHAR(80) NOT NULL,
    target_id VARCHAR(120),
    metadata_redacted JSONB NOT NULL DEFAULT '{}'::jsonb,
    integrity_hash CHAR(64) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_occurred_at ON audit_logs(occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);

CREATE OR REPLACE FUNCTION prevent_audit_log_modification()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'VIOLACAO_SEGURANCA_RUMO_RH: Os registros da tabela audit_logs sao imutaveis e nao podem sofrer %.', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
BEFORE UPDATE OR DELETE ON audit_logs
FOR EACH ROW
EXECUTE FUNCTION prevent_audit_log_modification();

COMMIT;
