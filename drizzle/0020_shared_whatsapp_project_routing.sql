-- Stage 3: a shared WhatsApp transport can serve multiple isolated projects.
-- Schema only. No production data is changed by this commit.
CREATE TABLE IF NOT EXISTS public.whatsapp_project_channels (
  id TEXT PRIMARY KEY,
  instance_id TEXT NOT NULL REFERENCES public.instances(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  routing_aliases JSONB NOT NULL DEFAULT '[]'::jsonb,
  routing_keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
  routing_priority INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (instance_id, project_id)
);
CREATE INDEX IF NOT EXISTS whatsapp_project_channels_instance_idx ON public.whatsapp_project_channels(instance_id, enabled, routing_priority);
CREATE INDEX IF NOT EXISTS whatsapp_project_channels_project_idx ON public.whatsapp_project_channels(project_id, enabled);
ALTER TABLE public.conversations DROP CONSTRAINT IF EXISTS conversations_instance_project_fkey;
ALTER TABLE public.campaigns DROP CONSTRAINT IF EXISTS campaigns_instance_project_fkey;
CREATE TABLE IF NOT EXISTS public.whatsapp_project_sessions (
  id BIGSERIAL PRIMARY KEY,
  instance_id TEXT NOT NULL REFERENCES public.instances(id) ON DELETE CASCADE,
  sender_jid TEXT NOT NULL,
  project_id TEXT REFERENCES public.projects(id) ON DELETE SET NULL,
  state TEXT NOT NULL DEFAULT 'needs_project' CHECK (state IN ('needs_project', 'active', 'switch_pending')),
  last_intent TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (instance_id, sender_jid)
);
CREATE INDEX IF NOT EXISTS whatsapp_project_sessions_project_idx ON public.whatsapp_project_sessions(project_id, state);
CREATE TABLE IF NOT EXISTS public.whatsapp_agent_assignments (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  channel_role TEXT NOT NULL CHECK (channel_role IN ('frontdesk', 'sales', 'support', 'specialist')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'transferred', 'completed')),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  assigned_by TEXT NOT NULL DEFAULT 'router',
  FOREIGN KEY (conversation_id, project_id) REFERENCES public.conversations(id, project_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS whatsapp_agent_assignments_conversation_idx ON public.whatsapp_agent_assignments(project_id, conversation_id, status);
-- Preserve the existing one-instance/one-project setup as an initial explicit binding.
INSERT INTO public.whatsapp_project_channels
  (id, instance_id, project_id, enabled, is_default, routing_aliases, routing_keywords, routing_priority)
SELECT 'legacy-' || i.id || '-' || i.project_id, i.id, i.project_id, TRUE, TRUE, '[]'::jsonb, '[]'::jsonb, 100
FROM public.instances i
ON CONFLICT (instance_id, project_id) DO NOTHING;

-- Agent assignments must point to an agent belonging to the same project.
CREATE UNIQUE INDEX IF NOT EXISTS whatsbot_agents_project_id_id_uidx
  ON public.whatsbot_agents(project_id, id);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'whatsapp_agent_assignments_project_agent_fkey') THEN
    ALTER TABLE public.whatsapp_agent_assignments
      ADD CONSTRAINT whatsapp_agent_assignments_project_agent_fkey
      FOREIGN KEY (project_id, agent_id)
      REFERENCES public.whatsbot_agents(project_id, id) ON DELETE CASCADE;
  END IF;
END $$;