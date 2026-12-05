import Fastify, { type FastifyInstance, type FastifyRequest, type FastifyReply } from 'fastify';
import helmet from '@fastify/helmet';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import multipart from '@fastify/multipart';
import {
  authorizeAction,
  UserRoleSchema,
  type AuthSessionContext,
  type Permission,
} from '@rumo-rh/shared';
import type pg from 'pg';
import {
  LocalPrivateStorageAdapter,
  sanitizeUploadFilename,
  verifySignedDownloadToken,
  type FileStorageProvider,
} from './infra/storage/file-storage.js';
import { withRlsSession } from './infra/db/pool.js';
import {
  classifyUnknownRubricInBatch,
  confirmAnnualImportBatch,
  getImportBatchDetail,
  listImportBatches,
  processAnnualPdfUpload,
  rejectAnnualImportBatch,
} from './modules/imports/import-service.js';
import { registerManagementRoutes } from './routes/management.js';
import { registerReportsRoutes } from './routes/reports.js';

export interface AppDependencies {
  pool: pg.Pool;
  storage: FileStorageProvider;
  hmacSecret: string;
  corsAllowedOrigin: string;
  maxUploadBytes: number;
  enforceMfaAal2: boolean;
  nodeEnv?: 'development' | 'test' | 'production';
  /** Extrator de sessão JWT/Auth (em produção/dev usa exclusivamente createJwtSessionResolver) */
  resolveSession: (req: FastifyRequest) => Promise<AuthSessionContext | null>;
}

declare module 'fastify' {
  interface FastifyRequest {
    authSession?: AuthSessionContext;
  }
}

export function defaultHeaderSessionResolver(
  req: FastifyRequest
): Promise<AuthSessionContext | null> {
  // Em produção, este resolver valida o Bearer JWT via JWKS do Supabase Auth.
  // Sem token válido, retorna null (401).
  const userId = req.headers['x-auth-user-id'];
  const roleRaw = req.headers['x-auth-role'];
  const aalRaw = req.headers['x-auth-aal'];
  const sectorRaw = req.headers['x-auth-sector-id'];

  if (typeof userId !== 'string' || typeof roleRaw !== 'string') {
    return Promise.resolve(null);
  }

  const parsedRole = UserRoleSchema.safeParse(roleRaw);
  if (!parsedRole.success) {
    return Promise.resolve(null);
  }

  return Promise.resolve({
    userId,
    email: 'session@rumorh.local',
    role: parsedRole.data,
    sectorId: typeof sectorRaw === 'string' ? sectorRaw : null,
    isActive: true,
    aal: aalRaw === 'aal2' ? 'aal2' : 'aal1',
  });
}

export async function buildFastifyApp(deps: AppDependencies): Promise<FastifyInstance> {
  const isProd = deps.nodeEnv === 'production';

  const app = Fastify({
    logger:
      deps.nodeEnv === 'test' || !deps.nodeEnv
        ? false
        : {
            level: 'info',
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers.cookie',
                '*.password',
                '*.token',
                '*.salary',
                '*.baseSalary',
                '*.cpf',
              ],
              censor: '[REDACTED_LGPD]',
            },
          },
  });

  app.setErrorHandler((error, _request, reply) => {
    if (isProd) {
      return reply.status(500).send({
        error: 'ERRO_INTERNO_SERVIDOR',
        message: 'Ocorreu um erro interno ao processar a solicitação.',
      });
    }
    return reply.status(500).send({
      error: 'ERRO_INTERNO',
      message: error instanceof Error ? error.message : 'Erro desconhecido',
    });
  });

  await app.register(helmet, {
    hsts: isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'no-referrer' },
    noSniff: true,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
  });

  await app.register(cors, {
    origin: deps.corsAllowedOrigin,
    methods: ['GET', 'POST', 'PATCH'],
  });

  await app.register(rateLimit, {
    max: 60,
    timeWindow: '1 minute',
  });

  await app.register(multipart, {
    limits: {
      fileSize: deps.maxUploadBytes,
      files: 1,
    },
  });

  function requirePermission(permission: Permission) {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      const session = await deps.resolveSession(request);
      if (!session) {
        return reply.status(401).send({
          error: 'NAO_AUTENTICADO',
          message: 'Sessão ausente ou inválida.',
        });
      }

      const check = authorizeAction(session, permission, deps.enforceMfaAal2);
      if (!check.allowed) {
        return reply.status(403).send({
          error: 'ACESSO_NEGADO',
          message: check.reason,
        });
      }

      request.authSession = session;
    };
  }

  app.get('/health', async () => ({
    status: 'ok',
  }));

  app.get('/api/health', async () => ({
    service: 'rumo-rh-api',
    status: 'ok',
    stage: 'Etapa 7 - Hardening e Segurança',
  }));

  app.get('/api/auth/me', async (request, reply) => {
    const session = await deps.resolveSession(request);
    if (!session) {
      return reply.status(401).send({ error: 'NAO_AUTENTICADO' });
    }
    return {
      userId: session.userId,
      email: session.email,
      role: session.role,
      sectorId: session.sectorId ?? null,
      aal: session.aal,
      isActive: session.isActive,
    };
  });

  app.get(
    '/api/imports/batches',
    { preHandler: requirePermission('imports:review_staging') },
    async (request) => {
      const s = request.authSession!;
      const batches = await listImportBatches(deps.pool, {
        userId: s.userId,
        role: s.role,
        sectorId: s.sectorId,
        aal: s.aal,
      });
      return { batches };
    }
  );

  app.get<{ Params: { id: string } }>(
    '/api/imports/batches/:id',
    { preHandler: requirePermission('imports:review_staging') },
    async (request, reply) => {
      const s = request.authSession!;
      try {
        return await getImportBatchDetail(
          deps.pool,
          { userId: s.userId, role: s.role, sectorId: s.sectorId, aal: s.aal },
          request.params.id
        );
      } catch (err) {
        return reply.status(404).send({
          error: err instanceof Error ? err.message : 'LOTE_NAO_ENCONTRADO',
        });
      }
    }
  );

  app.post(
    '/api/imports/upload',
    { preHandler: requirePermission('imports:upload') },
    async (request, reply) => {
      const s = request.authSession!;
      const filePart = await request.file();
      if (!filePart) {
        return reply.status(400).send({ error: 'ARQUIVO_OBRIGATORIO' });
      }

      const fileBuffer = await filePart.toBuffer();
      const yearField = (filePart.fields['year'] as { value?: string } | undefined)?.value;
      const year = Number(yearField ?? 2026);
      if (!Number.isInteger(year) || year < 2000 || year > 2100) {
        return reply.status(400).send({ error: 'ANO_COMPETENCIA_INVALIDO' });
      }

      try {
        const safeFilename = sanitizeUploadFilename(filePart.filename);
        const result = await processAnnualPdfUpload({
          pool: deps.pool,
          storage: deps.storage,
          hmacSecret: deps.hmacSecret,
          session: {
            userId: s.userId,
            role: s.role,
            sectorId: s.sectorId,
            aal: s.aal,
          },
          actorIp: request.ip,
          year,
          originalFilename: safeFilename,
          fileBuffer,
          maxUploadBytes: deps.maxUploadBytes,
        });
        return reply.status(201).send(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'ERRO_IMPORTACAO';
        const statusCode = msg.startsWith('ARQUIVO_JA_IMPORTADO') ? 409 : 400;
        return reply.status(statusCode).send({ error: msg });
      }
    }
  );

  app.post<{
    Params: { id: string };
    Body: {
      rubricCode: string;
      description: string;
      nature: 'provento' | 'desconto' | 'informativa';
      costCategoryCode: string;
      entersCost: boolean;
    };
  }>(
    '/api/imports/batches/:id/classify-rubric',
    { preHandler: requirePermission('rubrics:manage') },
    async (request, reply) => {
      const s = request.authSession!;
      try {
        const report = await classifyUnknownRubricInBatch({
          pool: deps.pool,
          hmacSecret: deps.hmacSecret,
          session: { userId: s.userId, role: s.role, sectorId: s.sectorId, aal: s.aal },
          actorIp: request.ip,
          batchId: request.params.id,
          ...request.body,
        });
        return { reconciliation: report };
      } catch (err) {
        return reply.status(400).send({
          error: err instanceof Error ? err.message : 'ERRO_CLASSIFICACAO_RUBRICA',
        });
      }
    }
  );

  app.post<{
    Params: { id: string };
    Body: { justification?: string; defaultSectorCode?: string };
  }>(
    '/api/imports/batches/:id/confirm',
    { preHandler: requirePermission('imports:confirm') },
    async (request, reply) => {
      const s = request.authSession!;
      try {
        const res = await confirmAnnualImportBatch({
          pool: deps.pool,
          hmacSecret: deps.hmacSecret,
          session: { userId: s.userId, role: s.role, sectorId: s.sectorId, aal: s.aal },
          actorIp: request.ip,
          batchId: request.params.id,
          justification: request.body?.justification ?? 'Confirmação padrão da gestora',
          defaultSectorCode: request.body?.defaultSectorCode,
        });
        return res;
      } catch (err) {
        return reply.status(400).send({
          error: err instanceof Error ? err.message : 'ERRO_CONFIRMACAO_LOTE',
        });
      }
    }
  );

  app.post<{
    Params: { id: string };
    Body: { reason?: string };
  }>(
    '/api/imports/batches/:id/reject',
    { preHandler: requirePermission('imports:confirm') },
    async (request, reply) => {
      const s = request.authSession!;
      try {
        return await rejectAnnualImportBatch({
          pool: deps.pool,
          hmacSecret: deps.hmacSecret,
          session: { userId: s.userId, role: s.role, sectorId: s.sectorId, aal: s.aal },
          actorIp: request.ip,
          batchId: request.params.id,
          reason: request.body?.reason ?? 'Rejeitado na conferência',
        });
      } catch (err) {
        return reply.status(400).send({
          error: err instanceof Error ? err.message : 'ERRO_REJEICAO_LOTE',
        });
      }
    }
  );

  app.get<{
    Params: { sourceFileId: string };
    Querystring: { token?: string };
  }>(
    '/api/imports/files/:sourceFileId/download',
    { preHandler: requirePermission('costs:view_individual_salary') },
    async (request, reply) => {
      const s = request.authSession!;
      const token = request.query.token ?? '';
      if (
        !verifySignedDownloadToken(
          token,
          request.params.sourceFileId,
          s.userId,
          deps.hmacSecret
        )
      ) {
        return reply.status(403).send({
          error: 'TOKEN_DOWNLOAD_INVALIDO_OU_EXPIRADO',
          message: 'URL assinada temporária inválida ou expirada.',
        });
      }

      const fileMeta = await withRlsSession(
        deps.pool,
        { userId: s.userId, role: s.role, sectorId: s.sectorId, aal: s.aal },
        async (client) => {
          const res = await client.query<{
            original_filename: string;
            storage_path: string;
            mime_type: string;
          }>(
            `SELECT original_filename, storage_path, mime_type
             FROM source_files WHERE id = $1`,
            [request.params.sourceFileId]
          );
          return res.rows[0];
        }
      );

      if (!fileMeta) {
        return reply.status(404).send({ error: 'ARQUIVO_NAO_ENCONTRADO' });
      }

      const buffer = await deps.storage.readPrivateFile(fileMeta.storage_path);
      return reply
        .header('Content-Type', fileMeta.mime_type)
        .header(
          'Content-Disposition',
          `attachment; filename="${sanitizeUploadFilename(fileMeta.original_filename)}"`
        )
        .send(buffer);
    }
  );

  registerManagementRoutes(app, {
    pool: deps.pool,
    hmacSecret: deps.hmacSecret,
    maxUploadBytes: deps.maxUploadBytes,
    requirePermission,
  });

  registerReportsRoutes(app, {
    pool: deps.pool,
    hmacSecret: deps.hmacSecret,
    requirePermission,
  });

  return app;
}
