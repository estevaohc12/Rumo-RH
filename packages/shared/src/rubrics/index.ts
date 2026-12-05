/**
 * Catálogo Configurável e Versionado de Rubricas da Folha (Seção 6 — Prompt Mestre v1.2).
 *
 * IMPORTANTE:
 * - Todas as rubricas iniciais são semente provisória marcadas como
 *   'pending_accounting_confirmation' ("A confirmar com a contabilidade").
 * - Salário (8781, 8870, 8783), Horas Extras (150, 250) e Vale-Alimentação (306)
 *   entram no custo por padrão (entersCost = true).
 * - Férias/abono, adicionais/gratificações, descontos (232, 998, 812, 821, 981, 937),
 *   adiantamento (980) e encargos/informativos (996, 813, 308) ficam com entersCost = false por padrão.
 */

export type RubricNature = 'provento' | 'desconto' | 'informativa';

export type AccountingRuleStatus = 'confirmed' | 'pending_accounting_confirmation';

export interface RubricDefinition {
  code: string;
  description: string;
  nature: RubricNature;
  costCategoryCode:
    | 'SALARIO_BASE'
    | 'HORAS_EXTRAS'
    | 'ADICIONAIS'
    | 'ENCARGOS_PATRONAIS'
    | 'BENEFICIOS_GERAIS'
    | 'VALE_TRANSPORTE'
    | 'OUTROS_CUSTOS'
    | 'DESCONTOS_FOLHA'
    | 'INFORMATIVA_BASE';
  entersCost: boolean;
  version: number;
  accountingRuleStatus: AccountingRuleStatus;
  accountingRuleNotes: string;
}

export interface RubricCatalogVersion {
  version: number;
  effectiveFrom: string;
  status: AccountingRuleStatus;
  rubrics: ReadonlyArray<RubricDefinition>;
}

const NOTE = 'A confirmar com a contabilidade';

function makeRubric(
  code: string,
  description: string,
  nature: RubricNature,
  costCategoryCode: RubricDefinition['costCategoryCode'],
  entersCost: boolean
): RubricDefinition {
  return {
    code,
    description,
    nature,
    costCategoryCode,
    entersCost,
    version: 1,
    accountingRuleStatus: 'pending_accounting_confirmation',
    accountingRuleNotes: `${NOTE}: classificação provisória da rubrica ${code}.`,
  };
}

/**
 * Semente provisória completa v1 do catálogo de rubricas da Seção 6.
 */
export const PROVISIONAL_RUBRIC_CATALOG_V1: RubricCatalogVersion = {
  version: 1,
  effectiveFrom: '2026-01',
  status: 'pending_accounting_confirmation',
  rubrics: [
    // Salário (provento, enters_cost=true)
    makeRubric('8781', 'Salário Base / Mensalista', 'provento', 'SALARIO_BASE', true),
    makeRubric('8870', 'Salário / Complemento Salarial', 'provento', 'SALARIO_BASE', true),
    makeRubric('8783', 'Salário / Diferença Salarial', 'provento', 'SALARIO_BASE', true),

    // Férias e abono (provento, enters_cost=false por padrão — configurável)
    makeRubric('805', 'Férias Normais', 'provento', 'OUTROS_CUSTOS', false),
    makeRubric('806', '1/3 Constitucional de Férias', 'provento', 'OUTROS_CUSTOS', false),
    makeRubric('808', 'Abono Pecuniário de Férias', 'provento', 'OUTROS_CUSTOS', false),
    makeRubric('809', '1/3 Abono Pecuniário', 'provento', 'OUTROS_CUSTOS', false),
    makeRubric('931', 'Férias Proporcionais', 'provento', 'OUTROS_CUSTOS', false),
    makeRubric('932', 'Férias Vencidas', 'provento', 'OUTROS_CUSTOS', false),
    makeRubric('8112', 'Média de Férias', 'provento', 'OUTROS_CUSTOS', false),
    makeRubric('8190', 'Complemento de Férias', 'provento', 'OUTROS_CUSTOS', false),
    makeRubric('8198', 'Reflexo Férias', 'provento', 'OUTROS_CUSTOS', false),
    makeRubric('8417', 'Abono / Férias (Rubrica 8417)', 'provento', 'OUTROS_CUSTOS', false),
    makeRubric('8800', 'Férias / Adicional (Rubrica 8800)', 'provento', 'OUTROS_CUSTOS', false),

    // Horas extras (provento, enters_cost=true)
    makeRubric('150', 'Horas Extras 50%', 'provento', 'HORAS_EXTRAS', true),
    makeRubric('250', 'Reflexo DSR sobre Horas Extras', 'provento', 'HORAS_EXTRAS', true),

    // Adicionais e gratificações (provento, enters_cost=false por padrão)
    makeRubric('25', 'Adicional / Gratificação (Rubrica 25)', 'provento', 'ADICIONAIS', false),
    makeRubric('854', 'Adicional / Gratificação (Rubrica 854)', 'provento', 'ADICIONAIS', false),
    makeRubric('297', 'Adicional / Gratificação (Rubrica 297)', 'provento', 'ADICIONAIS', false),

    // Vale-alimentação (provento, enters_cost=true)
    makeRubric('306', 'Vale-Alimentação / Auxílio Alimentação', 'provento', 'BENEFICIOS_GERAIS', true),

    // Vale-transporte desconto (desconto, enters_cost=false — nunca custo de VT)
    makeRubric('232', 'Desconto Vale-Transporte (Parte Empregado)', 'desconto', 'DESCONTOS_FOLHA', false),

    // Impostos do funcionário (desconto, enters_cost=false)
    makeRubric('998', 'INSS Retido do Empregado', 'desconto', 'DESCONTOS_FOLHA', false),
    makeRubric('812', 'IRRF Retido na Fonte', 'desconto', 'DESCONTOS_FOLHA', false),
    makeRubric('821', 'IRRF / Contribuição Funcionário (Rubrica 821)', 'desconto', 'DESCONTOS_FOLHA', false),

    // Adiantamentos (enters_cost=false)
    makeRubric('980', 'Adiantamento Salarial', 'provento', 'INFORMATIVA_BASE', false),
    makeRubric('981', 'Desconto do Adiantamento Salarial', 'desconto', 'DESCONTOS_FOLHA', false),
    makeRubric('937', 'Desconto / Adiantamento de Férias', 'desconto', 'DESCONTOS_FOLHA', false),

    // Encargos e informativos (informativa, fora dos totais de proventos/descontos, enters_cost=false)
    makeRubric('996', 'Base / Encargo Informativo (Rubrica 996)', 'informativa', 'INFORMATIVA_BASE', false),
    makeRubric('813', 'Base / Encargo Informativo (Rubrica 813)', 'informativa', 'INFORMATIVA_BASE', false),
    makeRubric('308', 'Base / Encargo Informativo (Rubrica 308)', 'informativa', 'INFORMATIVA_BASE', false),
  ],
};

export interface RubricResolutionResult {
  found: boolean;
  requiresManualReview: boolean;
  rubric?: RubricDefinition;
  warningMessage?: string;
}

/**
 * Busca uma rubrica no catálogo versionado.
 * Se a rubrica for desconhecida, nunca inventa regra: retorna found=false e sinaliza revisão manual.
 */
export function resolveRubricFromCatalog(
  rubricCode: string,
  catalog: RubricCatalogVersion = PROVISIONAL_RUBRIC_CATALOG_V1
): RubricResolutionResult {
  const normalized = rubricCode.trim();
  const match = catalog.rubrics.find((r) => r.code === normalized);

  if (!match) {
    return {
      found: false,
      requiresManualReview: true,
      warningMessage: `RUBRICA_DESCONHECIDA (${normalized}): Código não mapeado no catálogo v${catalog.version}. Necessária classificação humana e confirmação com a contabilidade.`,
    };
  }

  return {
    found: true,
    requiresManualReview: match.accountingRuleStatus === 'pending_accounting_confirmation',
    rubric: match,
    warningMessage:
      match.accountingRuleStatus === 'pending_accounting_confirmation'
        ? match.accountingRuleNotes
        : undefined,
  };
}
