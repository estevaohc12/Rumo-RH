import pg from 'pg';
import type { UserRole } from '@rumo-rh/shared';

const { Pool } = pg;

export interface DbSessionContext {
  userId: string;
  role: UserRole;
  sectorId?: string | null;
  aal: 'aal1' | 'aal2';
}

export interface PgPoolOptions {
  nodeEnv?: 'development' | 'test' | 'production';
  sslCa?: string;
}

/**
 * Resolve a configuração TLS do PostgreSQL de forma segura:
 * - Em produção (NODE_ENV === 'production'): verificação estrita de certificado TLS/CA (rejectUnauthorized: true).
 * - Em localhost: TLS desativado por padrão.
 * - Em dev/test remoto (ex: Supabase Dev pooler): aceita CA customizada ou TLS de desenvolvimento.
 */
export function resolvePgSslConfig(
  databaseUrl: string,
  options?: PgPoolOptions
): false | { rejectUnauthorized: boolean; ca?: string } {
  const isLocalHost =
    databaseUrl.includes('localhost') || databaseUrl.includes('127.0.0.1');
  if (isLocalHost) {
    return false;
  }

  const env = options?.nodeEnv ?? (process.env['NODE_ENV'] as PgPoolOptions['nodeEnv']) ?? 'development';
  const ca = options?.sslCa ?? process.env['DATABASE_SSL_CA'];

  if (env === 'production') {
    return {
      rejectUnauthorized: true,
      ...(ca && ca.trim().length > 0 ? { ca } : {}),
    };
  }

  return {
    rejectUnauthorized: Boolean(ca && ca.trim().length > 0),
    ...(ca && ca.trim().length > 0 ? { ca } : {}),
  };
}

/**
 * Cria um Pool PostgreSQL compatível com PostgreSQL local, Docker ou Supabase Pooler.
 * Nunca registra a string de conexão ou credenciais em logs.
 */
export function createPgPool(databaseUrl: string, options?: PgPoolOptions): pg.Pool {
  return new Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
    ssl: resolvePgSslConfig(databaseUrl, options),
  });
}

/**
 * Executa uma operação dentro de uma transação isolada aplicando a role sem bypass de RLS
 * (`rumo_rls_exec`) e as variáveis de contexto de sessão (`SET LOCAL`).
 * Compatível com Supabase Transaction Pooler (PgBouncer porta 6543).
 */
export async function withRlsSession<T>(
  pool: pg.Pool,
  ctx: DbSessionContext,
  fn: (client: pg.PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE rumo_rls_exec');
    await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [ctx.userId]);
    await client.query(`SELECT set_config('app.current_user_role', $1, true)`, [ctx.role]);
    await client.query(`SELECT set_config('app.current_mfa_aal', $1, true)`, [ctx.aal]);
    await client.query(`SELECT set_config('app.current_user_sector_id', $1, true)`, [
      ctx.sectorId ?? '',
    ]);

    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
