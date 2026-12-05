import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Permission } from '@rumo-rh/shared';
import type pg from 'pg';
import {
  listAvailableCompetencies,
  queryAggregatedDashboard,
  queryFilteredIndividualCosts,
} from '../modules/reports/analytics-service.js';
import {
  exportAuditedReport,
  isIndividualReportType,
  type ExportFormat,
  type ReportType,
} from '../modules/reports/export-service.js';

export interface ReportsRoutesDeps {
  pool: pg.Pool;
  hmacSecret: string;
  requirePermission: (
    permission: Permission
  ) => (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
}

export function registerReportsRoutes(app: FastifyInstance, deps: ReportsRoutesDeps) {
  app.get(
    '/api/analytics/competencies',
    { preHandler: deps.requirePermission('costs:view_aggregated_dashboard') },
    async (request) => {
      const s = request.authSession!;
      const competencies = await listAvailableCompetencies(deps.pool, {
        userId: s.userId,
        role: s.role,
        sectorId: s.sectorId,
        aal: s.aal,
      });
      return { competencies };
    }
  );

  app.get<{ Querystring: { year?: string; month?: string } }>(
    '/api/analytics/dashboard',
    { preHandler: deps.requirePermission('costs:view_aggregated_dashboard') },
    async (request) => {
      const s = request.authSession!;
      const year = Number(request.query.year ?? 2026);
      const month = Number(request.query.month ?? 10);
      return queryAggregatedDashboard(
        deps.pool,
        { userId: s.userId, role: s.role, sectorId: s.sectorId, aal: s.aal },
        year,
        month
      );
    }
  );

  app.get<{
    Querystring: {
      year?: string;
      month?: string;
      q?: string;
      sectorCode?: string;
      jobTitle?: string;
      categoryCode?: string;
      minTotalCost?: string;
      maxTotalCost?: string;
    };
  }>(
    '/api/analytics/costs',
    { preHandler: deps.requirePermission('costs:view_individual_salary') },
    async (request) => {
      const s = request.authSession!;
      return queryFilteredIndividualCosts(
        deps.pool,
        { userId: s.userId, role: s.role, sectorId: s.sectorId, aal: s.aal },
        {
          year: Number(request.query.year ?? 2026),
          month: Number(request.query.month ?? 10),
          q: request.query.q,
          sectorCode: request.query.sectorCode,
          jobTitle: request.query.jobTitle,
          categoryCode: request.query.categoryCode,
          minTotalCost: request.query.minTotalCost,
          maxTotalCost: request.query.maxTotalCost,
        }
      );
    }
  );

  app.post<{
    Body: {
      reportType: ReportType;
      format: ExportFormat;
      year: number;
      month: number;
      q?: string;
      sectorCode?: string;
      jobTitle?: string;
      categoryCode?: string;
      minTotalCost?: string;
      maxTotalCost?: string;
    };
  }>(
    '/api/reports/export',
    { preHandler: deps.requirePermission('reports:export_aggregated') },
    async (request, reply) => {
      const s = request.authSession!;
      const { reportType, format, ...filters } = request.body;

      // Bloqueia explicitamente exportação individual para consulta_restrita
      if (
        isIndividualReportType(reportType) &&
        s.role !== 'diretora' &&
        s.role !== 'gestora_rh'
      ) {
        return reply.status(403).send({
          error: 'ACESSO_NEGADO',
          message: `O perfil '${s.role}' não possui permissão para exportar relatórios individuais.`,
        });
      }

      const exported = await exportAuditedReport({
        pool: deps.pool,
        hmacSecret: deps.hmacSecret,
        session: { userId: s.userId, role: s.role, sectorId: s.sectorId, aal: s.aal },
        actorEmail: s.email,
        actorIp: request.ip,
        reportType,
        format,
        filters,
      });

      return reply
        .header('Content-Type', exported.contentType)
        .header('Content-Disposition', `attachment; filename="${exported.filename}"`)
        .send(exported.buffer);
    }
  );
}
