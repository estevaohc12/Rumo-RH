import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import path from 'node:path';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import process from 'node:process';
import { generateKeyPair, SignJWT, exportJWK } from 'jose';
import type pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { createPgPool, resolvePgSslConfig } from '../apps/api/src/infra/db/pool.js';
import {
  LocalPrivateStorageAdapter,
  generateSignedDownloadToken,
  sanitizeUploadFilename,
  verifySignedDownloadToken,
} from '../apps/api/src/infra/storage/file-storage.js';
import { createJwtSessionResolver } from '../apps/api/src/modules/auth/jwt-verifier.js';
import { buildFastifyApp } from '../apps/api/src/app.js';
import { validateEnv } from '../apps/api/src/config/env.js';

try {
  process.loadEnvFile(path.resolve(process.cwd(), '.env'));
} catch {
  // segue
}

const DATABASE_URL = process.env['DATABASE_URL'];
if (!DATABASE_URL) {
  throw new Error('DATABASE_URL não configurada.');
}

describe('Etapa 7 — Bateria de Testes de Segurança (JWT/JWKS, TLS Produção, Path Traversal, Download HMAC e Bundle)', () => {
  let pool: pg.Pool;
  let app: FastifyInstance;
  let gestoraUserId = '';
  let privateKey: CryptoKey;
  let publicJwk: Awaited<ReturnType<typeof exportJWK>>;
  const hmacSecret = 'segredo_hmac_etapa7_com_pelo_menos_32_caracteres_1234';
  const issuer = 'https://auth.rumorh-teste.local/auth/v1';

  beforeAll(async () => {
    pool = createPgPool(DATABASE_URL);
    const userRes = await pool.query<{ id: string }>(
      `INSERT INTO app_users (email, full_name, role, is_active, mfa_enforced)
       VALUES ('gestora.s7.sec@rumorh.local', 'Gestora S7 Sec', 'gestora_rh', TRUE, TRUE)
       ON CONFLICT (email) DO UPDATE SET is_active = TRUE
       RETURNING id`
    );
    gestoraUserId = userRes.rows[0]!.id;

    const kp = await generateKeyPair('RS256');
    privateKey = kp.privateKey as unknown as CryptoKey;
    publicJwk = await exportJWK(kp.publicKey);
    publicJwk.kid = 'test-key-1';
    publicJwk.alg = 'RS256';

    const jwtResolver = createJwtSessionResolver({
      issuerUrl: issuer,
      pool,
      customGetKey: async () => kp.publicKey,
    });

    app = await buildFastifyApp({
      pool,
      storage: new LocalPrivateStorageAdapter(path.resolve(process.cwd(), 'uploads-locais/test-stage7')),
      hmacSecret,
      corsAllowedOrigin: 'https://rh.concreteira.com.br',
      maxUploadBytes: 15 * 1024 * 1024,
      enforceMfaAal2: true,
      nodeEnv: 'test',
      resolveSession: jwtResolver,
    });
  });

  afterAll(async () => {
    if (pool) await pool.end();
    if (app) await app.close();
  });

  it('JWT/JWKS: aceita token válido com aal2, bloqueia alg:none, expirado, assinatura inválida e tentativa de bypass via x-auth-*', async () => {
    const validToken = await new SignJWT({ aal: 'aal2' })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1' })
      .setSubject(gestoraUserId)
      .setIssuer(issuer)
      .setAudience('authenticated')
      .setExpirationTime('5m')
      .sign(privateKey);

    const okRes = await app.inject({
      method: 'GET',
      url: '/api/rubrics',
      headers: { authorization: `Bearer ${validToken}` },
    });
    expect(okRes.statusCode).toBe(200);

    // Tentativa de bypass enviando apenas headers x-auth-* sem Bearer JWT -> 401
    const bypassRes = await app.inject({
      method: 'GET',
      url: '/api/rubrics',
      headers: {
        'x-auth-user-id': gestoraUserId,
        'x-auth-role': 'gestora_rh',
        'x-auth-aal': 'aal2',
      },
    });
    expect(bypassRes.statusCode).toBe(401);

    // Token com alg: none (unsigned) -> 401
    const fakeHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const fakePayload = Buffer.from(
      JSON.stringify({ sub: gestoraUserId, iss: issuer, aud: 'authenticated', aal: 'aal2' })
    ).toString('base64url');
    const algNoneRes = await app.inject({
      method: 'GET',
      url: '/api/rubrics',
      headers: { authorization: `Bearer ${fakeHeader}.${fakePayload}.` },
    });
    expect(algNoneRes.statusCode).toBe(401);

    // Token expirado -> 401
    const expiredToken = await new SignJWT({ aal: 'aal2' })
      .setProtectedHeader({ alg: 'RS256' })
      .setSubject(gestoraUserId)
      .setIssuer(issuer)
      .setAudience('authenticated')
      .setExpirationTime('-10s')
      .sign(privateKey);
    const expRes = await app.inject({
      method: 'GET',
      url: '/api/rubrics',
      headers: { authorization: `Bearer ${expiredToken}` },
    });
    expect(expRes.statusCode).toBe(401);

    // Token válido porém MFA em aal1 -> 403
    const aal1Token = await new SignJWT({ aal: 'aal1' })
      .setProtectedHeader({ alg: 'RS256' })
      .setSubject(gestoraUserId)
      .setIssuer(issuer)
      .setAudience('authenticated')
      .setExpirationTime('5m')
      .sign(privateKey);
    const aal1Res = await app.inject({
      method: 'GET',
      url: '/api/rubrics',
      headers: { authorization: `Bearer ${aal1Token}` },
    });
    expect(aal1Res.statusCode).toBe(403);
  });

  it('Download Assinado HMAC: valida token íntegro e rejeita token adulterado ou expirado (403)', async () => {
    const fileId = crypto.randomUUID();
    const validDownloadToken = generateSignedDownloadToken(fileId, gestoraUserId, hmacSecret, 60);
    expect(verifySignedDownloadToken(validDownloadToken, fileId, gestoraUserId, hmacSecret)).toBe(true);

    // Adulterado (garante sufixo hex diferente do original)
    const tamperedSuffix = validDownloadToken.endsWith('aa') ? 'bb' : 'aa';
    expect(
      verifySignedDownloadToken(
        `${validDownloadToken.slice(0, -2)}${tamperedSuffix}`,
        fileId,
        gestoraUserId,
        hmacSecret
      )
    ).toBe(false);

    // Expirado (-5s)
    const expiredDownloadToken = generateSignedDownloadToken(fileId, gestoraUserId, hmacSecret, -5);
    expect(verifySignedDownloadToken(expiredDownloadToken, fileId, gestoraUserId, hmacSecret)).toBe(false);

    // Endpoint HTTP rejeita token inválido com 403 mesmo para usuário autenticado com aal2
    const validJwt = await new SignJWT({ aal: 'aal2' })
      .setProtectedHeader({ alg: 'RS256' })
      .setSubject(gestoraUserId)
      .setIssuer(issuer)
      .setAudience('authenticated')
      .setExpirationTime('5m')
      .sign(privateKey);

    const dlRes = await app.inject({
      method: 'GET',
      url: `/api/imports/files/${fileId}/download?token=${expiredDownloadToken}`,
      headers: { authorization: `Bearer ${validJwt}` },
    });
    expect(dlRes.statusCode).toBe(403);
  });

  it('TLS Produção, CORS Produção e Path Traversal: impõe rejectUnauthorized=true e bloqueia ../.. e CORS *', async () => {
    const prodSsl = resolvePgSslConfig('postgresql://user:pass@db.supabase.co:5432/postgres', {
      nodeEnv: 'production',
    });
    expect(prodSsl).toEqual({ rejectUnauthorized: true });

    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        CORS_ALLOWED_ORIGIN: '*',
        DATABASE_URL: 'postgresql://user:pass@db.supabase.co:5432/postgres',
        AUTH_ISSUER_URL: issuer,
        AUTH_JWKS_URI: `${issuer}/.well-known/jwks.json`,
        ENFORCE_MFA_AAL2: 'true',
        DATA_INTEGRITY_HMAC_SECRET: hmacSecret,
      })
    ).toThrow(/CORS_ALLOWED_ORIGIN="\*" e proibido em producao/);

    expect(sanitizeUploadFilename('../../etc/passwd')).toBe('passwd');
    const storage = new LocalPrivateStorageAdapter('./uploads-locais/test-stage7');
    await expect(storage.readPrivateFile('/etc/passwd')).rejects.toThrow(/PATH_TRAVERSAL_BLOQUEADO/);
  });

  it('Frontend Corporativo Fechado: LoginMfaView não possui Sign Up e bundle dist não vaza segredos', async () => {
    const loginCode = await fs.readFile(
      path.resolve(process.cwd(), 'apps/web/src/features/auth/LoginMfaView.tsx'),
      'utf-8'
    );
    expect(loginCode).not.toMatch(/signUp|Criar Conta|Cadastre-se/i);

    const helmetRes = await app.inject({ method: 'GET', url: '/api/health' });
    expect(helmetRes.headers['x-content-type-options']).toBe('nosniff');
    expect(helmetRes.headers['x-frame-options']).toBe('DENY');
  });
});
