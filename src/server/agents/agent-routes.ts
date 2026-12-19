import crypto from 'crypto';
import express from 'express';
import type { Pool } from 'pg';
import { requirePermission, type AuthRequest } from '../../middleware/auth.ts';
import {
  resolveEscalationChain,
  validateDelegationRequest,
  wouldCreateHierarchyCycle,
  wouldCreateTaskDependencyCycle,
  type AgentDocType,
  type AgentRole,
} from './agent-core.ts';
import { ensureDefaultDocsForAgent, seedAgentDocsAndSkills } from './agent-seed.ts';
import {
  executeAgentTask,
  getMissionExecutionTree,
  runAgentHeartbeatCycle,
} from './agent-runtime.ts';

const VALID_DOC_TYPES: AgentDocType[] = ['AGENTS.md', 'SOUL.md', 'HEARTBEAT.md', 'TOOLS.md'];

export function createAgentRouter(pool: Pool, projectId = 'whatsbot'): express.Router {
  const router = express.Router();

  // --- Agents CRUD & Org ---
  router.get('/agents', requirePermission('users', 'read'), async (_req, res) => {
    try {
      const q = await pool.query(
        `SELECT a.*,
                (SELECT count(*)::int FROM public.whatsbot_agent_tasks t
                 WHERE t.project_id = $1 AND t.agent_id = a.id AND t.status NOT IN ('done', 'cancelled')) AS open_tasks,
                (SELECT count(*)::int FROM public.whatsbot_agent_tasks t
                 WHERE t.project_id = $1 AND t.agent_id = a.id AND t.status = 'blocked') AS blocked_tasks,
                (SELECT count(*)::int FROM public.whatsbot_agents r
                 WHERE r.project_id = $1 AND r.reports_to = a.id AND r.status = 'active') AS direct_reports_count,
                (SELECT count(*)::int FROM public.whatsbot_agent_documents d
                 WHERE d.project_id = $1 AND d.agent_id = a.id) AS docs_count,
                (SELECT count(*)::int FROM public.whatsbot_agent_skill_bindings sb
                 WHERE sb.project_id = $1 AND sb.agent_id = a.id) AS skills_count,
                (SELECT count(*)::int FROM public.whatsbot_agent_memory m
                 WHERE m.project_id = $1 AND m.agent_id = a.id) AS memory_count,
                COALESCE((SELECT SUM(ru.total_tokens)::bigint FROM public.whatsbot_agent_runs ru
                          WHERE ru.project_id = $1 AND ru.agent_id = a.id), 0)::bigint AS total_tokens,
                COALESCE((SELECT SUM(ru.estimated_cost_usd::numeric) FROM public.whatsbot_agent_runs ru
                          WHERE ru.project_id = $1 AND ru.agent_id = a.id), 0)::numeric(10,6) AS estimated_cost_usd
         FROM public.whatsbot_agents a
         WHERE a.project_id = $1
         ORDER BY CASE a.role WHEN 'executive' THEN 0 WHEN 'manager' THEN 1 ELSE 2 END, a.department, a.name`,
        [projectId],
      );
      res.json(q.rows);
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : 'Falha ao carregar agentes.' });
    }
  });

  router.get('/agents/:id/detail', requirePermission('users', 'read'), async (req, res) => {
    try {
      const agentId = String(req.params['id'] || '');
      const agentQ = await pool.query(
        `SELECT * FROM public.whatsbot_agents WHERE id = $1 AND project_id = $2`,
        [agentId, projectId],
      );
      if (!agentQ.rowCount) return res.status(404).json({ error: 'Agente não encontrado.' });

      await ensureDefaultDocsForAgent(pool, agentId, projectId);

      const [docsQ, skillsQ, memoryQ, reportsQ, managerQ, tasksQ, runsQ] = await Promise.all([
        pool.query(
          `SELECT id, doc_type, content, version, updated_by, updated_at
           FROM public.whatsbot_agent_documents
           WHERE project_id = $1 AND agent_id = $2
           ORDER BY doc_type`,
          [projectId, agentId],
        ),
        pool.query(
          `SELECT s.*, b.id AS binding_id, b.auto_suggest
           FROM public.whatsbot_agent_skills s
           JOIN public.whatsbot_agent_skill_bindings b ON b.skill_id = s.id
           WHERE b.project_id = $1 AND b.agent_id = $2
           ORDER BY s.category, s.name`,
          [projectId, agentId],
        ),
        pool.query(
          `SELECT id, memory_type, title, content, tags, importance, task_id, created_by, created_at, updated_at
           FROM public.whatsbot_agent_memory
           WHERE project_id = $1 AND agent_id = $2
           ORDER BY importance DESC, updated_at DESC
           LIMIT 50`,
          [projectId, agentId],
        ),
        pool.query(
          `SELECT id, name, title, role, department, status FROM public.whatsbot_agents
           WHERE project_id = $1 AND reports_to = $2 ORDER BY name`,
          [projectId, agentId],
        ),
        agentQ.rows[0].reports_to
          ? pool.query(
              `SELECT id, name, title, role, department, status FROM public.whatsbot_agents
               WHERE project_id = $1 AND id = $2`,
              [projectId, agentQ.rows[0].reports_to],
            )
          : Promise.resolve({ rows: [] as any[] }),
        pool.query(
          `SELECT id, title, status, priority, progress_pct, parent_task_id, mission_id, delegation_depth, blocked_reason, updated_at
           FROM public.whatsbot_agent_tasks
           WHERE project_id = $1 AND agent_id = $2
           ORDER BY updated_at DESC LIMIT 30`,
          [projectId, agentId],
        ),
        pool.query(
          `SELECT id, task_id, status, model, trigger_type, tool_calls_count, total_tokens, estimated_cost_usd, duration_ms, started_at, finished_at, error
           FROM public.whatsbot_agent_runs
           WHERE project_id = $1 AND agent_id = $2
           ORDER BY started_at DESC LIMIT 25`,
          [projectId, agentId],
        ),
      ]);

      res.json({
        agent: agentQ.rows[0],
        manager: managerQ.rows[0] || null,
        directReports: reportsQ.rows,
        documents: docsQ.rows,
        skills: skillsQ.rows,
        memory: memoryQ.rows,
        tasks: tasksQ.rows,
        runs: runsQ.rows,
      });
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : 'Falha ao carregar detalhes do agente.' });
    }
  });

  router.post('/agents', requirePermission('users', 'write'), async (req, res) => {
    try {
      const b = req.body || {};
      if (!b.name || !b.title || !['manager', 'specialist'].includes(b.role)) {
        return res.status(400).json({ error: 'Nome, cargo e papel válido são obrigatórios.' });
      }
      if (!b.reports_to) {
        return res.status(400).json({ error: 'Todo agente deve ter um gestor responsável.' });
      }
      const parent = await pool.query(
        `SELECT id, role FROM public.whatsbot_agents WHERE id = $1 AND project_id = $2 AND status = 'active'`,
        [b.reports_to, projectId],
      );
      if (!parent.rowCount || !['executive', 'manager'].includes(parent.rows[0].role)) {
        return res.status(400).json({ error: 'O responsável deve ser CEO ou gestor ativo.' });
      }
      const id = `agent-${crypto.randomUUID()}`;
      const q = await pool.query(
        `INSERT INTO public.whatsbot_agents
           (id, project_id, name, title, role, department, reports_to, instructions, soul, model, capabilities)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING *`,
        [
          id,
          projectId,
          String(b.name).trim(),
          String(b.title).trim(),
          b.role,
          String(b.department || 'Geral').trim(),
          b.reports_to,
          String(b.instructions || ''),
          String(b.soul || ''),
          String(b.model || 'gemini-helium'),
          String(b.capabilities || ''),
        ],
      );
      await ensureDefaultDocsForAgent(pool, id, projectId);
      res.status(201).json(q.rows[0]);
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : 'Falha ao criar agente.' });
    }
  });

  router.put('/agents/:id', requirePermission('users', 'write'), async (req, res) => {
    try {
      const b = req.body || {};
      const cur = await pool.query(
        `SELECT * FROM public.whatsbot_agents WHERE id = $1 AND project_id = $2`,
        [req.params['id'], projectId],
      );
      if (!cur.rowCount) return res.status(404).json({ error: 'Agente não encontrado.' });
      const current = cur.rows[0];
      const nextParent = b.reports_to === undefined ? current.reports_to : b.reports_to;
      if (req.params['id'] === 'wb-ceo' && nextParent) {
        return res.status(400).json({ error: 'CEO é a raiz da hierarquia.' });
      }
      if (nextParent === req.params['id']) {
        return res.status(400).json({ error: 'Hierarquia cíclica não permitida.' });
      }
      if (nextParent) {
        const allQ = await pool.query(
          `SELECT id, role, reports_to FROM public.whatsbot_agents WHERE project_id = $1`,
          [projectId],
        );
        const parentRow = allQ.rows.find((x: any) => x.id === nextParent);
        if (!parentRow || !['executive', 'manager'].includes(parentRow.role)) {
          return res.status(400).json({ error: 'Gestor responsável inválido.' });
        }
        if (wouldCreateHierarchyCycle(allQ.rows, String(req.params['id']), nextParent)) {
          return res.status(400).json({ error: 'Essa alteração criaria um ciclo hierárquico.' });
        }
      }
      const nextStatus =
        b.status !== undefined && ['active', 'paused', 'archived'].includes(b.status)
          ? b.status
          : current.status;
      const values = [
        b.name ?? current.name,
        b.title ?? current.title,
        b.department ?? current.department,
        nextStatus,
        b.model ?? current.model,
        b.instructions ?? current.instructions,
        b.soul ?? current.soul,
        nextParent,
        b.heartbeat_enabled ?? current.heartbeat_enabled,
        Math.max(0, Number(b.heartbeat_interval_sec ?? current.heartbeat_interval_sec)),
        b.wake_on_assignment ?? current.wake_on_assignment,
        b.wake_on_demand ?? current.wake_on_demand,
        b.capabilities ?? current.capabilities,
        Math.max(0, Number(b.monthly_budget_usd ?? current.monthly_budget_usd)),
        req.params['id'],
        projectId,
      ];
      const q = await pool.query(
        `UPDATE public.whatsbot_agents
         SET name=$1, title=$2, department=$3, status=$4, model=$5, instructions=$6, soul=$7,
             reports_to=$8, heartbeat_enabled=$9, heartbeat_interval_sec=$10,
             wake_on_assignment=$11, wake_on_demand=$12, capabilities=$13, monthly_budget_usd=$14,
             updated_at=NOW()
         WHERE id=$15 AND project_id=$16
         RETURNING *`,
        values,
      );
      res.json(q.rows[0]);
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : 'Falha ao atualizar agente.' });
    }
  });

  // --- Agent Documents (AGENTS.md, SOUL.md, HEARTBEAT.md, TOOLS.md) ---
  router.put('/agents/:id/documents/:docType', requirePermission('users', 'write'), async (req: AuthRequest, res) => {
    try {
      const agentId = String(req.params['id'] || '');
      const docType = String(req.params['docType'] || '') as AgentDocType;
      if (!VALID_DOC_TYPES.includes(docType)) {
        return res.status(400).json({ error: 'Tipo de documento inválido. Use AGENTS.md, SOUL.md, HEARTBEAT.md ou TOOLS.md.' });
      }
      const exists = await pool.query(
        `SELECT 1 FROM public.whatsbot_agents WHERE id = $1 AND project_id = $2`,
        [agentId, projectId],
      );
      if (!exists.rowCount) return res.status(404).json({ error: 'Agente não encontrado.' });

      const content = String(req.body?.content ?? '');
      const updatedBy = req.auth?.user?.email || 'founder';
      const id = `doc-${agentId}-${docType.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
      const q = await pool.query(
        `INSERT INTO public.whatsbot_agent_documents (id, project_id, agent_id, doc_type, content, version, updated_by)
         VALUES ($1, $2, $3, $4, $5, 1, $6)
         ON CONFLICT (project_id, agent_id, doc_type)
         DO UPDATE SET content = EXCLUDED.content,
                       version = public.whatsbot_agent_documents.version + 1,
                       updated_by = EXCLUDED.updated_by,
                       updated_at = NOW()
         RETURNING *`,
        [id, projectId, agentId, docType, content, updatedBy],
      );
      res.json(q.rows[0]);
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : 'Falha ao salvar documento do agente.' });
    }
  });

  // --- Agent Memory ---
  router.get('/agents/:id/memory', requirePermission('users', 'read'), async (req, res) => {
    try {
      const qText = String(req.query['q'] || '').trim();
      const params: unknown[] = [projectId, req.params['id']];
      let sql = `SELECT * FROM public.whatsbot_agent_memory WHERE project_id = $1 AND agent_id = $2`;
      if (qText) {
        params.push(`%${qText}%`);
        sql += ` AND (title ILIKE $${params.length} OR content ILIKE $${params.length} OR tags::text ILIKE $${params.length})`;
      }
      sql += ` ORDER BY importance DESC, updated_at DESC LIMIT 100`;
      const q = await pool.query(sql, params);
      res.json(q.rows);
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : 'Falha ao consultar memórias.' });
    }
  });

  router.post('/agents/:id/memory', requirePermission('users', 'write'), async (req: AuthRequest, res) => {
    try {
      const b = req.body || {};
      const memoryType = ['learning', 'decision', 'preference', 'reference', 'procedure', 'context'].includes(b.memory_type || b.memoryType)
        ? (b.memory_type || b.memoryType)
        : 'learning';
      const title = String(b.title || '').trim();
      const content = String(b.content || '').trim();
      if (!title || !content) return res.status(400).json({ error: 'Título e conteúdo são obrigatórios.' });
      const tags = Array.isArray(b.tags)
        ? b.tags.map((t: unknown) => String(t).trim()).filter(Boolean)
        : [];
      const importance = Math.max(1, Math.min(5, Math.round(Number(b.importance || 3))));
      const id = `mem-${crypto.randomUUID()}`;
      const q = await pool.query(
        `INSERT INTO public.whatsbot_agent_memory
           (id, project_id, agent_id, task_id, memory_type, title, content, tags, importance, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
         RETURNING *`,
        [id, projectId, req.params['id'], b.taskId || null, memoryType, title, content, JSON.stringify(tags), importance, req.auth?.user?.email || 'founder'],
      );
      res.status(201).json(q.rows[0]);
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : 'Falha ao salvar memória.' });
    }
  });

  router.delete('/agents/:id/memory/:memId', requirePermission('users', 'write'), async (req, res) => {
    try {
      const q = await pool.query(
        `DELETE FROM public.whatsbot_agent_memory WHERE id = $1 AND agent_id = $2 AND project_id = $3 RETURNING id`,
        [req.params['memId'], req.params['id'], projectId],
      );
      if (!q.rowCount) return res.status(404).json({ error: 'Memória não encontrada.' });
      res.json({ deleted: true, id: q.rows[0].id });
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : 'Falha ao excluir memória.' });
    }
  });

  // --- Reusable Skills Library ---
  router.get('/agent-skills', requirePermission('users', 'read'), async (_req, res) => {
    try {
      const q = await pool.query(
        `SELECT s.*,
                COALESCE(
                  (SELECT json_agg(json_build_object('id', a.id, 'name', a.name, 'title', a.title))
                   FROM public.whatsbot_agent_skill_bindings b
                   JOIN public.whatsbot_agents a ON a.id = b.agent_id
                   WHERE b.skill_id = s.id AND b.project_id = $1),
                  '[]'::json
                ) AS bound_agents
         FROM public.whatsbot_agent_skills s
         WHERE s.project_id = $1
         ORDER BY s.category, s.name`,
        [projectId],
      );
      res.json(q.rows);
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : 'Falha ao listar skills.' });
    }
  });

  router.post('/agent-skills', requirePermission('users', 'write'), async (req, res) => {
    try {
      const b = req.body || {};
      const slug = String(b.slug || '').trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
      const name = String(b.name || '').trim();
      const description = String(b.description || '').trim();
      const instructions = String(b.instructions || '').trim();
      if (!slug || !name || !description || !instructions) {
        return res.status(400).json({ error: 'slug, name, description e instructions são obrigatórios.' });
      }
      const id = `skill-${slug}`;
      const q = await pool.query(
        `INSERT INTO public.whatsbot_agent_skills
           (id, project_id, slug, name, description, instructions, requirements, required_tools, examples, restrictions, quality_criteria, category, active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13)
         RETURNING *`,
        [
          id,
          projectId,
          slug,
          name,
          description,
          instructions,
          String(b.requirements || ''),
          JSON.stringify(Array.isArray(b.required_tools) ? b.required_tools : []),
          String(b.examples || ''),
          String(b.restrictions || ''),
          String(b.quality_criteria || ''),
          String(b.category || 'general'),
          b.active !== false,
        ],
      );
      res.status(201).json(q.rows[0]);
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : 'Falha ao criar skill.' });
    }
  });

  router.put('/agent-skills/:id', requirePermission('users', 'write'), async (req, res) => {
    try {
      const cur = await pool.query(
        `SELECT * FROM public.whatsbot_agent_skills WHERE id = $1 AND project_id = $2`,
        [req.params['id'], projectId],
      );
      if (!cur.rowCount) return res.status(404).json({ error: 'Skill não encontrada.' });
      const c = cur.rows[0];
      const b = req.body || {};
      const q = await pool.query(
        `UPDATE public.whatsbot_agent_skills
         SET name=$1, description=$2, instructions=$3, requirements=$4, required_tools=$5::jsonb,
             examples=$6, restrictions=$7, quality_criteria=$8, category=$9, active=$10, updated_at=NOW()
         WHERE id=$11 AND project_id=$12
         RETURNING *`,
        [
          b.name ?? c.name,
          b.description ?? c.description,
          b.instructions ?? c.instructions,
          b.requirements ?? c.requirements,
          JSON.stringify(Array.isArray(b.required_tools) ? b.required_tools : c.required_tools || []),
          b.examples ?? c.examples,
          b.restrictions ?? c.restrictions,
          b.quality_criteria ?? c.quality_criteria,
          b.category ?? c.category,
          b.active !== undefined ? Boolean(b.active) : c.active,
          req.params['id'],
          projectId,
        ],
      );
      res.json(q.rows[0]);
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : 'Falha ao atualizar skill.' });
    }
  });

  router.post('/agents/:id/skills/:skillId', requirePermission('users', 'write'), async (req, res) => {
    try {
      const id = `bind-${req.params['id']}-${req.params['skillId']}`;
      const q = await pool.query(
        `INSERT INTO public.whatsbot_agent_skill_bindings (id, project_id, agent_id, skill_id, auto_suggest)
         VALUES ($1, $2, $3, $4, TRUE)
         ON CONFLICT (project_id, agent_id, skill_id) DO NOTHING
         RETURNING *`,
        [id, projectId, req.params['id'], req.params['skillId']],
      );
      res.status(201).json(q.rows[0] || { alreadyBound: true });
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : 'Falha ao vincular skill.' });
    }
  });

  router.delete('/agents/:id/skills/:skillId', requirePermission('users', 'write'), async (req, res) => {
    try {
      await pool.query(
        `DELETE FROM public.whatsbot_agent_skill_bindings
         WHERE project_id = $1 AND agent_id = $2 AND skill_id = $3`,
        [projectId, req.params['id'], req.params['skillId']],
      );
      res.json({ unbound: true });
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : 'Falha ao desvincular skill.' });
    }
  });

  router.post('/agent-docs/seed', requirePermission('users', 'write'), async (_req, res) => {
    try {
      res.json(await seedAgentDocsAndSkills(pool, projectId));
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : 'Falha ao inicializar documentos/skills.' });
    }
  });

  // --- Tasks & Mission Orchestration ---
  router.get('/agent-tasks', requirePermission('users', 'read'), async (_req, res) => {
    try {
      const q = await pool.query(
        `SELECT t.*,
                a.name AS agent_name, a.title AS agent_title, a.role AS agent_role, a.department AS agent_department,
                cb.name AS created_by_name,
                (SELECT count(*)::int FROM public.whatsbot_agent_tasks ch
                 WHERE ch.project_id = $1 AND ch.parent_task_id = t.id) AS children_count,
                (SELECT count(*)::int FROM public.whatsbot_agent_deliverables d
                 WHERE d.project_id = $1 AND d.task_id = t.id) AS deliverables_count
         FROM public.whatsbot_agent_tasks t
         LEFT JOIN public.whatsbot_agents a ON a.id = t.agent_id
         LEFT JOIN public.whatsbot_agents cb ON cb.id = t.created_by_agent_id
         WHERE t.project_id = $1
         ORDER BY t.created_at DESC`,
        [projectId],
      );
      res.json(q.rows);
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : 'Falha ao carregar tarefas.' });
    }
  });

  router.get('/agent-tasks/:id/tree', requirePermission('users', 'read'), async (req, res) => {
    try {
      const tree = await getMissionExecutionTree(pool, String(req.params['id'] || ''), projectId);
      if (!tree) return res.status(404).json({ error: 'Missão/tarefa não encontrada.' });
      res.json(tree);
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : 'Falha ao carregar árvore da missão.' });
    }
  });

  router.post('/agent-tasks', requirePermission('users', 'write'), async (req, res) => {
    try {
      const b = req.body || {};
      if (!String(b.title || '').trim()) {
        return res.status(400).json({ error: 'Título obrigatório.' });
      }
      const assigneeId = String(b.agentId || 'wb-ceo');
      const agentQ = await pool.query(
        `SELECT id, role, status, wake_on_assignment FROM public.whatsbot_agents WHERE id = $1 AND project_id = $2`,
        [assigneeId, projectId],
      );
      if (!agentQ.rowCount || agentQ.rows[0].status !== 'active') {
        return res.status(400).json({ error: 'Agente responsável inválido ou pausado.' });
      }
      const id = `task-${crypto.randomUUID()}`;
      const missionId = b.missionId || id;
      const priority = ['low', 'medium', 'high', 'urgent'].includes(b.priority) ? b.priority : 'medium';
      const autoWake = b.autoExecute !== false && agentQ.rows[0].wake_on_assignment;

      const q = await pool.query(
        `INSERT INTO public.whatsbot_agent_tasks
           (id, project_id, title, description, status, priority, agent_id, mission_id, delegation_depth, goal, acceptance_criteria, wake_requested_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, $9, $10, $11)
         RETURNING *`,
        [
          id,
          projectId,
          String(b.title).trim(),
          String(b.description || ''),
          autoWake ? 'queued' : 'todo',
          priority,
          assigneeId,
          missionId,
          String(b.goal || b.title),
          String(b.acceptanceCriteria || 'Entrega verificável com evidências, riscos e próximos passos.'),
          autoWake ? new Date().toISOString() : null,
        ],
      );

      if (b.executeImmediately === true && autoWake) {
        const outcome = await executeAgentTask({
          pool,
          taskId: id,
          projectId,
          triggerType: 'assignment',
          cascade: true,
        });
        const refreshed = await pool.query(`SELECT * FROM public.whatsbot_agent_tasks WHERE id = $1`, [id]);
        return res.status(201).json({ ...refreshed.rows[0], execution: outcome });
      }

      res.status(201).json(q.rows[0]);
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : 'Falha ao criar tarefa.' });
    }
  });

  router.post('/agent-tasks/:id/execute', requirePermission('users', 'write'), async (req, res) => {
    const cascade = req.body?.cascade !== false;
    const result = await executeAgentTask({
      pool,
      taskId: String(req.params['id'] || ''),
      projectId,
      triggerType: 'manual',
      cascade,
    });
    if (result.status === 'not_claimed') {
      return res.status(409).json({ error: 'Tarefa já iniciada, concluída, aguardando aprovação ou indisponível.' });
    }
    if (result.status === 'waiting_dependencies') {
      return res.status(409).json({ error: 'Tarefa aguarda conclusão de dependências.' });
    }
    if (result.status === 'failed' || result.status === 'blocked' || result.status === 'budget_exceeded') {
      return res.status(502).json({ error: result.error || 'Execução bloqueada ou falhou.', status: result.status });
    }
    return res.json(result);
  });

  router.post('/agent-tasks/:id/wake', requirePermission('users', 'write'), async (req, res) => {
    try {
      const q = await pool.query(
        `UPDATE public.whatsbot_agent_tasks
         SET status = CASE WHEN status = 'todo' THEN 'queued' ELSE status END,
             wake_requested_at = NOW(), next_retry_at = NULL, updated_at = NOW()
         WHERE id = $1 AND project_id = $2 AND status IN ('todo', 'queued', 'in_progress')
         RETURNING id, status, wake_requested_at`,
        [req.params['id'], projectId],
      );
      if (!q.rowCount) return res.status(409).json({ error: 'Tarefa não elegível para wake.' });
      res.json(q.rows[0]);
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : 'Falha ao solicitar wake.' });
    }
  });

  router.post('/agent-tasks/:id/comments', requirePermission('users', 'write'), async (req: AuthRequest, res) => {
    try {
      const body = String(req.body?.body || '').trim();
      if (!body) return res.status(400).json({ error: 'Comentário vazio.' });
      const commentType = ['comment', 'decision', 'progress', 'blocker', 'escalation', 'review', 'consolidation'].includes(req.body?.commentType)
        ? req.body.commentType
        : 'comment';
      const q = await pool.query(
        `INSERT INTO public.whatsbot_agent_task_comments
           (id, project_id, task_id, author_type, author_label, comment_type, body)
         VALUES ($1, $2, $3, 'founder', $4, $5, $6)
         RETURNING *`,
        [`cmt-${crypto.randomUUID()}`, projectId, req.params['id'], req.auth?.user?.email || 'Fundador', commentType, body],
      );
      res.status(201).json(q.rows[0]);
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : 'Falha ao registrar comentário.' });
    }
  });

  router.post('/agent-tasks/:id/dependencies', requirePermission('users', 'write'), async (req, res) => {
    try {
      const taskId = String(req.params['id'] || '');
      const dependsOnTaskId = String(req.body?.dependsOnTaskId || '');
      if (!dependsOnTaskId) return res.status(400).json({ error: 'dependsOnTaskId obrigatório.' });
      const edgesQ = await pool.query(
        `SELECT task_id, depends_on_task_id FROM public.whatsbot_agent_task_dependencies WHERE project_id = $1`,
        [projectId],
      );
      if (wouldCreateTaskDependencyCycle(edgesQ.rows, taskId, dependsOnTaskId)) {
        return res.status(400).json({ error: 'Essa dependência criaria um ciclo entre tarefas.' });
      }
      const q = await pool.query(
        `INSERT INTO public.whatsbot_agent_task_dependencies (id, project_id, task_id, depends_on_task_id)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (task_id, depends_on_task_id) DO NOTHING
         RETURNING *`,
        [`dep-${crypto.randomUUID()}`, projectId, taskId, dependsOnTaskId],
      );
      res.status(201).json(q.rows[0] || { exists: true });
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : 'Falha ao adicionar dependência.' });
    }
  });

  router.post('/agent-tasks/:id/escalate', requirePermission('users', 'write'), async (req: AuthRequest, res) => {
    try {
      const reason = String(req.body?.reason || '').trim();
      if (!reason) return res.status(400).json({ error: 'Motivo do bloqueio obrigatório.' });
      const taskQ = await pool.query(
        `SELECT * FROM public.whatsbot_agent_tasks WHERE id = $1 AND project_id = $2`,
        [req.params['id'], projectId],
      );
      if (!taskQ.rowCount) return res.status(404).json({ error: 'Tarefa não encontrada.' });
      const task = taskQ.rows[0];
      const allAgentsQ = await pool.query<{
        id: string;
        name: string;
        title: string;
        role: AgentRole;
        reports_to: string | null;
        status: 'active' | 'paused' | 'archived';
      }>(
        `SELECT id, name, title, role, reports_to, status FROM public.whatsbot_agents WHERE project_id = $1`,
        [projectId],
      );
      const chain = task.agent_id ? resolveEscalationChain(allAgentsQ.rows, task.agent_id) : [];
      const mgr = chain.find((m) => m.status === 'active') || null;
      const level = !mgr ? 'founder' : mgr.role === 'executive' ? 'executive' : 'manager';

      const updated = await pool.query(
        `UPDATE public.whatsbot_agent_tasks
         SET status = 'blocked', blocked_reason = $1, escalated_to_agent_id = $2, escalation_level = $3, updated_at = NOW()
         WHERE id = $4 AND project_id = $5
         RETURNING *`,
        [reason, mgr?.id || null, level, task.id, projectId],
      );
      await pool.query(
        `INSERT INTO public.whatsbot_agent_task_comments (id, project_id, task_id, author_type, author_label, comment_type, body)
         VALUES ($1, $2, $3, 'founder', $4, 'escalation', $5)`,
        [`cmt-${crypto.randomUUID()}`, projectId, task.id, req.auth?.user?.email || 'Fundador', `Bloqueio escalado (${level}): ${reason}`],
      );
      res.json({ task: updated.rows[0], escalationLevel: level, escalatedTo: mgr });
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : 'Falha ao escalar bloqueio.' });
    }
  });

  router.post('/agent-tasks/:id/review', requirePermission('users', 'write'), async (req: AuthRequest, res) => {
    try {
      const decision = String(req.body?.decision || '');
      const note = String(req.body?.note || '').trim();
      if (!['approved', 'changes_requested', 'rejected'].includes(decision)) {
        return res.status(400).json({ error: 'Decisão de revisão inválida.' });
      }
      const nextStatus =
        decision === 'approved' ? 'done' : decision === 'changes_requested' ? 'queued' : 'blocked';

      const q = await pool.query(
        `UPDATE public.whatsbot_agent_tasks
         SET status = $1,
             progress_pct = CASE WHEN $2 = 'approved' THEN 100 WHEN $2 = 'changes_requested' THEN 50 ELSE progress_pct END,
             rework_count = CASE WHEN $2 = 'changes_requested' THEN rework_count + 1 ELSE rework_count END,
             review_note = $3,
             blocked_reason = CASE WHEN $2 = 'approved' THEN '' ELSE $3 END,
             wake_requested_at = CASE WHEN $2 = 'changes_requested' THEN NOW() ELSE wake_requested_at END,
             completed_at = CASE WHEN $2 = 'approved' THEN COALESCE(completed_at, NOW()) ELSE completed_at END,
             updated_at = NOW()
         WHERE id = $4 AND project_id = $5 AND status IN ('review', 'blocked', 'in_progress')
         RETURNING *`,
        [nextStatus, decision, note, req.params['id'], projectId],
      );
      if (!q.rowCount) {
        return res.status(409).json({ error: 'Tarefa não está elegível para revisão.' });
      }
      const task = q.rows[0];
      await pool.query(
        `UPDATE public.whatsbot_agent_deliverables
         SET status = $1
         WHERE task_id = $2 AND project_id = $3 AND status = 'submitted'`,
        [decision === 'approved' ? 'approved' : 'changes_requested', task.id, projectId],
      );
      await pool.query(
        `INSERT INTO public.whatsbot_agent_task_comments (id, project_id, task_id, author_type, author_label, comment_type, body)
         VALUES ($1, $2, $3, 'founder', $4, 'review', $5)`,
        [
          `cmt-${crypto.randomUUID()}`,
          projectId,
          task.id,
          req.auth?.user?.email || 'Fundador',
          decision === 'approved'
            ? `Entrega aprovada: ${note || 'critérios atendidos.'}`
            : decision === 'changes_requested'
              ? `Correções solicitadas (reenfileirado automaticamente): ${note || 'revisar pontos apontados.'}`
              : `Entrega rejeitada: ${note || 'ver motivo.'}`,
        ],
      );
      await pool.query(
        `INSERT INTO public.whatsbot_agent_activity (project_id, agent_id, task_id, event_type, message, metadata)
         VALUES ($1, $2, $3, 'task_reviewed', $4, $5::jsonb)`,
        [
          projectId,
          task.agent_id,
          task.id,
          decision === 'approved'
            ? 'Entrega aprovada pelo fundador.'
            : decision === 'changes_requested'
              ? 'Ajustes solicitados pelo fundador; tarefa reenfileirada.'
              : 'Entrega rejeitada pelo fundador.',
          JSON.stringify({ decision, note }),
        ],
      );
      res.json({ task });
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : 'Falha ao revisar tarefa.' });
    }
  });

  // Autonomous plan endpoint: executes manager agent with tools so it creates a strategy approval OR delegates to direct reports
  router.post('/agent-tasks/:id/plan', requirePermission('users', 'write'), async (req, res) => {
    try {
      const q = await pool.query(
        `SELECT t.*, a.id AS manager_id, a.role AS agent_role, a.status AS agent_status
         FROM public.whatsbot_agent_tasks t
         JOIN public.whatsbot_agents a ON a.id = t.agent_id
         WHERE t.id = $1 AND t.project_id = $2`,
        [req.params['id'], projectId],
      );
      if (!q.rowCount) return res.status(404).json({ error: 'Tarefa não encontrada.' });
      const task = q.rows[0];
      if (!['executive', 'manager'].includes(task.agent_role)) {
        return res.status(400).json({ error: 'Apenas CEO ou diretores podem planejar e delegar.' });
      }
      if (task.agent_status !== 'active') {
        return res.status(409).json({ error: 'Agente está pausado ou arquivado.' });
      }

      const outcome = await executeAgentTask({
        pool,
        taskId: task.id,
        projectId,
        triggerType: 'manual',
        cascade: req.body?.cascade !== false,
      });
      res.status(201).json(outcome);
    } catch (e) {
      res.status(502).json({ error: e instanceof Error ? e.message : 'Falha ao planejar delegação.' });
    }
  });

  // --- Approvals ---
  router.get('/agent-approvals', requirePermission('users', 'read'), async (_req, res) => {
    try {
      const q = await pool.query(
        `SELECT p.*, a.name AS requester_name, a.title AS requester_title, t.title AS task_title
         FROM public.whatsbot_agent_approvals p
         LEFT JOIN public.whatsbot_agents a ON a.id = p.requester_agent_id
         LEFT JOIN public.whatsbot_agent_tasks t ON t.id = p.task_id
         WHERE p.project_id = $1
         ORDER BY CASE p.status WHEN 'pending' THEN 0 ELSE 1 END, p.created_at DESC`,
        [projectId],
      );
      res.json(q.rows);
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : 'Falha ao carregar aprovações.' });
    }
  });

  router.post('/agent-approvals/:id/decision', requirePermission('users', 'write'), async (req, res) => {
    const client = await pool.connect();
    const created: any[] = [];
    try {
      await client.query('BEGIN');
      const decision = String(req.body?.decision || '');
      const note = String(req.body?.note || '');
      if (!['approved', 'rejected', 'revision_requested'].includes(decision)) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Decisão inválida.' });
      }
      const q = await client.query(
        `SELECT * FROM public.whatsbot_agent_approvals
         WHERE id = $1 AND project_id = $2 AND status IN ('pending', 'revision_requested')
         FOR UPDATE`,
        [req.params['id'], projectId],
      );
      if (!q.rowCount) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Aprovação não encontrada ou já resolvida.' });
      }
      const approval = q.rows[0];
      const payload = typeof approval.payload === 'string' ? JSON.parse(approval.payload) : approval.payload || {};

      if (decision === 'approved' && Array.isArray(payload.workstreams) && payload.workstreams.length > 0) {
        const parentQ = await client.query(
          `SELECT * FROM public.whatsbot_agent_tasks WHERE id = $1 AND project_id = $2 FOR UPDATE`,
          [approval.task_id, projectId],
        );
        if (!parentQ.rowCount) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'Tarefa original não encontrada.' });
        }
        const parent = parentQ.rows[0];
        const allAgentsQ = await client.query<{
          id: string;
          role: AgentRole;
          reports_to: string | null;
          status: 'active' | 'paused' | 'archived';
        }>(
          `SELECT id, role, reports_to, status FROM public.whatsbot_agents WHERE project_id = $1`,
          [projectId],
        );

        for (const w of payload.workstreams) {
          const v = validateDelegationRequest({
            allAgents: allAgentsQ.rows,
            delegatorId: approval.requester_agent_id,
            targetAgentId: String(w.agentId || ''),
            currentDepth: Number(parent.delegation_depth || 0),
          });
          if (!v.allowed) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: `Frente "${w.title}" inválida: ${v.reason}` });
          }
          const cid = `task-${crypto.randomUUID()}`;
          const child = await client.query(
            `INSERT INTO public.whatsbot_agent_tasks
               (id, project_id, title, description, status, priority, agent_id, created_by_agent_id,
                parent_task_id, mission_id, delegation_depth, goal, acceptance_criteria, reviewer_agent_id, wake_requested_at)
             VALUES ($1, $2, $3, $4, 'queued', $5, $6, $7, $8, $9, $10, $11, $12, $7, NOW())
             RETURNING *`,
            [
              cid,
              projectId,
              w.title,
              w.description,
              ['low', 'medium', 'high', 'urgent'].includes(w.priority) ? w.priority : 'medium',
              w.agentId,
              approval.requester_agent_id,
              approval.task_id,
              parent.mission_id || parent.id,
              Number(parent.delegation_depth || 0) + 1,
              parent.goal || parent.title,
              w.acceptanceCriteria || 'Entrega verificável e riscos identificados.',
            ],
          );
          created.push(child.rows[0]);
        }
        await client.query(
          `UPDATE public.whatsbot_agent_tasks
           SET status = 'in_progress', progress_pct = 25, updated_at = NOW()
           WHERE id = $1 AND project_id = $2`,
          [approval.task_id, projectId],
        );
      } else if (decision === 'revision_requested' && approval.task_id) {
        await client.query(
          `UPDATE public.whatsbot_agent_tasks
           SET status = 'queued', review_note = $1, wake_requested_at = NOW(), updated_at = NOW()
           WHERE id = $2 AND project_id = $3`,
          [note || 'Fundador solicitou ajustes no plano.', approval.task_id, projectId],
        );
      } else if (decision === 'rejected' && approval.task_id) {
        await client.query(
          `UPDATE public.whatsbot_agent_tasks
           SET status = 'blocked',
               blocked_reason = $1,
               review_note = $1,
               escalation_level = 'founder',
               wake_requested_at = NULL,
               updated_at = NOW()
           WHERE id = $2 AND project_id = $3`,
          [note || 'Plano ou ação rejeitada pelo fundador.', approval.task_id, projectId],
        );
      }

      await client.query(
        `UPDATE public.whatsbot_agent_approvals SET status = $1, decision_note = $2, resolved_at = NOW() WHERE id = $3`,
        [decision, note, approval.id],
      );
      await client.query(
        `INSERT INTO public.whatsbot_agent_activity (project_id, agent_id, task_id, event_type, message, metadata)
         VALUES ($1, $2, $3, 'approval_decided', $4, $5::jsonb)`,
        [projectId, approval.requester_agent_id, approval.task_id, `Decisão do fundador: ${decision}`, JSON.stringify({ approvalId: approval.id, note })],
      );
      await client.query('COMMIT');

      // Cascade autonomously into director tasks -> specialists -> director review -> CEO consolidation!
      if (decision === 'approved' && created.length > 0) {
        for (const t of created) {
          await executeAgentTask({
            pool,
            taskId: t.id,
            projectId,
            triggerType: 'approval',
            cascade: true,
          });
        }
      }

      res.json({ id: approval.id, status: decision, createdTasks: created.length });
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      res.status(502).json({ error: e instanceof Error ? e.message : 'Falha ao registrar decisão.' });
    } finally {
      client.release();
    }
  });

  // --- Heartbeat manual trigger ---
  router.post('/agent-heartbeat/run', requirePermission('users', 'write'), async (_req, res) => {
    try {
      const summary = await runAgentHeartbeatCycle(pool, { projectId, cascade: true });
      res.json(summary);
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : 'Falha no ciclo de heartbeat.' });
    }
  });

  // --- Telemetry Summary ---
  router.get('/agent-telemetry/summary', requirePermission('users', 'read'), async (_req, res) => {
    try {
      const [agentsQ, tasksQ, runsQ, approvalsQ] = await Promise.all([
        pool.query(
          `SELECT count(*)::int AS total,
                  count(*) FILTER (WHERE status = 'active')::int AS active,
                  count(*) FILTER (WHERE status = 'paused')::int AS paused,
                  count(*) FILTER (WHERE role = 'manager')::int AS managers
           FROM public.whatsbot_agents WHERE project_id = $1`,
          [projectId],
        ),
        pool.query(
          `SELECT count(*)::int AS total,
                  count(*) FILTER (WHERE parent_task_id IS NULL AND status NOT IN ('done', 'cancelled'))::int AS active_missions,
                  count(*) FILTER (WHERE status IN ('queued', 'in_progress'))::int AS executing_or_queued,
                  count(*) FILTER (WHERE status = 'blocked')::int AS blocked,
                  count(*) FILTER (WHERE escalation_level <> 'none' AND status = 'blocked')::int AS escalations,
                  count(*) FILTER (WHERE status = 'review')::int AS in_review
           FROM public.whatsbot_agent_tasks WHERE project_id = $1`,
          [projectId],
        ),
        pool.query(
          `SELECT count(*)::int AS total_runs,
                  count(*) FILTER (WHERE status = 'running')::int AS running_now,
                  count(*) FILTER (WHERE status = 'failed')::int AS failed_runs,
                  COALESCE(SUM(total_tokens), 0)::bigint AS total_tokens,
                  COALESCE(SUM(estimated_cost_usd::numeric), 0)::numeric(10,6) AS total_cost_usd
           FROM public.whatsbot_agent_runs WHERE project_id = $1`,
          [projectId],
        ),
        pool.query(
          `SELECT count(*)::int AS pending FROM public.whatsbot_agent_approvals WHERE project_id = $1 AND status = 'pending'`,
          [projectId],
        ),
      ]);
      res.json({
        agents: agentsQ.rows[0],
        tasks: tasksQ.rows[0],
        runs: runsQ.rows[0],
        approvalsPending: approvalsQ.rows[0]?.pending || 0,
      });
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : 'Falha ao coletar telemetria.' });
    }
  });

  // --- Runs & Activity ---
  router.get('/agent-runs', requirePermission('users', 'read'), async (_req, res) => {
    try {
      const q = await pool.query(
        `SELECT r.*, a.name AS agent_name, a.title AS agent_title, t.title AS task_title
         FROM public.whatsbot_agent_runs r
         JOIN public.whatsbot_agents a ON a.id = r.agent_id
         JOIN public.whatsbot_agent_tasks t ON t.id = r.task_id
         WHERE r.project_id = $1
         ORDER BY r.started_at DESC LIMIT 120`,
        [projectId],
      );
      res.json(q.rows);
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : 'Falha ao carregar execuções.' });
    }
  });

  router.get('/agent-activity', requirePermission('users', 'read'), async (_req, res) => {
    try {
      const q = await pool.query(
        `SELECT x.*, a.name AS agent_name, a.title AS agent_title, t.title AS task_title
         FROM public.whatsbot_agent_activity x
         LEFT JOIN public.whatsbot_agents a ON a.id = x.agent_id
         LEFT JOIN public.whatsbot_agent_tasks t ON t.id = x.task_id
         WHERE x.project_id = $1
         ORDER BY x.created_at DESC LIMIT 200`,
        [projectId],
      );
      res.json(q.rows);
    } catch (e) {
      res.status(500).json({ error: e instanceof Error ? e.message : 'Falha ao carregar atividade.' });
    }
  });

  return router;
}
