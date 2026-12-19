export type AgentRole = 'executive' | 'manager' | 'specialist';
export type AgentStatus = 'active' | 'paused' | 'archived';
export type AgentDocType = 'AGENTS.md' | 'SOUL.md' | 'HEARTBEAT.md' | 'TOOLS.md';
export type TaskStatus =
  | 'todo'
  | 'queued'
  | 'in_progress'
  | 'awaiting_approval'
  | 'review'
  | 'blocked'
  | 'done'
  | 'cancelled';

export interface AgentNode {
  id: string;
  name: string;
  title: string;
  role: AgentRole;
  department: string;
  reports_to: string | null;
  status: AgentStatus;
  model: string;
  instructions: string;
  soul: string;
  capabilities?: string;
}

export interface ToolDefinitionMeta {
  name: string;
  description: string;
  category: 'context' | 'org' | 'delegation' | 'review' | 'execution' | 'skills' | 'memory' | 'governance';
  roles: AgentRole[];
}

export const MAX_DELEGATION_DEPTH = 4;

export const AGENT_TOOL_CATALOG: ToolDefinitionMeta[] = [
  {
    name: 'get_org_chart',
    description: 'Consulta o organograma do WhatsBot no escopo permitido (CEO vê tudo; diretores e especialistas veem cadeia de reporte e pares diretos).',
    category: 'org',
    roles: ['executive', 'manager', 'specialist'],
  },
  {
    name: 'list_direct_reports',
    description: 'Lista subordinados diretos com status operacional e carga de tarefas abertas.',
    category: 'org',
    roles: ['executive', 'manager'],
  },
  {
    name: 'get_task_context',
    description: 'Lê detalhes completos da tarefa atual, tarefa de origem, missão raiz, dependências e histórico de comentários.',
    category: 'context',
    roles: ['executive', 'manager', 'specialist'],
  },
  {
    name: 'list_my_tasks',
    description: 'Lista tarefas atribuídas ao agente ou supervisionadas por ele.',
    category: 'context',
    roles: ['executive', 'manager', 'specialist'],
  },
  {
    name: 'list_available_skills',
    description: 'Lista índice resumido de habilidades (SKILL.md) vinculadas ou ativas no projeto.',
    category: 'skills',
    roles: ['executive', 'manager', 'specialist'],
  },
  {
    name: 'load_skill',
    description: 'Carrega sob demanda as instruções completas de uma SKILL.md pelo slug.',
    category: 'skills',
    roles: ['executive', 'manager', 'specialist'],
  },
  {
    name: 'search_memory',
    description: 'Busca memórias e conhecimentos persistentes do agente por texto, tag ou tipo.',
    category: 'memory',
    roles: ['executive', 'manager', 'specialist'],
  },
  {
    name: 'save_memory',
    description: 'Registra aprendizado, decisão, procedimento ou contexto persistente vinculado ao agente e projeto.',
    category: 'memory',
    roles: ['executive', 'manager', 'specialist'],
  },
  {
    name: 'update_task_progress',
    description: 'Atualiza o percentual de progresso (0-100) e registra nota operacional na tarefa.',
    category: 'execution',
    roles: ['executive', 'manager', 'specialist'],
  },
  {
    name: 'add_task_comment',
    description: 'Registra comentário ou decisão auditável na tarefa atual ou em subtarefa supervisionada.',
    category: 'execution',
    roles: ['executive', 'manager', 'specialist'],
  },
  {
    name: 'delegate_subtask',
    description: 'Cria uma tarefa filha real no banco e atribui a um subordinado direto ativo, respeitando hierarquia e profundidade.',
    category: 'delegation',
    roles: ['executive', 'manager'],
  },
  {
    name: 'list_child_deliverables',
    description: 'Lista subtarefas delegadas, status, bloqueios e entregas submetidas pelos subordinados.',
    category: 'review',
    roles: ['executive', 'manager'],
  },
  {
    name: 'review_subtask',
    description: 'Aprova, rejeita ou solicita correção de uma entrega de subordinado direto, disparando retrabalho quando necessário.',
    category: 'review',
    roles: ['executive', 'manager'],
  },
  {
    name: 'submit_deliverable',
    description: 'Persiste um entregável versionado (relatório, plano, especificação, checklist, consolidação) com evidências reais.',
    category: 'execution',
    roles: ['executive', 'manager', 'specialist'],
  },
  {
    name: 'report_blocker_or_escalate',
    description: 'Registra bloqueio real na tarefa e escala pela cadeia de reporte (gestor direto → CEO → fundador).',
    category: 'governance',
    roles: ['executive', 'manager', 'specialist'],
  },
  {
    name: 'request_founder_approval',
    description: 'Cria pedido formal de aprovação humana para estratégia ampla, gastos, ações irreversíveis ou exceções.',
    category: 'governance',
    roles: ['executive', 'manager'],
  },
  {
    name: 'complete_task',
    description: 'Finaliza a execução atual e entrega a tarefa para revisão do gestor direto (ou do fundador no caso do CEO).',
    category: 'execution',
    roles: ['executive', 'manager', 'specialist'],
  },
];

export function getAuthorizedToolsForRole(role: AgentRole): ToolDefinitionMeta[] {
  return AGENT_TOOL_CATALOG.filter((tool) => tool.roles.includes(role));
}

export function isToolAuthorizedForRole(role: AgentRole, toolName: string): boolean {
  const tool = AGENT_TOOL_CATALOG.find((t) => t.name === toolName);
  if (!tool) return false;
  return tool.roles.includes(role);
}

/**
 * Detects whether assigning `agentId.reports_to = proposedManagerId` creates a hierarchy cycle.
 */
export function wouldCreateHierarchyCycle(
  agents: Array<{ id: string; reports_to: string | null }>,
  agentId: string,
  proposedManagerId: string | null,
): boolean {
  if (!proposedManagerId) return false;
  if (agentId === proposedManagerId) return true;
  const byId = new Map(agents.map((a) => [a.id, a.reports_to]));
  const visited = new Set<string>([agentId]);
  let cursor: string | null = proposedManagerId;
  while (cursor) {
    if (visited.has(cursor)) return true;
    visited.add(cursor);
    cursor = byId.get(cursor) ?? null;
  }
  return false;
}

/**
 * Returns the reporting chain above an agent (direct manager first, up to root).
 */
export function resolveEscalationChain(
  agents: Array<{ id: string; name: string; title: string; role: AgentRole; reports_to: string | null; status: AgentStatus }>,
  agentId: string,
): Array<{ id: string; name: string; title: string; role: AgentRole; status: AgentStatus }> {
  const byId = new Map(agents.map((a) => [a.id, a]));
  const chain: Array<{ id: string; name: string; title: string; role: AgentRole; status: AgentStatus }> = [];
  const visited = new Set<string>([agentId]);
  let cursor = byId.get(agentId)?.reports_to ?? null;
  while (cursor && !visited.has(cursor)) {
    visited.add(cursor);
    const mgr = byId.get(cursor);
    if (!mgr) break;
    chain.push({
      id: mgr.id,
      name: mgr.name,
      title: mgr.title,
      role: mgr.role,
      status: mgr.status,
    });
    cursor = mgr.reports_to;
  }
  return chain;
}

export interface DelegationValidationInput {
  allAgents: Array<{ id: string; role: AgentRole; reports_to: string | null; status: AgentStatus }>;
  delegatorId: string;
  targetAgentId: string;
  currentDepth: number;
  maxDepth?: number;
}

export interface DelegationValidationResult {
  allowed: boolean;
  code:
    | 'OK'
    | 'DELEGATOR_NOT_FOUND'
    | 'DELEGATOR_INACTIVE'
    | 'DELEGATOR_CANNOT_DELEGATE'
    | 'TARGET_NOT_FOUND'
    | 'TARGET_INACTIVE'
    | 'SELF_DELEGATION'
    | 'NOT_DIRECT_REPORT'
    | 'CYCLE_DETECTED'
    | 'MAX_DEPTH_EXCEEDED';
  reason: string;
}

export function validateDelegationRequest(input: DelegationValidationInput): DelegationValidationResult {
  const byId = new Map(input.allAgents.map((a) => [a.id, a]));
  const delegator = byId.get(input.delegatorId);
  if (!delegator) {
    return { allowed: false, code: 'DELEGATOR_NOT_FOUND', reason: 'Agente delegador não encontrado.' };
  }
  if (delegator.status !== 'active') {
    return { allowed: false, code: 'DELEGATOR_INACTIVE', reason: 'Agente delegador está pausado ou arquivado.' };
  }
  if (!['executive', 'manager'].includes(delegator.role)) {
    return {
      allowed: false,
      code: 'DELEGATOR_CANNOT_DELEGATE',
      reason: 'Especialistas não têm permissão para delegar tarefas a outros agentes.',
    };
  }
  if (input.delegatorId === input.targetAgentId) {
    return { allowed: false, code: 'SELF_DELEGATION', reason: 'Não é permitido delegar tarefa para si mesmo.' };
  }
  const target = byId.get(input.targetAgentId);
  if (!target) {
    return { allowed: false, code: 'TARGET_NOT_FOUND', reason: 'Agente destino não encontrado neste projeto.' };
  }
  if (target.status !== 'active') {
    return {
      allowed: false,
      code: 'TARGET_INACTIVE',
      reason: `Agente destino (${target.id}) está com status "${target.status}". Reative antes de delegar.`,
    };
  }
  const maxDepth = input.maxDepth ?? MAX_DELEGATION_DEPTH;
  if (input.currentDepth + 1 > maxDepth) {
    return {
      allowed: false,
      code: 'MAX_DEPTH_EXCEEDED',
      reason: `Profundidade máxima de delegação (${maxDepth}) excedida.`,
    };
  }
  if (target.reports_to !== delegator.id) {
    return {
      allowed: false,
      code: 'NOT_DIRECT_REPORT',
      reason: `Violação hierárquica: ${target.id} não reporta diretamente a ${delegator.id}. Delegue apenas aos seus subordinados diretos.`,
    };
  }
  if (wouldCreateHierarchyCycle(input.allAgents, target.id, delegator.id)) {
    return {
      allowed: false,
      code: 'CYCLE_DETECTED',
      reason: 'A hierarquia de reporte contém um ciclo envolvendo os agentes selecionados.',
    };
  }
  return { allowed: true, code: 'OK', reason: 'Delegação autorizada.' };
}

/**
 * Checks whether adding dependency `taskId depends on dependsOnTaskId` creates a task DAG cycle.
 */
export function wouldCreateTaskDependencyCycle(
  edges: Array<{ task_id: string; depends_on_task_id: string }>,
  taskId: string,
  dependsOnTaskId: string,
): boolean {
  if (taskId === dependsOnTaskId) return true;
  const outgoing = new Map<string, string[]>();
  for (const e of edges) {
    const list = outgoing.get(e.task_id) || [];
    list.push(e.depends_on_task_id);
    outgoing.set(e.task_id, list);
  }
  // DFS from dependsOnTaskId trying to reach taskId
  const stack = [dependsOnTaskId];
  const visited = new Set<string>();
  while (stack.length > 0) {
    const curr = stack.pop()!;
    if (curr === taskId) return true;
    if (visited.has(curr)) continue;
    visited.add(curr);
    for (const next of outgoing.get(curr) || []) {
      stack.push(next);
    }
  }
  return false;
}

/**
 * Conservative USD token cost estimator (clearly marked as estimated).
 */
export function estimateRunCostUsd(model: string, inputTokens: number, outputTokens: number): number {
  const m = (model || '').toLowerCase();
  let inPerM = 0.30;
  let outPerM = 2.50;
  if (m.includes('lite')) {
    inPerM = 0.10;
    outPerM = 0.40;
  } else if (m.includes('pro') || m.includes('carbon') || m.includes('neon')) {
    inPerM = 1.25;
    outPerM = 10.00;
  } else if (m.includes('helium')) {
    inPerM = 0.30;
    outPerM = 2.50;
  }
  const cost = (Math.max(0, inputTokens) * inPerM + Math.max(0, outputTokens) * outPerM) / 1_000_000;
  return Number(cost.toFixed(6));
}

export function computeRetryBackoffMs(attemptCount: number): number {
  const safeAttempt = Math.max(1, Math.min(6, Math.floor(attemptCount)));
  return Math.min(15 * 60_000, 15_000 * Math.pow(2, safeAttempt - 1));
}

export interface AgentContextInput {
  agent: AgentNode;
  documents: Partial<Record<AgentDocType, string>>;
  manager: { id: string; name: string; title: string; role: string } | null;
  directReports: Array<{ id: string; name: string; title: string; department: string; status: string }>;
  skillIndex: Array<{ slug: string; name: string; description: string; category: string }>;
  relevantMemories: Array<{ memory_type: string; title: string; content: string; importance: number }>;
  authorizedToolNames: string[];
  task: {
    id: string;
    title: string;
    description: string;
    goal: string;
    status: string;
    priority: string;
    acceptance_criteria: string;
    delegation_depth: number;
    parent_task_id: string | null;
    mission_id: string | null;
    review_note?: string;
    blocked_reason?: string;
    rework_count?: number;
  };
  parentTask?: { id: string; title: string; goal: string; status: string } | null;
  missionSummary?: { id: string; title: string; goal: string } | null;
  dependencies?: Array<{ id: string; title: string; status: string; result?: string }>;
  childTasks?: Array<{
    id: string;
    title: string;
    status: string;
    agent_id: string | null;
    agent_name?: string;
    agent_title?: string;
    blocked_reason?: string;
    result?: string;
    latest_deliverable?: string;
  }>;
  recentComments?: Array<{ author_label: string; comment_type: string; body: string; created_at?: string }>;
  orgSummary?: string;
}

export function buildAgentSystemInstruction(ctx: AgentContextInput): string {
  const parts: string[] = [
    `Você é ${ctx.agent.name} — ${ctx.agent.title} (${ctx.agent.role}) do departamento ${ctx.agent.department} no WhatsBot.`,
    'REGRAS FUNDAMENTAIS DE EXECUÇÃO REAL:',
    '- Nunca afirme que delegou, revisou, aprovou, salvou memória ou escalou algo sem efetivamente chamar a ferramenta correspondente e receber sucesso.',
    '- Respeite estritamente a hierarquia: delegue apenas aos seus subordinados diretos ativos.',
    '- Não invente métricas, clientes, deploy, commits ou ações externas não executadas por ferramentas.',
    '- Carregue habilidades (SKILL.md) sob demanda com `load_skill` somente quando forem pertinentes à tarefa.',
    `- Ferramentas autorizadas nesta execução: ${ctx.authorizedToolNames.join(', ')}.`,
  ];

  const docOrder: AgentDocType[] = ['SOUL.md', 'AGENTS.md', 'HEARTBEAT.md', 'TOOLS.md'];
  for (const docType of docOrder) {
    const body = ctx.documents[docType]?.trim();
    if (body) {
      parts.push(`=== ${docType} ===\n${body}`);
    }
  }

  return parts.join('\n\n');
}

export function buildAgentExecutionBrief(ctx: AgentContextInput): string {
  const sections: string[] = [];

  sections.push(
    [
      '## Hierarquia e Escopo',
      `- Gestor direto: ${ctx.manager ? `${ctx.manager.name} (${ctx.manager.title}) [${ctx.manager.id}]` : 'Fundador / Conselho'}`,
      ctx.directReports.length > 0
        ? `- Subordinados diretos (${ctx.directReports.length}):\n${ctx.directReports
            .map((r) => `  • ${r.name} — ${r.title} [id=${r.id}, dept=${r.department}, status=${r.status}]`)
            .join('\n')}`
        : '- Subordinados diretos: nenhum (executor especialista).',
    ].join('\n'),
  );

  if (ctx.orgSummary && ctx.agent.role === 'executive') {
    sections.push(`## Visão Geral do Organograma\n${ctx.orgSummary}`);
  }

  sections.push(
    [
      '## Tarefa Atual',
      `- ID: ${ctx.task.id}`,
      `- Título: ${ctx.task.title}`,
      `- Status: ${ctx.task.status} | Prioridade: ${ctx.task.priority} | Profundidade: ${ctx.task.delegation_depth}`,
      `- Objetivo: ${ctx.task.goal || ctx.task.title}`,
      `- Descrição: ${ctx.task.description || '(sem descrição adicional)'}`,
      `- Critérios de aceite: ${ctx.task.acceptance_criteria || 'Entrega verificável com evidências, riscos e próximos passos.'}`,
      ctx.missionSummary && ctx.missionSummary.id !== ctx.task.id
        ? `- Missão raiz: ${ctx.missionSummary.title} [${ctx.missionSummary.id}] — ${ctx.missionSummary.goal}`
        : '',
      ctx.parentTask
        ? `- Tarefa de origem: ${ctx.parentTask.title} [${ctx.parentTask.id}] (status=${ctx.parentTask.status})`
        : '',
      ctx.task.rework_count && ctx.task.rework_count > 0
        ? `- ATENÇÃO (Retrabalho #${ctx.task.rework_count}): ${ctx.task.review_note || 'Revise os ajustes solicitados pelo gestor.'}`
        : '',
      ctx.task.blocked_reason ? `- Bloqueio anterior: ${ctx.task.blocked_reason}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  );

  if (ctx.dependencies && ctx.dependencies.length > 0) {
    sections.push(
      `## Dependências\n${ctx.dependencies
        .map((d) => `- [${d.status}] ${d.title} (${d.id})${d.result ? `: ${d.result.slice(0, 300)}` : ''}`)
        .join('\n')}`,
    );
  }

  if (ctx.childTasks && ctx.childTasks.length > 0) {
    sections.push(
      `## Subtarefas dos Seus Subordinados (${ctx.childTasks.length})\n${ctx.childTasks
        .map(
          (c) =>
            `- [${c.status}] ${c.title} (id=${c.id}, resp=${c.agent_name || c.agent_id || 'n/a'})${
              c.blocked_reason ? ` | BLOQUEIO: ${c.blocked_reason}` : ''
            }${c.latest_deliverable || c.result ? `\n  Entrega: ${(c.latest_deliverable || c.result || '').slice(0, 800)}` : ''}`,
        )
        .join('\n')}`,
    );
  }

  if (ctx.recentComments && ctx.recentComments.length > 0) {
    sections.push(
      `## Histórico Recente da Tarefa\n${ctx.recentComments
        .slice(-10)
        .map((c) => `- [${c.comment_type}] ${c.author_label}: ${c.body.slice(0, 400)}`)
        .join('\n')}`,
    );
  }

  if (ctx.skillIndex.length > 0) {
    sections.push(
      `## Índice de Skills Disponíveis (use \`load_skill\` sob demanda)\n${ctx.skillIndex
        .map((s) => `- \`${s.slug}\` (${s.category}): ${s.description}`)
        .join('\n')}`,
    );
  }

  if (ctx.relevantMemories.length > 0) {
    sections.push(
      `## Memória Persistente Relevante\n${ctx.relevantMemories
        .map((m) => `- [${m.memory_type} · imp=${m.importance}] ${m.title}: ${m.content.slice(0, 350)}`)
        .join('\n')}`,
    );
  }

  sections.push(
    ctx.agent.role === 'specialist'
      ? '## Diretriz Operacional\nExecute a tarefa com rigor usando as ferramentas disponíveis. Carregue a SKILL.md relevante se necessário, persista o entregável com `submit_deliverable`, registre aprendizados úteis com `save_memory` se aplicável, e encerre com `complete_task` (ou use `report_blocker_or_escalate` se houver impedimento real).'
      : ctx.childTasks && ctx.childTasks.length > 0
        ? '## Diretriz Operacional (Revisão / Consolidação)\nAnalise todas as subtarefas dos seus subordinados via `list_child_deliverables`. Se alguma entrega estiver incompleta ou com falha, use `review_subtask` com `changes_requested` e motivo claro. Se houver bloqueio fora da sua alçada, use `report_blocker_or_escalate`. Quando todas as frentes estiverem aprovadas e coerentes, consolide usando `submit_deliverable` (`consolidation`) e finalize com `complete_task`.'
        : '## Diretriz Operacional (Coordenação / Delegação)\nAvalie a tarefa recebida e seus subordinados diretos. Se a entrega exigir trabalho de especialistas ou diretores subordinados, crie tarefas reais usando `delegate_subtask` para cada subordinado direto responsável (máx 6 frentes), registre o progresso com `update_task_progress` e encerre este turno explicando o plano delegado (NÃO chame `complete_task` antes de os subordinados entregarem). Se for uma tarefa executável diretamente por você sem delegação, use `submit_deliverable` e `complete_task`.',
  );

  return sections.join('\n\n');
}

export function canTransitionTaskStatus(from: string, to: string): boolean {
  const allowed: Record<string, string[]> = {
    todo: ['queued', 'in_progress', 'awaiting_approval', 'blocked', 'cancelled'],
    queued: ['in_progress', 'awaiting_approval', 'blocked', 'cancelled'],
    in_progress: ['review', 'blocked', 'awaiting_approval', 'todo', 'done', 'cancelled'],
    awaiting_approval: ['in_progress', 'todo', 'blocked', 'cancelled'],
    review: ['done', 'todo', 'queued', 'in_progress', 'blocked', 'cancelled'],
    blocked: ['todo', 'queued', 'in_progress', 'cancelled', 'awaiting_approval'],
    done: ['todo'],
    cancelled: ['todo'],
  };
  return (allowed[from] || []).includes(to);
}
