import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Bot,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  DollarSign,
  FileText,
  GitBranch,
  HeartPulse,
  Layers,
  ListTodo,
  MessageSquare,
  Network,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { api } from '../services/api';

type AgentRow = {
  id: string;
  name: string;
  title: string;
  role: 'executive' | 'manager' | 'specialist';
  department: string;
  reports_to: string | null;
  status: 'active' | 'paused' | 'archived';
  model: string;
  instructions: string;
  soul: string;
  capabilities?: string;
  heartbeat_enabled?: boolean;
  heartbeat_interval_sec?: number;
  wake_on_assignment?: boolean;
  wake_on_demand?: boolean;
  monthly_budget_usd?: number | string;
  last_heartbeat_at?: string | null;
  open_tasks?: number;
  blocked_tasks?: number;
  direct_reports_count?: number;
  docs_count?: number;
  skills_count?: number;
  memory_count?: number;
  total_tokens?: number | string;
  estimated_cost_usd?: number | string;
};

type TaskRow = {
  id: string;
  title: string;
  description: string;
  goal?: string;
  status: string;
  priority: string;
  agent_id: string | null;
  agent_name?: string;
  agent_title?: string;
  agent_role?: string;
  agent_department?: string;
  created_by_name?: string;
  parent_task_id?: string | null;
  mission_id?: string | null;
  delegation_depth?: number;
  progress_pct?: number;
  attempt_count?: number;
  max_attempts?: number;
  rework_count?: number;
  escalation_level?: string;
  escalated_to_agent_id?: string | null;
  blocked_reason?: string;
  review_note?: string;
  result?: string;
  children_count?: number;
  deliverables_count?: number;
  created_at?: string;
  updated_at?: string;
};

type SkillRow = {
  id: string;
  slug: string;
  name: string;
  description: string;
  instructions: string;
  requirements?: string;
  required_tools?: string[];
  examples?: string;
  restrictions?: string;
  quality_criteria?: string;
  category: string;
  active: boolean;
  bound_agents?: Array<{ id: string; name: string; title: string }>;
};

type TelemetrySummary = {
  agents: { total: number; active: number; paused: number; managers: number };
  tasks: {
    total: number;
    active_missions: number;
    executing_or_queued: number;
    blocked: number;
    escalations: number;
    in_review: number;
  };
  runs: {
    total_runs: number;
    running_now: number;
    failed_runs: number;
    total_tokens: string | number;
    total_cost_usd: string | number;
  };
  approvalsPending: number;
};

const DOC_TYPES = ['AGENTS.md', 'SOUL.md', 'HEARTBEAT.md', 'TOOLS.md'] as const;

const STATUS_LABEL: Record<string, string> = {
  active: 'Ativo',
  paused: 'Pausado',
  archived: 'Arquivado',
  todo: 'A fazer',
  queued: 'Na fila',
  in_progress: 'Em execução',
  blocked: 'Bloqueado',
  awaiting_approval: 'Aguardando aprovação',
  review: 'Em revisão',
  done: 'Concluído',
  cancelled: 'Cancelado',
  succeeded: 'Sucesso',
  failed: 'Falhou',
  running: 'Rodando',
  pending: 'Pendente',
  approved: 'Aprovado',
  rejected: 'Rejeitado',
  revision_requested: 'Revisão solicitada',
};

const STATUS_STYLE: Record<string, string> = {
  active: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
  paused: 'text-amber-300 bg-amber-500/10 border-amber-500/30',
  archived: 'text-zinc-400 bg-zinc-800 border-zinc-700',
  todo: 'text-zinc-300 bg-zinc-800 border-zinc-700',
  queued: 'text-sky-300 bg-sky-500/10 border-sky-500/30',
  in_progress: 'text-amber-300 bg-amber-500/10 border-amber-500/30',
  blocked: 'text-rose-300 bg-rose-500/10 border-rose-500/30',
  awaiting_approval: 'text-violet-300 bg-violet-500/10 border-violet-500/30',
  review: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30',
  done: 'text-emerald-400 bg-emerald-500/15 border-emerald-500/40',
  cancelled: 'text-zinc-500 bg-zinc-900 border-zinc-800',
  succeeded: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
  failed: 'text-rose-300 bg-rose-500/10 border-rose-500/30',
  running: 'text-amber-300 bg-amber-500/10 border-amber-500/30',
  pending: 'text-amber-300 bg-amber-500/10 border-amber-500/30',
  approved: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
  rejected: 'text-rose-300 bg-rose-500/10 border-rose-500/30',
  revision_requested: 'text-sky-300 bg-sky-500/10 border-sky-500/30',
};

const ROLE_LABEL: Record<string, string> = {
  executive: 'Executivo',
  manager: 'Diretor',
  specialist: 'Especialista',
};

function fmtUsd(value: unknown): string {
  const n = Number(value || 0);
  if (!Number.isFinite(n)) return '$0.00';
  return n < 0.01 && n > 0 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
}

function fmtDate(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium border rounded-md ${STATUS_STYLE[status] || STATUS_STYLE.todo}`}>
      {STATUS_LABEL[status] || status}
    </span>
  );
}

export const AgentsView: React.FC = () => {
  const [agents, setAgents] = useState<AgentRow[]>([]);
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [runs, setRuns] = useState<any[]>([]);
  const [approvals, setApprovals] = useState<any[]>([]);
  const [activity, setActivity] = useState<any[]>([]);
  const [skills, setSkills] = useState<SkillRow[]>([]);
  const [telemetry, setTelemetry] = useState<TelemetrySummary | null>(null);

  const [tab, setTab] = useState<'org' | 'missions' | 'approvals' | 'skills' | 'runs' | 'activity'>('org');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Filters
  const [agentQuery, setAgentQuery] = useState('');
  const [missionFilter, setMissionFilter] = useState<'all' | 'active' | 'blocked' | 'review' | 'done'>('all');

  // Mission Tree Drilldown
  const [selectedMissionId, setSelectedMissionId] = useState<string | null>(null);
  const [missionTree, setMissionTree] = useState<any | null>(null);
  const [treeLoading, setTreeLoading] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [commentTaskId, setCommentTaskId] = useState<string | null>(null);
  const [reviewNote, setReviewNote] = useState('');

  // Approval Notes
  const [approvalNotes, setApprovalNotes] = useState<Record<string, string>>({});

  // New Mission Modal
  const [missionOpen, setMissionOpen] = useState(false);
  const [mTitle, setMTitle] = useState('');
  const [mDesc, setMDesc] = useState('');
  const [mGoal, setMGoal] = useState('');
  const [mCriteria, setMCriteria] = useState('');
  const [mAssignee, setMAssignee] = useState('wb-ceo');
  const [mPriority, setMPriority] = useState('high');
  const [mExecuteNow, setMExecuteNow] = useState(true);

  // New Agent Modal
  const [newOpen, setNewOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newDept, setNewDept] = useState('Geral');
  const [newRole, setNewRole] = useState<'specialist' | 'manager'>('specialist');
  const [newManager, setNewManager] = useState('wb-ceo');
  const [newInstructions, setNewInstructions] = useState('');

  // Skill Modal
  const [skillOpen, setSkillOpen] = useState(false);
  const [editingSkill, setEditingSkill] = useState<SkillRow | null>(null);
  const [skillDraft, setSkillDraft] = useState({
    slug: '',
    name: '',
    category: 'engineering',
    description: '',
    instructions: '',
    requirements: '',
    examples: '',
    restrictions: '',
    quality_criteria: '',
    required_tools: '',
    active: true,
  });

  // Agent Drawer
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [agentDetail, setAgentDetail] = useState<any | null>(null);
  const [drawerTab, setDrawerTab] = useState<'profile' | 'docs' | 'skills' | 'memory' | 'history'>('profile');
  const [profileDraft, setProfileDraft] = useState<any>({});
  const [activeDocType, setActiveDocType] = useState<typeof DOC_TYPES[number]>('AGENTS.md');
  const [docContent, setDocContent] = useState('');
  const [memQuery, setMemQuery] = useState('');
  const [memTitle, setMemTitle] = useState('');
  const [memContent, setMemContent] = useState('');
  const [memType, setMemType] = useState('learning');
  const [memImportance, setMemImportance] = useState(3);
  const [memTags, setMemTags] = useState('');

  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const [a, t, r, p, x, sk, tel] = await Promise.all([
        api.getAgents(),
        api.getAgentTasks(),
        api.getAgentRuns(),
        api.getAgentApprovals(),
        api.getAgentActivity(),
        api.getAgentSkills(),
        api.getAgentTelemetry(),
      ]);
      setAgents(a);
      setTasks(t);
      setRuns(r);
      setApprovals(p);
      setActivity(x);
      setSkills(sk);
      setTelemetry(tel);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao carregar o sistema operacional de agentes.');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const loadMissionTree = useCallback(async (taskId: string) => {
    setSelectedMissionId(taskId);
    setTreeLoading(true);
    try {
      const tree = await api.getAgentTaskTree(taskId);
      setMissionTree(tree);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao carregar árvore de delegação.');
    } finally {
      setTreeLoading(false);
    }
  }, []);

  const openAgentDrawer = useCallback(async (agentId: string, initialTab: typeof drawerTab = 'profile') => {
    setSelectedAgentId(agentId);
    setDrawerTab(initialTab);
    setError('');
    try {
      const detail = await api.getAgentDetail(agentId);
      setAgentDetail(detail);
      setProfileDraft({ ...detail.agent });
      const firstDoc = detail.documents?.find((d: any) => d.doc_type === 'AGENTS.md');
      setActiveDocType('AGENTS.md');
      setDocContent(firstDoc?.content || '');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao carregar detalhes do agente.');
    }
  }, []);

  const reloadAgentDetail = useCallback(async (agentId: string) => {
    const detail = await api.getAgentDetail(agentId);
    setAgentDetail(detail);
    setProfileDraft({ ...detail.agent });
    const doc = detail.documents?.find((d: any) => d.doc_type === activeDocType);
    setDocContent(doc?.content || '');
  }, [activeDocType]);

  const switchDoc = (docType: typeof DOC_TYPES[number]) => {
    setActiveDocType(docType);
    const doc = agentDetail?.documents?.find((d: any) => d.doc_type === docType);
    setDocContent(doc?.content || '');
  };

  const handleSaveProfile = async () => {
    if (!selectedAgentId) return;
    setBusy(true);
    setError('');
    try {
      await api.updateAgent(selectedAgentId, {
        name: profileDraft.name,
        title: profileDraft.title,
        department: profileDraft.department,
        model: profileDraft.model,
        capabilities: profileDraft.capabilities,
        instructions: profileDraft.instructions,
        soul: profileDraft.soul,
        reports_to: profileDraft.reports_to || null,
        status: profileDraft.status,
        wake_on_assignment: Boolean(profileDraft.wake_on_assignment),
        wake_on_demand: Boolean(profileDraft.wake_on_demand),
        heartbeat_enabled: Boolean(profileDraft.heartbeat_enabled),
        heartbeat_interval_sec: Number(profileDraft.heartbeat_interval_sec || 0),
        monthly_budget_usd: Number(profileDraft.monthly_budget_usd || 0),
      });
      setNotice('Perfil e governança atualizados.');
      await Promise.all([refresh(), reloadAgentDetail(selectedAgentId)]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao salvar perfil.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDoc = async () => {
    if (!selectedAgentId) return;
    setBusy(true);
    setError('');
    try {
      await api.updateAgentDocument(selectedAgentId, activeDocType, docContent);
      setNotice(`${activeDocType} salvo com nova versão.`);
      await reloadAgentDetail(selectedAgentId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao salvar documento.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleSkillBinding = async (skillId: string, bound: boolean) => {
    if (!selectedAgentId) return;
    setBusy(true);
    setError('');
    try {
      if (bound) {
        await api.unbindAgentSkill(selectedAgentId, skillId);
        setNotice('Skill desvinculada do agente.');
      } else {
        await api.bindAgentSkill(selectedAgentId, skillId);
        setNotice('Skill vinculada ao agente.');
      }
      await Promise.all([reloadAgentDetail(selectedAgentId), refresh()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao atualizar vínculo da skill.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAgentId || !memTitle.trim() || !memContent.trim()) return;
    setBusy(true);
    setError('');
    try {
      await api.createAgentMemory(selectedAgentId, {
        memory_type: memType,
        title: memTitle.trim(),
        content: memContent.trim(),
        importance: memImportance,
        tags: memTags.split(',').map((t) => t.trim()).filter(Boolean),
      });
      setMemTitle('');
      setMemContent('');
      setMemTags('');
      setNotice('Memória registrada.');
      await Promise.all([reloadAgentDetail(selectedAgentId), refresh()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao registrar memória.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteMemory = async (memId: string) => {
    if (!selectedAgentId) return;
    setBusy(true);
    setError('');
    try {
      await api.deleteAgentMemory(selectedAgentId, memId);
      setNotice('Memória removida.');
      await Promise.all([reloadAgentDetail(selectedAgentId), refresh()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao excluir memória.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateMission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mTitle.trim()) return;
    setBusy(true);
    setError('');
    try {
      const created = await api.createAgentTask({
        title: mTitle.trim(),
        description: mDesc.trim(),
        goal: mGoal.trim() || mTitle.trim(),
        acceptanceCriteria: mCriteria.trim() || undefined,
        agentId: mAssignee,
        priority: mPriority,
        autoExecute: true,
        executeImmediately: mExecuteNow,
      });
      setMissionOpen(false);
      setMTitle('');
      setMDesc('');
      setMGoal('');
      setMCriteria('');
      setNotice(
        mExecuteNow
          ? `Missão criada e executada em cascata (${created.status}).`
          : 'Missão criada na fila para execução pelo heartbeat.',
      );
      setTab('missions');
      await refresh();
      await loadMissionTree(created.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao criar missão.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.createAgent({
        name: newName,
        title: newTitle,
        department: newDept,
        role: newRole,
        reports_to: newManager,
        instructions: newInstructions,
        model: 'gemini-helium',
      });
      setNewOpen(false);
      setNewName('');
      setNewTitle('');
      setNewInstructions('');
      setNotice('Agente criado com documentos padrão (AGENTS/SOUL/HEARTBEAT/TOOLS).');
      await refresh();
      setTab('org');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao criar agente.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunHeartbeat = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await api.runAgentHeartbeat();
      if (!res.acquired) {
        setNotice('Heartbeat já está em execução em outra instância.');
      } else {
        setNotice(
          `Heartbeat concluído: ${res.recoveredRuns || 0} stale recuperado(s), ${res.unlockedDependencies || 0} dependência(s) liberada(s), ${res.wokenTasks?.length || 0} tarefa(s) acordada(s).`,
        );
      }
      await refresh();
      if (selectedMissionId) await loadMissionTree(selectedMissionId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao executar heartbeat.');
    } finally {
      setBusy(false);
    }
  };

  const handleTaskAction = async (taskId: string, action: 'execute' | 'plan' | 'wake' | 'approve' | 'changes' | 'reject' | 'escalate') => {
    setBusy(true);
    setError('');
    try {
      if (action === 'execute') {
        await api.executeAgentTask(taskId, true);
        setNotice('Execução autônoma concluída.');
      } else if (action === 'plan') {
        await api.planAgentTask(taskId, true);
        setNotice('Planejamento e delegação concluídos.');
      } else if (action === 'wake') {
        await api.wakeAgentTask(taskId);
        setNotice('Wake solicitado para o próximo ciclo.');
      } else if (action === 'approve') {
        await api.reviewAgentTask(taskId, 'approved', reviewNote || 'Critérios atendidos.');
        setReviewNote('');
        setNotice('Entrega aprovada.');
      } else if (action === 'changes') {
        await api.reviewAgentTask(taskId, 'changes_requested', reviewNote || 'Revisar entregável conforme critérios.');
        setReviewNote('');
        setNotice('Ajustes solicitados; tarefa reenfileirada para retrabalho.');
      } else if (action === 'reject') {
        await api.reviewAgentTask(taskId, 'rejected', reviewNote || 'Rejeitada na revisão.');
        setReviewNote('');
        setNotice('Entrega rejeitada.');
      } else if (action === 'escalate') {
        await api.escalateAgentTask(taskId, reviewNote || 'Bloqueio reportado manualmente pelo fundador.');
        setReviewNote('');
        setNotice('Bloqueio escalado na cadeia hierárquica.');
      }
      await refresh();
      if (selectedMissionId) await loadMissionTree(selectedMissionId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao executar ação na tarefa.');
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleAddComment = async (taskId: string) => {
    if (!commentText.trim()) return;
    setBusy(true);
    setError('');
    try {
      await api.addAgentTaskComment(taskId, commentText.trim(), 'comment');
      setCommentText('');
      setCommentTaskId(null);
      setNotice('Comentário registrado.');
      if (selectedMissionId) await loadMissionTree(selectedMissionId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao comentar.');
    } finally {
      setBusy(false);
    }
  };

  const handleApprovalDecision = async (approvalId: string, decision: 'approved' | 'revision_requested' | 'rejected') => {
    setBusy(true);
    setError('');
    try {
      await api.decideAgentApproval(approvalId, decision, approvalNotes[approvalId] || '');
      setNotice(
        decision === 'approved'
          ? 'Aprovação concedida e execução em cascata disparada.'
          : decision === 'revision_requested'
            ? 'Revisão solicitada; tarefa devolvida à fila.'
            : 'Solicitação rejeitada.',
      );
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao registrar decisão.');
    } finally {
      setBusy(false);
    }
  };

  const openSkillModal = (skill?: SkillRow) => {
    if (skill) {
      setEditingSkill(skill);
      setSkillDraft({
        slug: skill.slug,
        name: skill.name,
        category: skill.category,
        description: skill.description,
        instructions: skill.instructions,
        requirements: skill.requirements || '',
        examples: skill.examples || '',
        restrictions: skill.restrictions || '',
        quality_criteria: skill.quality_criteria || '',
        required_tools: Array.isArray(skill.required_tools) ? skill.required_tools.join(', ') : '',
        active: skill.active,
      });
    } else {
      setEditingSkill(null);
      setSkillDraft({
        slug: '',
        name: '',
        category: 'engineering',
        description: '',
        instructions: '',
        requirements: '',
        examples: '',
        restrictions: '',
        quality_criteria: '',
        required_tools: '',
        active: true,
      });
    }
    setSkillOpen(true);
  };

  const handleSaveSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const payload = {
        ...skillDraft,
        required_tools: skillDraft.required_tools.split(',').map((t) => t.trim()).filter(Boolean),
      };
      if (editingSkill) {
        await api.updateAgentSkill(editingSkill.id, payload);
        setNotice(`Skill ${skillDraft.name} atualizada.`);
      } else {
        await api.createAgentSkill(payload);
        setNotice(`Skill ${skillDraft.name} criada.`);
      }
      setSkillOpen(false);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao salvar skill.');
    } finally {
      setBusy(false);
    }
  };

  const rootMissions = useMemo(() => {
    const roots = tasks.filter((t) => !t.parent_task_id);
    if (missionFilter === 'all') return roots;
    if (missionFilter === 'active') return roots.filter((t) => !['done', 'cancelled'].includes(t.status));
    if (missionFilter === 'blocked') return roots.filter((t) => t.status === 'blocked');
    if (missionFilter === 'review') return roots.filter((t) => t.status === 'review');
    return roots.filter((t) => t.status === 'done');
  }, [tasks, missionFilter]);

  const filteredMemory = useMemo(() => {
    const list: any[] = agentDetail?.memory || [];
    if (!memQuery.trim()) return list;
    const q = memQuery.toLowerCase();
    return list.filter(
      (m) =>
        String(m.title || '').toLowerCase().includes(q) ||
        String(m.content || '').toLowerCase().includes(q) ||
        JSON.stringify(m.tags || []).toLowerCase().includes(q),
    );
  }, [agentDetail, memQuery]);

  const renderOrgNode = (a: AgentRow): React.ReactNode => {
    const children = agents.filter((x) => x.reports_to === a.id);
    const matchesSearch =
      !agentQuery.trim() ||
      `${a.name} ${a.title} ${a.department}`.toLowerCase().includes(agentQuery.toLowerCase());
    return (
      <div key={a.id} className="flex flex-col items-center">
        <button
          onClick={() => void openAgentDrawer(a.id)}
          className={`w-64 rounded-xl border p-3.5 text-left transition hover:border-emerald-500/60 ${
            a.role === 'executive'
              ? 'border-emerald-500/50 bg-emerald-500/[0.06]'
              : a.role === 'manager'
                ? 'border-zinc-700 bg-zinc-900/90'
                : 'border-zinc-800 bg-[#111113]'
          } ${matchesSearch ? 'opacity-100' : 'opacity-35'}`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className={`p-1.5 rounded-lg border ${a.role === 'executive' ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400' : 'bg-zinc-800 border-zinc-700 text-zinc-300'}`}>
                <Bot size={14} />
              </div>
              <div className="min-w-0">
                <b className="block text-sm text-zinc-100 truncate">{a.name}</b>
                <span className="block text-[11px] text-zinc-400 truncate">{a.title}</span>
              </div>
            </div>
            <StatusBadge status={a.status} />
          </div>
          <div className="flex items-center justify-between mt-3 pt-2.5 border-t border-zinc-800/80 text-[11px] text-zinc-400">
            <span className="truncate">{a.department}</span>
            <div className="flex items-center gap-2 shrink-0">
              {Number(a.blocked_tasks || 0) > 0 && (
                <span className="text-rose-400 font-medium">{a.blocked_tasks} bloq.</span>
              )}
              <span title="Tarefas abertas">{a.open_tasks || 0} tar.</span>
              <span title="Subordinados diretos">{a.direct_reports_count || 0} rep.</span>
            </div>
          </div>
          <div className="flex items-center gap-2 mt-1.5 text-[10px] text-zinc-500">
            <span>{a.docs_count || 0} docs</span>
            <span>·</span>
            <span>{a.skills_count || 0} skills</span>
            <span>·</span>
            <span>{a.memory_count || 0} mem.</span>
            <span>·</span>
            <span>{fmtUsd(a.estimated_cost_usd)}</span>
          </div>
        </button>
        {children.length > 0 && (
          <>
            <div className="h-5 border-l border-zinc-700" />
            <div className="flex flex-wrap justify-center gap-3 border-t border-zinc-800 pt-4 px-2">
              {children.map(renderOrgNode)}
            </div>
          </>
        )}
      </div>
    );
  };

  const renderTreeNode = (node: any, depth = 0): React.ReactNode => {
    const task: TaskRow = node;
    const deliverables: any[] = node.deliverables || [];
    const comments: any[] = node.comments || [];
    const dependencies: any[] = node.dependencies || [];
    const children: any[] = node.children || [];

    return (
      <div
        key={task.id}
        className={`rounded-xl border border-zinc-800 bg-[#141417] p-4 ${depth > 0 ? 'ml-5 mt-3 border-l-2 border-l-emerald-500/40' : ''}`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-mono text-zinc-500">N{task.delegation_depth ?? depth}</span>
              <b className="text-sm text-zinc-100">{task.title}</b>
              <StatusBadge status={task.status} />
              {task.escalation_level && task.escalation_level !== 'none' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium border rounded-md border-rose-500/40 bg-rose-500/10 text-rose-300">
                  <ShieldAlert size={11} /> Escalada: {task.escalation_level}
                </span>
              )}
              {Number(task.rework_count || 0) > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] border rounded-md border-amber-500/30 bg-amber-500/10 text-amber-300">
                  <RotateCcw size={10} /> Retrabalho #{task.rework_count}
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-400 mt-1">
              {task.agent_name || '—'} ({task.agent_title || 'Sem cargo'}) · prioridade {task.priority} · tentativa {task.attempt_count || 0}/{task.max_attempts || 3} · {task.progress_pct ?? 0}%
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {['todo', 'queued'].includes(task.status) && (
              <button
                disabled={busy}
                onClick={() => void handleTaskAction(task.id, ['executive', 'manager'].includes(task.agent_role || '') ? 'plan' : 'execute')}
                className="px-2.5 py-1.5 rounded-lg bg-emerald-500 text-zinc-950 text-xs font-semibold hover:bg-emerald-400 disabled:opacity-50"
              >
                <Play size={11} className="inline mr-1" />
                {['executive', 'manager'].includes(task.agent_role || '') ? 'Executar cascata' : 'Executar'}
              </button>
            )}
            {['todo', 'queued', 'in_progress'].includes(task.status) && (
              <button
                disabled={busy}
                onClick={() => void handleTaskAction(task.id, 'wake')}
                className="px-2 py-1.5 rounded-lg border border-zinc-700 text-zinc-300 text-xs hover:bg-zinc-800"
              >
                Wake
              </button>
            )}
            {task.status === 'review' && (
              <>
                <button
                  disabled={busy}
                  onClick={() => void handleTaskAction(task.id, 'approve')}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-500 text-zinc-950 text-xs font-semibold"
                >
                  Aprovar
                </button>
                <button
                  disabled={busy}
                  onClick={() => void handleTaskAction(task.id, 'changes')}
                  className="px-2.5 py-1.5 rounded-lg border border-amber-500/40 text-amber-300 text-xs"
                >
                  Pedir ajustes
                </button>
              </>
            )}
            {task.status !== 'done' && task.status !== 'cancelled' && (
              <button
                disabled={busy}
                onClick={() => void handleTaskAction(task.id, 'escalate')}
                className="px-2 py-1.5 rounded-lg border border-rose-500/30 text-rose-300 text-xs hover:bg-rose-500/10"
              >
                Escalar
              </button>
            )}
            <button
              onClick={() => setCommentTaskId(commentTaskId === task.id ? null : task.id)}
              className="px-2 py-1.5 rounded-lg border border-zinc-700 text-zinc-400 text-xs hover:text-zinc-200"
            >
              <MessageSquare size={12} />
            </button>
          </div>
        </div>

        {task.description && <p className="text-xs text-zinc-300 mt-2">{task.description}</p>}
        {task.blocked_reason && (
          <div className="mt-2 p-2.5 rounded-lg border border-rose-500/30 bg-rose-950/30 text-xs text-rose-200">
            <AlertTriangle size={12} className="inline mr-1.5" />
            {task.blocked_reason}
          </div>
        )}
        {task.review_note && !task.blocked_reason && (
          <div className="mt-2 p-2 rounded-lg border border-amber-500/20 bg-amber-950/20 text-xs text-amber-200">
            Nota de revisão: {task.review_note}
          </div>
        )}

        {dependencies.length > 0 && (
          <div className="mt-2 text-[11px] text-zinc-400 flex flex-wrap gap-1.5 items-center">
            <span className="text-zinc-500">Depende de:</span>
            {dependencies.map((d) => (
              <span key={d.id} className="px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800">
                {d.title} ({STATUS_LABEL[d.status] || d.status})
              </span>
            ))}
          </div>
        )}

        {task.result && (
          <details className="mt-2.5">
            <summary className="text-xs text-emerald-400 cursor-pointer font-medium">Resultado consolidado</summary>
            <pre className="mt-2 p-3 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 whitespace-pre-wrap max-h-60 overflow-y-auto">
              {task.result}
            </pre>
          </details>
        )}

        {deliverables.length > 0 && (
          <details className="mt-2">
            <summary className="text-xs text-sky-400 cursor-pointer font-medium">
              Entregáveis versionados ({deliverables.length})
            </summary>
            <div className="mt-2 space-y-2">
              {deliverables.map((d) => (
                <div key={d.id} className="p-2.5 rounded-lg bg-zinc-950 border border-zinc-800">
                  <div className="flex items-center justify-between text-[11px]">
                    <b className="text-zinc-200">{d.title} · v{d.version}</b>
                    <StatusBadge status={d.status} />
                  </div>
                  <pre className="mt-1.5 text-xs text-zinc-300 whitespace-pre-wrap max-h-40 overflow-y-auto">{d.content}</pre>
                </div>
              ))}
            </div>
          </details>
        )}

        {comments.length > 0 && (
          <details className="mt-2">
            <summary className="text-xs text-zinc-400 cursor-pointer">
              Histórico e comentários ({comments.length})
            </summary>
            <div className="mt-2 space-y-1.5">
              {comments.map((c) => (
                <div key={c.id} className="p-2 rounded-lg bg-zinc-900/70 border border-zinc-800 text-xs">
                  <div className="flex justify-between text-[10px] text-zinc-500">
                    <span>{c.author_label} · {c.comment_type}</span>
                    <span>{fmtDate(c.created_at)}</span>
                  </div>
                  <p className="text-zinc-300 mt-1">{c.body}</p>
                </div>
              ))}
            </div>
          </details>
        )}

        {commentTaskId === task.id && (
          <div className="mt-3 flex gap-2">
            <input
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              placeholder="Registrar decisão ou orientação..."
              className="flex-1 px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-zinc-100"
            />
            <button
              disabled={busy}
              onClick={() => void handleAddComment(task.id)}
              className="px-3 py-1.5 rounded-lg bg-emerald-500 text-zinc-950 text-xs font-semibold"
            >
              Enviar
            </button>
          </div>
        )}

        {children.length > 0 && (
          <div className="mt-2">
            {children.map((ch) => renderTreeNode(ch, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <main className="h-full overflow-y-auto bg-[#09090B] text-zinc-100 p-5 md:p-7">
      <div className="max-w-[1520px] mx-auto space-y-5">
        <header className="flex flex-wrap justify-between items-start gap-4">
          <div>
            <p className="text-xs uppercase tracking-[0.18em] text-emerald-400 flex items-center gap-2 font-medium">
              <Network size={14} /> Sistema Operacional Multiagente · WhatsBot
            </p>
            <h1 className="text-2xl md:text-3xl font-semibold mt-1.5 tracking-tight">
              Central Executiva de Agentes
            </h1>
            <p className="text-sm text-zinc-400 mt-1">
              Hierarquia real, delegação autônoma em múltiplos níveis, ferramentas autorizadas, documentos persistentes, skills sob demanda e memória.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setMissionOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm bg-emerald-500 text-zinc-950 font-semibold hover:bg-emerald-400"
            >
              <Plus size={15} /> Nova missão
            </button>
            <button
              onClick={() => setNewOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm border border-zinc-700 bg-zinc-900 hover:bg-zinc-800"
            >
              <Users size={14} /> Novo agente
            </button>
            <button
              disabled={busy}
              onClick={() => void handleRunHeartbeat()}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50"
            >
              <HeartPulse size={14} className="text-emerald-400" /> Heartbeat
            </button>
            <button
              disabled={busy}
              onClick={() => void refresh()}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm border border-zinc-700 hover:bg-zinc-900"
            >
              <RefreshCw size={14} className={busy ? 'animate-spin' : ''} /> Atualizar
            </button>
          </div>
        </header>

        {/* Executive KPI strip */}
        <section className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          {[
            { icon: Users, label: 'Agentes ativos', value: `${telemetry?.agents.active ?? agents.filter((a) => a.status === 'active').length}/${telemetry?.agents.total ?? agents.length}` },
            { icon: Layers, label: 'Missões ativas', value: telemetry?.tasks.active_missions ?? 0 },
            { icon: Play, label: 'Fila / Execução', value: telemetry?.tasks.executing_or_queued ?? 0 },
            { icon: AlertTriangle, label: 'Bloqueios / Escal.', value: `${telemetry?.tasks.blocked ?? 0} (${telemetry?.tasks.escalations ?? 0})` },
            { icon: CheckCircle2, label: 'Aprovações pend.', value: telemetry?.approvalsPending ?? approvals.filter((p) => p.status === 'pending').length },
            { icon: DollarSign, label: 'Tokens / Custo est.', value: `${Number(telemetry?.runs.total_tokens || 0).toLocaleString('pt-BR')} · ${fmtUsd(telemetry?.runs.total_cost_usd)}` },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.label} className="rounded-xl bg-[#111113] border border-zinc-800 p-3.5">
                <div className="text-[11px] text-zinc-400 flex items-center justify-between gap-1">
                  <span>{item.label}</span>
                  <Icon size={14} className="text-emerald-400/80 shrink-0" />
                </div>
                <b className="text-lg font-semibold block mt-1.5 text-zinc-100 truncate">{item.value}</b>
              </div>
            );
          })}
        </section>

        {error && (
          <div className="p-3 rounded-lg border border-rose-900 bg-rose-950/40 text-rose-200 text-sm flex items-center justify-between gap-2">
            <span>{error}</span>
            <button onClick={() => setError('')}><X size={14} /></button>
          </div>
        )}
        {notice && (
          <div className="p-3 rounded-lg border border-emerald-900 bg-emerald-950/30 text-emerald-300 text-sm flex items-center justify-between gap-2">
            <span>{notice}</span>
            <button onClick={() => setNotice('')}><X size={14} /></button>
          </div>
        )}

        {/* Navigation tabs */}
        <nav className="flex flex-wrap gap-1 border-b border-zinc-800">
          {[
            { id: 'org', label: 'Organograma', icon: Network },
            { id: 'missions', label: 'Missões e Delegações', icon: GitBranch },
            { id: 'approvals', label: `Aprovações (${approvals.filter((p) => p.status === 'pending').length})`, icon: CheckCircle2 },
            { id: 'skills', label: `Skills (${skills.length})`, icon: BookOpen },
            { id: 'runs', label: 'Execuções & Custos', icon: Activity },
            { id: 'activity', label: 'Atividade', icon: Clock },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id as any)}
                className={`inline-flex items-center gap-2 px-4 py-3 text-sm border-b-2 transition ${
                  tab === t.id
                    ? 'border-emerald-400 text-zinc-100 font-medium'
                    : 'border-transparent text-zinc-500 hover:text-zinc-300'
                }`}
              >
                <Icon size={14} /> {t.label}
              </button>
            );
          })}
        </nav>

        {/* Tab: Org Chart */}
        {tab === 'org' && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative w-full max-w-sm">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
                <input
                  value={agentQuery}
                  onChange={(e) => setAgentQuery(e.target.value)}
                  placeholder="Filtrar agente por nome, cargo ou área..."
                  className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#111113] border border-zinc-800 text-sm text-zinc-100"
                />
              </div>
              <span className="text-xs text-zinc-500">Clique em qualquer agente para editar perfil, documentos (.md), skills e memória.</span>
            </div>
            <div className="rounded-xl border border-zinc-800 bg-[#111113] p-6 overflow-x-auto">
              <div className="min-w-max flex flex-col items-center">
                {agents.filter((a) => !a.reports_to).map(renderOrgNode)}
              </div>
            </div>
          </section>
        )}

        {/* Tab: Missions & Delegation Tree */}
        {tab === 'missions' && (
          <section className="grid xl:grid-cols-[380px_1fr] gap-4">
            <div className="space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {(['all', 'active', 'review', 'blocked', 'done'] as const).map((f) => (
                  <button
                    key={f}
                    onClick={() => setMissionFilter(f)}
                    className={`px-2.5 py-1 rounded-md text-xs border ${
                      missionFilter === f
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : 'bg-[#111113] border-zinc-800 text-zinc-400'
                    }`}
                  >
                    {f === 'all' ? 'Todas' : f === 'active' ? 'Ativas' : STATUS_LABEL[f] || f}
                  </button>
                ))}
              </div>
              <div className="space-y-2 max-h-[70vh] overflow-y-auto pr-1">
                {rootMissions.length === 0 && (
                  <div className="rounded-xl border border-dashed border-zinc-800 bg-[#111113] p-6 text-center text-sm text-zinc-500">
                    Nenhuma missão encontrada. Clique em <b>+ Nova missão</b> para iniciar uma operação hierárquica.
                  </div>
                )}
                {rootMissions.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => void loadMissionTree(m.id)}
                    className={`w-full text-left rounded-xl border p-3.5 transition ${
                      selectedMissionId === m.id
                        ? 'border-emerald-500/60 bg-emerald-500/[0.06]'
                        : 'border-zinc-800 bg-[#111113] hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <b className="text-sm text-zinc-100 line-clamp-2">{m.title}</b>
                      <StatusBadge status={m.status} />
                    </div>
                    <p className="text-xs text-zinc-400 mt-1.5">
                      {m.agent_name || '—'} · {m.agent_title || 'Sem responsável'}
                    </p>
                    <div className="flex items-center justify-between text-[11px] text-zinc-500 mt-2">
                      <span>{m.children_count || 0} subtarefa(s) · {m.deliverables_count || 0} entrega(s)</span>
                      <span>{m.progress_pct ?? 0}%</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-[#111113] p-5 min-h-[420px]">
              {!selectedMissionId && (
                <div className="h-full flex flex-col items-center justify-center text-center text-zinc-500 py-20">
                  <GitBranch size={28} className="mb-3 text-zinc-700" />
                  <p className="text-sm">Selecione uma missão à esquerda para inspecionar a árvore completa de delegação, entregáveis e revisões.</p>
                </div>
              )}
              {selectedMissionId && treeLoading && (
                <div className="py-16 text-center text-sm text-zinc-400">
                  <RefreshCw size={18} className="inline animate-spin mr-2" /> Carregando árvore de execução...
                </div>
              )}
              {selectedMissionId && !treeLoading && missionTree && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-zinc-800">
                    <div>
                      <p className="text-[11px] uppercase tracking-widest text-emerald-400">Árvore de Delegação</p>
                      <h2 className="text-lg font-semibold">{missionTree.title}</h2>
                    </div>
                    <input
                      value={reviewNote}
                      onChange={(e) => setReviewNote(e.target.value)}
                      placeholder="Nota opcional para revisão/escalada..."
                      className="px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-zinc-100 w-72"
                    />
                  </div>
                  {renderTreeNode(missionTree, 0)}
                </div>
              )}
            </div>
          </section>
        )}

        {/* Tab: Approvals */}
        {tab === 'approvals' && (
          <section className="space-y-3">
            {approvals.length === 0 && (
              <div className="rounded-xl border border-dashed border-zinc-800 bg-[#111113] p-8 text-center text-sm text-zinc-500">
                Nenhuma aprovação pendente ou registrada.
              </div>
            )}
            {approvals.map((p) => {
              const payload = typeof p.payload === 'string' ? JSON.parse(p.payload) : p.payload || {};
              return (
                <article key={p.id} className="rounded-xl border border-zinc-800 bg-[#111113] p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <b className="text-sm text-zinc-100">{p.title}</b>
                        <StatusBadge status={p.status} />
                      </div>
                      <p className="text-xs text-zinc-400 mt-1">
                        Solicitante: {p.requester_name || p.requester_title || 'Agente'} · Tarefa: {p.task_title || '—'} · {fmtDate(p.created_at)}
                      </p>
                    </div>
                  </div>
                  {p.summary && <p className="text-sm text-zinc-300 mt-3">{p.summary}</p>}
                  {Array.isArray(payload?.workstreams) && payload.workstreams.length > 0 && (
                    <div className="mt-3 space-y-2">
                      {payload.workstreams.map((w: any, idx: number) => (
                        <div key={idx} className="rounded-lg bg-zinc-900 border border-zinc-800 p-3">
                          <b className="text-xs text-zinc-100">{w.title}</b>
                          <p className="text-xs text-zinc-400 mt-1">{w.description}</p>
                          <small className="text-zinc-500">
                            Responsável: {agents.find((a) => a.id === w.agentId)?.title || w.agentId} · {w.priority}
                          </small>
                        </div>
                      ))}
                    </div>
                  )}
                  {p.decision_note && (
                    <p className="mt-3 text-xs text-zinc-400">Nota da decisão: {p.decision_note}</p>
                  )}
                  {['pending', 'revision_requested'].includes(p.status) && (
                    <div className="mt-4 flex flex-wrap gap-2 items-center">
                      <input
                        value={approvalNotes[p.id] || ''}
                        onChange={(e) => setApprovalNotes((prev) => ({ ...prev, [p.id]: e.target.value }))}
                        placeholder="Observação da decisão..."
                        className="flex-1 min-w-[220px] px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-zinc-100"
                      />
                      <button
                        disabled={busy}
                        onClick={() => void handleApprovalDecision(p.id, 'approved')}
                        className="px-4 py-2 rounded-lg bg-emerald-500 text-zinc-950 text-xs font-semibold"
                      >
                        Aprovar e disparar
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => void handleApprovalDecision(p.id, 'revision_requested')}
                        className="px-3 py-2 rounded-lg border border-sky-500/40 text-sky-300 text-xs"
                      >
                        Pedir revisão
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => void handleApprovalDecision(p.id, 'rejected')}
                        className="px-3 py-2 rounded-lg border border-rose-900 text-rose-300 text-xs"
                      >
                        Rejeitar
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </section>
        )}

        {/* Tab: Skills Library */}
        {tab === 'skills' && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-zinc-400">
                Biblioteca reutilizável de <b>SKILL.md</b> carregada sob demanda pelos agentes via ferramenta <code className="text-emerald-400">load_skill</code>.
              </p>
              <button
                onClick={() => openSkillModal()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-500 text-zinc-950 text-xs font-semibold"
              >
                <Plus size={14} /> Nova skill
              </button>
            </div>
            <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">
              {skills.map((s) => (
                <article key={s.id} className="rounded-xl border border-zinc-800 bg-[#111113] p-4 flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <b className="text-sm text-zinc-100">{s.name}</b>
                        <p className="text-[11px] font-mono text-zinc-500 mt-0.5">{s.slug} · {s.category}</p>
                      </div>
                      <button
                        onClick={() => openSkillModal(s)}
                        className="px-2 py-1 rounded border border-zinc-700 text-[11px] text-zinc-300 hover:bg-zinc-800"
                      >
                        Editar
                      </button>
                    </div>
                    <p className="text-xs text-zinc-400 mt-2">{s.description}</p>
                  </div>
                  <div className="pt-2 border-t border-zinc-800/80 flex flex-wrap gap-1">
                    {(s.bound_agents || []).length === 0 ? (
                      <span className="text-[11px] text-zinc-600">Sem vínculos</span>
                    ) : (
                      (s.bound_agents || []).map((ba) => (
                        <span key={ba.id} className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-[10px] text-zinc-300">
                          {ba.name}
                        </span>
                      ))
                    )}
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {/* Tab: Runs & Costs */}
        {tab === 'runs' && (
          <section className="space-y-2">
            {runs.length === 0 && (
              <div className="rounded-xl border border-dashed border-zinc-800 bg-[#111113] p-8 text-center text-sm text-zinc-500">
                Nenhuma execução registrada ainda.
              </div>
            )}
            {runs.map((r) => {
              const toolLog: any[] = Array.isArray(r.tool_log) ? r.tool_log : [];
              const expanded = expandedRunId === r.id;
              return (
                <article key={r.id} className="rounded-xl border border-zinc-800 bg-[#111113] p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <b className="text-sm text-zinc-100">{r.task_title}</b>
                        <StatusBadge status={r.status} />
                        <span className="text-[10px] px-2 py-0.5 rounded border border-zinc-800 bg-zinc-900 text-zinc-400">
                          {r.trigger_type || 'manual'}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-400 mt-1">
                        {r.agent_name || r.agent_title} ({r.model}) · {fmtDate(r.started_at)}
                      </p>
                    </div>
                    <div className="text-right text-xs text-zinc-400">
                      <div className="font-mono text-zinc-200">{Number(r.total_tokens || 0).toLocaleString('pt-BR')} tokens · {fmtUsd(r.estimated_cost_usd)}</div>
                      <div className="text-[11px] text-zinc-500">
                        {r.tool_calls_count || toolLog.length} tool call(s) · {r.duration_ms ? `${(r.duration_ms / 1000).toFixed(1)}s` : '—'}
                      </div>
                    </div>
                  </div>
                  {r.error && <p className="text-xs text-rose-300 mt-2">{r.error}</p>}
                  <button
                    onClick={() => setExpandedRunId(expanded ? null : r.id)}
                    className="mt-2.5 text-xs text-emerald-400 inline-flex items-center gap-1 hover:underline"
                  >
                    {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    {expanded ? 'Ocultar detalhes e logs de ferramentas' : 'Ver saída e logs de ferramentas'}
                  </button>
                  {expanded && (
                    <div className="mt-3 space-y-3">
                      {toolLog.length > 0 && (
                        <div className="space-y-1.5">
                          <p className="text-[11px] font-medium text-zinc-400">Chamadas de ferramentas ({toolLog.length})</p>
                          {toolLog.map((tl, idx) => (
                            <div key={idx} className="p-2 rounded-lg bg-zinc-950 border border-zinc-800 text-[11px] font-mono">
                              <div className="flex justify-between">
                                <span className={tl.ok ? 'text-emerald-400' : 'text-rose-400'}>
                                  #{tl.step} {tl.name} ({tl.ok ? 'OK' : tl.code || 'ERRO'})
                                </span>
                                <span className="text-zinc-500">{tl.durationMs}ms</span>
                              </div>
                              {tl.error && <div className="text-rose-300 mt-1">{tl.error}</div>}
                              <div className="text-zinc-500 mt-1 truncate">{JSON.stringify(tl.args)}</div>
                            </div>
                          ))}
                        </div>
                      )}
                      {r.output && (
                        <pre className="p-3 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 whitespace-pre-wrap max-h-64 overflow-y-auto">
                          {r.output}
                        </pre>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </section>
        )}

        {/* Tab: Activity Feed */}
        {tab === 'activity' && (
          <section className="space-y-2">
            {activity.length === 0 && (
              <div className="rounded-xl border border-dashed border-zinc-800 bg-[#111113] p-8 text-center text-sm text-zinc-500">
                Nenhum evento de atividade registrado.
              </div>
            )}
            {activity.map((x) => (
              <article key={x.id} className="rounded-xl border border-zinc-800 bg-[#111113] p-3.5">
                <div className="flex flex-wrap justify-between gap-2">
                  <b className="text-sm text-zinc-200">{x.message}</b>
                  <small className="text-zinc-500">{fmtDate(x.created_at)}</small>
                </div>
                <p className="text-xs text-zinc-500 mt-1">
                  {x.agent_name || x.agent_title || 'Sistema'} · {x.task_title || 'Global'} · <code className="text-zinc-400">{x.event_type}</code>
                </p>
              </article>
            ))}
          </section>
        )}
      </div>

      {/* Modal: New Mission */}
      {missionOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form onSubmit={handleCreateMission} className="w-full max-w-xl rounded-xl bg-[#111113] border border-zinc-700 p-6 space-y-4">
            <div className="flex justify-between items-center">
              <h2 className="text-lg font-semibold flex items-center gap-2"><Sparkles size={16} className="text-emerald-400" /> Nova missão executiva</h2>
              <button type="button" onClick={() => setMissionOpen(false)}><X size={18} /></button>
            </div>
            <label className="block text-xs text-zinc-400">
              Título da missão
              <input required value={mTitle} onChange={(e) => setMTitle(e.target.value)} placeholder="Ex: Estruturar campanha de reativação Q1" className="block w-full mt-1 p-2.5 bg-zinc-900 border border-zinc-700 rounded-lg text-sm text-zinc-100" />
            </label>
            <label className="block text-xs text-zinc-400">
              Descrição e contexto
              <textarea required rows={3} value={mDesc} onChange={(e) => setMDesc(e.target.value)} className="block w-full mt-1 p-2.5 bg-zinc-900 border border-zinc-700 rounded-lg text-sm text-zinc-100" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs text-zinc-400">
                Responsável inicial
                <select value={mAssignee} onChange={(e) => setMAssignee(e.target.value)} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-sm text-zinc-100">
                  {agents.filter((a) => a.status === 'active').map((a) => (
                    <option key={a.id} value={a.id}>{a.name} — {a.title}</option>
                  ))}
                </select>
              </label>
              <label className="block text-xs text-zinc-400">
                Prioridade
                <select value={mPriority} onChange={(e) => setMPriority(e.target.value)} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-sm text-zinc-100">
                  <option value="low">Baixa</option>
                  <option value="medium">Média</option>
                  <option value="high">Alta</option>
                  <option value="urgent">Urgente</option>
                </select>
              </label>
            </div>
            <label className="block text-xs text-zinc-400">
              Critérios de aceite
              <input value={mCriteria} onChange={(e) => setMCriteria(e.target.value)} placeholder="Entregáveis esperados, evidências e riscos mapeados" className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-sm text-zinc-100" />
            </label>
            <label className="flex items-center gap-2 text-xs text-zinc-300">
              <input type="checkbox" checked={mExecuteNow} onChange={(e) => setMExecuteNow(e.target.checked)} />
              Executar cascata autônoma imediatamente (CEO → Diretores → Especialistas → Consolidação)
            </label>
            <button disabled={busy} className="w-full py-2.5 rounded-lg bg-emerald-500 text-zinc-950 font-semibold text-sm hover:bg-emerald-400 disabled:opacity-50">
              Criar e iniciar missão
            </button>
          </form>
        </div>
      )}

      {/* Modal: New Agent */}
      {newOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form onSubmit={handleCreateAgent} className="w-full max-w-lg rounded-xl bg-[#111113] border border-zinc-700 p-6 space-y-3">
            <div className="flex justify-between">
              <h2 className="text-lg font-semibold">Novo agente</h2>
              <button type="button" onClick={() => setNewOpen(false)}><X size={18} /></button>
            </div>
            <label className="block text-xs text-zinc-400">Nome<input required value={newName} onChange={(e) => setNewName(e.target.value)} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-sm" /></label>
            <label className="block text-xs text-zinc-400">Cargo<input required value={newTitle} onChange={(e) => setNewTitle(e.target.value)} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-sm" /></label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs text-zinc-400">Departamento<input value={newDept} onChange={(e) => setNewDept(e.target.value)} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-sm" /></label>
              <label className="block text-xs text-zinc-400">
                Papel
                <select value={newRole} onChange={(e) => setNewRole(e.target.value as any)} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-sm">
                  <option value="specialist">Especialista</option>
                  <option value="manager">Diretor / Gestor</option>
                </select>
              </label>
            </div>
            <label className="block text-xs text-zinc-400">
              Reporta a
              <select value={newManager} onChange={(e) => setNewManager(e.target.value)} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-sm">
                {agents.filter((a) => a.status === 'active' && ['executive', 'manager'].includes(a.role)).map((a) => (
                  <option key={a.id} value={a.id}>{a.name} — {a.title}</option>
                ))}
              </select>
            </label>
            <label className="block text-xs text-zinc-400">Instruções permanentes<textarea rows={3} value={newInstructions} onChange={(e) => setNewInstructions(e.target.value)} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-sm" /></label>
            <button disabled={busy} className="w-full py-2.5 rounded-lg bg-emerald-500 text-zinc-950 font-semibold text-sm">Criar agente</button>
          </form>
        </div>
      )}

      {/* Modal: Create/Edit Skill */}
      {skillOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form onSubmit={handleSaveSkill} className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl bg-[#111113] border border-zinc-700 p-6 space-y-3">
            <div className="flex justify-between">
              <h2 className="text-lg font-semibold">{editingSkill ? 'Editar skill' : 'Nova skill reutilizável'}</h2>
              <button type="button" onClick={() => setSkillOpen(false)}><X size={18} /></button>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <label className="block text-xs text-zinc-400">Slug<input required disabled={!!editingSkill} value={skillDraft.slug} onChange={(e) => setSkillDraft({ ...skillDraft, slug: e.target.value })} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-sm disabled:opacity-50" /></label>
              <label className="block text-xs text-zinc-400">Nome<input required value={skillDraft.name} onChange={(e) => setSkillDraft({ ...skillDraft, name: e.target.value })} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-sm" /></label>
              <label className="block text-xs text-zinc-400">Categoria<input value={skillDraft.category} onChange={(e) => setSkillDraft({ ...skillDraft, category: e.target.value })} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-sm" /></label>
            </div>
            <label className="block text-xs text-zinc-400">Descrição (índice curto carregado no contexto)<input required value={skillDraft.description} onChange={(e) => setSkillDraft({ ...skillDraft, description: e.target.value })} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-sm" /></label>
            <label className="block text-xs text-zinc-400">Instruções (SKILL.md)<textarea required rows={5} value={skillDraft.instructions} onChange={(e) => setSkillDraft({ ...skillDraft, instructions: e.target.value })} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-xs font-mono" /></label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs text-zinc-400">Critérios de qualidade<textarea rows={2} value={skillDraft.quality_criteria} onChange={(e) => setSkillDraft({ ...skillDraft, quality_criteria: e.target.value })} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-xs" /></label>
              <label className="block text-xs text-zinc-400">Restrições<textarea rows={2} value={skillDraft.restrictions} onChange={(e) => setSkillDraft({ ...skillDraft, restrictions: e.target.value })} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-xs" /></label>
            </div>
            <label className="block text-xs text-zinc-400">Ferramentas necessárias (separadas por vírgula)<input value={skillDraft.required_tools} onChange={(e) => setSkillDraft({ ...skillDraft, required_tools: e.target.value })} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-xs" /></label>
            <label className="flex items-center gap-2 text-xs text-zinc-300">
              <input type="checkbox" checked={skillDraft.active} onChange={(e) => setSkillDraft({ ...skillDraft, active: e.target.checked })} />
              Skill ativa
            </label>
            <button disabled={busy} className="w-full py-2.5 rounded-lg bg-emerald-500 text-zinc-950 font-semibold text-sm">Salvar skill</button>
          </form>
        </div>
      )}

      {/* Drawer: Rich Agent Workspace */}
      {selectedAgentId && agentDetail && (
        <div className="fixed inset-0 z-50 bg-black/75 flex justify-end">
          <aside className="w-full max-w-3xl h-full overflow-y-auto bg-[#111113] border-l border-zinc-800 flex flex-col">
            <header className="p-5 border-b border-zinc-800 flex items-start justify-between gap-3 sticky top-0 bg-[#111113] z-10">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] uppercase tracking-widest text-emerald-400">{ROLE_LABEL[agentDetail.agent.role] || agentDetail.agent.role}</span>
                  <StatusBadge status={agentDetail.agent.status} />
                </div>
                <h2 className="text-xl font-semibold mt-1">{agentDetail.agent.name} — {agentDetail.agent.title}</h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  {agentDetail.agent.department} · Reporta a: {agentDetail.manager ? `${agentDetail.manager.name} (${agentDetail.manager.title})` : 'Fundador / Conselho'}
                </p>
              </div>
              <button onClick={() => { setSelectedAgentId(null); setAgentDetail(null); }} className="p-1.5 rounded-lg hover:bg-zinc-800">
                <X size={18} />
              </button>
            </header>

            <nav className="flex gap-1 px-5 border-b border-zinc-800 overflow-x-auto">
              {[
                { id: 'profile', label: 'Perfil & Governança', icon: Wrench },
                { id: 'docs', label: 'Documentos (.md)', icon: FileText },
                { id: 'skills', label: `Skills (${agentDetail.skills?.length || 0})`, icon: BookOpen },
                { id: 'memory', label: `Memória (${agentDetail.memory?.length || 0})`, icon: Brain },
                { id: 'history', label: 'Tarefas & Execuções', icon: ListTodo },
              ].map((st) => {
                const Icon = st.icon;
                return (
                  <button
                    key={st.id}
                    onClick={() => setDrawerTab(st.id as any)}
                    className={`inline-flex items-center gap-1.5 px-3 py-3 text-xs border-b-2 whitespace-nowrap ${
                      drawerTab === st.id ? 'border-emerald-400 text-zinc-100 font-medium' : 'border-transparent text-zinc-500 hover:text-zinc-300'
                    }`}
                  >
                    <Icon size={13} /> {st.label}
                  </button>
                );
              })}
            </nav>

            <div className="p-5 space-y-4 flex-1">
              {drawerTab === 'profile' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block text-xs text-zinc-400">Nome<input value={profileDraft.name || ''} onChange={(e) => setProfileDraft({ ...profileDraft, name: e.target.value })} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-sm" /></label>
                    <label className="block text-xs text-zinc-400">Cargo<input value={profileDraft.title || ''} onChange={(e) => setProfileDraft({ ...profileDraft, title: e.target.value })} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-sm" /></label>
                    <label className="block text-xs text-zinc-400">Departamento<input value={profileDraft.department || ''} onChange={(e) => setProfileDraft({ ...profileDraft, department: e.target.value })} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-sm" /></label>
                    <label className="block text-xs text-zinc-400">Modelo<input value={profileDraft.model || ''} onChange={(e) => setProfileDraft({ ...profileDraft, model: e.target.value })} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-sm" /></label>
                    <label className="block text-xs text-zinc-400">
                      Status
                      <select value={profileDraft.status || 'active'} onChange={(e) => setProfileDraft({ ...profileDraft, status: e.target.value })} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-sm">
                        <option value="active">Ativo</option>
                        <option value="paused">Pausado</option>
                        <option value="archived">Arquivado</option>
                      </select>
                    </label>
                    <label className="block text-xs text-zinc-400">
                      Reporta a
                      <select value={profileDraft.reports_to || ''} onChange={(e) => setProfileDraft({ ...profileDraft, reports_to: e.target.value || null })} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-sm">
                        <option value="">Fundador / Conselho</option>
                        {agents.filter((a) => a.id !== selectedAgentId && ['executive', 'manager'].includes(a.role)).map((a) => (
                          <option key={a.id} value={a.id}>{a.name} — {a.title}</option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-xs text-zinc-400">Heartbeat (segundos)<input type="number" min={0} value={profileDraft.heartbeat_interval_sec ?? 0} onChange={(e) => setProfileDraft({ ...profileDraft, heartbeat_interval_sec: Number(e.target.value) })} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-sm" /></label>
                    <label className="block text-xs text-zinc-400">Orçamento mensal (USD)<input type="number" min={0} step="0.01" value={profileDraft.monthly_budget_usd ?? 0} onChange={(e) => setProfileDraft({ ...profileDraft, monthly_budget_usd: Number(e.target.value) })} className="block w-full mt-1 p-2 bg-zinc-900 border border-zinc-700 rounded-lg text-sm" /></label>
                  </div>
                  <div className="flex flex-wrap gap-4 text-xs text-zinc-300">
                    <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(profileDraft.wake_on_assignment)} onChange={(e) => setProfileDraft({ ...profileDraft, wake_on_assignment: e.target.checked })} />Wake ao receber tarefa</label>
                    <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(profileDraft.heartbeat_enabled)} onChange={(e) => setProfileDraft({ ...profileDraft, heartbeat_enabled: e.target.checked })} />Heartbeat agendado</label>
                  </div>
                  <label className="block text-xs text-zinc-400">Capacidades<textarea rows={2} value={profileDraft.capabilities || ''} onChange={(e) => setProfileDraft({ ...profileDraft, capabilities: e.target.value })} className="block w-full mt-1 p-2.5 bg-zinc-900 border border-zinc-700 rounded-lg text-sm" /></label>
                  <label className="block text-xs text-zinc-400">Instruções resumidas<textarea rows={3} value={profileDraft.instructions || ''} onChange={(e) => setProfileDraft({ ...profileDraft, instructions: e.target.value })} className="block w-full mt-1 p-2.5 bg-zinc-900 border border-zinc-700 rounded-lg text-sm" /></label>
                  <label className="block text-xs text-zinc-400">Identidade (SOUL)<textarea rows={3} value={profileDraft.soul || ''} onChange={(e) => setProfileDraft({ ...profileDraft, soul: e.target.value })} className="block w-full mt-1 p-2.5 bg-zinc-900 border border-zinc-700 rounded-lg text-sm" /></label>
                  <button disabled={busy} onClick={() => void handleSaveProfile()} className="w-full py-2.5 rounded-lg bg-emerald-500 text-zinc-950 font-semibold text-sm inline-flex items-center justify-center gap-2">
                    <Save size={14} /> Salvar perfil e governança
                  </button>
                </div>
              )}

              {drawerTab === 'docs' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-1.5">
                    {DOC_TYPES.map((dt) => {
                      const doc = agentDetail.documents?.find((d: any) => d.doc_type === dt);
                      return (
                        <button
                          key={dt}
                          onClick={() => switchDoc(dt)}
                          className={`px-3 py-1.5 rounded-lg text-xs border font-mono ${
                            activeDocType === dt
                              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                              : 'bg-zinc-900 border-zinc-800 text-zinc-400'
                          }`}
                        >
                          {dt} {doc ? `v${doc.version}` : ''}
                        </button>
                      );
                    })}
                  </div>
                  {(() => {
                    const doc = agentDetail.documents?.find((d: any) => d.doc_type === activeDocType);
                    return doc ? (
                      <p className="text-[11px] text-zinc-500">
                        Versão {doc.version} · atualizado por {doc.updated_by || 'seed'} em {fmtDate(doc.updated_at)}
                      </p>
                    ) : null;
                  })()}
                  <textarea
                    rows={18}
                    value={docContent}
                    onChange={(e) => setDocContent(e.target.value)}
                    className="w-full p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-200 leading-relaxed"
                  />
                  <button disabled={busy} onClick={() => void handleSaveDoc()} className="w-full py-2.5 rounded-lg bg-emerald-500 text-zinc-950 font-semibold text-sm inline-flex items-center justify-center gap-2">
                    <Save size={14} /> Salvar {activeDocType}
                  </button>
                </div>
              )}

              {drawerTab === 'skills' && (
                <div className="space-y-2.5">
                  <p className="text-xs text-zinc-400">Skills vinculadas aparecem apenas no índice do agente; o conteúdo completo é carregado sob demanda via <code className="text-emerald-400">load_skill</code>.</p>
                  {skills.map((s) => {
                    const isBound = (agentDetail.skills || []).some((bs: any) => bs.id === s.id);
                    return (
                      <div key={s.id} className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3 flex items-start justify-between gap-3">
                        <div>
                          <b className="text-sm text-zinc-100">{s.name}</b>
                          <p className="text-[11px] font-mono text-zinc-500">{s.slug} · {s.category}</p>
                          <p className="text-xs text-zinc-400 mt-1">{s.description}</p>
                        </div>
                        <button
                          disabled={busy}
                          onClick={() => void handleToggleSkillBinding(s.id, isBound)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium shrink-0 border ${
                            isBound
                              ? 'border-rose-500/40 text-rose-300 hover:bg-rose-500/10'
                              : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
                          }`}
                        >
                          {isBound ? 'Desvincular' : 'Vincular'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {drawerTab === 'memory' && (
                <div className="space-y-4">
                  <form onSubmit={handleAddMemory} className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 space-y-2.5">
                    <p className="text-xs font-medium text-zinc-300">Adicionar memória persistente</p>
                    <div className="grid grid-cols-3 gap-2">
                      <input required value={memTitle} onChange={(e) => setMemTitle(e.target.value)} placeholder="Título" className="col-span-2 px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700 text-xs" />
                      <select value={memType} onChange={(e) => setMemType(e.target.value)} className="px-2 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700 text-xs">
                        <option value="learning">Aprendizado</option>
                        <option value="decision">Decisão</option>
                        <option value="preference">Preferência</option>
                        <option value="reference">Referência</option>
                        <option value="procedure">Procedimento</option>
                        <option value="context">Contexto</option>
                      </select>
                    </div>
                    <textarea required rows={2} value={memContent} onChange={(e) => setMemContent(e.target.value)} placeholder="Conteúdo objetivo da memória..." className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700 text-xs" />
                    <div className="flex gap-2 items-center">
                      <input value={memTags} onChange={(e) => setMemTags(e.target.value)} placeholder="tags, separadas, por, vírgula" className="flex-1 px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700 text-xs" />
                      <select value={memImportance} onChange={(e) => setMemImportance(Number(e.target.value))} className="px-2 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700 text-xs">
                        {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>Imp. {n}</option>)}
                      </select>
                      <button disabled={busy} className="px-3 py-1.5 rounded-lg bg-emerald-500 text-zinc-950 text-xs font-semibold">Salvar</button>
                    </div>
                  </form>

                  <input
                    value={memQuery}
                    onChange={(e) => setMemQuery(e.target.value)}
                    placeholder="Buscar na memória..."
                    className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-xs"
                  />

                  <div className="space-y-2">
                    {filteredMemory.length === 0 && (
                      <p className="text-xs text-zinc-500 text-center py-6">Nenhuma memória registrada.</p>
                    )}
                    {filteredMemory.map((m: any) => (
                      <div key={m.id} className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <b className="text-xs text-zinc-100">{m.title}</b>
                            <span className="ml-2 text-[10px] text-zinc-500">{m.memory_type} · imp. {m.importance}/5</span>
                          </div>
                          <button disabled={busy} onClick={() => void handleDeleteMemory(m.id)} className="text-zinc-500 hover:text-rose-400">
                            <Trash2 size={13} />
                          </button>
                        </div>
                        <p className="text-xs text-zinc-300 mt-1">{m.content}</p>
                        {Array.isArray(m.tags) && m.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1.5">
                            {m.tags.map((tg: string) => (
                              <span key={tg} className="px-1.5 py-0.5 rounded bg-zinc-950 border border-zinc-800 text-[10px] text-zinc-400">#{tg}</span>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {drawerTab === 'history' && (
                <div className="space-y-4">
                  <div>
                    <h3 className="text-xs font-medium text-zinc-400 mb-2">Tarefas recentes ({agentDetail.tasks?.length || 0})</h3>
                    <div className="space-y-1.5">
                      {(agentDetail.tasks || []).map((t: any) => (
                        <div key={t.id} className="p-2.5 rounded-lg border border-zinc-800 bg-zinc-900/60 flex items-center justify-between gap-2 text-xs">
                          <span className="truncate">{t.title}</span>
                          <StatusBadge status={t.status} />
                        </div>
                      ))}
                    </div>
                  </div>
                  <div>
                    <h3 className="text-xs font-medium text-zinc-400 mb-2">Execuções recentes ({agentDetail.runs?.length || 0})</h3>
                    <div className="space-y-1.5">
                      {(agentDetail.runs || []).map((r: any) => (
                        <div key={r.id} className="p-2.5 rounded-lg border border-zinc-800 bg-zinc-900/60 flex items-center justify-between gap-2 text-xs">
                          <div>
                            <StatusBadge status={r.status} />
                            <span className="ml-2 text-zinc-400">{r.trigger_type} · {r.tool_calls_count || 0} tools · {Number(r.total_tokens || 0)} tok.</span>
                          </div>
                          <span className="text-zinc-500">{fmtUsd(r.estimated_cost_usd)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </main>
  );
};
