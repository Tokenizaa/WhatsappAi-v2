import express from 'express';
import { requireAuth, requirePermission, type AuthRequest } from '../middleware/auth.ts';
import {
  applyPendingMigrations,
  executeReadOnlyQuery,
  exportQueryAsCsv,
  generateMigrationPlan,
  getAuditLogs,
  getBackupsOverview,
  getDbOverview,
  getMigrationsOverview,
  getMonitoringMetrics,
  getPermissionsReport,
  inspectExplorerTable,
  listExplorerSchema,
  recordBackupConfirmation,
  runFullDiagnostics,
  type AuditActor,
} from './db-admin-service.ts';

function getActor(req: AuthRequest): AuditActor {
  const user = req.auth!.user;
  return {
    uid: req.auth!.uid,
    email: user.email,
    role: user.role,
  };
}

function sendError(res: express.Response, err: unknown, fallback: string) {
  const e = err as Error & { statusCode?: number; code?: string };
  const status = e?.statusCode && e.statusCode >= 400 && e.statusCode < 600 ? e.statusCode : 500;
  res.status(status).json({
    error: e?.message || fallback,
    code: e?.code || undefined,
  });
}

export function createDbAdminRouter(): express.Router {
  const router = express.Router();

  // Strictly Firebase-authenticated admin / super_admin only (API keys rejected by requireAuth(['super_admin','admin']))
  router.use(requireAuth(['super_admin', 'admin']));

  router.get('/overview', requirePermission('database', 'read'), async (_req: AuthRequest, res) => {
    try {
      res.json(await getDbOverview());
    } catch (err) {
      sendError(res, err, 'Falha ao obter visão geral do PostgreSQL.');
    }
  });

  router.post('/diagnostics/run', requirePermission('database', 'read'), async (req: AuthRequest, res) => {
    try {
      res.json(await runFullDiagnostics(getActor(req)));
    } catch (err) {
      sendError(res, err, 'Falha ao executar diagnóstico completo do banco.');
    }
  });

  router.get('/migrations', requirePermission('database', 'read'), async (_req: AuthRequest, res) => {
    try {
      res.json(await getMigrationsOverview());
    } catch (err) {
      sendError(res, err, 'Falha ao listar migrações.');
    }
  });

  router.post('/migrations/plan', requirePermission('database', 'read'), async (req: AuthRequest, res) => {
    try {
      const selected = req.body?.selectedMigrationNames;
      if (!Array.isArray(selected) || selected.length === 0 || selected.some((name: unknown) => typeof name !== 'string')) {
        return res.status(400).json({ error: 'Selecione ao menos uma migração e envie selectedMigrationNames como lista de nomes.' });
      }
      res.json(await generateMigrationPlan(getActor(req), selected as string[]));
    } catch (err) {
      sendError(res, err, 'Falha ao gerar plano de migração.');
    }
  });

  router.post('/migrations/apply', requirePermission('database', 'admin'), async (req: AuthRequest, res) => {
    try {
      const body = req.body || {};
      if (!Array.isArray(body.selectedMigrationNames) || body.selectedMigrationNames.length === 0 ||
          body.selectedMigrationNames.some((name: unknown) => typeof name !== 'string')) {
        return res.status(400).json({ error: 'Selecione ao menos uma migração e envie selectedMigrationNames como lista de nomes.' });
      }
      res.json(
        await applyPendingMigrations({
          actor: getActor(req),
          backupConfirmed: Boolean(body.backupConfirmed),
          backupRef: typeof body.backupRef === 'string' ? body.backupRef : undefined,
          confirmProduction: Boolean(body.confirmProduction),
          confirmDestructive: Boolean(body.confirmDestructive),
          selectedMigrationNames: body.selectedMigrationNames as string[],
        }),
      );
    } catch (err) {
      sendError(res, err, 'Falha ao aplicar migrações.');
    }
  });

  router.get('/permissions', requirePermission('database', 'read'), async (req: AuthRequest, res) => {
    try {
      const recordAudit = req.query['audit'] === '1';
      res.json(await getPermissionsReport(recordAudit ? getActor(req) : undefined));
    } catch (err) {
      sendError(res, err, 'Falha ao diagnosticar conexão e permissões.');
    }
  });

  router.get('/explorer/schema', requirePermission('database', 'read'), async (_req: AuthRequest, res) => {
    try {
      res.json(await listExplorerSchema());
    } catch (err) {
      sendError(res, err, 'Falha ao listar schemas e tabelas.');
    }
  });

  router.get('/explorer/tables/:name', requirePermission('database', 'read'), async (req: AuthRequest, res) => {
    try {
      res.json(await inspectExplorerTable(String(req.params['name'] || '')));
    } catch (err) {
      sendError(res, err, 'Falha ao inspecionar tabela.');
    }
  });

  router.post('/explorer/query', requirePermission('database', 'read'), async (req: AuthRequest, res) => {
    try {
      const sqlText = typeof req.body?.sql === 'string' ? req.body.sql : '';
      const maxRows = typeof req.body?.maxRows === 'number' ? req.body.maxRows : 100;
      res.json(
        await executeReadOnlyQuery({
          sql: sqlText,
          maxRows,
          actor: getActor(req),
        }),
      );
    } catch (err) {
      sendError(res, err, 'Falha ao executar consulta de leitura.');
    }
  });

  router.post('/explorer/export', requirePermission('database', 'admin'), async (req: AuthRequest, res) => {
    try {
      const sqlText = typeof req.body?.sql === 'string' ? req.body.sql : '';
      const exported = await exportQueryAsCsv({
        sql: sqlText,
        actor: getActor(req),
      });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
      res.send(exported.csv);
    } catch (err) {
      sendError(res, err, 'Falha ao exportar resultados.');
    }
  });

  router.get('/backups', requirePermission('database', 'read'), async (_req: AuthRequest, res) => {
    try {
      res.json(await getBackupsOverview());
    } catch (err) {
      sendError(res, err, 'Falha ao consultar backups.');
    }
  });

  router.post('/backups', requirePermission('database', 'write'), async (req: AuthRequest, res) => {
    try {
      const body = req.body || {};
      const record = await recordBackupConfirmation({
        backupRef: String(body.backupRef || ''),
        backupType: body.backupType || 'manual',
        relatedMigration: typeof body.relatedMigration === 'string' ? body.relatedMigration : undefined,
        recoveryStrategy: typeof body.recoveryStrategy === 'string' ? body.recoveryStrategy : undefined,
        notes: typeof body.notes === 'string' ? body.notes : undefined,
        backupTimestamp: typeof body.backupTimestamp === 'string' ? body.backupTimestamp : undefined,
        actor: getActor(req),
      });
      res.status(201).json(record);
    } catch (err) {
      sendError(res, err, 'Falha ao registrar confirmação de backup.');
    }
  });

  router.get('/monitoring', requirePermission('database', 'read'), async (_req: AuthRequest, res) => {
    try {
      res.json(await getMonitoringMetrics());
    } catch (err) {
      sendError(res, err, 'Falha ao coletar métricas de monitoramento.');
    }
  });

  router.get('/audit', requirePermission('database', 'read'), async (req: AuthRequest, res) => {
    try {
      const limit = Number(req.query['limit'] || 100);
      const status = typeof req.query['status'] === 'string' ? req.query['status'] : undefined;
      res.json(await getAuditLogs(limit, status));
    } catch (err) {
      sendError(res, err, 'Falha ao consultar trilha de auditoria.');
    }
  });

  return router;
}
