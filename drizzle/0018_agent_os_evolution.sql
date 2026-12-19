-- Evolução arquitetural do sistema operacional multiagente do WhatsBot.
-- Migração 100% aditiva e idempotente: preserva todos os 20 agentes, tarefas e histórico existentes.

ALTER TABLE public.whatsbot_agent_tasks
  ADD COLUMN IF NOT EXISTS mission_id TEXT,
  ADD COLUMN IF NOT EXISTS delegation_depth INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS progress_pct INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS attempt_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_attempts INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS escalated_to_agent_id TEXT REFERENCES public.whatsbot_agents(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS escalation_level TEXT NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS review_note TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS rework_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS deadline_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS wake_requested_at TIMESTAMPTZ;

ALTER TABLE public.whatsbot_agent_runs
  ADD COLUMN IF NOT EXISTS trigger_type TEXT NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS tool_calls_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tool_log JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS estimated_cost_usd NUMERIC(10,6) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS duration_ms INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS timeout_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS attempt_number INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS public.whatsbot_agent_documents (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT 'whatsbot',
  agent_id TEXT NOT NULL REFERENCES public.whatsbot_agents(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('AGENTS.md', 'SOUL.md', 'HEARTBEAT.md', 'TOOLS.md')),
  content TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_by TEXT NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, agent_id, doc_type)
);
CREATE INDEX IF NOT EXISTS whatsbot_agent_documents_agent_idx
  ON public.whatsbot_agent_documents(project_id, agent_id);

CREATE TABLE IF NOT EXISTS public.whatsbot_agent_skills (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT 'whatsbot',
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  instructions TEXT NOT NULL,
  requirements TEXT NOT NULL DEFAULT '',
  required_tools JSONB NOT NULL DEFAULT '[]'::jsonb,
  examples TEXT NOT NULL DEFAULT '',
  restrictions TEXT NOT NULL DEFAULT '',
  quality_criteria TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'general',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, slug)
);
CREATE INDEX IF NOT EXISTS whatsbot_agent_skills_project_idx
  ON public.whatsbot_agent_skills(project_id, active, category);

CREATE TABLE IF NOT EXISTS public.whatsbot_agent_skill_bindings (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT 'whatsbot',
  agent_id TEXT NOT NULL REFERENCES public.whatsbot_agents(id) ON DELETE CASCADE,
  skill_id TEXT NOT NULL REFERENCES public.whatsbot_agent_skills(id) ON DELETE CASCADE,
  auto_suggest BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, agent_id, skill_id)
);
CREATE INDEX IF NOT EXISTS whatsbot_agent_skill_bindings_agent_idx
  ON public.whatsbot_agent_skill_bindings(project_id, agent_id);

CREATE TABLE IF NOT EXISTS public.whatsbot_agent_memory (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT 'whatsbot',
  agent_id TEXT NOT NULL REFERENCES public.whatsbot_agents(id) ON DELETE CASCADE,
  task_id TEXT REFERENCES public.whatsbot_agent_tasks(id) ON DELETE SET NULL,
  memory_type TEXT NOT NULL CHECK (memory_type IN ('learning', 'decision', 'preference', 'reference', 'procedure', 'context')),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  importance INTEGER NOT NULL DEFAULT 3 CHECK (importance >= 1 AND importance <= 5),
  created_by TEXT NOT NULL DEFAULT 'agent',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS whatsbot_agent_memory_agent_idx
  ON public.whatsbot_agent_memory(project_id, agent_id, importance DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.whatsbot_agent_task_dependencies (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT 'whatsbot',
  task_id TEXT NOT NULL REFERENCES public.whatsbot_agent_tasks(id) ON DELETE CASCADE,
  depends_on_task_id TEXT NOT NULL REFERENCES public.whatsbot_agent_tasks(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (task_id, depends_on_task_id),
  CHECK (task_id <> depends_on_task_id)
);
CREATE INDEX IF NOT EXISTS whatsbot_agent_task_deps_task_idx
  ON public.whatsbot_agent_task_dependencies(project_id, task_id);
CREATE INDEX IF NOT EXISTS whatsbot_agent_task_deps_prereq_idx
  ON public.whatsbot_agent_task_dependencies(project_id, depends_on_task_id);

CREATE TABLE IF NOT EXISTS public.whatsbot_agent_task_comments (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT 'whatsbot',
  task_id TEXT NOT NULL REFERENCES public.whatsbot_agent_tasks(id) ON DELETE CASCADE,
  author_type TEXT NOT NULL CHECK (author_type IN ('agent', 'founder', 'system')),
  author_agent_id TEXT REFERENCES public.whatsbot_agents(id) ON DELETE SET NULL,
  author_label TEXT NOT NULL,
  comment_type TEXT NOT NULL CHECK (comment_type IN ('comment', 'decision', 'progress', 'blocker', 'escalation', 'review', 'consolidation')),
  body TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS whatsbot_agent_task_comments_task_idx
  ON public.whatsbot_agent_task_comments(project_id, task_id, created_at ASC);

CREATE TABLE IF NOT EXISTS public.whatsbot_agent_deliverables (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT 'whatsbot',
  task_id TEXT NOT NULL REFERENCES public.whatsbot_agent_tasks(id) ON DELETE CASCADE,
  agent_id TEXT REFERENCES public.whatsbot_agents(id) ON DELETE SET NULL,
  run_id TEXT REFERENCES public.whatsbot_agent_runs(id) ON DELETE SET NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  title TEXT NOT NULL,
  artifact_type TEXT NOT NULL CHECK (artifact_type IN ('report', 'plan', 'spec', 'code_patch', 'checklist', 'analysis', 'consolidation', 'other')),
  content TEXT NOT NULL,
  evidence TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'approved', 'changes_requested', 'superseded')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS whatsbot_agent_deliverables_task_idx
  ON public.whatsbot_agent_deliverables(project_id, task_id, version DESC);

CREATE INDEX IF NOT EXISTS whatsbot_agent_tasks_mission_idx
  ON public.whatsbot_agent_tasks(project_id, mission_id, parent_task_id);
CREATE INDEX IF NOT EXISTS whatsbot_agent_tasks_wake_idx
  ON public.whatsbot_agent_tasks(project_id, status, wake_requested_at, next_retry_at);
CREATE INDEX IF NOT EXISTS whatsbot_agent_runs_timeout_idx
  ON public.whatsbot_agent_runs(project_id, status, timeout_at);
