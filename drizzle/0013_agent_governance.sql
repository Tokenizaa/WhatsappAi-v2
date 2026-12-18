
ALTER TABLE public.whatsbot_agents
  ADD COLUMN IF NOT EXISTS capabilities TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS adapter_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS runtime_config JSONB NOT NULL DEFAULT '{"heartbeat":{"enabled":false,"intervalSec":0,"wakeOnAssignment":true,"wakeOnDemand":true}}'::jsonb,
  ADD COLUMN IF NOT EXISTS heartbeat_interval_sec INTEGER NOT NULL DEFAULT 0 CHECK(heartbeat_interval_sec>=0),
  ADD COLUMN IF NOT EXISTS wake_on_assignment BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS wake_on_demand BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS last_heartbeat_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS monthly_budget_usd NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK(monthly_budget_usd>=0);
ALTER TABLE public.whatsbot_agent_tasks
  ADD COLUMN IF NOT EXISTS acceptance_criteria TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS reviewer_agent_id TEXT REFERENCES public.whatsbot_agents(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS public.whatsbot_agent_approvals(
 id TEXT PRIMARY KEY,
 project_id TEXT NOT NULL DEFAULT 'whatsbot',
 type TEXT NOT NULL CHECK(type IN('strategy','hire_agent','budget_override','action')),
 title TEXT NOT NULL,
 summary TEXT NOT NULL DEFAULT '',
 payload JSONB NOT NULL DEFAULT '{}'::jsonb,
 requester_agent_id TEXT REFERENCES public.whatsbot_agents(id) ON DELETE SET NULL,
 task_id TEXT REFERENCES public.whatsbot_agent_tasks(id) ON DELETE CASCADE,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','approved','rejected','revision_requested')),
 decision_note TEXT NOT NULL DEFAULT '',
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS whatsbot_agent_approvals_project_idx ON public.whatsbot_agent_approvals(project_id,status,created_at DESC);
CREATE TABLE IF NOT EXISTS public.whatsbot_agent_activity(
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 project_id TEXT NOT NULL DEFAULT 'whatsbot',
 agent_id TEXT REFERENCES public.whatsbot_agents(id) ON DELETE SET NULL,
 task_id TEXT REFERENCES public.whatsbot_agent_tasks(id) ON DELETE SET NULL,
 run_id TEXT REFERENCES public.whatsbot_agent_runs(id) ON DELETE SET NULL,
 event_type TEXT NOT NULL,
 message TEXT NOT NULL,
 metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS whatsbot_agent_activity_project_idx ON public.whatsbot_agent_activity(project_id,created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS whatsbot_agent_one_running_task_idx ON public.whatsbot_agent_runs(task_id) WHERE status='running';
