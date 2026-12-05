import fs from 'node:fs';
import process from 'node:process';
import path from 'node:path';
import { validateEnv } from './config/env.js';
import { createPgPool } from './infra/db/pool.js';
import { LocalPrivateStorageAdapter } from './infra/storage/file-storage.js';
import { createJwtSessionResolver } from './modules/auth/jwt-verifier.js';
import { buildFastifyApp } from './app.js';

export function getServerHealth() {
  return {
    service: 'rumo-rh-api',
    status: 'ok',
    stage: 'Etapa 7 - Hardening e Segurança',
    timestamp: new Date().toISOString(),
  };
}

if (process.argv[1]?.endsWith('server.ts') || process.argv[1]?.endsWith('server.js')) {
  // Carrega .env da raiz do monorepo ou do cwd apenas se ainda não injetado pelo sistema/Docker
  if (!process.env['DATABASE_URL']) {
    const candidateEnvPaths = [
      path.resolve(process.cwd(), '.env'),
      path.resolve(import.meta.dirname ?? process.cwd(), '../../../.env'),
    ];
    for (const envPath of candidateEnvPaths) {
      if (fs.existsSync(envPath)) {
        try {
          process.loadEnvFile(envPath);
          break;
        } catch {
          // Segue sem interromper
        }
      }
    }
  }

  const env = validateEnv({
    NODE_ENV: process.env['NODE_ENV'] ?? 'development',
    PORT: process.env['PORT'],
    API_PORT: process.env['PORT'] ?? process.env['API_PORT'] ?? '3333',
    API_HOST: process.env['API_HOST'] ?? '127.0.0.1',
    CORS_ALLOWED_ORIGIN: process.env['CORS_ALLOWED_ORIGIN'] ?? 'http://localhost:5173',
    DATABASE_URL: process.env['DATABASE_URL'],
    DATABASE_SSL_CA: process.env['DATABASE_SSL_CA'],
    AUTH_ISSUER_URL: process.env['AUTH_ISSUER_URL'],
    AUTH_JWKS_URI: process.env['AUTH_JWKS_URI'],
    ENFORCE_MFA_AAL2: process.env['ENFORCE_MFA_AAL2'] ?? 'true',
    DATA_INTEGRITY_HMAC_SECRET: process.env['DATA_INTEGRITY_HMAC_SECRET'],
    STORAGE_PROVIDER: process.env['STORAGE_PROVIDER'] ?? 'local_encrypted',
    STORAGE_LOCAL_PATH: process.env['STORAGE_LOCAL_PATH'] ?? './uploads-locais',
    MAX_UPLOAD_SIZE_BYTES: process.env['MAX_UPLOAD_SIZE_BYTES'] ?? '15728640',
  });

  if (!env.AUTH_ISSUER_URL || !env.AUTH_JWKS_URI) {
    throw new Error(
      'AUTH_ISSUER_URL e AUTH_JWKS_URI sao obrigatorios para executar o servidor com autenticacao JWT real.'
    );
  }

  const pool = createPgPool(env.DATABASE_URL, {
    nodeEnv: env.NODE_ENV,
    sslCa: env.DATABASE_SSL_CA,
  });
  const storage = new LocalPrivateStorageAdapter(env.STORAGE_LOCAL_PATH);

  // Zero bypass: em desenvolvimento e produção utiliza exclusivamente JWT + JWKS real
  const jwtResolver = createJwtSessionResolver({
    issuerUrl: env.AUTH_ISSUER_URL,
    jwksUri: env.AUTH_JWKS_URI,
    pool,
  });

  const app = await buildFastifyApp({
    pool,
    storage,
    hmacSecret: env.DATA_INTEGRITY_HMAC_SECRET,
    corsAllowedOrigin: env.CORS_ALLOWED_ORIGIN,
    maxUploadBytes: env.MAX_UPLOAD_SIZE_BYTES,
    enforceMfaAal2: env.ENFORCE_MFA_AAL2,
    nodeEnv: env.NODE_ENV,
    resolveSession: jwtResolver,
  });

  await app.listen({ port: env.API_PORT, host: env.API_HOST });
  app.log.info({
    msg: 'Rumo RH API iniciada com JWT/JWKS e MFA aal2',
    host: env.API_HOST,
    port: env.API_PORT,
    nodeEnv: env.NODE_ENV,
  });
}
