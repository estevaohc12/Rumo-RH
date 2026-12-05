-- ============================================================================
-- RUMO RH — MIGRATION 0006: SETOR OPCIONAL NA IMPORTAÇÃO (SEM INVENTAR SETOR)
-- Permite gravar employee_monthly_summaries com snapshot_sector_id = NULL
-- quando a Ficha Financeira não traz setor e o colaborador ainda não possui
-- vínculo setorial cadastrado, exibindo "Sem Setor Definido" via LEFT JOIN.
-- ============================================================================

BEGIN;

ALTER TABLE employee_monthly_summaries
    ALTER COLUMN snapshot_sector_id DROP NOT NULL;

CREATE OR REPLACE VIEW vw_sector_monthly_costs AS
SELECT
    c.year,
    c.month,
    cv.sheet_type,
    cv.version_number,
    s.id AS sector_id,
    COALESCE(s.code, 'SEM_SETOR')::varchar(40) AS sector_code,
    COALESCE(s.name, 'Sem Setor Definido')::varchar(120) AS sector_name,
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
LEFT JOIN sectors s ON s.id = ems.snapshot_sector_id
WHERE is_mfa_aal2_verified()
  AND (
      current_app_user_role() IN ('diretora', 'gestora_rh')
      OR (current_app_user_role() = 'consulta_restrita' AND s.id = current_app_user_sector_id())
  )
GROUP BY c.year, c.month, cv.sheet_type, cv.version_number, s.id, COALESCE(s.code, 'SEM_SETOR')::varchar(40), COALESCE(s.name, 'Sem Setor Definido')::varchar(120);

GRANT SELECT ON vw_sector_monthly_costs TO rumo_rls_exec;

COMMIT;
