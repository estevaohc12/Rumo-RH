-- ============================================================================
-- RUMO RH — MIGRATION 0002: ROW LEVEL SECURITY (RLS) E SEGURANÇA DE DADOS
-- Compatível com PostgreSQL 15+ (Supabase ou PostgreSQL dedicado)
-- ============================================================================
-- Perfis:
-- 1. admin: gerencia usuários e vê auditoria, NÃO lê salários individuais.
-- 2. diretora: lê custos individuais, por setor e gerais + auditoria (MFA aal2).
-- 3. gestora_rh: operação completa, importa, confirma, retifica e lê salários (MFA aal2).
-- 4. consulta_restrita: lê APENAS agregados do próprio setor (bloqueada para individuais).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 0. ROLE DE EXECUÇÃO SEM BYPASS DE RLS (NOBYPASSRLS)
-- Garante que o PostgreSQL aplique 100% das políticas RLS mesmo via pooler.
-- ----------------------------------------------------------------------------
DO $$ BEGIN
    CREATE ROLE rumo_rls_exec NOLOGIN NOBYPASSRLS;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    EXECUTE format('GRANT rumo_rls_exec TO %I', current_user);
EXCEPTION WHEN OTHERS THEN NULL; END $$;

GRANT USAGE ON SCHEMA public TO rumo_rls_exec;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO rumo_rls_exec;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO rumo_rls_exec;

-- ----------------------------------------------------------------------------
-- 1. FUNÇÕES AUXILIARES DE CONTEXTO DE SESSÃO
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION current_app_user_role()
RETURNS user_role_type
LANGUAGE sql
STABLE
AS $$
    SELECT NULLIF(current_setting('app.current_user_role', true), '')::user_role_type;
$$;

CREATE OR REPLACE FUNCTION current_app_user_id()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
    SELECT NULLIF(current_setting('app.current_user_id', true), '')::UUID;
$$;

CREATE OR REPLACE FUNCTION current_app_user_sector_id()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
    SELECT NULLIF(current_setting('app.current_user_sector_id', true), '')::UUID;
$$;

CREATE OR REPLACE FUNCTION is_mfa_aal2_verified()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
    SELECT COALESCE(current_setting('app.current_mfa_aal', true), 'aal1') = 'aal2';
$$;

CREATE OR REPLACE FUNCTION can_read_individual_salary()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
    SELECT is_mfa_aal2_verified()
       AND current_app_user_role() IN ('diretora', 'gestora_rh');
$$;

CREATE OR REPLACE FUNCTION can_manage_rh_operations()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
    SELECT is_mfa_aal2_verified()
       AND current_app_user_role() = 'gestora_rh';
$$;

-- ----------------------------------------------------------------------------
-- 2. ATIVAÇÃO DE ROW LEVEL SECURITY EM TODAS AS TABELAS SENSÍVEIS
-- ----------------------------------------------------------------------------
ALTER TABLE app_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE sectors ENABLE ROW LEVEL SECURITY;
ALTER TABLE employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE employee_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE competencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE cost_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE rubric_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE source_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE staging_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE competency_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE employee_monthly_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE cost_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 3. POLÍTICAS DE ACESSO POR TABELA E OPERAÇÃO (IDEMPOTENTES)
-- ----------------------------------------------------------------------------

-- app_users: admin gerencia usuários; usuário comum lê apenas o próprio registro
DROP POLICY IF EXISTS policy_app_users_select ON app_users;
CREATE POLICY policy_app_users_select ON app_users
    FOR SELECT USING (
        is_mfa_aal2_verified()
        AND (
            current_app_user_role() = 'admin'
            OR id = current_app_user_id()
        )
    );

DROP POLICY IF EXISTS policy_app_users_write ON app_users;
CREATE POLICY policy_app_users_write ON app_users
    FOR ALL USING (
        is_mfa_aal2_verified()
        AND current_app_user_role() = 'admin'
    );

-- Setores: diretora e gestora_rh veem todos; consulta_restrita vê apenas o próprio setor
DROP POLICY IF EXISTS policy_sectors_select ON sectors;
CREATE POLICY policy_sectors_select ON sectors
    FOR SELECT USING (
        is_mfa_aal2_verified()
        AND (
            current_app_user_role() IN ('diretora', 'gestora_rh')
            OR (current_app_user_role() = 'consulta_restrita' AND id = current_app_user_sector_id())
        )
    );

DROP POLICY IF EXISTS policy_sectors_write ON sectors;
CREATE POLICY policy_sectors_write ON sectors
    FOR ALL USING (can_manage_rh_operations());

-- Competências, Versões e Categorias de Custo
DROP POLICY IF EXISTS policy_competencies_select ON competencies;
CREATE POLICY policy_competencies_select ON competencies
    FOR SELECT USING (
        is_mfa_aal2_verified()
        AND current_app_user_role() IN ('diretora', 'gestora_rh', 'consulta_restrita')
    );

DROP POLICY IF EXISTS policy_competencies_write ON competencies;
CREATE POLICY policy_competencies_write ON competencies
    FOR ALL USING (can_manage_rh_operations());

DROP POLICY IF EXISTS policy_competency_versions_select ON competency_versions;
CREATE POLICY policy_competency_versions_select ON competency_versions
    FOR SELECT USING (
        is_mfa_aal2_verified()
        AND current_app_user_role() IN ('diretora', 'gestora_rh', 'consulta_restrita')
    );

DROP POLICY IF EXISTS policy_competency_versions_write ON competency_versions;
CREATE POLICY policy_competency_versions_write ON competency_versions
    FOR ALL USING (can_manage_rh_operations());

DROP POLICY IF EXISTS policy_cost_categories_select ON cost_categories;
CREATE POLICY policy_cost_categories_select ON cost_categories
    FOR SELECT USING (
        is_mfa_aal2_verified()
        AND current_app_user_role() IN ('diretora', 'gestora_rh', 'consulta_restrita')
    );

DROP POLICY IF EXISTS policy_cost_categories_write ON cost_categories;
CREATE POLICY policy_cost_categories_write ON cost_categories
    FOR ALL USING (can_manage_rh_operations());

-- Catálogo de Rubricas: leitura para diretora/gestora_rh, escrita só gestora_rh
DROP POLICY IF EXISTS policy_rubric_catalog_select ON rubric_catalog;
CREATE POLICY policy_rubric_catalog_select ON rubric_catalog
    FOR SELECT USING (can_read_individual_salary());

DROP POLICY IF EXISTS policy_rubric_catalog_write ON rubric_catalog;
CREATE POLICY policy_rubric_catalog_write ON rubric_catalog
    FOR ALL USING (can_manage_rh_operations());

-- Funcionários e Vínculos Individuais: restrito a diretora (leitura) e gestora_rh (leitura/escrita)
DROP POLICY IF EXISTS policy_employees_select ON employees;
CREATE POLICY policy_employees_select ON employees
    FOR SELECT USING (can_read_individual_salary());

DROP POLICY IF EXISTS policy_employees_write ON employees;
CREATE POLICY policy_employees_write ON employees
    FOR ALL USING (can_manage_rh_operations());

DROP POLICY IF EXISTS policy_assignments_select ON employee_assignments;
CREATE POLICY policy_assignments_select ON employee_assignments
    FOR SELECT USING (can_read_individual_salary());

DROP POLICY IF EXISTS policy_assignments_write ON employee_assignments;
CREATE POLICY policy_assignments_write ON employee_assignments
    FOR ALL USING (can_manage_rh_operations());

-- Arquivos, Lotes e Staging: leitura diretora/gestora_rh; escrita exclusiva gestora_rh
DROP POLICY IF EXISTS policy_source_files_select ON source_files;
CREATE POLICY policy_source_files_select ON source_files
    FOR SELECT USING (can_read_individual_salary());

DROP POLICY IF EXISTS policy_source_files_write ON source_files;
CREATE POLICY policy_source_files_write ON source_files
    FOR ALL USING (can_manage_rh_operations());

DROP POLICY IF EXISTS policy_import_batches_select ON import_batches;
CREATE POLICY policy_import_batches_select ON import_batches
    FOR SELECT USING (can_read_individual_salary());

DROP POLICY IF EXISTS policy_import_batches_write ON import_batches;
CREATE POLICY policy_import_batches_write ON import_batches
    FOR ALL USING (can_manage_rh_operations());

DROP POLICY IF EXISTS policy_staging_select ON staging_rows;
CREATE POLICY policy_staging_select ON staging_rows
    FOR SELECT USING (can_read_individual_salary());

DROP POLICY IF EXISTS policy_staging_write ON staging_rows;
CREATE POLICY policy_staging_write ON staging_rows
    FOR ALL USING (can_manage_rh_operations());

-- Dados Salariais Individuais (employee_monthly_summaries e cost_entries):
-- BLOQUEADO para consulta_restrita e admin
DROP POLICY IF EXISTS policy_summaries_select_salary ON employee_monthly_summaries;
CREATE POLICY policy_summaries_select_salary ON employee_monthly_summaries
    FOR SELECT USING (can_read_individual_salary());

DROP POLICY IF EXISTS policy_summaries_insert_gestora ON employee_monthly_summaries;
CREATE POLICY policy_summaries_insert_gestora ON employee_monthly_summaries
    FOR INSERT WITH CHECK (can_manage_rh_operations());

DROP POLICY IF EXISTS policy_cost_entries_select_salary ON cost_entries;
CREATE POLICY policy_cost_entries_select_salary ON cost_entries
    FOR SELECT USING (can_read_individual_salary());

DROP POLICY IF EXISTS policy_cost_entries_insert_gestora ON cost_entries;
CREATE POLICY policy_cost_entries_insert_gestora ON cost_entries
    FOR INSERT WITH CHECK (can_manage_rh_operations());

-- Auditoria: leitura restrita a admin, diretora e gestora_rh; inserção autenticada
DROP POLICY IF EXISTS policy_audit_select ON audit_logs;
CREATE POLICY policy_audit_select ON audit_logs
    FOR SELECT USING (
        is_mfa_aal2_verified()
        AND current_app_user_role() IN ('admin', 'diretora', 'gestora_rh')
    );

DROP POLICY IF EXISTS policy_audit_insert ON audit_logs;
CREATE POLICY policy_audit_insert ON audit_logs
    FOR INSERT WITH CHECK (current_app_user_id() IS NOT NULL);

-- ----------------------------------------------------------------------------
-- 4. VISÃO AGREGADA POR SETOR (SEGURA PARA 'consulta_restrita' E 'diretora')
-- Filtra automaticamente o setor quando o perfil é 'consulta_restrita'.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_sector_monthly_costs AS
SELECT
    c.year,
    c.month,
    cv.sheet_type,
    cv.version_number,
    s.id AS sector_id,
    s.code AS sector_code,
    s.name AS sector_name,
    COUNT(ems.employee_id) AS headcount,
    SUM(ems.base_salary)::NUMERIC(14,2) AS sector_base_salary,
    SUM(ems.total_additions)::NUMERIC(14,2) AS sector_additions,
    SUM(ems.total_encargos)::NUMERIC(14,2) AS sector_encargos,
    SUM(ems.total_benefits)::NUMERIC(14,2) AS sector_benefits,
    SUM(ems.total_company_cost)::NUMERIC(14,2) AS sector_total_cost,
    ROUND(AVG(ems.total_company_cost), 2)::NUMERIC(14,2) AS avg_cost_per_employee,
    BOOL_OR(ems.has_pending_accounting_items) AS has_pending_accounting_items
FROM employee_monthly_summaries ems
JOIN competency_versions cv ON cv.id = ems.competency_version_id AND cv.is_current = TRUE
JOIN competencies c ON c.id = cv.competency_id
JOIN sectors s ON s.id = ems.snapshot_sector_id
WHERE is_mfa_aal2_verified()
  AND (
      current_app_user_role() IN ('diretora', 'gestora_rh')
      OR (current_app_user_role() = 'consulta_restrita' AND s.id = current_app_user_sector_id())
  )
GROUP BY c.year, c.month, cv.sheet_type, cv.version_number, s.id, s.code, s.name;

GRANT SELECT ON vw_sector_monthly_costs TO rumo_rls_exec;

COMMIT;
