import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { sanitizeUntrustedText, type Permission } from '@rumo-rh/shared';
import type pg from 'pg';
import { withRlsSession } from '../infra/db/pool.js';
import {
  assignEmployeePeriod,
  createWorkSchedule,
  getEmployeeProfile,
  importAssignmentsSupportSheet,
  listRubricCatalog,
  listWorkSchedules,
  searchEmployees,
  upsertRubricVersion,
} from '../modules/management/management-service.js';

export interface ManagementRoutesDeps {
  pool: pg.Pool;
  hmacSecret: string;
  maxUploadBytes: number;
  requirePermission: (
    permission: Permission
  ) => (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
}

export function registerManagementRoutes(
  app: FastifyInstance,
  deps: ManagementRoutesDeps
) {
  app.get<{
    Querystring: { q?: string; sectorCode?: string; jobTitle?: string; status?: string };
  }>(
    '/api/employees',
    { preHandler: deps.requirePermission('costs:view_individual_salary') },
    async (request) => {
      const s = request.authSession!;
      const employees = await searchEmployees(
        deps.pool,
        { userId: s.userId, role: s.role, sectorId: s.sectorId, aal: s.aal },
        request.query
      );
      return { employees };
    }
  );

  app.get<{ Params: { id: string } }>(
    '/api/employees/:id/profile',
    { preHandler: deps.requirePermission('costs:view_individual_salary') },
    async (request, reply) => {
      const s = request.authSession!;
      try {
        return await getEmployeeProfile(
          deps.pool,
          { userId: s.userId, role: s.role, sectorId: s.sectorId, aal: s.aal },
          request.params.id
        );
      } catch (err) {
        return reply.status(404).send({
          error: err instanceof Error ? err.message : 'FUNCIONARIO_NAO_ENCONTRADO',
        });
      }
    }
  );

  app.post<{
    Params: { id: string };
    Body: {
      sectorCode: string;
      jobTitle: string;
      validFromYear: number;
      validFromMonth: number;
      scheduleId?: string;
    };
  }>(
    '/api/employees/:id/assignments',
    { preHandler: deps.requirePermission('sectors:manage') },
    async (request, reply) => {
      const s = request.authSession!;
      try {
        return await assignEmployeePeriod({
          pool: deps.pool,
          hmacSecret: deps.hmacSecret,
          session: { userId: s.userId, role: s.role, sectorId: s.sectorId, aal: s.aal },
          actorIp: request.ip,
          employeeId: request.params.id,
          ...request.body,
        });
      } catch (err) {
        return reply.status(400).send({
          error: err instanceof Error ? err.message : 'ERRO_ATRIBUICAO_VIGENCIA',
        });
      }
    }
  );

  app.post(
    '/api/assignments/import-sheet',
    { preHandler: deps.requirePermission('sectors:manage') },
    async (request, reply) => {
      const s = request.authSession!;
      const filePart = await request.file();
      if (!filePart) {
        return reply.status(400).send({ error: 'PLANILHA_OBRIGATORIA' });
      }

      try {
        const buffer = await filePart.toBuffer();
        return await importAssignmentsSupportSheet({
          pool: deps.pool,
          hmacSecret: deps.hmacSecret,
          session: { userId: s.userId, role: s.role, sectorId: s.sectorId, aal: s.aal },
          actorIp: request.ip,
          filename: filePart.filename,
          buffer,
          maxUploadBytes: deps.maxUploadBytes,
        });
      } catch (err) {
        return reply.status(400).send({
          error: err instanceof Error ? err.message : 'ERRO_PLANILHA_APOIO',
        });
      }
    }
  );

  app.get(
    '/api/sectors',
    { preHandler: deps.requirePermission('costs:view_aggregated_dashboard') },
    async (request) => {
      const s = request.authSession!;
      const sectors = await withRlsSession(
        deps.pool,
        { userId: s.userId, role: s.role, sectorId: s.sectorId, aal: s.aal },
        async (client) => {
          const res = await client.query(
            `SELECT id, code, accounting_code, name, description, is_active
             FROM sectors WHERE deleted_at IS NULL ORDER BY name ASC`
          );
          return res.rows;
        }
      );
      return { sectors };
    }
  );

  app.post<{
    Body: { code: string; name: string; accountingCode?: string; description?: string };
  }>(
    '/api/sectors',
    { preHandler: deps.requirePermission('sectors:manage') },
    async (request, reply) => {
      const s = request.authSession!;
      try {
        const sector = await withRlsSession(
          deps.pool,
          { userId: s.userId, role: s.role, sectorId: s.sectorId, aal: s.aal },
          async (client) => {
            const res = await client.query(
              `INSERT INTO sectors (code, accounting_code, name, description)
               VALUES ($1, $2, $3, $4)
               RETURNING id, code, name`,
              [
                request.body.code.trim().toUpperCase(),
                request.body.accountingCode?.trim() || null,
                sanitizeUntrustedText(request.body.name),
                request.body.description ? sanitizeUntrustedText(request.body.description) : null,
              ]
            );
            return res.rows[0];
          }
        );
        return reply.status(201).send({ sector });
      } catch (err) {
        return reply.status(400).send({
          error: err instanceof Error ? err.message : 'ERRO_CRIAR_SETOR',
        });
      }
    }
  );

  app.get(
    '/api/job-titles',
    { preHandler: deps.requirePermission('costs:view_individual_salary') },
    async (request) => {
      const s = request.authSession!;
      const jobTitles = await withRlsSession(
        deps.pool,
        { userId: s.userId, role: s.role, sectorId: s.sectorId, aal: s.aal },
        async (client) => {
          const res = await client.query(
            `SELECT id, code, name, is_active FROM job_titles WHERE is_active = TRUE ORDER BY name ASC`
          );
          return res.rows;
        }
      );
      return { jobTitles };
    }
  );

  app.post<{ Body: { code: string; name: string } }>(
    '/api/job-titles',
    { preHandler: deps.requirePermission('sectors:manage') },
    async (request, reply) => {
      const s = request.authSession!;
      try {
        const jobTitle = await withRlsSession(
          deps.pool,
          { userId: s.userId, role: s.role, sectorId: s.sectorId, aal: s.aal },
          async (client) => {
            const res = await client.query(
              `INSERT INTO job_titles (code, name) VALUES ($1, $2) RETURNING id, code, name`,
              [request.body.code.trim().toUpperCase(), sanitizeUntrustedText(request.body.name)]
            );
            return res.rows[0];
          }
        );
        return reply.status(201).send({ jobTitle });
      } catch (err) {
        return reply.status(400).send({
          error: err instanceof Error ? err.message : 'ERRO_CRIAR_CARGO',
        });
      }
    }
  );

  app.get(
    '/api/schedules',
    { preHandler: deps.requirePermission('costs:view_individual_salary') },
    async (request) => {
      const s = request.authSession!;
      const schedules = await listWorkSchedules(deps.pool, {
        userId: s.userId,
        role: s.role,
        sectorId: s.sectorId,
        aal: s.aal,
      });
      return { schedules };
    }
  );

  app.post<{
    Body: {
      code: string;
      name: string;
      entryTime: string;
      exitTime: string;
      breakMinutes: number;
      daysPerWeek?: number;
      monthlyDivisorHours?: number;
    };
  }>(
    '/api/schedules',
    { preHandler: deps.requirePermission('sectors:manage') },
    async (request, reply) => {
      const s = request.authSession!;
      try {
        const res = await createWorkSchedule({
          pool: deps.pool,
          session: { userId: s.userId, role: s.role, sectorId: s.sectorId, aal: s.aal },
          ...request.body,
        });
        return reply.status(201).send(res);
      } catch (err) {
        return reply.status(400).send({
          error: err instanceof Error ? err.message : 'ERRO_CRIAR_JORNADA',
        });
      }
    }
  );

  app.get(
    '/api/rubrics',
    { preHandler: deps.requirePermission('costs:view_individual_salary') },
    async (request) => {
      const s = request.authSession!;
      const rubrics = await listRubricCatalog(deps.pool, {
        userId: s.userId,
        role: s.role,
        sectorId: s.sectorId,
        aal: s.aal,
      });
      return { rubrics };
    }
  );

  app.post<{
    Body: {
      rubricCode: string;
      description: string;
      nature: 'provento' | 'desconto' | 'informativa';
      costCategoryCode: string;
      entersCost: boolean;
      accountingRuleStatus?: 'confirmed' | 'pending_accounting_confirmation';
      accountingRuleNotes?: string;
    };
  }>(
    '/api/rubrics/versions',
    { preHandler: deps.requirePermission('rubrics:manage') },
    async (request, reply) => {
      const s = request.authSession!;
      try {
        const res = await upsertRubricVersion({
          pool: deps.pool,
          hmacSecret: deps.hmacSecret,
          session: { userId: s.userId, role: s.role, sectorId: s.sectorId, aal: s.aal },
          actorIp: request.ip,
          ...request.body,
        });
        return reply.status(201).send(res);
      } catch (err) {
        return reply.status(400).send({
          error: err instanceof Error ? err.message : 'ERRO_VERSIONAR_RUBRICA',
        });
      }
    }
  );
}
