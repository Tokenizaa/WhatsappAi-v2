import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test, { after, before } from 'node:test';
import { pool } from '../../db/index.ts';
import {
  buildAgentExecutionBrief,
  buildAgentSystemInstruction,
  canTransitionTaskStatus,
  computeRetryBackoffMs,
  estimateRunCostUsd,
  getAuthorizedToolsForRole,
  isToolAuthorizedForRole,
  resolveEscalationChain,
  validateDelegationRequest,
  wouldCreateHierarchyCycle,
  wouldCreateTaskDependencyCycle,
} from './agent-core.ts';
import { seedAgentDocsAndSkills } from './agent-seed.ts';
import {
  buildExecutionContext,
  executeAgentTask,
  getMissionExecutionTree,
  runAgentHeartbeatCycle,
  type AgentModelRunRequest,
  type AgentModelRunResponse,
} from './agent-runtime.ts';

const PROJECT_ID = 'whatsbot';
const RUN_DB_INTEGRATION_TESTS = process.env.RUN_DB_INTEGRATION_TESTS === 'true';
const createdMissionIds: string[] = [];
const createdMemoryIds: string[] = [];

async function cleanupMission(missionId: string) {
  const tasksQ = await pool.query<{ id: string }>(
    `SELECT id FROM public.whatsbot_agent_tasks WHERE project_id = $1 AND (id = $2 OR mission_id = $2)`,
    [PROJECT_ID, missionId],
  );
  const taskIds = tasksQ.rows.map((r) => r.id);
  if (taskIds.length === 0) return;
  await pool.query(`DELETE FROM public.whatsbot_agent_activity WHERE task_id = ANY($1::text[])`, [taskIds]);
  await pool.query(`DELETE FROM public.whatsbot_agent_task_comments WHERE task_id = ANY($1::text[])`, [taskIds]);
  await pool.query(`DELETE FROM public.whatsbot_agent_deliverables WHERE task_id = ANY($1::text[])`, [taskIds]);
  await pool.query(`DELETE FROM public.whatsbot_agent_task_dependencies WHERE task_id = ANY($1::text[]) OR depends_on_task_id = ANY($1::text[])`, [taskIds]);
  await pool.query(`DELETE FROM public.whatsbot_agent_approvals WHERE task_id = ANY($1::text[])`, [taskIds]);
  await pool.query(`DELETE FROM public.whatsbot_agent_memory WHERE task_id = ANY($1::text[])`, [taskIds]);
  await pool.query(`DELETE FROM public.whatsbot_agent_runs WHERE task_id = ANY($1::text[])`, [taskIds]);
  await pool.query(`DELETE FROM public.whatsbot_agent_tasks WHERE id = ANY($1::text[])`, [taskIds]);
}

async function createRootMission(title: string, agentId: string, description = 'Teste de integração'): Promise<string> {
  const id = `task-test-${crypto.randomUUID()}`;
  await pool.query(
    `INSERT INTO public.whatsbot_agent_tasks
       (id, project_id, title, description, status, priority, agent_id, mission_id, delegation_depth, goal, acceptance_criteria)
     VALUES ($1, $2, $3, $4, 'queued', 'high', $5, $1, 0, $3, 'Entrega verificável')`,
    [id, PROJECT_ID, title, description, agentId],
  );
  createdMissionIds.push(id);
  return id;
}

function makeResp(
  text: string,
  toolLog: AgentModelRunResponse['toolLog'] = [],
  tokens = 120,
): AgentModelRunResponse {
  return {
    text,
    inputTokens: Math.round(tokens * 0.6),
    outputTokens: Math.round(tokens * 0.4),
    totalTokens: tokens,
    toolLog,
  };
}

async function callAndLog(
  req: AgentModelRunRequest,
  step: number,
  name: string,
  args: Record<string, unknown>,
  log: AgentModelRunResponse['toolLog'],
) {
  const t0 = Date.now();
  const res = await req.callTool(name, args);
  log.push({
    step,
    name,
    args,
    ok: res.ok,
    code: res.code,
    error: res.error,
    durationMs: Date.now() - t0,
  });
  return res;
}

before(async () => {
  if (!RUN_DB_INTEGRATION_TESTS) return;
  const required = ['SQL_HOST', 'SQL_USER', 'SQL_PASSWORD', 'SQL_DB_NAME'];
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length) throw new Error(`RUN_DB_INTEGRATION_TESTS=true requires: ${missing.join(', ')}`);
  await seedAgentDocsAndSkills(pool, PROJECT_ID);
});

after(async () => {
  if (!RUN_DB_INTEGRATION_TESTS) return;
  for (const id of createdMissionIds) {
    await cleanupMission(id).catch(() => undefined);
  }
  if (createdMemoryIds.length > 0) {
    await pool.query(`DELETE FROM public.whatsbot_agent_memory WHERE id = ANY($1::text[])`, [createdMemoryIds]).catch(() => undefined);
  }
  // Ensure Drew (wb-backend) is always left active even if a test fails mid-way
  await pool.query(`UPDATE public.whatsbot_agents SET status = 'active' WHERE id = 'wb-backend'`).catch(() => undefined);
  await pool.end();
});

// ======================================================
// UNIT TESTS — pure domain logic in agent-core.ts
// ======================================================

test('unit: role tool permissions forbid specialists from delegating/reviewing/approving', () => {
  assert.equal(isToolAuthorizedForRole('executive', 'delegate_subtask'), true);
  assert.equal(isToolAuthorizedForRole('manager', 'delegate_subtask'), true);
  assert.equal(isToolAuthorizedForRole('specialist', 'delegate_subtask'), false);
  assert.equal(isToolAuthorizedForRole('specialist', 'review_subtask'), false);
  assert.equal(isToolAuthorizedForRole('specialist', 'request_founder_approval'), false);
  assert.equal(isToolAuthorizedForRole('specialist', 'submit_deliverable'), true);
  assert.equal(getAuthorizedToolsForRole('specialist').length < getAuthorizedToolsForRole('manager').length, true);
});

test('unit: hierarchy cycle detection and escalation chain', () => {
  const org = [
    { id: 'wb-ceo', name: 'Alex', title: 'CEO', role: 'executive' as const, reports_to: null, status: 'active' as const },
    { id: 'wb-cto', name: 'Morgan', title: 'CTO', role: 'manager' as const, reports_to: 'wb-ceo', status: 'active' as const },
    { id: 'wb-backend', name: 'Drew', title: 'Backend', role: 'specialist' as const, reports_to: 'wb-cto', status: 'active' as const },
  ];
  assert.equal(wouldCreateHierarchyCycle(org, 'wb-ceo', 'wb-backend'), true);
  assert.equal(wouldCreateHierarchyCycle(org, 'wb-cto', 'wb-cto'), true);
  assert.equal(wouldCreateHierarchyCycle(org, 'wb-backend', 'wb-cto'), false);

  const chain = resolveEscalationChain(org, 'wb-backend');
  assert.deepEqual(chain.map((m) => m.id), ['wb-cto', 'wb-ceo']);
});

test('unit: task dependency cycle detection and status/cost/backoff helpers', () => {
  const edges = [
    { task_id: 'B', depends_on_task_id: 'A' },
    { task_id: 'C', depends_on_task_id: 'B' },
  ];
  assert.equal(wouldCreateTaskDependencyCycle(edges, 'A', 'C'), true);
  assert.equal(wouldCreateTaskDependencyCycle(edges, 'A', 'A'), true);
  assert.equal(wouldCreateTaskDependencyCycle(edges, 'C', 'A'), false);

  assert.equal(canTransitionTaskStatus('queued', 'in_progress'), true);
  assert.equal(canTransitionTaskStatus('done', 'in_progress'), false);
  assert.ok(estimateRunCostUsd('gemini-2.5-flash', 1000, 1000) > 0);
  assert.ok(computeRetryBackoffMs(2) > computeRetryBackoffMs(1));
});

// ======================================================
// INTEGRATION TESTS — Scenarios A–G against Cloud SQL
// ======================================================

test('Scenario A: autonomous CEO -> CTO -> Backend & Frontend -> CTO -> CEO -> Founder cascade', { skip: !RUN_DB_INTEGRATION_TESTS }, async () => {
  const missionId = await createRootMission('[TEST-A] Arquitetura de webhook resiliente', 'wb-ceo');
  const visited: string[] = [];

  const runner = async (req: AgentModelRunRequest): Promise<AgentModelRunResponse> => {
    const log: AgentModelRunResponse['toolLog'] = [];
    const ctxRes = await callAndLog(req, 1, 'get_task_context', {}, log);
    const task = ctxRes.data.task;
    const isCeo = task.agent_id === 'wb-ceo';
    const isCto = task.agent_id === 'wb-cto';
    const isBackend = task.agent_id === 'wb-backend';
    const isFrontend = task.agent_id === 'wb-frontend';

    const childRes = isCeo || isCto ? await callAndLog(req, 2, 'list_child_deliverables', {}, log) : { data: { children: [] } };
    const children: any[] = childRes.data?.children || [];

    if (isCeo) {
      visited.push('ceo');
      if (children.length === 0) {
        await callAndLog(req, 3, 'delegate_subtask', {
          assigneeAgentId: 'wb-cto',
          title: 'Plano técnico de webhooks',
          description: 'Quebrar entre backend e frontend',
          acceptanceCriteria: 'Specs backend + frontend aprovadas',
          priority: 'high',
        }, log);
        return makeResp('Delegado ao CTO.', log, 180);
      }
      for (const ch of children) {
        await callAndLog(req, 3, 'review_subtask', {
          childTaskId: ch.id,
          decision: 'approved',
          note: 'Consolidação técnica aprovada pelo CEO.',
        }, log);
      }
      await callAndLog(req, 4, 'submit_deliverable', {
        title: 'Consolidação Executiva CEO',
        artifactType: 'consolidation',
        content: 'Plano consolidado de webhooks pronto para o fundador.',
        evidence: 'Subentrega do CTO revisada e aprovada.',
      }, log);
      await callAndLog(req, 5, 'complete_task', { summary: 'Missão pronta para revisão do fundador.' }, log);
      return makeResp('Concluído pelo CEO.', log, 200);
    }

    if (isCto) {
      visited.push('cto');
      if (children.length === 0) {
        await callAndLog(req, 3, 'delegate_subtask', {
          assigneeAgentId: 'wb-backend',
          title: 'Especificar fila e retry de webhooks',
          description: 'Definir backoff exponencial e assinatura HMAC',
          priority: 'high',
        }, log);
        await callAndLog(req, 4, 'delegate_subtask', {
          assigneeAgentId: 'wb-frontend',
          title: 'Definir UI de monitoramento de entregas',
          description: 'Exibir status, retries e logs de webhook',
          priority: 'medium',
        }, log);
        return makeResp('Delegado para Backend e Frontend.', log, 190);
      }
      for (const ch of children) {
        await callAndLog(req, 3, 'review_subtask', {
          childTaskId: ch.id,
          decision: 'approved',
          note: 'Entrega técnica validada pelo CTO.',
        }, log);
      }
      await callAndLog(req, 4, 'submit_deliverable', {
        title: 'Consolidação Técnica CTO',
        artifactType: 'consolidation',
        content: 'Backend + Frontend consolidados sem pendências.',
        evidence: `${children.length} subtarefas aprovadas.`,
      }, log);
      await callAndLog(req, 5, 'complete_task', { summary: 'Consolidação enviada ao CEO.' }, log);
      return makeResp('CTO consolidou.', log, 210);
    }

    if (isBackend) {
      visited.push('backend');
      await callAndLog(req, 2, 'submit_deliverable', {
        title: 'Spec Backend Webhook',
        artifactType: 'spec',
        content: 'Fila PG + HMAC-SHA256 + retry exponencial.',
        evidence: `Task ${task.id}`,
      }, log);
      await callAndLog(req, 3, 'complete_task', { summary: 'Spec backend pronta.' }, log);
      return makeResp('Backend pronto.', log, 150);
    }

    if (isFrontend) {
      visited.push('frontend');
      await callAndLog(req, 2, 'submit_deliverable', {
        title: 'Spec Frontend Webhook',
        artifactType: 'spec',
        content: 'Painel de entregas, filtro por status e reenvio.',
        evidence: `Task ${task.id}`,
      }, log);
      await callAndLog(req, 3, 'complete_task', { summary: 'Spec frontend pronta.' }, log);
      return makeResp('Frontend pronto.', log, 150);
    }

    throw new Error('Agente inesperado no cenário A');
  };

  const outcome = await executeAgentTask({ pool, taskId: missionId, projectId: PROJECT_ID, modelRunner: runner, cascade: true });
  assert.equal(outcome.status, 'succeeded');
  assert.deepEqual(visited, ['ceo', 'cto', 'backend', 'frontend', 'cto', 'ceo']);

  const tree = await getMissionExecutionTree(pool, missionId, PROJECT_ID);
  assert.ok(tree);
  assert.equal(tree.totalTasks, 4);
  assert.equal(tree.roots[0].status, 'review'); // Ready for Founder
  assert.equal(tree.roots[0].children[0].status, 'done'); // CTO approved by CEO
  assert.equal(tree.roots[0].children[0].children.every((c: any) => c.status === 'done'), true);
});

test('Scenario B: autonomous CEO -> CMO -> Content & Growth -> CMO -> CEO cascade', { skip: !RUN_DB_INTEGRATION_TESTS }, async () => {
  const missionId = await createRootMission('[TEST-B] Campanha de reativação Q1', 'wb-ceo');
  const visited: string[] = [];

  const runner = async (req: AgentModelRunRequest): Promise<AgentModelRunResponse> => {
    const log: AgentModelRunResponse['toolLog'] = [];
    const ctxRes = await callAndLog(req, 1, 'get_task_context', {}, log);
    const aid = ctxRes.data.task.agent_id;
    const isCeo = aid === 'wb-ceo';
    const isCmo = aid === 'wb-cmo';
    const childRes = isCeo || isCmo ? await callAndLog(req, 2, 'list_child_deliverables', {}, log) : { data: { children: [] } };
    const children: any[] = childRes.data?.children || [];

    if (isCeo) {
      visited.push('ceo');
      if (children.length === 0) {
        await callAndLog(req, 2, 'delegate_subtask', {
          assigneeAgentId: 'wb-cmo',
          title: 'Estratégia de campanha Q1',
          description: 'Coordenar conteúdo e aquisição',
        }, log);
        return makeResp('Delegado ao CMO.', log);
      }
      await callAndLog(req, 2, 'review_subtask', { childTaskId: children[0].id, decision: 'approved', note: 'OK' }, log);
      await callAndLog(req, 3, 'complete_task', { summary: 'Campanha consolidada para o fundador.' }, log);
      return makeResp('CEO finalizou.', log);
    }

    if (isCmo) {
      visited.push('cmo');
      if (children.length === 0) {
        await callAndLog(req, 2, 'delegate_subtask', { assigneeAgentId: 'wb-content', title: 'Copy da campanha', description: 'Sequência WhatsApp' }, log);
        await callAndLog(req, 3, 'delegate_subtask', { assigneeAgentId: 'wb-growth', title: 'Funil de aquisição', description: 'Segmentação e KPIs' }, log);
        return makeResp('CMO delegou.', log);
      }
      for (const ch of children) {
        await callAndLog(req, 2, 'review_subtask', { childTaskId: ch.id, decision: 'approved', note: 'Aprovado CMO' }, log);
      }
      await callAndLog(req, 3, 'complete_task', { summary: 'CMO consolidou campanha.' }, log);
      return makeResp('CMO finalizou.', log);
    }

    visited.push(aid === 'wb-content' ? 'content' : 'growth');
    await callAndLog(req, 1, 'submit_deliverable', { title: 'Entrega Marketing', content: 'Entregável completo.', artifactType: 'plan' }, log);
    await callAndLog(req, 2, 'complete_task', { summary: 'Pronto.' }, log);
    return makeResp('Especialista finalizou.', log);
  };

  await executeAgentTask({ pool, taskId: missionId, projectId: PROJECT_ID, modelRunner: runner, cascade: true });
  assert.deepEqual(visited, ['ceo', 'cmo', 'content', 'growth', 'cmo', 'ceo']);
  const tree = await getMissionExecutionTree(pool, missionId, PROJECT_ID);
  assert.equal(tree?.totalTasks, 4);
  assert.equal(tree?.roots[0].status, 'review');
});

test('Scenario C: specialist blocker escalates to Director -> CEO -> Founder approval', { skip: !RUN_DB_INTEGRATION_TESTS }, async () => {
  const missionId = await createRootMission('[TEST-C] Integração ERP bloqueada', 'wb-cto');
  const stepLog: string[] = [];

  const runner = async (req: AgentModelRunRequest): Promise<AgentModelRunResponse> => {
    const log: AgentModelRunResponse['toolLog'] = [];
    const ctxRes = await callAndLog(req, 1, 'get_task_context', {}, log);
    const isCto = ctxRes.data.task.agent_id === 'wb-cto';

    if (isCto) {
      const childRes = await callAndLog(req, 1, 'list_child_deliverables', {}, log);
      const children: any[] = childRes.data?.children || [];
      if (children.length === 0) {
        stepLog.push('cto_delegate');
        await callAndLog(req, 2, 'delegate_subtask', {
          assigneeAgentId: 'wb-backend',
          title: 'Conectar API do ERP externo',
          description: 'Integrar faturamento',
        }, log);
        return makeResp('Delegado ao backend.', log);
      }
      stepLog.push('cto_escalate_founder');
      await callAndLog(req, 2, 'report_blocker_or_escalate', {
        reason: 'Credencial de produção do ERP depende de aprovação contratual do fundador.',
        recommendedAction: 'Fundador liberar chave OAuth e escopo de leitura.',
        needsFounderDecision: true,
      }, log);
      return makeResp('Escalado ao fundador.', log);
    }

    stepLog.push('backend_block');
    await callAndLog(req, 1, 'report_blocker_or_escalate', {
      reason: 'Sem credenciais OAuth do ERP.',
      recommendedAction: 'Solicitar ao fundador liberação da credencial.',
    }, log);
    return makeResp('Bloqueio reportado.', log);
  };

  await executeAgentTask({ pool, taskId: missionId, projectId: PROJECT_ID, modelRunner: runner, cascade: true });
  assert.deepEqual(stepLog, ['cto_delegate', 'backend_block', 'cto_escalate_founder']);

  const tree = await getMissionExecutionTree(pool, missionId, PROJECT_ID);
  assert.equal(tree?.roots[0].status, 'blocked');
  assert.equal(tree?.roots[0].escalation_level, 'founder');
  assert.equal(tree?.roots[0].approvals.length, 1);
  assert.equal(tree?.roots[0].approvals[0].status, 'pending');
  assert.equal(tree?.roots[0].children[0].status, 'blocked');
  assert.equal(tree?.roots[0].children[0].escalation_level, 'manager');
});

test('Scenario D: manager requests changes triggering automatic rework and versioned deliverable v2', { skip: !RUN_DB_INTEGRATION_TESTS }, async () => {
  const missionId = await createRootMission('[TEST-D] Revisão e retrabalho automático', 'wb-cto');
  let backendRuns = 0;

  const runner = async (req: AgentModelRunRequest): Promise<AgentModelRunResponse> => {
    const log: AgentModelRunResponse['toolLog'] = [];
    const ctxRes = await callAndLog(req, 1, 'get_task_context', {}, log);
    const isCto = ctxRes.data.task.agent_id === 'wb-cto';

    if (isCto) {
      const childRes = await callAndLog(req, 1, 'list_child_deliverables', {}, log);
      const children: any[] = childRes.data?.children || [];
      if (children.length === 0) {
        await callAndLog(req, 2, 'delegate_subtask', {
          assigneeAgentId: 'wb-backend',
          title: 'Endpoint de exportação CSV',
          description: 'Implementar com paginação e limites',
        }, log);
        return makeResp('Delegado.', log);
      }
      const child = children[0];
      if (Number(child.rework_count || 0) === 0) {
        await callAndLog(req, 2, 'review_subtask', {
          childTaskId: child.id,
          decision: 'changes_requested',
          note: 'Faltou limite máximo de linhas e sanitização de CSV injection.',
        }, log);
        return makeResp('Retrabalho solicitado.', log);
      }
      await callAndLog(req, 2, 'review_subtask', {
        childTaskId: child.id,
        decision: 'approved',
        note: 'v2 atendeu segurança e paginação.',
      }, log);
      await callAndLog(req, 3, 'complete_task', { summary: 'Aprovado após retrabalho.' }, log);
      return makeResp('Concluído.', log);
    }

    backendRuns++;
    await callAndLog(req, 1, 'submit_deliverable', {
      title: `Spec CSV v${backendRuns}`,
      content: backendRuns === 1 ? 'Exportação básica.' : 'Exportação com paginação, limite 10k e neutralização de fórmulas.',
      artifactType: 'spec',
    }, log);
    await callAndLog(req, 2, 'complete_task', { summary: `Entrega v${backendRuns}` }, log);
    return makeResp(`Backend v${backendRuns}`, log);
  };

  await executeAgentTask({ pool, taskId: missionId, projectId: PROJECT_ID, modelRunner: runner, cascade: true });
  assert.equal(backendRuns, 2);

  const tree = await getMissionExecutionTree(pool, missionId, PROJECT_ID);
  assert.equal(tree?.roots[0].status, 'review');
  const child = tree?.roots[0].children[0];
  assert.equal(child.status, 'done');
  assert.equal(child.rework_count, 1);
  assert.equal(child.deliverables.length, 2);
  assert.equal(child.deliverables[0].version, 2);
  assert.equal(child.deliverables[0].status, 'approved');
});

test('Scenario E: heartbeat recovers stale running run and retries cleanly without duplicate tasks', { skip: !RUN_DB_INTEGRATION_TESTS }, async () => {
  const missionId = await createRootMission('[TEST-E] Recuperação de execução travada', 'wb-qa');
  const staleRunId = `run-stale-${crypto.randomUUID()}`;
  await pool.query(
    `UPDATE public.whatsbot_agent_tasks SET status = 'in_progress', attempt_count = 1 WHERE id = $1`,
    [missionId],
  );
  await pool.query(
    `INSERT INTO public.whatsbot_agent_runs (id, project_id, task_id, agent_id, status, model, trigger_type, attempt_number, started_at, timeout_at)
     VALUES ($1, $2, $3, 'wb-qa', 'running', 'gemini-2.5-flash', 'manual', 1, NOW() - INTERVAL '10 minutes', NOW() - INTERVAL '5 minutes')`,
    [staleRunId, PROJECT_ID, missionId],
  );

  const hb = await runAgentHeartbeatCycle(pool, {
    projectId: PROJECT_ID,
    cascade: false,
    modelRunner: async (req) => {
      const log: AgentModelRunResponse['toolLog'] = [];
      await callAndLog(req, 1, 'submit_deliverable', { title: 'Checklist QA recuperado', content: 'Suite reexecutada sem duplicidade.' }, log);
      await callAndLog(req, 2, 'complete_task', { summary: 'Recuperado e finalizado.' }, log);
      return makeResp('Recuperado.', log);
    },
  });

  assert.equal(hb.acquired, true);
  assert.ok(hb.recoveredRuns >= 1);
  assert.ok(hb.wokenTasks.includes(missionId));

  const runsQ = await pool.query<{ id: string; status: string }>(
    `SELECT id, status FROM public.whatsbot_agent_runs WHERE task_id = $1 ORDER BY started_at ASC`,
    [missionId],
  );
  assert.equal(runsQ.rowCount, 2);
  assert.equal(runsQ.rows[0].status, 'failed');
  assert.equal(runsQ.rows[1].status, 'succeeded');

  const delivQ = await pool.query(`SELECT id FROM public.whatsbot_agent_deliverables WHERE task_id = $1`, [missionId]);
  assert.equal(delivQ.rowCount, 1);
});

test('Scenario F: governance blocks paused target, specialist delegation, and hierarchy skip', { skip: !RUN_DB_INTEGRATION_TESTS }, async () => {
  const ceoMissionId = await createRootMission('[TEST-F-CEO] Teste de governança CEO', 'wb-ceo');
  const specMissionId = await createRootMission('[TEST-F-SPEC] Teste de governança especialista', 'wb-backend');

  // 1) CEO tries to skip hierarchy directly to Backend
  let skipCode = '';
  await executeAgentTask({
    pool,
    taskId: ceoMissionId,
    projectId: PROJECT_ID,
    cascade: false,
    modelRunner: async (req) => {
      const log: AgentModelRunResponse['toolLog'] = [];
      const r = await callAndLog(req, 1, 'delegate_subtask', {
        assigneeAgentId: 'wb-backend',
        title: 'Tentativa de pular diretor',
        description: 'Deve ser negado pelo backend.',
      }, log);
      skipCode = r.code || '';
      return makeResp('Bloqueio testado.', log);
    },
  });
  assert.equal(skipCode, 'NOT_DIRECT_REPORT');

  // 2) Specialist tries to call delegate_subtask
  let specCode = '';
  await executeAgentTask({
    pool,
    taskId: specMissionId,
    projectId: PROJECT_ID,
    cascade: false,
    modelRunner: async (req) => {
      const log: AgentModelRunResponse['toolLog'] = [];
      const r = await callAndLog(req, 1, 'delegate_subtask', {
        assigneeAgentId: 'wb-frontend',
        title: 'Delegação proibida',
        description: 'Especialista não pode delegar.',
      }, log);
      specCode = r.code || '';
      return makeResp('Negado.', log);
    },
  });
  assert.equal(specCode, 'TOOL_FORBIDDEN');

  // 3) Pause wb-backend and verify CTO cannot delegate to paused agent
  await pool.query(`UPDATE public.whatsbot_agents SET status = 'paused' WHERE id = 'wb-backend'`);
  const ctoMissionId = await createRootMission('[TEST-F-PAUSED] Teste agente pausado', 'wb-cto');
  let pausedCode = '';
  try {
    await executeAgentTask({
      pool,
      taskId: ctoMissionId,
      projectId: PROJECT_ID,
      cascade: false,
      modelRunner: async (req) => {
        const log: AgentModelRunResponse['toolLog'] = [];
        const r = await callAndLog(req, 1, 'delegate_subtask', {
          assigneeAgentId: 'wb-backend',
          title: 'Tarefa para agente pausado',
          description: 'Deve ser negada.',
        }, log);
        pausedCode = r.code || '';
        return makeResp('Negado.', log);
      },
    });
  } finally {
    await pool.query(`UPDATE public.whatsbot_agents SET status = 'active' WHERE id = 'wb-backend'`);
  }
  assert.equal(pausedCode, 'TARGET_INACTIVE');
});

test('Scenario G: persistent docs, on-demand skill loading, and cross-run memory persistence', { skip: !RUN_DB_INTEGRATION_TESTS }, async () => {
  // Verify all 20 agents have all 4 documents (80 rows)
  const docsQ = await pool.query<{ cnt: number }>(
    `SELECT count(*)::int AS cnt FROM public.whatsbot_agent_documents WHERE project_id = $1`,
    [PROJECT_ID],
  );
  assert.equal(docsQ.rows[0].cnt, 80);

  const uniqueTitle = `DecisaoMemoria-${crypto.randomUUID().slice(0, 8)}`;
  const mission1 = await createRootMission('[TEST-G1] Salvar memória e carregar skill', 'wb-backend');
  let skillIndexOnly = false;
  let skillLoadedBody = '';

  await executeAgentTask({
    pool,
    taskId: mission1,
    projectId: PROJECT_ID,
    cascade: false,
    modelRunner: async (req) => {
      const log: AgentModelRunResponse['toolLog'] = [];
      // Skill index appears in brief (slugs/descriptions), while full instructions are loaded on demand via load_skill
      skillIndexOnly = (req.userPrompt + '\n' + req.systemInstruction).toLowerCase().includes('skill');
      const avail = await callAndLog(req, 1, 'list_available_skills', {}, log);
      const firstSlug = avail.data.skills[0]?.slug;
      assert.ok(firstSlug, 'Backend deve ter ao menos 1 skill vinculada');
      const loaded = await callAndLog(req, 2, 'load_skill', { slug: firstSlug }, log);
      assert.equal(loaded.ok, true);
      skillLoadedBody = String(loaded.data.skill.instructions || '');
      const mem = await callAndLog(req, 3, 'save_memory', {
        memoryType: 'decision',
        title: uniqueTitle,
        content: 'Padronizar retry com jitter exponencial e idempotency key em webhooks.',
        tags: ['webhook', 'retry'],
        importance: 5,
      }, log);
      assert.equal(mem.ok, true);
      if (mem.data?.memory?.id) createdMemoryIds.push(mem.data.memory.id);
      await callAndLog(req, 4, 'complete_task', { summary: 'Memória e skill validadas.' }, log);
      return makeResp('Run 1 concluído.', log);
    },
  });
  assert.equal(skillIndexOnly, true);
  assert.ok(skillLoadedBody.length > 20);

  // Run 2 retrieves memory saved in Run 1 both via context builder AND via search_memory tool
  const mission2 = await createRootMission('[TEST-G2] Recuperar memória persistida', 'wb-backend');
  const agentRow = (await pool.query(`SELECT * FROM public.whatsbot_agents WHERE id = 'wb-backend'`)).rows[0];
  const taskRow = (await pool.query(`SELECT * FROM public.whatsbot_agent_tasks WHERE id = $1`, [mission2])).rows[0];
  const ctxInput = await buildExecutionContext(pool, PROJECT_ID, agentRow, taskRow);
  const brief = buildAgentExecutionBrief(ctxInput);
  const sys = buildAgentSystemInstruction(ctxInput);
  assert.ok(brief.includes(uniqueTitle) || sys.includes(uniqueTitle), 'Contexto da run 2 deve incluir a memória de alta importância');

  let foundInTool = false;
  await executeAgentTask({
    pool,
    taskId: mission2,
    projectId: PROJECT_ID,
    cascade: false,
    modelRunner: async (req) => {
      const log: AgentModelRunResponse['toolLog'] = [];
      const res = await callAndLog(req, 1, 'search_memory', { query: uniqueTitle }, log);
      foundInTool = Array.isArray(res.data?.memories) && res.data.memories.some((m: any) => m.title === uniqueTitle);
      await callAndLog(req, 2, 'complete_task', { summary: 'Memória encontrada.' }, log);
      return makeResp('Run 2 concluído.', log);
    },
  });
  assert.equal(foundInTool, true);
});
