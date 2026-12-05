import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import pg from 'pg';

const { Client } = pg;

// Carrega .env local silenciosamente sem nunca exibir segredos
try {
  process.loadEnvFile(path.resolve(process.cwd(), '.env'));
} catch {
  // Se .env não existir, usa variável de ambiente do processo
}

const databaseUrl = process.env['DATABASE_URL'];
if (!databaseUrl) {
  console.error('ERRO: Variável DATABASE_URL não definida no ambiente ou no arquivo .env.');
  process.exit(1);
}

const isLocalHost =
  databaseUrl.includes('localhost') || databaseUrl.includes('127.0.0.1');

const client = new Client({
  connectionString: databaseUrl,
  ssl: isLocalHost ? false : { rejectUnauthorized: false },
  connectionTimeoutMillis: 15_000,
});

const SQL_FILES = [
  'db/migrations/0001_initial_schema.sql',
  'db/migrations/0002_rls_and_security_policies.sql',
  'db/migrations/0003_stage4_import_enhancements.sql',
  'db/migrations/0004_stage5_schedules_and_management.sql',
  'db/seeds/0001_default_config.sql',
  'db/migrations/0005_stage9_full_rubric_catalog.sql',
  'db/migrations/0006_allow_null_sector_on_import.sql',
];

try {
  await client.connect();
  console.log('Conectado ao PostgreSQL com SSL ativo.');

  for (const relPath of SQL_FILES) {
    const absPath = path.resolve(process.cwd(), relPath);
    const sql = await fs.readFile(absPath, 'utf-8');
    await client.query(sql);
    console.log(`OK: Aplicado ${relPath}`);
  }

  console.log('Migrations e seed aplicados com sucesso.');
} catch (err) {
  console.error('FALHA AO APLICAR MIGRATIONS:', err instanceof Error ? err.message : err);
  process.exit(1);
} finally {
  await client.end().catch(() => undefined);
}
