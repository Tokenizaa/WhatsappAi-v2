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
  id SERIAL PRIMARY KEY,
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
CREATE TABLE IF NOT EXISTS public.whatsapp_project_agents (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL,
  channel_role TEXT NOT NULL CHECK (channel_role IN ('frontdesk', 'sales', 'support', 'specialist')),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  intent_keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
  priority INTEGER NOT NULL DEFAULT 100,
  UNIQUE (project_id, agent_id),
  FOREIGN KEY (project_id, agent_id) REFERENCES public.whatsbot_agents(project_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS whatsapp_project_agents_project_role_idx ON public.whatsapp_project_agents(project_id, channel_role, enabled);

-- Add an explicit front-desk role to the legacy WhatsBot project.
INSERT INTO public.whatsbot_agents (id, project_id, name, title, role, department, reports_to, status, adapter, model, instructions, soul)
VALUES ('wb-frontdesk', 'whatsbot', 'Emerson', 'Recepção e Triagem', 'specialist', 'Operações', 'wb-coo', 'active', 'gemini_api', 'gemini-2.5-flash',
  'Receba o cliente, identifique a necessidade e encaminhe para vendas ou suporte dentro deste projeto. Nunca use dados de outro projeto.',
  'Atendimento inicial cordial, objetivo e seguro. Confirme o projeto antes de responder.')
ON CONFLICT (id) DO NOTHING;

-- Clone project-local agents; agent identity, memory and assignments are never shared across projects.
WITH templates AS (
  SELECT * FROM (VALUES
    ('coo', 'wb-coo'), ('cro', 'wb-cro'), ('frontdesk', 'wb-support'), ('sales', 'wb-sales'), ('support', 'wb-support')
  ) AS v(suffix, template_id)
), cloned AS (
  SELECT p.id AS project_id, regexp_replace(p.id, '[^a-zA-Z0-9_-]', '-', 'g') AS project_slug,
         t.suffix, base.name, base.title, base.role, base.department, base.adapter, base.model, base.instructions, base.soul
  FROM public.projects p CROSS JOIN templates t
  JOIN public.whatsbot_agents base ON base.id = t.template_id AND base.project_id = 'whatsbot'
  WHERE p.id <> 'whatsbot'
)
INSERT INTO public.whatsbot_agents (id, project_id, name, title, role, department, reports_to, status, adapter, model, instructions, soul)
SELECT 'wa-' || project_slug || '-' || suffix, project_id,
       CASE WHEN suffix = 'frontdesk' THEN 'Atendimento' ELSE name END,
       CASE WHEN suffix = 'frontdesk' THEN 'Recepção e Triagem' ELSE title END,
       role, department,
       CASE WHEN suffix IN ('sales') THEN 'wa-' || project_slug || '-cro'
            WHEN suffix IN ('support', 'frontdesk') THEN 'wa-' || project_slug || '-coo' ELSE NULL END,
       'active', adapter, model,
       CASE WHEN suffix = 'frontdesk' THEN 'Receba o cliente, identifique a necessidade e encaminhe para vendas ou suporte dentro deste projeto. Nunca use dados de outro projeto.' ELSE instructions END,
       CASE WHEN suffix = 'frontdesk' THEN 'Atendimento inicial cordial, objetivo e seguro. Confirme o projeto antes de responder.' ELSE soul END
FROM cloned ON CONFLICT (id) DO NOTHING;

INSERT INTO public.whatsapp_project_agents (id, project_id, agent_id, channel_role, enabled, intent_keywords, priority)
SELECT 'wpa-whatsbot-' || v.suffix, 'whatsbot', v.agent_id, v.channel_role, TRUE, v.keywords::jsonb, v.priority
FROM (VALUES
  ('frontdesk', 'wb-frontdesk', 'frontdesk', '[]', 10),
  ('sales', 'wb-sales', 'sales', '["preço","preco","valor","comprar","contratar","orçamento","orcamento","plano","serviço","servico","agendar"]', 20),
  ('support', 'wb-support', 'support', '["problema","erro","não funciona","nao funciona","suporte","ajuda","reclamação","reclamacao","cancelar"]', 20)
) AS v(suffix, agent_id, channel_role, keywords, priority)
WHERE TRUE
ON CONFLICT (project_id, agent_id) DO NOTHING;

WITH roles AS (
  SELECT * FROM (VALUES
    ('frontdesk', 'frontdesk', '[]'::jsonb, 10),
    ('sales', 'sales', '["preço","preco","valor","comprar","contratar","orçamento","orcamento","plano","serviço","servico","agendar"]'::jsonb, 20),
    ('support', 'support', '["problema","erro","não funciona","nao funciona","suporte","ajuda","reclamação","reclamacao","cancelar"]'::jsonb, 20)
  ) AS v(suffix, channel_role, keywords, priority)
)
INSERT INTO public.whatsapp_project_agents (id, project_id, agent_id, channel_role, enabled, intent_keywords, priority)
SELECT 'wpa-' || regexp_replace(p.id, '[^a-zA-Z0-9_-]', '-', 'g') || '-' || r.suffix,
       p.id, 'wa-' || regexp_replace(p.id, '[^a-zA-Z0-9_-]', '-', 'g') || '-' || r.suffix,
       r.channel_role, TRUE, r.keywords, r.priority
FROM public.projects p CROSS JOIN roles r WHERE p.id <> 'whatsbot'
ON CONFLICT (project_id, agent_id) DO NOTHING;