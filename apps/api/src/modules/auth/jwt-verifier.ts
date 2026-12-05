import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { FastifyRequest } from 'fastify';
import type pg from 'pg';
import type { AuthSessionContext, UserRole } from '@rumo-rh/shared';

export interface JwtVerifierConfig {
  issuerUrl: string;
  jwksUri?: string;
  /** Chave/JWKS injetável apenas para suíte de testes unitários/segurança */
  customGetKey?: JWTVerifyGetKey;
  pool: pg.Pool;
}

/**
 * Verificador criptográfico real de tokens JWT (Supabase Auth / GoTrue compatível).
 * - Valida assinatura (RS256/ES256, rejeitando alg: none), exp, iss e aud='authenticated'.
 * - Extrai o nível de MFA ('aal1' | 'aal2') do claim `aal`.
 * - Consulta `app_users` no PostgreSQL para obter o perfil real e confirmar usuário ativo.
 */
export function createJwtSessionResolver(config: JwtVerifierConfig) {
  const getKey: JWTVerifyGetKey =
    config.customGetKey ?? createRemoteJWKSet(new URL(config.jwksUri!));

  return async function resolveJwtSession(
    req: FastifyRequest
  ): Promise<AuthSessionContext | null> {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return null;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      return null;
    }

    try {
      const { payload } = await jwtVerify(token, getKey, {
        issuer: config.issuerUrl,
        audience: 'authenticated',
        algorithms: ['RS256', 'ES256'],
      });

      const sub = payload.sub;
      if (!sub) return null;

      const userRes = await config.pool.query<{
        id: string;
        email: string;
        role: UserRole;
        sector_id: string | null;
        is_active: boolean;
      }>(
        `SELECT id, email, role, sector_id, is_active
         FROM app_users
         WHERE external_auth_id = $1::uuid OR id = $1::uuid
         LIMIT 1`,
        [sub]
      );

      if (userRes.rows.length === 0) {
        return null;
      }

      const dbUser = userRes.rows[0]!;
      const rawAal = payload['aal'];
      const aal: 'aal1' | 'aal2' = rawAal === 'aal2' ? 'aal2' : 'aal1';

      return {
        userId: dbUser.id,
        email: dbUser.email,
        role: dbUser.role,
        sectorId: dbUser.sector_id,
        isActive: dbUser.is_active,
        aal,
      };
    } catch {
      return null;
    }
  };
}
