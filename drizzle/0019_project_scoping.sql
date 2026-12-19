-- Project-scoped CRM and communication resources.
-- Existing rows are preserved in a dedicated legacy workspace. This file is versioned only;
-- production application is intentionally deferred to the final database alignment.
CREATE TABLE IF NOT EXISTS public.projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO public.projects (id, name, description, status, created_at, updated_at)
VALUES ('whatsbot', 'WhatsBot · dados existentes', 'Workspace legado para preservar e isolar os registros anteriores à organização por projetos.', 'active', NOW()::text, NOW()::text)
ON CONFLICT (id) DO NOTHING;

-- Preserve any project identifiers already used by the agent organization.
INSERT INTO public.projects (id, name, description, status, created_at, updated_at)
SELECT DISTINCT existing_projects.project_id,
       'Projeto ' || existing_projects.project_id,
       'Projeto importado da estrutura de agentes existente.',
       'active',
       NOW()::text,
       NOW()::text
FROM (
  SELECT project_id FROM public.whatsbot_agents
  UNION SELECT project_id FROM public.whatsbot_agent_tasks
  UNION SELECT project_id FROM public.whatsbot_agent_runs
  UNION SELECT project_id FROM public.whatsbot_agent_approvals
  UNION SELECT project_id FROM public.whatsbot_agent_activity
  UNION SELECT project_id FROM public.whatsbot_agent_documents
  UNION SELECT project_id FROM public.whatsbot_agent_skills
  UNION SELECT project_id FROM public.whatsbot_agent_skill_bindings
  UNION SELECT project_id FROM public.whatsbot_agent_memory
  UNION SELECT project_id FROM public.whatsbot_agent_task_dependencies
  UNION SELECT project_id FROM public.whatsbot_agent_task_comments
  UNION SELECT project_id FROM public.whatsbot_agent_deliverables
  UNION SELECT project_id FROM public.whatsbot_schema_migrations
  UNION SELECT project_id FROM public.db_admin_audit_logs
  UNION SELECT project_id FROM public.db_backup_records
) AS existing_projects
WHERE existing_projects.project_id IS NOT NULL
  AND btrim(existing_projects.project_id) <> ''
ON CONFLICT (id) DO NOTHING;

DO $
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'instances','contacts','conversations','messages','pipelines','leads',
    'automations','chatbot_configs','webhooks','webhook_logs','products',
    'campaigns','wa_provider_messages','wa_auth_states','wa_media_files',
    'whatsbot_agents','whatsbot_agent_tasks','whatsbot_agent_runs','whatsbot_agent_approvals',
    'whatsbot_agent_activity','whatsbot_agent_documents','whatsbot_agent_skills',
    'whatsbot_agent_skill_bindings','whatsbot_agent_memory','whatsbot_agent_task_dependencies',
    'whatsbot_agent_task_comments','whatsbot_agent_deliverables',
    'whatsbot_schema_migrations','db_admin_audit_logs','db_backup_records'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS project_id TEXT', t);
    EXECUTE format('UPDATE public.%I SET project_id = ''whatsbot'' WHERE project_id IS NULL', t);
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN project_id SET DEFAULT ''whatsbot''', t);
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN project_id SET NOT NULL', t);
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (project_id)', t || '_project_id_idx', t);
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = t || '_project_id_fkey') THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (project_id) REFERENCES public.projects(id) NOT VALID', t, t || '_project_id_fkey');
    END IF;
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS contacts_id_project_uidx ON public.contacts(id, project_id);
CREATE UNIQUE INDEX IF NOT EXISTS instances_id_project_uidx ON public.instances(id, project_id);
CREATE UNIQUE INDEX IF NOT EXISTS conversations_id_project_uidx ON public.conversations(id, project_id);
CREATE UNIQUE INDEX IF NOT EXISTS pipelines_id_project_uidx ON public.pipelines(id, project_id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversations_contact_project_fkey') THEN
    ALTER TABLE public.conversations ADD CONSTRAINT conversations_contact_project_fkey FOREIGN KEY (contact_id, project_id) REFERENCES public.contacts(id, project_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversations_instance_project_fkey') THEN
    ALTER TABLE public.conversations ADD CONSTRAINT conversations_instance_project_fkey FOREIGN KEY (instance_id, project_id) REFERENCES public.instances(id, project_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'messages_conversation_project_fkey') THEN
    ALTER TABLE public.messages ADD CONSTRAINT messages_conversation_project_fkey FOREIGN KEY (conversation_id, project_id) REFERENCES public.conversations(id, project_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_contact_project_fkey') THEN
    ALTER TABLE public.leads ADD CONSTRAINT leads_contact_project_fkey FOREIGN KEY (contact_id, project_id) REFERENCES public.contacts(id, project_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_pipeline_project_fkey') THEN
    ALTER TABLE public.leads ADD CONSTRAINT leads_pipeline_project_fkey FOREIGN KEY (pipeline_id, project_id) REFERENCES public.pipelines(id, project_id) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'campaigns_instance_project_fkey') THEN
    ALTER TABLE public.campaigns ADD CONSTRAINT campaigns_instance_project_fkey FOREIGN KEY (instance_id, project_id) REFERENCES public.instances(id, project_id) NOT VALID;
  END IF;
END $$;
