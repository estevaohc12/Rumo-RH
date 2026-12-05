import { z } from 'zod';

/**
 * Validação estrita de variáveis de ambiente do Backend (Fail-Fast).
 * Impede que o servidor suba com configurações inseguras ou sem segredo HMAC válido.
 */
export const EnvConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).optional(),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3333),
  API_HOST: z.string().min(1).default('127.0.0.1'),
  CORS_ALLOWED_ORIGIN: z.string().min(1),
  DATABASE_URL: z
    .string()
    .min(10)
    .refine(
      (url) => url.startsWith('postgres://') || url.startsWith('postgresql://'),
      'DATABASE_URL deve ser uma string de conexão PostgreSQL válida'
    ),
  DATABASE_SSL_CA: z.string().optional(),
  AUTH_ISSUER_URL: z.string().url().optional(),
  AUTH_JWKS_URI: z.string().url().optional(),
  ENFORCE_MFA_AAL2: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  DATA_INTEGRITY_HMAC_SECRET: z
    .string()
    .min(32, 'DATA_INTEGRITY_HMAC_SECRET deve ter pelo menos 32 caracteres para segurança criptográfica'),
  STORAGE_PROVIDER: z.enum(['local_encrypted', 's3_compatible']).default('local_encrypted'),
  STORAGE_LOCAL_PATH: z.string().min(1).default('./uploads-locais'),
  MAX_UPLOAD_SIZE_BYTES: z.coerce.number().int().min(1024).max(52428800).default(15728640),
});

export type EnvConfig = z.infer<typeof EnvConfigSchema>;

export function validateEnv(rawEnv: Record<string, string | undefined>): EnvConfig {
  const normalizedEnv: Record<string, string | undefined> = {
    ...rawEnv,
    API_PORT: rawEnv['PORT'] ?? rawEnv['API_PORT'],
  };
  const parsed = EnvConfigSchema.safeParse(normalizedEnv);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ');
    throw new Error(`CONFIGURACAO_AMBIENTE_INVALIDA: ${formatted}`);
  }

  if (parsed.data.NODE_ENV === 'production') {
    if (!parsed.data.ENFORCE_MFA_AAL2) {
      throw new Error(
        'VIOLACAO_SEGURANCA_PRODUCAO: Nao e permitido desativar ENFORCE_MFA_AAL2 em ambiente de producao.'
      );
    }
    if (parsed.data.CORS_ALLOWED_ORIGIN === '*') {
      throw new Error(
        'VIOLACAO_SEGURANCA_PRODUCAO: CORS_ALLOWED_ORIGIN="*" e proibido em producao.'
      );
    }
    if (!parsed.data.AUTH_ISSUER_URL || !parsed.data.AUTH_JWKS_URI) {
      throw new Error(
        'VIOLACAO_SEGURANCA_PRODUCAO: AUTH_ISSUER_URL e AUTH_JWKS_URI sao obrigatorios em producao.'
      );
    }
  }

  return parsed.data;
}
