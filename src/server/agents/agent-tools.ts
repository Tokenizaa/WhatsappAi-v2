import crypto from 'crypto';
import type { Pool } from 'pg';
import {
  getAuthorizedToolsForRole,
  isToolAuthorizedForRole,
  resolveEscalationChain,
  validateDelegationRequest,
  wouldCreateTaskDependencyCycle,
  type AgentNode,
  type AgentRole,
} from './agent-core.ts';

export interface ToolFunctionDeclaration {
  type: 'function';
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface AgentToolContext {
  pool: Pool;
  projectId: string;
  agent: AgentNode;
  taskId: string;
  runId: string;
  missionId: string;
  currentDepth: number;
  delegatedTaskIds: string[];
  wokenTaskIds: string[];
  loadedSkillSlugs: string[];
  deliverableIds: string[];
  completedCalled: boolean;
  blockedCalled: boolean;
  approvalRequestedIds: string[];
}

export interface AgentToolResult {
  ok: boolean;
  error?: string;
  code?: string;
  data?: Record<string, unknown>;
}

const RAW_SCHEMAS: Record<string, { description: string; parameters: Record<string, unknown> }> = {
  get_org_chart: {
    description:
      'Consulta o organograma do WhatsBot no escopo permitido (CEO vê todos os agentes; diretores e especialistas veem cadeia superior e subordinados diretos).',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  list_direct_reports: {
    description: 'Lista subordinados diretos do agente com status operacional e quantidade de tarefas abertas.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  get_task_context: {
    description:
      'Lê dados completos da tarefa atual, tarefa de origem, missão raiz, dependências e histórico recente de comentários.',
    parameters: {
      type: 'object',
      properties: {
        taskId: {
          type: 'string',
          description: 'Opcional. ID da tarefa a consultar (padrão: tarefa atual).',
        },
      },
    },
  },
  list_my_tasks: {
    description: 'Lista tarefas atribuídas ao agente atual ou delegadas por ele.',
    parameters: {
      type: 'object',
      properties: {
        includeDelegated: {
          type: 'boolean',
          description: 'Se true, inclui tarefas criadas/supervisionadas por este agente.',
        },
      },
    },
  },
  list_available_skills: {
    description: 'Retorna o índice resumido de habilidades (SKILL.md) disponíveis para carregamento sob demanda.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  load_skill: {
    description: 'Carrega sob demanda as instruções completas de uma SKILL.md pelo slug.',
    parameters: {
      type: 'object',
      properties: {
        slug: {
          type: 'string',
          description: 'Slug exato da skill obtido no índice (ex.: department-orchestration).',
        },
      },
      required: ['slug'],
    },
  },
  search_memory: {
    description: 'Busca memórias e conhecimentos persistentes deste agente no PostgreSQL.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Termo de busca opcional em título, conteúdo ou tags.',
        },
        memoryType: {
          type: 'string',
          description: 'Filtro opcional: learning, decision, preference, reference, procedure ou context.',
        },
      },
    },
  },
  save_memory: {
    description: 'Salva conhecimento persistente (aprendizado, decisão, procedimento) vinculado ao agente e ao projeto.',
    parameters: {
      type: 'object',
      properties: {
        memoryType: {
          type: 'string',
          description: 'learning, decision, preference, reference, procedure ou context.',
        },
        title: { type: 'string', description: 'Título curto da memória.' },
        content: { type: 'string', description: 'Conteúdo objetivo e reutilizável.' },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Tags opcionais para recuperação futura.',
        },
        importance: {
          type: 'number',
          description: 'Importância de 1 (baixa) a 5 (crítica).',
        },
      },
      required: ['memoryType', 'title', 'content'],
    },
  },
  update_task_progress: {
    description: 'Atualiza percentual de progresso (0 a 100) da tarefa atual e registra nota.',
    parameters: {
      type: 'object',
      properties: {
        progressPct: { type: 'number', description: 'Percentual inteiro de 0 a 100.' },
        note: { type: 'string', description: 'Resumo do avanço atual.' },
      },
      required: ['progressPct', 'note'],
    },
  },
  add_task_comment: {
    description: 'Adiciona comentário ou registro de decisão auditável na tarefa atual ou em subtarefa direta.',
    parameters: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Opcional (padrão: tarefa atual).' },
        commentType: {
          type: 'string',
          description: 'comment, decision, progress, blocker, escalation, review ou consolidation.',
        },
        body: { type: 'string', description: 'Texto do registro.' },
      },
      required: ['body'],
    },
  },
  delegate_subtask: {
    description:
      'Cria uma tarefa filha REAL no PostgreSQL e atribui a um subordinado direto ativo. Somente executivo/gestor pode usar.',
    parameters: {
      type: 'object',
      properties: {
        assigneeAgentId: {
          type: 'string',
          description: 'ID exato do subordinado direto ativo.',
        },
        title: { type: 'string', description: 'Título objetivo da subtarefa.' },
        description: { type: 'string', description: 'Instruções completas e contexto.' },
        acceptanceCriteria: {
          type: 'string',
          description: 'Critérios objetivos de aceite para revisão.',
        },
        priority: {
          type: 'string',
          description: 'low, medium, high ou urgent.',
        },
        dependsOnTaskIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'IDs opcionais de tarefas pré-requisito dentro da mesma missão.',
        },
      },
      required: ['assigneeAgentId', 'title', 'description', 'acceptanceCriteria'],
    },
  },
  list_child_deliverables: {
    description:
      'Lista todas as subtarefas filhas da tarefa atual com status, bloqueios, comentários e entregáveis submetidos.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  review_subtask: {
    description:
      'Revisa uma subtarefa de subordinado direto: approve (marca done), changes_requested (devolve para retrabalho e acorda especialista) ou reject (bloqueia/cancela).',
    parameters: {
      type: 'object',
      properties: {
        childTaskId: { type: 'string', description: 'ID da subtarefa filha.' },
        decision: {
          type: 'string',
          description: 'approved, changes_requested ou rejected.',
        },
        note: {
          type: 'string',
          description: 'Parecer objetivo de revisão e correções exigidas (quando aplicável).',
        },
      },
      required: ['childTaskId', 'decision', 'note'],
    },
  },
  submit_deliverable: {
    description:
      'Persiste um entregável versionado na tabela whatsbot_agent_deliverables com evidências verificáveis.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Título do entregável.' },
        artifactType: {
          type: 'string',
          description: 'report, plan, spec, code_patch, checklist, analysis, consolidation ou other.',
        },
        content: { type: 'string', description: 'Conteúdo completo da entrega.' },
        evidence: {
          type: 'string',
          description: 'Evidências verificáveis, premissas, riscos e limitações.',
        },
      },
      required: ['title', 'artifactType', 'content'],
    },
  },
  report_blocker_or_escalate: {
    description:
      'Bloqueia a tarefa atual com motivo real e escala pela cadeia de reporte (gestor direto → CEO → fundador).',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'Descrição clara do bloqueio e impacto.' },
        needsFounderDecision: {
          type: 'boolean',
          description: 'Se true e aplicável, cria aprovação formal para o fundador.',
        },
        recommendedAction: {
          type: 'string',
          description: 'Ação recomendada para desbloquear.',
        },
      },
      required: ['reason'],
    },
  },
  request_founder_approval: {
    description:
      'Cria uma solicitação formal de aprovação humana (estratégia ampla, orçamento, contratação ou ação sensível).',
    parameters: {
      type: 'object',
      properties: {
        type: {
          type: 'string',
          description: 'strategy, hire_agent, budget_override ou action.',
        },
        title: { type: 'string', description: 'Título da solicitação.' },
        summary: { type: 'string', description: 'Contexto executivo e impacto.' },
        workstreams: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              description: { type: 'string' },
              acceptanceCriteria: { type: 'string' },
              agentId: { type: 'string' },
              priority: { type: 'string' },
            },
            required: ['title', 'description', 'agentId'],
          },
          description: 'Frentes propostas (opcional, usado quando type=strategy).',
        },
      },
      required: ['type', 'title', 'summary'],
    },
  },
  complete_task: {
    description:
      'Conclui a execução atual movendo a tarefa para review do gestor direto (ou do fundador no caso do CEO). Só chame após persistir entregável.',
    parameters: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: 'Síntese final da entrega realizada.' },
      },
      required: ['summary'],
    },
  },
};

export function buildToolDeclarationsForRole(role: AgentRole): ToolFunctionDeclaration[] {
  const allowed = getAuthorizedToolsForRole(role);
  return allowed.map((meta) => ({
    type: 'function',
    name: meta.name,
    description: RAW_SCHEMAS[meta.name]?.description || meta.description,
    parameters: RAW_SCHEMAS[meta.name]?.parameters || { type: 'object', properties: {} },
  }));
}

async function addComment(
  ctx: AgentToolContext,
  taskId: string,
  commentType: string,
  body: string,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  await ctx.pool.query(
    `INSERT INTO public.whatsbot_agent_task_comments
       (id, project_id, task_id, author_type, author_agent_id, author_label, comment_type, body, metadata)
     VALUES ($1, $2, $3, 'agent', $4, $5, $6, $7, $8::jsonb)`,
    [
      `cmt-${crypto.randomUUID()}`,
      ctx.projectId,
      taskId,
      ctx.agent.id,
      `${ctx.agent.name} (${ctx.agent.title})`,
      commentType,
      body.slice(0, 8000),
      JSON.stringify(metadata),
    ],
  );
}

async function logActivity(
  ctx: AgentToolContext,
  eventType: string,
  message: string,
  taskId: string = ctx.taskId,
  metadata: Record<string, unknown> = {},
): Promise<void> {
  await ctx.pool.query(
    `INSERT INTO public.whatsbot_agent_activity
       (project_id, agent_id, task_id, run_id, event_type, message, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      ctx.projectId,
      ctx.agent.id,
      taskId,
      ctx.runId,
      eventType,
      message.slice(0, 1000),
      JSON.stringify(metadata),
    ],
  );
}

export async function executeAgentTool(
  ctx: AgentToolContext,
  toolName: string,
  rawArgs: Record<string, unknown> | undefined,
): Promise<AgentToolResult> {
  const args = rawArgs || {};

  // Always verify agent is still active and authorized on backend
  const freshAgentQ = await ctx.pool.query<AgentNode>(
    `SELECT id, name, title, role, department, reports_to, status, model, instructions, soul, capabilities
     FROM public.whatsbot_agents
     WHERE id = $1 AND project_id = $2`,
    [ctx.agent.id, ctx.projectId],
  );
  if (!freshAgentQ.rowCount || freshAgentQ.rows[0].status !== 'active') {
    await logActivity(ctx, 'tool_blocked', `Tool "${toolName}" bloqueada: agente inativo.`);
    return {
      ok: false,
      code: 'AGENT_INACTIVE',
      error: 'Agente não está ativo; execução de ferramenta negada.',
    };
  }
  const freshAgent = freshAgentQ.rows[0];
  if (!isToolAuthorizedForRole(freshAgent.role, toolName)) {
    await logActivity(
      ctx,
      'tool_denied',
      `${freshAgent.name} tentou usar ferramenta não autorizada: ${toolName}`,
      ctx.taskId,
      { role: freshAgent.role, toolName },
    );
    return {
      ok: false,
      code: 'TOOL_FORBIDDEN',
      error: `Ferramenta "${toolName}" não é autorizada para o papel "${freshAgent.role}".`,
    };
  }

  try {
    switch (toolName) {
      case 'get_org_chart': {
        const allQ = await ctx.pool.query<AgentNode>(
          `SELECT id, name, title, role, department, reports_to, status, model
           FROM public.whatsbot_agents
           WHERE project_id = $1
           ORDER BY CASE role WHEN 'executive' THEN 0 WHEN 'manager' THEN 1 ELSE 2 END, department, name`,
          [ctx.projectId],
        );
        const rows = allQ.rows;
        const scoped =
          freshAgent.role === 'executive'
            ? rows
            : rows.filter(
                (a) =>
                  a.id === freshAgent.id ||
                  a.id === freshAgent.reports_to ||
                  a.reports_to === freshAgent.id ||
                  (freshAgent.reports_to && a.reports_to === freshAgent.reports_to),
              );
        return { ok: true, data: { scope: freshAgent.role === 'executive' ? 'full' : 'local', agents: scoped } };
      }

      case 'list_direct_reports': {
        const q = await ctx.pool.query(
          `SELECT a.id, a.name, a.title, a.role, a.department, a.status, a.capabilities,
                  (SELECT count(*)::int FROM public.whatsbot_agent_tasks t
                   WHERE t.project_id = $2 AND t.agent_id = a.id AND t.status NOT IN ('done', 'cancelled')) AS open_tasks
           FROM public.whatsbot_agents a
           WHERE a.project_id = $2 AND a.reports_to = $1
           ORDER BY a.department, a.name`,
          [freshAgent.id, ctx.projectId],
        );
        return { ok: true, data: { directReports: q.rows } };
      }

      case 'get_task_context': {
        const requestedId = typeof args['taskId'] === 'string' && args['taskId'].trim() ? args['taskId'].trim() : ctx.taskId;
        const taskQ = await ctx.pool.query(
          `SELECT t.*, a.name AS agent_name, a.title AS agent_title
           FROM public.whatsbot_agent_tasks t
           LEFT JOIN public.whatsbot_agents a ON a.id = t.agent_id
           WHERE t.id = $1 AND t.project_id = $2`,
          [requestedId, ctx.projectId],
        );
        if (!taskQ.rowCount) {
          return { ok: false, code: 'TASK_NOT_FOUND', error: 'Tarefa não encontrada.' };
        }
        const task = taskQ.rows[0];
        // Enforce scope: own task, parent task, child task, or CEO
        if (
          freshAgent.role !== 'executive' &&
          task.id !== ctx.taskId &&
          task.agent_id !== freshAgent.id &&
          task.created_by_agent_id !== freshAgent.id &&
          task.reviewer_agent_id !== freshAgent.id
        ) {
          const parentCheck = await ctx.pool.query(
            `SELECT 1 FROM public.whatsbot_agent_tasks WHERE id = $1 AND agent_id = $2`,
            [task.parent_task_id, freshAgent.id],
          );
          if (!parentCheck.rowCount) {
            return { ok: false, code: 'TASK_FORBIDDEN', error: 'Sem permissão para inspecionar esta tarefa.' };
          }
        }
        const [commentsQ, depsQ, delivQ] = await Promise.all([
          ctx.pool.query(
            `SELECT author_label, comment_type, body, created_at
             FROM public.whatsbot_agent_task_comments
             WHERE project_id = $1 AND task_id = $2
             ORDER BY created_at ASC LIMIT 30`,
            [ctx.projectId, requestedId],
          ),
          ctx.pool.query(
            `SELECT d.depends_on_task_id AS id, t.title, t.status, t.result
             FROM public.whatsbot_agent_task_dependencies d
             JOIN public.whatsbot_agent_tasks t ON t.id = d.depends_on_task_id
             WHERE d.project_id = $1 AND d.task_id = $2`,
            [ctx.projectId, requestedId],
          ),
          ctx.pool.query(
            `SELECT id, version, title, artifact_type, status, evidence, created_at
             FROM public.whatsbot_agent_deliverables
             WHERE project_id = $1 AND task_id = $2
             ORDER BY version DESC LIMIT 10`,
            [ctx.projectId, requestedId],
          ),
        ]);
        return {
          ok: true,
          data: {
            task,
            comments: commentsQ.rows,
            dependencies: depsQ.rows,
            deliverables: delivQ.rows,
          },
        };
      }

      case 'list_my_tasks': {
        const includeDelegated = Boolean(args['includeDelegated']);
        const q = await ctx.pool.query(
          includeDelegated
            ? `SELECT id, title, status, priority, agent_id, parent_task_id, progress_pct, blocked_reason, updated_at
               FROM public.whatsbot_agent_tasks
               WHERE project_id = $1 AND (agent_id = $2 OR created_by_agent_id = $2 OR reviewer_agent_id = $2)
               ORDER BY updated_at DESC LIMIT 40`
            : `SELECT id, title, status, priority, parent_task_id, progress_pct, blocked_reason, updated_at
               FROM public.whatsbot_agent_tasks
               WHERE project_id = $1 AND agent_id = $2
               ORDER BY updated_at DESC LIMIT 40`,
          [ctx.projectId, freshAgent.id],
        );
        return { ok: true, data: { tasks: q.rows } };
      }

      case 'list_available_skills': {
        const q = await ctx.pool.query(
          `SELECT s.slug, s.name, s.description, s.category,
                  (b.id IS NOT NULL) AS is_bound
           FROM public.whatsbot_agent_skills s
           LEFT JOIN public.whatsbot_agent_skill_bindings b
             ON b.skill_id = s.id AND b.agent_id = $2 AND b.project_id = $1
           WHERE s.project_id = $1 AND s.active = TRUE
           ORDER BY (b.id IS NOT NULL) DESC, s.category, s.name`,
          [ctx.projectId, freshAgent.id],
        );
        return { ok: true, data: { skills: q.rows } };
      }

      case 'load_skill': {
        const slug = String(args['slug'] || '').trim();
        if (!slug) return { ok: false, code: 'INVALID_ARGS', error: 'Informe o slug da skill.' };
        const q = await ctx.pool.query(
          `SELECT slug, name, description, instructions, requirements, required_tools, examples, restrictions, quality_criteria, category
           FROM public.whatsbot_agent_skills
           WHERE project_id = $1 AND slug = $2 AND active = TRUE`,
          [ctx.projectId, slug],
        );
        if (!q.rowCount) {
          return { ok: false, code: 'SKILL_NOT_FOUND', error: `Skill "${slug}" não encontrada.` };
        }
        if (!ctx.loadedSkillSlugs.includes(slug)) ctx.loadedSkillSlugs.push(slug);
        await logActivity(ctx, 'skill_loaded', `${freshAgent.name} carregou skill ${slug} sob demanda.`, ctx.taskId, { slug });
        return { ok: true, data: { skill: q.rows[0] } };
      }

      case 'search_memory': {
        const query = String(args['query'] || '').trim();
        const memoryType = String(args['memoryType'] || '').trim();
        const params: unknown[] = [ctx.projectId, freshAgent.id];
        let sql = `SELECT id, memory_type, title, content, tags, importance, task_id, updated_at
                   FROM public.whatsbot_agent_memory
                   WHERE project_id = $1 AND agent_id = $2`;
        if (memoryType) {
          params.push(memoryType);
          sql += ` AND memory_type = $${params.length}`;
        }
        if (query) {
          params.push(`%${query}%`);
          sql += ` AND (title ILIKE $${params.length} OR content ILIKE $${params.length} OR tags::text ILIKE $${params.length})`;
        }
        sql += ` ORDER BY importance DESC, updated_at DESC LIMIT 15`;
        const q = await ctx.pool.query(sql, params);
        return { ok: true, data: { memories: q.rows } };
      }

      case 'save_memory': {
        const allowedTypes = ['learning', 'decision', 'preference', 'reference', 'procedure', 'context'];
        const memoryType = String(args['memoryType'] || 'learning').trim();
        const title = String(args['title'] || '').trim().slice(0, 200);
        const content = String(args['content'] || '').trim().slice(0, 4000);
        if (!allowedTypes.includes(memoryType) || !title || !content) {
          return { ok: false, code: 'INVALID_ARGS', error: 'memoryType válido, title e content são obrigatórios.' };
        }
        const tags = Array.isArray(args['tags'])
          ? args['tags'].map((t) => String(t).trim().slice(0, 40)).filter(Boolean).slice(0, 10)
          : [];
        const importance = Math.max(1, Math.min(5, Math.round(Number(args['importance'] || 3))));
        const id = `mem-${crypto.randomUUID()}`;
        const q = await ctx.pool.query(
          `INSERT INTO public.whatsbot_agent_memory
             (id, project_id, agent_id, task_id, memory_type, title, content, tags, importance, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
           RETURNING id, memory_type, title, importance`,
          [id, ctx.projectId, freshAgent.id, ctx.taskId, memoryType, title, content, JSON.stringify(tags), importance, freshAgent.id],
        );
        await logActivity(ctx, 'memory_saved', `${freshAgent.name} salvou memória [${memoryType}]: ${title}`, ctx.taskId, { memoryId: id });
        return { ok: true, data: { memory: q.rows[0] } };
      }

      case 'update_task_progress': {
        const pct = Math.max(0, Math.min(100, Math.round(Number(args['progressPct'] ?? 0))));
        const note = String(args['note'] || '').trim();
        await ctx.pool.query(
          `UPDATE public.whatsbot_agent_tasks SET progress_pct = $1, updated_at = NOW() WHERE id = $2 AND project_id = $3`,
          [pct, ctx.taskId, ctx.projectId],
        );
        if (note) {
          await addComment(ctx, ctx.taskId, 'progress', `[${pct}%] ${note}`, { progressPct: pct });
        }
        return { ok: true, data: { taskId: ctx.taskId, progressPct: pct } };
      }

      case 'add_task_comment': {
        const targetTaskId =
          typeof args['taskId'] === 'string' && args['taskId'].trim() ? args['taskId'].trim() : ctx.taskId;
        const body = String(args['body'] || '').trim();
        if (!body) return { ok: false, code: 'INVALID_ARGS', error: 'body é obrigatório.' };
        const allowedTypes = ['comment', 'decision', 'progress', 'blocker', 'escalation', 'review', 'consolidation'];
        const commentType = allowedTypes.includes(String(args['commentType'] || 'comment'))
          ? String(args['commentType'])
          : 'comment';
        // Check task belongs to project & scope
        const tQ = await ctx.pool.query(
          `SELECT id, agent_id, parent_task_id, created_by_agent_id FROM public.whatsbot_agent_tasks WHERE id = $1 AND project_id = $2`,
          [targetTaskId, ctx.projectId],
        );
        if (!tQ.rowCount) return { ok: false, code: 'TASK_NOT_FOUND', error: 'Tarefa não encontrada.' };
        const t = tQ.rows[0];
        if (
          freshAgent.role !== 'executive' &&
          t.id !== ctx.taskId &&
          t.agent_id !== freshAgent.id &&
          t.created_by_agent_id !== freshAgent.id
        ) {
          return { ok: false, code: 'TASK_FORBIDDEN', error: 'Sem permissão para comentar nesta tarefa.' };
        }
        await addComment(ctx, targetTaskId, commentType, body);
        return { ok: true, data: { taskId: targetTaskId, commentType } };
      }

      case 'delegate_subtask': {
        const assigneeAgentId = String(args['assigneeAgentId'] || '').trim();
        const title = String(args['title'] || '').trim().slice(0, 220);
        const description = String(args['description'] || '').trim().slice(0, 6000);
        const acceptanceCriteria = String(args['acceptanceCriteria'] || '').trim().slice(0, 2000);
        const priority = ['low', 'medium', 'high', 'urgent'].includes(String(args['priority']))
          ? String(args['priority'])
          : 'medium';
        if (!assigneeAgentId || !title || !description) {
          return { ok: false, code: 'INVALID_ARGS', error: 'assigneeAgentId, title e description são obrigatórios.' };
        }

        const allAgentsQ = await ctx.pool.query<{
          id: string;
          role: AgentRole;
          reports_to: string | null;
          status: 'active' | 'paused' | 'archived';
        }>(
          `SELECT id, role, reports_to, status FROM public.whatsbot_agents WHERE project_id = $1`,
          [ctx.projectId],
        );
        const validation = validateDelegationRequest({
          allAgents: allAgentsQ.rows,
          delegatorId: freshAgent.id,
          targetAgentId: assigneeAgentId,
          currentDepth: ctx.currentDepth,
        });
        if (!validation.allowed) {
          await logActivity(
            ctx,
            'delegation_blocked',
            `Delegação bloqueada (${validation.code}): ${validation.reason}`,
            ctx.taskId,
            { targetAgentId: assigneeAgentId, code: validation.code },
          );
          return { ok: false, code: validation.code, error: validation.reason };
        }

        // Prevent duplicate delegation with identical title under same parent & assignee
        const dupQ = await ctx.pool.query(
          `SELECT id, status FROM public.whatsbot_agent_tasks
           WHERE project_id = $1 AND parent_task_id = $2 AND agent_id = $3 AND lower(title) = lower($4) AND status <> 'cancelled'`,
          [ctx.projectId, ctx.taskId, assigneeAgentId, title],
        );
        if (dupQ.rowCount) {
          return {
            ok: true,
            data: {
              taskId: dupQ.rows[0].id,
              status: dupQ.rows[0].status,
              deduplicated: true,
              message: 'Subtarefa idêntica já existe para este subordinado.',
            },
          };
        }

        const parentQ = await ctx.pool.query(
          `SELECT goal, mission_id FROM public.whatsbot_agent_tasks WHERE id = $1 AND project_id = $2`,
          [ctx.taskId, ctx.projectId],
        );
        const parentGoal = parentQ.rows[0]?.goal || title;
        const missionId = parentQ.rows[0]?.mission_id || ctx.missionId || ctx.taskId;
        const newTaskId = `task-${crypto.randomUUID()}`;

        const depIds = Array.isArray(args['dependsOnTaskIds'])
          ? args['dependsOnTaskIds'].map((d) => String(d).trim()).filter(Boolean)
          : [];

        // Validate dependencies exist in project & do not create cycle
        if (depIds.length > 0) {
          const existingDepsQ = await ctx.pool.query(
            `SELECT task_id, depends_on_task_id FROM public.whatsbot_agent_task_dependencies WHERE project_id = $1`,
            [ctx.projectId],
          );
          for (const depId of depIds) {
            const existsDep = await ctx.pool.query(
              `SELECT 1 FROM public.whatsbot_agent_tasks WHERE id = $1 AND project_id = $2`,
              [depId, ctx.projectId],
            );
            if (!existsDep.rowCount) {
              return { ok: false, code: 'DEP_NOT_FOUND', error: `Dependência ${depId} não encontrada.` };
            }
            if (wouldCreateTaskDependencyCycle(existingDepsQ.rows, newTaskId, depId)) {
              return { ok: false, code: 'DEP_CYCLE', error: `Dependência ${depId} criaria um ciclo.` };
            }
          }
        }

        const hasOpenDeps = depIds.length > 0;
        const initialStatus = hasOpenDeps ? 'todo' : 'queued';

        const inserted = await ctx.pool.query(
          `INSERT INTO public.whatsbot_agent_tasks
             (id, project_id, title, description, status, priority, agent_id, created_by_agent_id,
              parent_task_id, mission_id, delegation_depth, goal, acceptance_criteria, reviewer_agent_id, wake_requested_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $8, $14)
           RETURNING id, title, status, agent_id, delegation_depth`,
          [
            newTaskId,
            ctx.projectId,
            title,
            description,
            initialStatus,
            priority,
            assigneeAgentId,
            freshAgent.id,
            ctx.taskId,
            missionId,
            ctx.currentDepth + 1,
            parentGoal,
            acceptanceCriteria || 'Entrega verificável com evidências e riscos.',
            hasOpenDeps ? null : new Date().toISOString(),
          ],
        );

        for (const depId of depIds) {
          await ctx.pool.query(
            `INSERT INTO public.whatsbot_agent_task_dependencies (id, project_id, task_id, depends_on_task_id)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (task_id, depends_on_task_id) DO NOTHING`,
            [`dep-${crypto.randomUUID()}`, ctx.projectId, newTaskId, depId],
          );
        }

        ctx.delegatedTaskIds.push(newTaskId);
        if (!hasOpenDeps) ctx.wokenTaskIds.push(newTaskId);

        await addComment(
          ctx,
          ctx.taskId,
          'decision',
          `Subtarefa delegada para ${assigneeAgentId}: "${title}" (id=${newTaskId}, prioridade=${priority}${depIds.length ? `, depende de ${depIds.join(', ')}` : ''}).`,
          { childTaskId: newTaskId, assigneeAgentId, priority, depIds },
        );
        await logActivity(
          ctx,
          'task_delegated',
          `${freshAgent.name} delegou "${title}" para ${assigneeAgentId}.`,
          newTaskId,
          { parentTaskId: ctx.taskId, assigneeAgentId, missionId, depth: ctx.currentDepth + 1 },
        );

        return { ok: true, data: { task: inserted.rows[0], queuedForExecution: !hasOpenDeps } };
      }

      case 'list_child_deliverables': {
        const q = await ctx.pool.query(
          `SELECT t.id, t.title, t.description, t.status, t.priority, t.progress_pct,
                  t.agent_id, a.name AS agent_name, a.title AS agent_title, a.role AS agent_role,
                  t.blocked_reason, t.escalation_level, t.rework_count, t.review_note,
                  t.acceptance_criteria, t.result, t.updated_at,
                  (SELECT json_agg(json_build_object(
                     'id', d.id, 'version', d.version, 'title', d.title, 'artifact_type', d.artifact_type,
                     'content', d.content, 'evidence', d.evidence, 'status', d.status, 'created_at', d.created_at
                   ) ORDER BY d.version DESC)
                   FROM public.whatsbot_agent_deliverables d
                   WHERE d.task_id = t.id AND d.project_id = $1) AS deliverables
           FROM public.whatsbot_agent_tasks t
           LEFT JOIN public.whatsbot_agents a ON a.id = t.agent_id
           WHERE t.project_id = $1 AND t.parent_task_id = $2
           ORDER BY t.created_at ASC`,
          [ctx.projectId, ctx.taskId],
        );
        return { ok: true, data: { children: q.rows } };
      }

      case 'review_subtask': {
        const childTaskId = String(args['childTaskId'] || '').trim();
        const decision = String(args['decision'] || '').trim();
        const note = String(args['note'] || '').trim().slice(0, 4000);
        if (!childTaskId || !['approved', 'changes_requested', 'rejected'].includes(decision)) {
          return {
            ok: false,
            code: 'INVALID_ARGS',
            error: 'childTaskId e decision (approved|changes_requested|rejected) são obrigatórios.',
          };
        }
        const childQ = await ctx.pool.query(
          `SELECT id, title, status, parent_task_id, agent_id, reviewer_agent_id, rework_count
           FROM public.whatsbot_agent_tasks
           WHERE id = $1 AND project_id = $2`,
          [childTaskId, ctx.projectId],
        );
        if (!childQ.rowCount) return { ok: false, code: 'TASK_NOT_FOUND', error: 'Subtarefa não encontrada.' };
        const child = childQ.rows[0];
        if (child.parent_task_id !== ctx.taskId && child.reviewer_agent_id !== freshAgent.id && freshAgent.role !== 'executive') {
          return {
            ok: false,
            code: 'REVIEW_FORBIDDEN',
            error: 'Apenas o gestor responsável ou CEO pode revisar esta subtarefa.',
          };
        }
        if (decision === 'approved') {
          await ctx.pool.query(
            `UPDATE public.whatsbot_agent_tasks
             SET status = 'done', progress_pct = 100, review_note = $1, blocked_reason = '', completed_at = COALESCE(completed_at, NOW()), updated_at = NOW()
             WHERE id = $2 AND project_id = $3`,
            [note, childTaskId, ctx.projectId],
          );
          await ctx.pool.query(
            `UPDATE public.whatsbot_agent_deliverables
             SET status = 'approved'
             WHERE task_id = $1 AND project_id = $2 AND status = 'submitted'`,
            [childTaskId, ctx.projectId],
          );
          await addComment(ctx, childTaskId, 'review', `APROVADO por ${freshAgent.name}: ${note || 'Critérios atendidos.'}`, { decision });
          await logActivity(ctx, 'task_approved', `${freshAgent.name} aprovou "${child.title}".`, childTaskId, { reviewer: freshAgent.id });
          // Wake any sibling/other tasks waiting on this dependency
          await ctx.pool.query(
            `UPDATE public.whatsbot_agent_tasks t
             SET status = 'queued', wake_requested_at = NOW(), updated_at = NOW()
             WHERE t.project_id = $1 AND t.status = 'todo'
               AND EXISTS (SELECT 1 FROM public.whatsbot_agent_task_dependencies d WHERE d.task_id = t.id AND d.depends_on_task_id = $2)
               AND NOT EXISTS (
                 SELECT 1 FROM public.whatsbot_agent_task_dependencies d2
                 JOIN public.whatsbot_agent_tasks prereq ON prereq.id = d2.depends_on_task_id
                 WHERE d2.task_id = t.id AND prereq.status <> 'done'
               )`,
            [ctx.projectId, childTaskId],
          );
        } else if (decision === 'changes_requested') {
          const nextRework = Number(child.rework_count || 0) + 1;
          await ctx.pool.query(
            `UPDATE public.whatsbot_agent_tasks
             SET status = 'queued', rework_count = $1, review_note = $2, blocked_reason = '', progress_pct = 50,
                 wake_requested_at = NOW(), updated_at = NOW()
             WHERE id = $3 AND project_id = $4`,
            [nextRework, note || 'Ajustes solicitados pelo gestor.', childTaskId, ctx.projectId],
          );
          await ctx.pool.query(
            `UPDATE public.whatsbot_agent_deliverables
             SET status = 'changes_requested'
             WHERE task_id = $1 AND project_id = $2 AND status = 'submitted'`,
            [childTaskId, ctx.projectId],
          );
          ctx.wokenTaskIds.push(childTaskId);
          await addComment(
            ctx,
            childTaskId,
            'review',
            `CORREÇÃO SOLICITADA (ciclo #${nextRework}) por ${freshAgent.name}: ${note || 'Revisar entrega.'}`,
            { decision, reworkCount: nextRework },
          );
          await logActivity(
            ctx,
            'task_rework_requested',
            `${freshAgent.name} solicitou correção em "${child.title}" (ciclo #${nextRework}).`,
            childTaskId,
            { reviewer: freshAgent.id, reworkCount: nextRework },
          );
        } else {
          await ctx.pool.query(
            `UPDATE public.whatsbot_agent_tasks
             SET status = 'blocked', review_note = $1, blocked_reason = $1, updated_at = NOW()
             WHERE id = $2 AND project_id = $3`,
            [note || 'Entrega rejeitada pelo gestor.', childTaskId, ctx.projectId],
          );
          await addComment(ctx, childTaskId, 'review', `REJEITADO por ${freshAgent.name}: ${note}`, { decision });
          await logActivity(ctx, 'task_rejected', `${freshAgent.name} rejeitou "${child.title}".`, childTaskId, { reviewer: freshAgent.id });
        }
        return { ok: true, data: { childTaskId, decision, note } };
      }

      case 'submit_deliverable': {
        const title = String(args['title'] || '').trim().slice(0, 220);
        const content = String(args['content'] || '').trim();
        const evidence = String(args['evidence'] || '').trim();
        const allowedArtifact = ['report', 'plan', 'spec', 'code_patch', 'checklist', 'analysis', 'consolidation', 'other'];
        const rawArtifact = String(args['artifactType'] || 'report').trim();
        const artifactType = allowedArtifact.includes(rawArtifact) ? rawArtifact : 'report';
        if (!title || !content) {
          return { ok: false, code: 'INVALID_ARGS', error: 'title e content são obrigatórios.' };
        }
        const verQ = await ctx.pool.query(
          `SELECT COALESCE(MAX(version), 0)::int AS max_ver FROM public.whatsbot_agent_deliverables WHERE project_id = $1 AND task_id = $2`,
          [ctx.projectId, ctx.taskId],
        );
        const nextVer = Number(verQ.rows[0]?.max_ver || 0) + 1;
        // Mark previous submitted deliverables as superseded
        await ctx.pool.query(
          `UPDATE public.whatsbot_agent_deliverables SET status = 'superseded' WHERE project_id = $1 AND task_id = $2 AND status = 'submitted'`,
          [ctx.projectId, ctx.taskId],
        );
        const delivId = `deliv-${crypto.randomUUID()}`;
        const q = await ctx.pool.query(
          `INSERT INTO public.whatsbot_agent_deliverables
             (id, project_id, task_id, agent_id, run_id, version, title, artifact_type, content, evidence, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'submitted')
           RETURNING id, version, title, artifact_type, status`,
          [delivId, ctx.projectId, ctx.taskId, freshAgent.id, ctx.runId, nextVer, title, artifactType, content, evidence],
        );
        await ctx.pool.query(
          `UPDATE public.whatsbot_agent_tasks SET result = $1, progress_pct = GREATEST(progress_pct, 85), updated_at = NOW() WHERE id = $2 AND project_id = $3`,
          [content, ctx.taskId, ctx.projectId],
        );
        ctx.deliverableIds.push(delivId);
        await addComment(
          ctx,
          ctx.taskId,
          artifactType === 'consolidation' ? 'consolidation' : 'progress',
          `Entregável v${nextVer} submetido (${artifactType}): "${title}".`,
          { deliverableId: delivId, version: nextVer, artifactType },
        );
        await logActivity(ctx, 'deliverable_submitted', `${freshAgent.name} submeteu entregável v${nextVer}: "${title}".`, ctx.taskId, { deliverableId: delivId, artifactType });
        return { ok: true, data: { deliverable: q.rows[0] } };
      }

      case 'report_blocker_or_escalate': {
        const reason = String(args['reason'] || '').trim();
        const recommendedAction = String(args['recommendedAction'] || '').trim();
        const needsFounderDecision = Boolean(args['needsFounderDecision']);
        if (!reason) return { ok: false, code: 'INVALID_ARGS', error: 'reason é obrigatório.' };

        const allAgentsQ = await ctx.pool.query<{
          id: string;
          name: string;
          title: string;
          role: AgentRole;
          reports_to: string | null;
          status: 'active' | 'paused' | 'archived';
        }>(
          `SELECT id, name, title, role, reports_to, status FROM public.whatsbot_agents WHERE project_id = $1`,
          [ctx.projectId],
        );
        const chain = resolveEscalationChain(allAgentsQ.rows, freshAgent.id);
        const targetManager = chain.find((m) => m.status === 'active') || null;
        const escalationLevel =
          needsFounderDecision || !targetManager
            ? 'founder'
            : targetManager.role === 'executive'
              ? 'executive'
              : 'manager';

        await ctx.pool.query(
          `UPDATE public.whatsbot_agent_tasks
           SET status = 'blocked',
               blocked_reason = $1,
               escalated_to_agent_id = $2,
               escalation_level = $3,
               updated_at = NOW()
           WHERE id = $4 AND project_id = $5`,
          [reason.slice(0, 2000), targetManager?.id || null, escalationLevel, ctx.taskId, ctx.projectId],
        );
        ctx.blockedCalled = true;

        const fullBody = recommendedAction ? `${reason}\n\nRecomendação: ${recommendedAction}` : reason;
        await addComment(ctx, ctx.taskId, 'escalation', `BLOQUEIO ESCALADO (${escalationLevel}): ${fullBody}`, {
          escalatedTo: targetManager?.id || 'founder',
          escalationLevel,
        });
        await logActivity(
          ctx,
          'task_escalated',
          `${freshAgent.name} escalou bloqueio (${escalationLevel}): ${reason.slice(0, 200)}`,
          ctx.taskId,
          { escalatedTo: targetManager?.id || 'founder', escalationLevel },
        );

        // If task has a parent task, notify parent task and request wake for manager review
        const taskQ = await ctx.pool.query(
          `SELECT title, parent_task_id FROM public.whatsbot_agent_tasks WHERE id = $1`,
          [ctx.taskId],
        );
        const parentTaskId = taskQ.rows[0]?.parent_task_id;
        if (parentTaskId && escalationLevel !== 'founder') {
          await addComment(
            ctx,
            parentTaskId,
            'blocker',
            `Subtarefa "${taskQ.rows[0].title}" bloqueada e escalada por ${freshAgent.name}: ${reason}`,
            { childTaskId: ctx.taskId, escalationLevel },
          );
          await ctx.pool.query(
            `UPDATE public.whatsbot_agent_tasks SET wake_requested_at = NOW(), updated_at = NOW() WHERE id = $1 AND status NOT IN ('done', 'cancelled')`,
            [parentTaskId],
          );
          ctx.wokenTaskIds.push(parentTaskId);
        }

        let approvalId: string | null = null;
        if (escalationLevel === 'founder') {
          approvalId = `approval-${crypto.randomUUID()}`;
          await ctx.pool.query(
            `INSERT INTO public.whatsbot_agent_approvals
               (id, project_id, type, title, summary, payload, requester_agent_id, task_id)
             VALUES ($1, $2, 'action', $3, $4, $5::jsonb, $6, $7)`,
            [
              approvalId,
              ctx.projectId,
              `Escalada: ${taskQ.rows[0]?.title || ctx.taskId}`,
              fullBody,
              JSON.stringify({ kind: 'escalation', taskId: ctx.taskId, escalationLevel }),
              freshAgent.id,
              ctx.taskId,
            ],
          );
          ctx.approvalRequestedIds.push(approvalId);
        }

        return {
          ok: true,
          data: {
            taskId: ctx.taskId,
            status: 'blocked',
            escalationLevel,
            escalatedTo: targetManager ? { id: targetManager.id, name: targetManager.name, title: targetManager.title } : 'founder',
            approvalId,
          },
        };
      }

      case 'request_founder_approval': {
        const type = ['strategy', 'hire_agent', 'budget_override', 'action'].includes(String(args['type']))
          ? String(args['type'])
          : 'action';
        const title = String(args['title'] || '').trim().slice(0, 220);
        const summary = String(args['summary'] || '').trim();
        if (!title || !summary) return { ok: false, code: 'INVALID_ARGS', error: 'title e summary são obrigatórios.' };

        const workstreams = Array.isArray(args['workstreams']) ? args['workstreams'] : undefined;
        // Validate any proposed workstreams strictly against direct reports
        if (workstreams && workstreams.length > 0) {
          const allAgentsQ = await ctx.pool.query<{
            id: string;
            role: AgentRole;
            reports_to: string | null;
            status: 'active' | 'paused' | 'archived';
          }>(
            `SELECT id, role, reports_to, status FROM public.whatsbot_agents WHERE project_id = $1`,
            [ctx.projectId],
          );
          for (const ws of workstreams as any[]) {
            const v = validateDelegationRequest({
              allAgents: allAgentsQ.rows,
              delegatorId: freshAgent.id,
              targetAgentId: String(ws.agentId || ''),
              currentDepth: ctx.currentDepth,
            });
            if (!v.allowed) {
              return { ok: false, code: v.code, error: `Frente "${ws.title}" inválida: ${v.reason}` };
            }
          }
        }

        const approvalId = `approval-${crypto.randomUUID()}`;
        await ctx.pool.query(
          `INSERT INTO public.whatsbot_agent_approvals
             (id, project_id, type, title, summary, payload, requester_agent_id, task_id)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)`,
          [
            approvalId,
            ctx.projectId,
            type,
            title,
            summary,
            JSON.stringify(workstreams ? { workstreams } : {}),
            freshAgent.id,
            ctx.taskId,
          ],
        );
        await ctx.pool.query(
          `UPDATE public.whatsbot_agent_tasks SET status = 'awaiting_approval', updated_at = NOW() WHERE id = $1 AND project_id = $2`,
          [ctx.taskId, ctx.projectId],
        );
        ctx.approvalRequestedIds.push(approvalId);
        await logActivity(ctx, 'approval_requested', `${freshAgent.name} solicitou aprovação do fundador: ${title}`, ctx.taskId, { approvalId, type });
        return { ok: true, data: { approvalId, type, status: 'pending' } };
      }

      case 'complete_task': {
        const summary = String(args['summary'] || '').trim();
        if (!summary) return { ok: false, code: 'INVALID_ARGS', error: 'summary é obrigatório.' };

        // Guard: managers with open non-completed children cannot bypass review
        if (['executive', 'manager'].includes(freshAgent.role)) {
          const openChildrenQ = await ctx.pool.query(
            `SELECT count(*)::int AS cnt FROM public.whatsbot_agent_tasks
             WHERE project_id = $1 AND parent_task_id = $2 AND status NOT IN ('done', 'cancelled')`,
            [ctx.projectId, ctx.taskId],
          );
          if (openChildrenQ.rows[0].cnt > 0) {
            return {
              ok: false,
              code: 'CHILDREN_NOT_DONE',
              error: `Ainda há ${openChildrenQ.rows[0].cnt} subtarefa(s) não aprovadas/concluídas. Revise e aprove via review_subtask antes de finalizar.`,
            };
          }
        }

        await ctx.pool.query(
          `UPDATE public.whatsbot_agent_tasks
           SET status = 'review', result = COALESCE(NULLIF(result, ''), $1), progress_pct = 100,
               completed_at = NOW(), blocked_reason = '', wake_requested_at = NULL, updated_at = NOW()
           WHERE id = $2 AND project_id = $3`,
          [summary, ctx.taskId, ctx.projectId],
        );
        ctx.completedCalled = true;
        await addComment(ctx, ctx.taskId, 'decision', `Entrega concluída e enviada para revisão: ${summary}`);
        await logActivity(ctx, 'task_ready_for_review', `${freshAgent.name} concluiu e enviou para revisão.`, ctx.taskId);
        return { ok: true, data: { taskId: ctx.taskId, status: 'review' } };
      }

      default:
        return { ok: false, code: 'UNKNOWN_TOOL', error: `Ferramenta desconhecida: ${toolName}` };
    }
  } catch (err) {
    return {
      ok: false,
      code: 'TOOL_EXECUTION_ERROR',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
