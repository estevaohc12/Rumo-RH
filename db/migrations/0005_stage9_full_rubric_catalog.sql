-- ============================================================================
-- RUMO RH — MIGRATION 0005: CATÁLOGO PROVISÓRIO COMPLETO DA SEÇÃO 6
-- Carrega/atualiza todas as rubricas da Seção 6 como provisórias
-- ("A confirmar com a contabilidade").
-- ============================================================================

BEGIN;

INSERT INTO rubric_catalog (
    version, rubric_code, description, nature, cost_category_id,
    enters_cost, accounting_rule_status, accounting_rule_notes, is_active
)
SELECT 1, v.code, v.description, v.nature::rubric_nature_type, cc.id,
       v.enters_cost, 'pending_accounting_confirmation',
       'A confirmar com a contabilidade: classificação provisória da Seção 6.', TRUE
FROM (VALUES
    -- Salário (provento, enters_cost = true)
    ('8781', 'Salário Base / Mensalista', 'provento', 'SALARIO_BASE', TRUE),
    ('8870', 'Salário / Complemento Salarial', 'provento', 'SALARIO_BASE', TRUE),
    ('8783', 'Salário / Diferença Salarial', 'provento', 'SALARIO_BASE', TRUE),
    -- Férias e abono (provento, enters_cost = false por padrão)
    ('805',  'Férias Normais', 'provento', 'OUTROS_CUSTOS', FALSE),
    ('806',  '1/3 Constitucional de Férias', 'provento', 'OUTROS_CUSTOS', FALSE),
    ('808',  'Abono Pecuniário de Férias', 'provento', 'OUTROS_CUSTOS', FALSE),
    ('809',  '1/3 Abono Pecuniário', 'provento', 'OUTROS_CUSTOS', FALSE),
    ('931',  'Férias Proporcionais', 'provento', 'OUTROS_CUSTOS', FALSE),
    ('932',  'Férias Vencidas', 'provento', 'OUTROS_CUSTOS', FALSE),
    ('8112', 'Média de Férias', 'provento', 'OUTROS_CUSTOS', FALSE),
    ('8190', 'Complemento de Férias', 'provento', 'OUTROS_CUSTOS', FALSE),
    ('8198', 'Reflexo Férias', 'provento', 'OUTROS_CUSTOS', FALSE),
    ('8417', 'Abono / Férias (Rubrica 8417)', 'provento', 'OUTROS_CUSTOS', FALSE),
    ('8800', 'Férias / Adicional (Rubrica 8800)', 'provento', 'OUTROS_CUSTOS', FALSE),
    -- Horas extras (provento, enters_cost = true)
    ('150',  'Horas Extras 50%', 'provento', 'HORAS_EXTRAS', TRUE),
    ('250',  'Reflexo DSR sobre Horas Extras', 'provento', 'HORAS_EXTRAS', TRUE),
    -- Adicionais e gratificações (provento, enters_cost = false por padrão)
    ('25',   'Adicional / Gratificação (Rubrica 25)', 'provento', 'ADICIONAIS', FALSE),
    ('854',  'Adicional / Gratificação (Rubrica 854)', 'provento', 'ADICIONAIS', FALSE),
    ('297',  'Adicional / Gratificação (Rubrica 297)', 'provento', 'ADICIONAIS', FALSE),
    -- Vale-alimentação (provento, enters_cost = true)
    ('306',  'Vale-Alimentação / Auxílio Alimentação', 'provento', 'BENEFICIOS_GERAIS', TRUE),
    -- Vale-transporte desconto (desconto, enters_cost = false)
    ('232',  'Desconto Vale-Transporte (Parte Empregado)', 'desconto', 'DESCONTOS_FOLHA', FALSE),
    -- Impostos do funcionário (desconto, enters_cost = false)
    ('998',  'INSS Retido do Empregado', 'desconto', 'DESCONTOS_FOLHA', FALSE),
    ('812',  'IRRF Retido na Fonte', 'desconto', 'DESCONTOS_FOLHA', FALSE),
    ('821',  'IRRF / Contribuição Funcionário (Rubrica 821)', 'desconto', 'DESCONTOS_FOLHA', FALSE),
    -- Adiantamentos (enters_cost = false)
    ('980',  'Adiantamento Salarial', 'provento', 'INFORMATIVA_BASE', FALSE),
    ('981',  'Desconto do Adiantamento Salarial', 'desconto', 'DESCONTOS_FOLHA', FALSE),
    ('937',  'Desconto / Adiantamento de Férias', 'desconto', 'DESCONTOS_FOLHA', FALSE),
    -- Encargos e informativos (informativa, enters_cost = false)
    ('996',  'Base / Encargo Informativo (Rubrica 996)', 'informativa', 'INFORMATIVA_BASE', FALSE),
    ('813',  'Base / Encargo Informativo (Rubrica 813)', 'informativa', 'INFORMATIVA_BASE', FALSE),
    ('308',  'Base / Encargo Informativo (Rubrica 308)', 'informativa', 'INFORMATIVA_BASE', FALSE)
) AS v(code, description, nature, cat_code, enters_cost)
JOIN cost_categories cc ON cc.code = v.cat_code
ON CONFLICT (rubric_code, version) DO UPDATE SET
    description = EXCLUDED.description,
    nature = EXCLUDED.nature,
    cost_category_id = EXCLUDED.cost_category_id,
    enters_cost = EXCLUDED.enters_cost,
    accounting_rule_status = 'pending_accounting_confirmation',
    is_active = TRUE;

COMMIT;
