import crypto from 'crypto';
import type { Pool } from 'pg';
import { GoogleGenAI } from '@google/genai';
import {
  buildAgentExecutionBrief,
  buildAgentSystemInstruction,
  computeRetryBackoffMs,
  estimateRunCostUsd,
  getAuthorizedToolsForRole,
  type AgentContextInput,
  type AgentDocType,
  type AgentNode,
} from './agent-core.ts';
import {
  buildToolDeclarationsForRole,
  executeAgentTool,
  type AgentToolContext,
  type ToolFunctionDeclaration,
} from './agent-tools.ts';
import { ensureDefaultDocsForAgent } from './agent-seed.ts';

export type RunTriggerType =
  | 'manual'
  | 'assignment'
  | 'heartbeat'
  | 'dependency_resolved'
  | 'child_update'
  | 'approval'
  | 'retry'
  | 'escalation';

export interface AgentToolLogEntry {
  step: number;
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  code?: string;
  error?: string;
  durationMs: number;
}

export interface AgentModelRunRequest {
  model: string;
  systemInstruction: string;
  userPrompt: string;
  tools: ToolFunctionDeclaration[];
  callTool: (name: string, args: Record<string, unknown>) => Promise<{ ok: boolean; data?: any; error?: string; code?: string }>;
  maxTurns: number;
  timeoutMs: number;
}

export interface AgentModelRunResponse {
  text: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  toolLog: AgentToolLogEntry[];
}

export type AgentModelRunner = (req: AgentModelRunRequest) => Promise<AgentModelRunResponse>;

const HEARTBEAT_LOCK_NS = 842103;
const HEARTBEAT_LOCK_ID = 1;
const DEFAULT_RUN_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_TOOL_TURNS = 10;

const inFlightTaskLocks = new Set<string>();

/** True when the provider returned function calls that still require execution. */
export function hasPendingFunctionCalls(interaction: unknown): boolean {
  if (!interaction || typeof interaction !== 'object') return false;
  const steps = (interaction as { steps?: unknown }).steps;
  return Array.isArray(steps) && steps.some(
    (step) => !!step && typeof step === 'object' && (step as { type?: unknown }).type === 'function_call',
  );
}

/**
 * Default Gemini tool-calling runner using `@google/genai` Interactions API (`ai.interactions.create`).
 */
export function createGeminiAgentRunner(apiKey: string | undefined): AgentModelRunner {
  const ai = apiKey ? new GoogleGenAI({ apiKey }) : null;

  return async (req: AgentModelRunRequest): Promise<AgentModelRunResponse> => {
    if (!ai || !apiKey) {
      throw new Error('GEMINI_API_KEY não configurada.');
    }
    const toolLog: AgentToolLogEntry[] = [];
    let inputTokens = 0;
    let outputTokens = 0;
    let totalTokens = 0;
    let finalText = '';

    const deadline = Date.now() + req.timeoutMs;
    const rawModel = (req.model || 'gemini-helium').trim();
    const modelName = /^gemini-(1\.5|2\.0|2\.5)-/.test(rawModel) ? 'gemini-helium' : rawModel;

    const addUsage = (usage: any) => {
      if (!usage) return;
      inputTokens += Number(usage.total_input_tokens ?? usage.input_tokens ?? usage.prompt_tokens ?? usage.promptTokenCount ?? 0);
      outputTokens += Number(usage.total_output_tokens ?? usage.output_tokens ?? usage.candidates_tokens ?? usage.candidatesTokenCount ?? 0);
      totalTokens += Number(usage.total_tokens ?? usage.totalTokenCount ?? 0);
    };

    const extractText = (res: any): string => {
      if (res?.output_text && String(res.output_text).trim()) return String(res.output_text).trim();
      const steps: any[] = Array.isArray(res?.steps) ? res.steps : Array.isArray(res?.outputs) ? res.outputs : [];
      const texts = steps
        .filter((s) => s && (s.type === 'text' || s.type === 'message') && (s.text || s.content))
        .map((s) => String(s.text || (Array.isArray(s.content) ? s.content.map((c: any) => c.text || '').join('') : s.content) || ''))
        .filter(Boolean);
      return texts.join('\n').trim();
    };

    let interaction: any = await ai.interactions.create({
      model: modelName,
      system_instruction: req.systemInstruction,
      input: req.userPrompt,
      tools: req.tools as any,
      store: true,
    });
    addUsage(interaction.usage);
    const t0Text = extractText(interaction);
    if (t0Text) finalText = t0Text;

    for (let turn = 1; turn <= req.maxTurns; turn++) {
      if (Date.now() > deadline) {
        throw new Error(`Tempo limite de execução (${Math.round(req.timeoutMs / 1000)}s) atingido.`);
      }
      const steps: any[] = Array.isArray(interaction.steps) ? interaction.steps : [];
      const calls = steps.filter((s) => s && s.type === 'function_call');
      if (calls.length === 0) break;

      const resultSteps: any[] = [];
      for (const call of calls) {
        const t0 = Date.now();
        const callArgs =
          call.arguments && typeof call.arguments === 'object' ? (call.arguments as Record<string, unknown>) : {};
        const toolRes = await req.callTool(String(call.name || ''), callArgs);
        toolLog.push({
          step: turn,
          name: String(call.name || ''),
          args: callArgs,
          ok: toolRes.ok,
          code: toolRes.code,
          error: toolRes.error,
          durationMs: Date.now() - t0,
        });
        resultSteps.push({
          type: 'function_result',
          call_id: call.id,
          name: call.name,
          result: JSON.stringify(toolRes),
        });
      }

      interaction = await ai.interactions.create({
        model: modelName,
        previous_interaction_id: interaction.id,
        input: resultSteps,
        tools: req.tools as any,
        store: true,
      });
      addUsage(interaction.usage);
      const nextText = extractText(interaction);
      if (nextText) finalText = nextText;
    }

    // Never report success while the model still has unexecuted tool calls.
    // This happens when maxTurns is exhausted on a response containing function_call steps.
    if (hasPendingFunctionCalls(interaction)) {
      throw new Error(`Limite de ${req.maxTurns} turnos de ferramentas atingido com chamadas ainda pendentes.`);
    }

    if (totalTokens === 0 && (inputTokens > 0 || outputTokens > 0)) {
      totalTokens = inputTokens + outputTokens;
    }

    return {
      text: finalText,
      inputTokens,
      outputTokens,
      totalTokens,
      toolLog,
    };
  };
}

export async function buildExecutionContext(
  pool: Pool,
  projectId: string,
  agent: AgentNode,
  taskRow: any,
): Promise<AgentContextInput> {
  await ensureDefaultDocsForAgent(pool, agent.id, projectId);

  const [docsQ, allAgentsQ, skillIndexQ, memoryQ, commentsQ, depsQ, childrenQ] = await Promise.all([
    pool.query<{ doc_type: AgentDocType; content: string }>(
      `SELECT doc_type, content FROM public.whatsbot_agent_documents WHERE project_id = $1 AND agent_id = $2`,
      [projectId, agent.id],
    ),
    pool.query<AgentNode>(
      `SELECT id, name, title, role, department, reports_to, status, model, instructions, soul, capabilities
       FROM public.whatsbot_agents WHERE project_id = $1`,
      [projectId],
    ),
    pool.query<{ slug: string; name: string; description: string; category: string }>(
      `SELECT s.slug, s.name, s.description, s.category
       FROM public.whatsbot_agent_skills s
       LEFT JOIN public.whatsbot_agent_skill_bindings b
         ON b.skill_id = s.id AND b.agent_id = $2 AND b.project_id = $1
       WHERE s.project_id = $1 AND s.active = TRUE
         AND (b.id IS NOT NULL OR $3 = 'executive')
       ORDER BY (b.id IS NOT NULL) DESC, s.category, s.name
       LIMIT 16`,
      [projectId, agent.id, agent.role],
    ),
    pool.query<{ memory_type: string; title: string; content: string; importance: number }>(
      `SELECT memory_type, title, content, importance
       FROM public.whatsbot_agent_memory
       WHERE project_id = $1 AND agent_id = $2
       ORDER BY importance DESC, updated_at DESC
       LIMIT 8`,
      [projectId, agent.id],
    ),
    pool.query<{ author_label: string; comment_type: string; body: string; created_at: string }>(
      `SELECT author_label, comment_type, body, created_at
       FROM public.whatsbot_agent_task_comments
       WHERE project_id = $1 AND task_id = $2
       ORDER BY created_at DESC LIMIT 12`,
      [projectId, taskRow.id],
    ),
    pool.query<{ id: string; title: string; status: string; result: string }>(
      `SELECT t.id, t.title, t.status, LEFT(t.result, 400) AS result
       FROM public.whatsbot_agent_task_dependencies d
       JOIN public.whatsbot_agent_tasks t ON t.id = d.depends_on_task_id
       WHERE d.project_id = $1 AND d.task_id = $2`,
      [projectId, taskRow.id],
    ),
    pool.query(
      `SELECT t.id, t.title, t.status, t.agent_id, a.name AS agent_name, a.title AS agent_title,
              t.blocked_reason, LEFT(t.result, 800) AS result,
              (SELECT LEFT(d.content, 800) FROM public.whatsbot_agent_deliverables d
               WHERE d.task_id = t.id AND d.project_id = $1 ORDER BY d.version DESC LIMIT 1) AS latest_deliverable
       FROM public.whatsbot_agent_tasks t
       LEFT JOIN public.whatsbot_agents a ON a.id = t.agent_id
       WHERE t.project_id = $1 AND t.parent_task_id = $2
       ORDER BY t.created_at ASC`,
      [projectId, taskRow.id],
    ),
  ]);

  const documents: Partial<Record<AgentDocType, string>> = {};
  for (const row of docsQ.rows) {
    documents[row.doc_type] = row.content;
  }

  const byId = new Map(allAgentsQ.rows.map((a) => [a.id, a]));
  const managerNode = agent.reports_to ? byId.get(agent.reports_to) || null : null;
  const directReports = allAgentsQ.rows
    .filter((a) => a.reports_to === agent.id)
    .map((a) => ({
      id: a.id,
      name: a.name,
      title: a.title,
      department: a.department,
      status: a.status,
    }));

  let parentTask = null;
  if (taskRow.parent_task_id) {
    const pq = await pool.query(
      `SELECT id, title, goal, status FROM public.whatsbot_agent_tasks WHERE id = $1 AND project_id = $2`,
      [taskRow.parent_task_id, projectId],
    );
    parentTask = pq.rows[0] || null;
  }

  let missionSummary = null;
  if (taskRow.mission_id && taskRow.mission_id !== taskRow.id) {
    const mq = await pool.query(
      `SELECT id, title, goal FROM public.whatsbot_agent_tasks WHERE id = $1 AND project_id = $2`,
      [taskRow.mission_id, projectId],
    );
    missionSummary = mq.rows[0] || null;
  }

  const orgSummary =
    agent.role === 'executive'
      ? allAgentsQ.rows
          .filter((a) => a.role === 'manager')
          .map((d) => {
            const specs = allAgentsQ.rows.filter((s) => s.reports_to === d.id).map((s) => `${s.name}(${s.id})`).join(', ');
            return `- ${d.name} (${d.title}, ${d.id}): [${specs}]`;
          })
          .join('\n')
      : undefined;

  return {
    agent,
    documents,
    manager: managerNode
      ? { id: managerNode.id, name: managerNode.name, title: managerNode.title, role: managerNode.role }
      : null,
    directReports,
    skillIndex: skillIndexQ.rows,
    relevantMemories: memoryQ.rows,
    authorizedToolNames: getAuthorizedToolsForRole(agent.role).map((t) => t.name),
    task: {
      id: taskRow.id,
      title: taskRow.title,
      description: taskRow.description || '',
      goal: taskRow.goal || taskRow.title,
      status: taskRow.status,
      priority: taskRow.priority || 'medium',
      acceptance_criteria: taskRow.acceptance_criteria || '',
      delegation_depth: Number(taskRow.delegation_depth || 0),
      parent_task_id: taskRow.parent_task_id || null,
      mission_id: taskRow.mission_id || taskRow.id,
      review_note: taskRow.review_note || '',
      blocked_reason: taskRow.blocked_reason || '',
      rework_count: Number(taskRow.rework_count || 0),
    },
    parentTask,
    missionSummary,
    dependencies: depsQ.rows,
    childTasks: childrenQ.rows,
    recentComments: commentsQ.rows.reverse(),
    orgSummary,
  };
}

export interface ExecuteAgentTaskOptions {
  pool: Pool;
  taskId: string;
  projectId?: string;
  triggerType?: RunTriggerType;
  modelRunner?: AgentModelRunner;
  timeoutMs?: number;
  maxTurns?: number;
  cascade?: boolean;
  maxCascadeDepth?: number;
}

export interface ExecuteAgentTaskOutcome {
  status: string;
  runId?: string;
  output?: string;
  error?: string;
  delegatedTaskIds?: string[];
  wokenTaskIds?: string[];
  deliverableIds?: string[];
  approvalRequestedIds?: string[];
  toolCallsCount?: number;
}

export async function executeAgentTask(opts: ExecuteAgentTaskOptions): Promise<ExecuteAgentTaskOutcome> {
  const projectId = opts.projectId || 'whatsbot';
  const triggerType = opts.triggerType || 'manual';
  const timeoutMs = opts.timeoutMs ?? DEFAULT_RUN_TIMEOUT_MS;
  const maxTurns = opts.maxTurns ?? DEFAULT_MAX_TOOL_TURNS;
  const runner = opts.modelRunner || createGeminiAgentRunner(process.env.GEMINI_API_KEY);

  if (inFlightTaskLocks.has(opts.taskId)) {
    return { status: 'already_running' };
  }
  inFlightTaskLocks.add(opts.taskId);

  const startedAt = Date.now();
  let runId = '';
  let claimedTask: any = null;

  try {
    // Check unresolved dependencies BEFORE claiming
    const openDepsQ = await opts.pool.query(
      `SELECT count(*)::int AS cnt
       FROM public.whatsbot_agent_task_dependencies d
       JOIN public.whatsbot_agent_tasks prereq ON prereq.id = d.depends_on_task_id
       WHERE d.project_id = $1 AND d.task_id = $2 AND prereq.status <> 'done'`,
      [projectId, opts.taskId],
    );
    if (openDepsQ.rows[0].cnt > 0) {
      return { status: 'waiting_dependencies' };
    }

    // Atomic claim preventing duplicate runs across workers
    const claimQ = await opts.pool.query(
      `UPDATE public.whatsbot_agent_tasks
       SET status = 'in_progress',
           started_at = COALESCE(started_at, NOW()),
           attempt_count = attempt_count + 1,
           wake_requested_at = NULL,
           next_retry_at = NULL,
           updated_at = NOW()
       WHERE id = $1 AND project_id = $2
         AND (
           status IN ('todo', 'queued')
           OR (status = 'in_progress' AND wake_requested_at IS NOT NULL)
         )
         AND NOT EXISTS (
           SELECT 1 FROM public.whatsbot_agent_runs r
           WHERE r.task_id = $1 AND r.status = 'running'
         )
       RETURNING *`,
      [opts.taskId, projectId],
    );
    if (!claimQ.rowCount) {
      return { status: 'not_claimed' };
    }
    claimedTask = claimQ.rows[0];

    // Check agent exists & is active
    const agentQ = await opts.pool.query<AgentNode>(
      `SELECT id, name, title, role, department, reports_to, status, model, instructions, soul, capabilities
       FROM public.whatsbot_agents
       WHERE id = $1 AND project_id = $2`,
      [claimedTask.agent_id, projectId],
    );
    if (!agentQ.rowCount || agentQ.rows[0].status !== 'active') {
      const reason = !agentQ.rowCount
        ? 'Agente responsável não encontrado.'
        : `Agente responsável (${agentQ.rows[0].name}) está com status "${agentQ.rows[0].status}".`;
      await opts.pool.query(
        `UPDATE public.whatsbot_agent_tasks SET status = 'blocked', blocked_reason = $1, updated_at = NOW() WHERE id = $2`,
        [reason, opts.taskId],
      );
      return { status: 'blocked', error: reason };
    }
    const agent = agentQ.rows[0];

    // Monthly budget check (only enforced if monthly_budget_usd > 0)
    const budgetQ = await opts.pool.query(
      `SELECT a.monthly_budget_usd::numeric AS budget,
              COALESCE(SUM(r.estimated_cost_usd::numeric), 0) AS spent
       FROM public.whatsbot_agents a
       LEFT JOIN public.whatsbot_agent_runs r
         ON r.agent_id = a.id AND r.project_id = $2 AND r.started_at >= date_trunc('month', NOW())
       WHERE a.id = $1 AND a.project_id = $2
       GROUP BY a.monthly_budget_usd`,
      [agent.id, projectId],
    );
    const budget = Number(budgetQ.rows[0]?.budget || 0);
    const spent = Number(budgetQ.rows[0]?.spent || 0);
    if (budget > 0 && spent >= budget) {
      const msg = `Orçamento mensal de ${agent.name} atingido ($${spent.toFixed(4)} / $${budget.toFixed(2)}).`;
      await opts.pool.query(
        `UPDATE public.whatsbot_agent_tasks SET status = 'blocked', blocked_reason = $1, escalation_level = 'founder', updated_at = NOW() WHERE id = $2`,
        [msg, opts.taskId],
      );
      return { status: 'budget_exceeded', error: msg };
    }

    runId = `run-${crypto.randomUUID()}`;
    const timeoutAt = new Date(Date.now() + timeoutMs).toISOString();
    await opts.pool.query(
      `INSERT INTO public.whatsbot_agent_runs
         (id, project_id, task_id, agent_id, status, model, trigger_type, attempt_number, timeout_at)
       VALUES ($1, $2, $3, $4, 'running', $5, $6, $7, $8)`,
      [runId, projectId, opts.taskId, agent.id, agent.model, triggerType, Number(claimedTask.attempt_count || 1), timeoutAt],
    );
    await opts.pool.query(
      `INSERT INTO public.whatsbot_agent_activity (project_id, agent_id, task_id, run_id, event_type, message, metadata)
       VALUES ($1, $2, $3, $4, 'run_started', $5, $6::jsonb)`,
      [
        projectId,
        agent.id,
        opts.taskId,
        runId,
        `${agent.name} (${agent.title}) iniciou "${claimedTask.title}" [${triggerType}]`,
        JSON.stringify({ triggerType, attempt: claimedTask.attempt_count }),
      ],
    );

    const contextInput = await buildExecutionContext(opts.pool, projectId, agent, claimedTask);
    const systemInstruction = buildAgentSystemInstruction(contextInput);
    const userPrompt = buildAgentExecutionBrief(contextInput);
    const tools = buildToolDeclarationsForRole(agent.role);

    const toolCtx: AgentToolContext = {
      pool: opts.pool,
      projectId,
      agent,
      taskId: opts.taskId,
      runId,
      missionId: claimedTask.mission_id || claimedTask.id,
      currentDepth: Number(claimedTask.delegation_depth || 0),
      delegatedTaskIds: [],
      wokenTaskIds: [],
      loadedSkillSlugs: [],
      deliverableIds: [],
      completedCalled: false,
      blockedCalled: false,
      approvalRequestedIds: [],
    };

    const result = await runner({
      model: agent.model,
      systemInstruction,
      userPrompt,
      tools,
      callTool: (name, args) => executeAgentTool(toolCtx, name, args),
      maxTurns,
      timeoutMs,
    });

    const durationMs = Math.max(0, Date.now() - startedAt);
    const estCost = estimateRunCostUsd(agent.model, result.inputTokens, result.outputTokens);

    await opts.pool.query(
      `UPDATE public.whatsbot_agent_runs
       SET status = 'succeeded', output = $1, input_tokens = $2, output_tokens = $3, total_tokens = $4,
           tool_calls_count = $5, tool_log = $6::jsonb, estimated_cost_usd = $7, duration_ms = $8, finished_at = NOW()
       WHERE id = $9`,
      [
        result.text || '',
        result.inputTokens,
        result.outputTokens,
        result.totalTokens,
        result.toolLog.length,
        JSON.stringify(result.toolLog),
        estCost,
        durationMs,
        runId,
      ],
    );
    await opts.pool.query(`UPDATE public.whatsbot_agents SET last_heartbeat_at = NOW() WHERE id = $1`, [agent.id]);

    // Check task's post-tool state carefully (do NOT fabricate completion if manager delegated!)
    const postTaskQ = await opts.pool.query(`SELECT status FROM public.whatsbot_agent_tasks WHERE id = $1`, [opts.taskId]);
    const postStatus = postTaskQ.rows[0]?.status || 'in_progress';

    if ((toolCtx.delegatedTaskIds.length > 0 || toolCtx.wokenTaskIds.length > 0) && postStatus === 'in_progress') {
      await opts.pool.query(
        `UPDATE public.whatsbot_agent_tasks SET progress_pct = GREATEST(progress_pct, 25), updated_at = NOW() WHERE id = $1`,
        [opts.taskId],
      );
    } else if (
      !toolCtx.completedCalled &&
      !toolCtx.blockedCalled &&
      toolCtx.delegatedTaskIds.length === 0 &&
      toolCtx.wokenTaskIds.length === 0 &&
      toolCtx.approvalRequestedIds.length === 0 &&
      postStatus === 'in_progress' &&
      result.text
    ) {
      // Fallback: specialist produced real text output without calling complete_task; save deliverable & move to review
      if (toolCtx.deliverableIds.length === 0) {
        const delivId = `deliv-${crypto.randomUUID()}`;
        await opts.pool.query(
          `INSERT INTO public.whatsbot_agent_deliverables
             (id, project_id, task_id, agent_id, run_id, version, title, artifact_type, content, evidence, status)
           VALUES ($1, $2, $3, $4, $5, 1, $6, 'report', $7, 'Saída registrada automaticamente ao encerrar execução.', 'submitted')`,
          [delivId, projectId, opts.taskId, agent.id, runId, `Entrega: ${claimedTask.title}`, result.text],
        );
        toolCtx.deliverableIds.push(delivId);
      }
      await opts.pool.query(
        `UPDATE public.whatsbot_agent_tasks SET status = 'review', result = COALESCE(NULLIF(result, ''), $1), progress_pct = 100, completed_at = NOW(), updated_at = NOW() WHERE id = $2`,
        [result.text, opts.taskId],
      );
    }

    await opts.pool.query(
      `INSERT INTO public.whatsbot_agent_activity (project_id, agent_id, task_id, run_id, event_type, message, metadata)
       VALUES ($1, $2, $3, $4, 'run_succeeded', $5, $6::jsonb)`,
      [
        projectId,
        agent.id,
        opts.taskId,
        runId,
        `${agent.name} finalizou turno (${result.toolLog.length} ferramenta(s), ${toolCtx.delegatedTaskIds.length} delegação(ões), ${result.totalTokens} tokens).`,
        JSON.stringify({
          delegatedCount: toolCtx.delegatedTaskIds.length,
          deliverableCount: toolCtx.deliverableIds.length,
          loadedSkills: toolCtx.loadedSkillSlugs,
          estimatedCostUsd: estCost,
        }),
      ],
    );

    // If this task belongs to a parent manager task and is now ready for review, check if ALL siblings are ready to wake the manager!
    const refreshedTaskQ = await opts.pool.query(
      `SELECT status, parent_task_id FROM public.whatsbot_agent_tasks WHERE id = $1`,
      [opts.taskId],
    );
    const parentTaskId = refreshedTaskQ.rows[0]?.parent_task_id;
    const finalStatus = refreshedTaskQ.rows[0]?.status;
    if (parentTaskId && (finalStatus === 'review' || finalStatus === 'done')) {
      const pendingQ = await opts.pool.query(
        `SELECT count(*)::int AS cnt FROM public.whatsbot_agent_tasks
         WHERE project_id = $1 AND parent_task_id = $2 AND status NOT IN ('review', 'done', 'cancelled')`,
        [projectId, parentTaskId],
      );
      if (pendingQ.rows[0].cnt === 0) {
        await opts.pool.query(
          `UPDATE public.whatsbot_agent_tasks
           SET wake_requested_at = NOW(), updated_at = NOW()
           WHERE id = $1 AND project_id = $2 AND status IN ('in_progress', 'queued', 'todo')`,
          [parentTaskId, projectId],
        );
        if (!toolCtx.wokenTaskIds.includes(parentTaskId)) {
          toolCtx.wokenTaskIds.push(parentTaskId);
        }
      }
    }

    // Release this task's local in-flight lock before recursing so completed children can wake this manager synchronously
    inFlightTaskLocks.delete(opts.taskId);

    // Autonomous multi-level cascade (e.g. CEO -> Director -> Specialists -> Director -> CEO)
    if (opts.cascade !== false && toolCtx.wokenTaskIds.length > 0) {
      const remainingDepth = opts.maxCascadeDepth ?? 12;
      if (remainingDepth > 0) {
        const uniqueWakeIds = Array.from(new Set(toolCtx.wokenTaskIds));
        // Execute delegated child tasks first, then wake parent manager for review/consolidation
        for (const wid of uniqueWakeIds) {
          if (wid === opts.taskId) continue;
          await executeAgentTask({
            pool: opts.pool,
            taskId: wid,
            projectId,
            triggerType: wid === parentTaskId ? 'child_update' : 'assignment',
            modelRunner: opts.modelRunner,
            timeoutMs,
            maxTurns,
            cascade: true,
            maxCascadeDepth: remainingDepth - 1,
          });
        }
      }
    }

    return {
      status: finalStatus === 'blocked' ? 'blocked' : 'succeeded',
      runId,
      output: result.text,
      delegatedTaskIds: toolCtx.delegatedTaskIds,
      wokenTaskIds: toolCtx.wokenTaskIds,
      deliverableIds: toolCtx.deliverableIds,
      approvalRequestedIds: toolCtx.approvalRequestedIds,
      toolCallsCount: result.toolLog.length,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Falha desconhecida na execução.';
    const durationMs = Math.max(0, Date.now() - startedAt);
    if (runId) {
      await opts.pool
        .query(
          `UPDATE public.whatsbot_agent_runs SET status = 'failed', error = $1, duration_ms = $2, finished_at = NOW() WHERE id = $3`,
          [message.slice(0, 2000), durationMs, runId],
        )
        .catch(() => undefined);
    }

    if (claimedTask) {
      const attempts = Number(claimedTask.attempt_count || 1);
      const maxAttempts = Number(claimedTask.max_attempts || 3);
      if (attempts < maxAttempts) {
        const backoffMs = computeRetryBackoffMs(attempts);
        const retryAt = new Date(Date.now() + backoffMs).toISOString();
        await opts.pool
          .query(
            `UPDATE public.whatsbot_agent_tasks
             SET status = 'queued', blocked_reason = $1, next_retry_at = $2, updated_at = NOW()
             WHERE id = $3`,
            [`Tentativa ${attempts}/${maxAttempts} falhou: ${message}`, retryAt, opts.taskId],
          )
          .catch(() => undefined);
        await opts.pool
          .query(
            `INSERT INTO public.whatsbot_agent_activity (project_id, agent_id, task_id, run_id, event_type, message, metadata)
             VALUES ($1, $2, $3, $4, 'run_retry_scheduled', $5, $6::jsonb)`,
            [
              projectId,
              claimedTask.agent_id,
              opts.taskId,
              runId || null,
              `Falha na tentativa ${attempts}/${maxAttempts}; retry agendado em ${Math.round(backoffMs / 1000)}s.`,
              JSON.stringify({ error: message, retryAt }),
            ],
          )
          .catch(() => undefined);
      } else {
        await opts.pool
          .query(
            `UPDATE public.whatsbot_agent_tasks
             SET status = 'blocked', blocked_reason = $1, escalation_level = 'manager', updated_at = NOW()
             WHERE id = $2`,
            [`Falha após ${attempts} tentativas: ${message}`, opts.taskId],
          )
          .catch(() => undefined);
      }
    }

    return { status: 'failed', runId: runId || undefined, error: message };
  } finally {
    inFlightTaskLocks.delete(opts.taskId);
  }
}

export interface HeartbeatSummary {
  acquired: boolean;
  recoveredRuns: number;
  unlockedDependencies: number;
  wokenTasks: string[];
  errors: string[];
}

export async function runAgentHeartbeatCycle(
  pool: Pool,
  options?: { projectId?: string; modelRunner?: AgentModelRunner; limit?: number; cascade?: boolean },
): Promise<HeartbeatSummary> {
  const projectId = options?.projectId || 'whatsbot';
  const limit = Math.max(1, Math.min(20, options?.limit ?? 10));
  const client = await pool.connect();
  let locked = false;

  const summary: HeartbeatSummary = {
    acquired: false,
    recoveredRuns: 0,
    unlockedDependencies: 0,
    wokenTasks: [],
    errors: [],
  };

  try {
    const lockQ = await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1, $2) AS ok', [
      HEARTBEAT_LOCK_NS,
      HEARTBEAT_LOCK_ID,
    ]);
    if (!lockQ.rows[0]?.ok) return summary;
    locked = true;
    summary.acquired = true;

    // 1. Recover stale running runs (timed out or crashed container)
    const staleQ = await client.query(
      `SELECT r.id AS run_id, r.task_id, r.agent_id, t.attempt_count, t.max_attempts
       FROM public.whatsbot_agent_runs r
       JOIN public.whatsbot_agent_tasks t ON t.id = r.task_id
       WHERE r.project_id = $1 AND r.status = 'running'
         AND ((r.timeout_at IS NOT NULL AND r.timeout_at < NOW())
           OR (r.timeout_at IS NULL AND r.started_at < NOW() - INTERVAL '5 minutes'))`,
      [projectId],
    );
    for (const stale of staleQ.rows) {
      await client.query(
        `UPDATE public.whatsbot_agent_runs
         SET status = 'failed', error = 'Execução interrompida/timeout recuperado pelo heartbeat.', finished_at = NOW()
         WHERE id = $1`,
        [stale.run_id],
      );
      const canRetry = Number(stale.attempt_count || 0) < Number(stale.max_attempts || 3);
      await client.query(
        `UPDATE public.whatsbot_agent_tasks
         SET status = $1,
             blocked_reason = $2,
             wake_requested_at = $3,
             next_retry_at = NULL,
             updated_at = NOW()
         WHERE id = $4`,
        [
          canRetry ? 'queued' : 'blocked',
          canRetry
            ? 'Recuperado de execução interrompida; reenfileirado automaticamente.'
            : 'Bloqueado após atingir limite de tentativas com timeout.',
          canRetry ? new Date().toISOString() : null,
          stale.task_id,
        ],
      );
      await client.query(
        `INSERT INTO public.whatsbot_agent_activity (project_id, agent_id, task_id, run_id, event_type, message)
         VALUES ($1, $2, $3, $4, 'run_recovered', $5)`,
        [
          projectId,
          stale.agent_id,
          stale.task_id,
          stale.run_id,
          canRetry
            ? 'Execução travada recuperada e reenfileirada pelo heartbeat.'
            : 'Execução travada encerrada e bloqueada por limite de tentativas.',
        ],
      );
      summary.recoveredRuns++;
    }

    // 2. Unlock tasks whose dependencies are now all 'done'
    const unlockQ = await client.query(
      `UPDATE public.whatsbot_agent_tasks t
       SET status = 'queued', wake_requested_at = NOW(), updated_at = NOW()
       WHERE t.project_id = $1 AND t.status = 'todo'
         AND EXISTS (SELECT 1 FROM public.whatsbot_agent_task_dependencies d WHERE d.task_id = t.id)
         AND NOT EXISTS (
           SELECT 1 FROM public.whatsbot_agent_task_dependencies d2
           JOIN public.whatsbot_agent_tasks prereq ON prereq.id = d2.depends_on_task_id
           WHERE d2.task_id = t.id AND prereq.status <> 'done'
         )
       RETURNING id`,
      [projectId],
    );
    summary.unlockedDependencies = unlockQ.rowCount || 0;

    // Recover orphaned in-progress tasks when the process died after claiming but before
    // persisting a running execution, or when a manager missed the child-completion wake.
    // Do not wake managers while any child still requires execution or approval.
    await client.query(
      `UPDATE public.whatsbot_agent_tasks t
       SET status = 'queued',
           wake_requested_at = NOW(),
           blocked_reason = 'Retomada automática: tarefa sem execução ativa e sem subtarefas pendentes.',
           updated_at = NOW()
       WHERE t.project_id = $1
         AND t.status = 'in_progress'
         AND t.started_at < NOW() - INTERVAL '5 minutes'
         AND NOT EXISTS (
           SELECT 1 FROM public.whatsbot_agent_runs r
           WHERE r.task_id = t.id AND r.project_id = $1 AND r.status = 'running'
         )
         AND NOT EXISTS (
           SELECT 1 FROM public.whatsbot_agent_tasks child
           WHERE child.project_id = $1
             AND child.parent_task_id = t.id
             AND child.status IN ('todo', 'queued', 'in_progress', 'awaiting_approval')
         )`,
      [projectId],
    );

    // 3. Select due tasks: explicit wake_requested_at, due retries, manager tasks ready for consolidation, or periodic heartbeat agents
    const dueQ = await client.query<{ task_id: string; trigger_type: RunTriggerType }>(
      `SELECT DISTINCT ON (t.id) t.id AS task_id,
              CASE
                WHEN t.next_retry_at IS NOT NULL THEN 'retry'
                WHEN t.wake_requested_at IS NOT NULL THEN 'assignment'
                ELSE 'heartbeat'
              END AS trigger_type
       FROM public.whatsbot_agent_tasks t
       JOIN public.whatsbot_agents a ON a.id = t.agent_id
       WHERE t.project_id = $1
         AND a.project_id = $1
         AND a.status = 'active'
         AND t.status IN ('queued', 'todo', 'in_progress')
         AND NOT EXISTS (
           SELECT 1 FROM public.whatsbot_agent_runs r
           WHERE r.task_id = t.id AND r.status = 'running'
         )
         AND NOT EXISTS (
           SELECT 1 FROM public.whatsbot_agent_task_dependencies d
           JOIN public.whatsbot_agent_tasks prereq ON prereq.id = d.depends_on_task_id
           WHERE d.task_id = t.id AND prereq.status <> 'done'
         )
         AND (
           (t.wake_requested_at IS NOT NULL AND t.wake_requested_at <= NOW())
           OR (t.next_retry_at IS NOT NULL AND t.next_retry_at <= NOW())
           OR (
             t.status IN ('queued', 'todo')
             AND a.heartbeat_enabled = TRUE
             AND a.heartbeat_interval_sec > 0
             AND (a.last_heartbeat_at IS NULL OR a.last_heartbeat_at < NOW() - make_interval(secs => a.heartbeat_interval_sec))
           )
         )
       ORDER BY t.id, t.priority DESC, t.created_at ASC
       LIMIT $2`,
      [projectId, limit],
    );

    // Release advisory lock before invoking potentially slow LLM calls
    await client.query('SELECT pg_advisory_unlock($1, $2)', [HEARTBEAT_LOCK_NS, HEARTBEAT_LOCK_ID]);
    locked = false;

    for (const row of dueQ.rows) {
      summary.wokenTasks.push(row.task_id);
      const outcome = await executeAgentTask({
        pool,
        taskId: row.task_id,
        projectId,
        triggerType: row.trigger_type,
        modelRunner: options?.modelRunner,
        cascade: options?.cascade ?? true,
      });
      if (outcome.status === 'failed' && outcome.error) {
        summary.errors.push(`${row.task_id}: ${outcome.error}`);
      }
    }

    return summary;
  } finally {
    if (locked) {
      await client.query('SELECT pg_advisory_unlock($1, $2)', [HEARTBEAT_LOCK_NS, HEARTBEAT_LOCK_ID]).catch(() => undefined);
    }
    client.release();
  }
}

export async function getMissionExecutionTree(pool: Pool, missionTaskId: string, projectId = 'whatsbot') {
  const rootQ = await pool.query(
    `SELECT COALESCE(mission_id, id) AS mission_id FROM public.whatsbot_agent_tasks WHERE id = $1 AND project_id = $2`,
    [missionTaskId, projectId],
  );
  if (!rootQ.rowCount) return null;
  const missionId = rootQ.rows[0].mission_id;

  const [tasksQ, commentsQ, deliverablesQ, depsQ, runsQ, approvalsQ] = await Promise.all([
    pool.query(
      `SELECT t.*, a.name AS agent_name, a.title AS agent_title, a.role AS agent_role, a.department AS agent_department
       FROM public.whatsbot_agent_tasks t
       LEFT JOIN public.whatsbot_agents a ON a.id = t.agent_id
       WHERE t.project_id = $1 AND (t.id = $2 OR t.mission_id = $2)
       ORDER BY t.delegation_depth ASC, t.created_at ASC`,
      [projectId, missionId],
    ),
    pool.query(
      `SELECT c.* FROM public.whatsbot_agent_task_comments c
       JOIN public.whatsbot_agent_tasks t ON t.id = c.task_id
       WHERE c.project_id = $1 AND (t.id = $2 OR t.mission_id = $2)
       ORDER BY c.created_at ASC`,
      [projectId, missionId],
    ),
    pool.query(
      `SELECT d.* FROM public.whatsbot_agent_deliverables d
       JOIN public.whatsbot_agent_tasks t ON t.id = d.task_id
       WHERE d.project_id = $1 AND (t.id = $2 OR t.mission_id = $2)
       ORDER BY d.version DESC, d.created_at DESC`,
      [projectId, missionId],
    ),
    pool.query(
      `SELECT dep.* FROM public.whatsbot_agent_task_dependencies dep
       JOIN public.whatsbot_agent_tasks t ON t.id = dep.task_id
       WHERE dep.project_id = $1 AND (t.id = $2 OR t.mission_id = $2)`,
      [projectId, missionId],
    ),
    pool.query(
      `SELECT r.* FROM public.whatsbot_agent_runs r
       JOIN public.whatsbot_agent_tasks t ON t.id = r.task_id
       WHERE r.project_id = $1 AND (t.id = $2 OR t.mission_id = $2)
       ORDER BY r.started_at DESC`,
      [projectId, missionId],
    ),
    pool.query(
      `SELECT ap.* FROM public.whatsbot_agent_approvals ap
       JOIN public.whatsbot_agent_tasks t ON t.id = ap.task_id
       WHERE ap.project_id = $1 AND (t.id = $2 OR t.mission_id = $2)
       ORDER BY ap.created_at DESC`,
      [projectId, missionId],
    ),
  ]);

  const byTask = new Map<string, any>();
  for (const t of tasksQ.rows) {
    byTask.set(t.id, {
      ...t,
      comments: [] as any[],
      deliverables: [] as any[],
      dependencies: [] as any[],
      runs: [] as any[],
      approvals: [] as any[],
      children: [] as any[],
    });
  }
  for (const c of commentsQ.rows) byTask.get(c.task_id)?.comments.push(c);
  for (const d of deliverablesQ.rows) byTask.get(d.task_id)?.deliverables.push(d);
  for (const dep of depsQ.rows) byTask.get(dep.task_id)?.dependencies.push(dep);
  for (const r of runsQ.rows) byTask.get(r.task_id)?.runs.push(r);
  for (const ap of approvalsQ.rows) byTask.get(ap.task_id)?.approvals.push(ap);

  const roots: any[] = [];
  for (const node of byTask.values()) {
    if (node.parent_task_id && byTask.has(node.parent_task_id)) {
      byTask.get(node.parent_task_id).children.push(node);
    } else {
      roots.push(node);
    }
  }

  return {
    missionId,
    totalTasks: tasksQ.rows.length,
    totalTokens: runsQ.rows.reduce((sum: number, r: any) => sum + Number(r.total_tokens || 0), 0),
    totalCostUsd: Number(
      runsQ.rows.reduce((sum: number, r: any) => sum + Number(r.estimated_cost_usd || 0), 0).toFixed(6),
    ),
    roots,
  };
}
