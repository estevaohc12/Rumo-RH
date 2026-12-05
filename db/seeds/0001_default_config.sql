-- ============================================================================
-- RUMO RH — SEED 0001: SETORES DE CONSTRUTORA/CONCRETEIRA, CATEGORIAS E
-- SEMENTE PROVISÓRIA DO CATÁLOGO DE RUBRICAS (A CONFIRMAR COM A CONTABILIDADE)
-- ============================================================================

BEGIN;

INSERT INTO sectors (code, accounting_code, name, description) VALUES
    ('USINA', 'DEP-01', 'Usina / Concretagem', 'Operação de usina dosadora, betoneiras e controle tecnológico de concreto'),
    ('OBRAS', 'DEP-02', 'Obras e Execução', 'Engenharia de campo, mestres de obras, pedreiros e armadores'),
    ('FROTA', 'DEP-03', 'Frota e Manutenção', 'Motoristas de caminhão betoneira, mecânicos e manutenção pesada'),
    ('ADMINISTRATIVO', 'DEP-04', 'Administrativo e Financeiro', 'Controladoria, RH, compras e apoio administrativo'),
    ('DIRETORIA', 'DEP-05', 'Diretoria Executiva', 'Sócios e direção estratégica (Pró-labore separado)')
ON CONFLICT (code) DO NOTHING;

INSERT INTO cost_categories (code, name, nature, impacts_company_total, accounting_rule_status, accounting_rule_notes, display_order) VALUES
    ('SALARIO_BASE', 'Salário Base / Pró-Labore', 'provento_base', TRUE, 'confirmed', 'Salário contratual mensal ou pró-labore declarado na folha', 1),
    ('HORAS_EXTRAS', 'Horas Extras e Reflexos DSR', 'adicional_remuneratorio', TRUE, 'pending_accounting_confirmation', 'A CONFIRMAR COM A CONTABILIDADE: rubricas 150 (HE 50%) e 250 (Reflexo DSR)', 2),
    ('ADICIONAIS', 'Outros Adicionais', 'adicional_remuneratorio', TRUE, 'confirmed', 'Adicional noturno, insalubridade, periculosidade e comissões', 3),
    ('ENCARGOS_PATRONAIS', 'Encargos Sociais e Trabalhistas (INSS/FGTS)', 'encargo_patronal', TRUE, 'pending_accounting_confirmation', 'A CONFIRMAR COM A CONTABILIDADE: confirmar alíquota exata de RAT/FAP, Terceiros ou regime tributário nos relatórios reais', 3),
    ('BENEFICIOS_GERAIS', 'Benefícios (Refeição/Alimentação/Saúde)', 'beneficio', TRUE, 'pending_accounting_confirmation', 'A CONFIRMAR COM A CONTABILIDADE: confirmar se vêm na folha ou em relatório complementar', 4),
    ('VALE_TRANSPORTE', 'Vale-Transporte (Pendente de Regra Contábil)', 'beneficio', TRUE, 'pending_accounting_confirmation', 'A CONFIRMAR COM A CONTABILIDADE: campo mantido VAZIO (NULL) e sinalizado; rubrica 232 é desconto e nunca custo de VT', 5),
    ('OUTROS_CUSTOS', 'Outros Custos de Pessoal', 'outro_custo_empresa', TRUE, 'pending_accounting_confirmation', 'A CONFIRMAR COM A CONTABILIDADE: auxílios eventuais, reembolsos e provisões', 6),
    ('DESCONTOS_FOLHA', 'Descontos Retidos em Folha (Informativo)', 'desconto_informativo', FALSE, 'confirmed', 'INSS retido (980), IRRF (981), Adiantamento (150) e Desconto VT (232) — não somam como custo patronal', 7),
    ('INFORMATIVA_BASE', 'Bases e Totalizadores Informativos', 'desconto_informativo', FALSE, 'pending_accounting_confirmation', 'Bases de cálculo (998, 996) desligadas do custo por padrão', 8)
ON CONFLICT (code) DO NOTHING;

-- Semente Provisória v1 do Catálogo de Rubricas (todas marcadas como pending_accounting_confirmation)
INSERT INTO rubric_catalog (version, rubric_code, description, nature, cost_category_id, enters_cost, accounting_rule_status, accounting_rule_notes)
SELECT 1, v.code, v.description, v.nature::rubric_nature_type, cc.id, v.enters_cost, 'pending_accounting_confirmation', v.notes
FROM (VALUES
    ('8781', 'Salário Base / Mensalista', 'provento', 'SALARIO_BASE', TRUE, 'A confirmar com a contabilidade: código 8781 tratado provisoriamente como Salário Base.'),
    ('8870', 'Horas Extras 50%', 'provento', 'ADICIONAIS', TRUE, 'A confirmar com a contabilidade: adicional de hora extra 50%.'),
    ('8783', 'Horas Extras 100%', 'provento', 'ADICIONAIS', TRUE, 'A confirmar com a contabilidade: adicional de hora extra 100%.'),
    ('306',  'DSR / Adicional sobre Variáveis (A Confirmar)', 'provento', 'ADICIONAIS', TRUE, 'A confirmar com a contabilidade: descrição oficial da rubrica 306.'),
    ('150',  'Horas Extras 50%', 'provento', 'HORAS_EXTRAS', TRUE, 'A confirmar com a contabilidade: rubrica 150 tratada provisoriamente como Horas Extras 50% (entra no custo).'),
    ('250',  'Reflexo DSR sobre Horas Extras (A Confirmar)', 'provento', 'HORAS_EXTRAS', TRUE, 'A confirmar com a contabilidade: rubrica 250 tratada provisoriamente como Reflexo DSR na categoria HORAS_EXTRAS.'),
    ('232',  'Desconto Vale-Transporte (Parte Empregado)', 'desconto', 'DESCONTOS_FOLHA', FALSE, 'A confirmar com a contabilidade: rubrica 232 é DESCONTO retido do empregado, nunca custo de VT.'),
    ('937',  'Adiantamento de Férias', 'provento', 'INFORMATIVA_BASE', FALSE, 'A confirmar com a contabilidade: adiantamento de férias desligado do custo por padrão.'),
    ('980',  'Adiantamento Salarial', 'provento', 'INFORMATIVA_BASE', FALSE, 'A confirmar com a contabilidade: adiantamento salarial desligado do custo por padrão.'),
    ('981',  'Desconto do Adiantamento Salarial', 'desconto', 'DESCONTOS_FOLHA', FALSE, 'A confirmar com a contabilidade: desconto compensatório do adiantamento salarial (desligado do custo).'),
    ('998',  'Base de Cálculo FGTS / Encargo Informativo', 'informativa', 'INFORMATIVA_BASE', FALSE, 'A confirmar com a contabilidade: base informativa desligada do custo por padrão.'),
    ('996',  'Base de Cálculo INSS / Totalizador Informativo', 'informativa', 'INFORMATIVA_BASE', FALSE, 'A confirmar com a contabilidade: totalizador informativo desligado do custo por padrão.')
) AS v(code, description, nature, cat_code, enters_cost, notes)
JOIN cost_categories cc ON cc.code = v.cat_code
ON CONFLICT (rubric_code, version) DO NOTHING;

COMMIT;
