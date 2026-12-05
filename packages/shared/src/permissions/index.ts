/**
 * Matriz de Controle de Acesso Baseado em Função (RBAC) e Verificação de MFA (aal2).
 * Perfis previstos no projeto:
 * - admin: administração técnica, usuários e auditoria (sem acesso a salários individuais)
 * - diretora: leitura de custos individuais, por setor e gerais + auditoria (MFA aal2 obrigatório)
 * - gestora_rh: operação completa (importação, prévia, confirmação, retificação, leitura e exportação)
 * - consulta_restrita: apenas indicadores agregados do próprio setor (bloqueado para salários individuais)
 */

export const USER_ROLES = [
  'admin',
  'diretora',
  'gestora_rh',
  'consulta_restrita',
] as const;

export type UserRole = (typeof USER_ROLES)[number];

export const PERMISSIONS = [
  'users:manage',
  'sectors:manage',
  'categories:manage',
  'rubrics:manage',
  'imports:upload',
  'imports:review_staging',
  'imports:confirm',
  'competency:retify_version',
  'costs:view_aggregated_dashboard',
  'costs:view_all_sectors',
  'costs:view_own_sector_only',
  'costs:view_individual_salary',
  'reports:export_aggregated',
  'reports:export_individual_salary',
  'audit:view_logs',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS_MATRIX: Record<UserRole, ReadonlyArray<Permission>> = {
  /**
   * Admin: Gerencia usuários, configurações técnicas e visualiza auditoria,
   * mas NÃO possui permissão para ver salários individuais nem importar folhas.
   */
  admin: [
    'users:manage',
    'audit:view_logs',
  ],

  /**
   * Diretora: Acesso de leitura aos custos individuais, por setor e gerais,
   * exportação de relatórios e consulta de auditoria (com MFA aal2 obrigatório).
   */
  diretora: [
    'costs:view_aggregated_dashboard',
    'costs:view_all_sectors',
    'costs:view_individual_salary',
    'reports:export_aggregated',
    'reports:export_individual_salary',
    'audit:view_logs',
  ],

  /**
   * Gestora de RH: Acesso operacional e estratégico completo,
   * incluindo confirmação de importação, catálogo de rubricas e retificação de competências.
   */
  gestora_rh: [
    'sectors:manage',
    'categories:manage',
    'rubrics:manage',
    'imports:upload',
    'imports:review_staging',
    'imports:confirm',
    'competency:retify_version',
    'costs:view_aggregated_dashboard',
    'costs:view_all_sectors',
    'costs:view_individual_salary',
    'reports:export_aggregated',
    'reports:export_individual_salary',
    'audit:view_logs',
  ],

  /**
   * Consulta Restrita: Visualiza exclusivamente indicadores agregados do próprio setor.
   * Bloqueado para qualquer dado salarial individual ou de outros setores.
   */
  consulta_restrita: [
    'costs:view_aggregated_dashboard',
    'costs:view_own_sector_only',
    'reports:export_aggregated',
  ],
};

export interface AuthSessionContext {
  userId: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  /** Setor vinculado ao usuário (obrigatório para o perfil consulta_restrita). */
  sectorId?: string | null;
  /**
   * Authenticator Assurance Level do JWT:
   * - 'aal1': Apenas senha (bloqueado para dados salariais)
   * - 'aal2': MFA / Segundo fator verificado
   */
  aal: 'aal1' | 'aal2';
}

export interface AuthorizationCheckResult {
  allowed: boolean;
  reason?: string;
}

/**
 * Avalia de forma determinística se uma sessão pode executar determinada ação.
 */
export function authorizeAction(
  session: AuthSessionContext | null | undefined,
  requiredPermission: Permission,
  enforceMfaAal2 = true
): AuthorizationCheckResult {
  if (!session) {
    return { allowed: false, reason: 'USUARIO_NAO_AUTENTICADO' };
  }

  if (!session.isActive) {
    return { allowed: false, reason: 'USUARIO_INATIVO_OU_BLOQUEADO' };
  }

  if (enforceMfaAal2 && session.aal !== 'aal2') {
    return {
      allowed: false,
      reason: 'MFA_OBRIGATORIO_NAO_VERIFICADO: Acesso exige autenticacao em dois fatores (aal2).',
    };
  }

  const rolePermissions = ROLE_PERMISSIONS_MATRIX[session.role];
  if (!rolePermissions || !rolePermissions.includes(requiredPermission)) {
    return {
      allowed: false,
      reason: `PERMISSAO_NEGADA: O perfil '${session.role}' nao possui a permissao '${requiredPermission}'.`,
    };
  }

  return { allowed: true };
}

/**
 * Valida se o usuário pode consultar dados agregados de um setor específico.
 * - diretora e gestora_rh: qualquer setor.
 * - consulta_restrita: apenas o próprio sectorId vinculado à sessão.
 * - admin: bloqueado.
 */
export function authorizeSectorAggregatedAccess(
  session: AuthSessionContext | null | undefined,
  targetSectorId: string,
  enforceMfaAal2 = true
): AuthorizationCheckResult {
  const baseCheck = authorizeAction(session, 'costs:view_aggregated_dashboard', enforceMfaAal2);
  if (!baseCheck.allowed || !session) {
    return baseCheck;
  }

  if (session.role === 'diretora' || session.role === 'gestora_rh') {
    return { allowed: true };
  }

  if (session.role === 'consulta_restrita') {
    if (!session.sectorId) {
      return {
        allowed: false,
        reason: 'SETOR_NAO_VINCULADO: Usuario consulta_restrita sem setor configurado.',
      };
    }
    if (session.sectorId !== targetSectorId) {
      return {
        allowed: false,
        reason: 'ACESSO_SETOR_NEGADO: Perfil consulta_restrita so pode acessar agregados do proprio setor.',
      };
    }
    return { allowed: true };
  }

  return { allowed: false, reason: 'PERMISSAO_NEGADA' };
}
