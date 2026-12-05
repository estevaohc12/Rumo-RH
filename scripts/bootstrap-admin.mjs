import path from 'node:path';
import process from 'node:process';
import pg from 'pg';

const { Client } = pg;

/**
 * Script seguro de Bootstrap Inicial de Usuários (Sem senhas hardcoded).
 * Vincula um usuário já criado no Supabase Auth (UUID `external_auth_id`)
 * na tabela `app_users` com seu perfil real e setor (quando `consulta_restrita`).
 *
 * Uso:
 *   BOOTSTRAP_USER_EMAIL="gestora@empresa.com.br" \
 *   BOOTSTRAP_FULL_NAME="Maria Gestora" \
 *   BOOTSTRAP_ROLE="gestora_rh" \
 *   BOOTSTRAP_EXTERNAL_AUTH_ID="uuid-do-supabase-auth" \
 *   node scripts/bootstrap-admin.mjs
 */

try {
  process.loadEnvFile(path.resolve(process.cwd(), '.env'));
} catch {
  // segue com variáveis de ambiente do sistema
}

const databaseUrl = process.env['DATABASE_URL'];
const email = process.env['BOOTSTRAP_USER_EMAIL']?.trim().toLowerCase();
const fullName = process.env['BOOTSTRAP_FULL_NAME']?.trim();
const role = process.env['BOOTSTRAP_ROLE']?.trim();
const externalAuthId = process.env['BOOTSTRAP_EXTERNAL_AUTH_ID']?.trim();
const sectorCode = process.env['BOOTSTRAP_SECTOR_CODE']?.trim().toUpperCase();

const ALLOWED_ROLES = ['admin', 'diretora', 'gestora_rh', 'consulta_restrita'];

if (!databaseUrl || !email || !fullName || !role || !externalAuthId) {
  console.error(
    'ERRO: Informe DATABASE_URL, BOOTSTRAP_USER_EMAIL, BOOTSTRAP_FULL_NAME, BOOTSTRAP_ROLE e BOOTSTRAP_EXTERNAL_AUTH_ID.'
  );
  process.exit(1);
}

if (!ALLOWED_ROLES.includes(role)) {
  console.error(`ERRO: Perfil inválido "${role}". Use: ${ALLOWED_ROLES.join(', ')}`);
  process.exit(1);
}

if (role === 'consulta_restrita' && !sectorCode) {
  console.error('ERRO: Para o perfil consulta_restrita, informe BOOTSTRAP_SECTOR_CODE (ex: USINA).');
  process.exit(1);
}

const isLocal = databaseUrl.includes('localhost') || databaseUrl.includes('127.0.0.1');
const client = new Client({
  connectionString: databaseUrl,
  ssl: isLocal ? false : { rejectUnauthorized: false },
});

try {
  await client.connect();

  let sectorId = null;
  if (sectorCode) {
    const secRes = await client.query('SELECT id FROM sectors WHERE code = $1', [sectorCode]);
    if (secRes.rows.length === 0) {
      throw new Error(`Setor "${sectorCode}" não encontrado na tabela sectors.`);
    }
    sectorId = secRes.rows[0].id;
  }

  const res = await client.query(
    `INSERT INTO app_users (external_auth_id, email, full_name, role, sector_id, is_active, mfa_enforced)
     VALUES ($1::uuid, $2, $3, $4::user_role_type, $5::uuid, TRUE, TRUE)
     ON CONFLICT (email) DO UPDATE SET
       external_auth_id = EXCLUDED.external_auth_id,
       full_name = EXCLUDED.full_name,
       role = EXCLUDED.role,
       sector_id = EXCLUDED.sector_id,
       is_active = TRUE,
       mfa_enforced = TRUE,
       updated_at = NOW()
     RETURNING id, email, role`,
    [externalAuthId, email, fullName, role, sectorId]
  );

  console.log('OK: Usuário vinculado com sucesso em app_users (MFA obrigatório ativo):', res.rows[0]);
} catch (err) {
  console.error('FALHA NO BOOTSTRAP:', err instanceof Error ? err.message : err);
  process.exit(1);
} finally {
  await client.end().catch(() => undefined);
}
