import React, { useState, useEffect, useCallback, useRef } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth, getFreshIdToken, logOut, signInWithGoogle } from './lib/firebase.ts';
import { Layout, ActiveTab } from './components/Layout';
import { DashboardView } from './components/DashboardView';
import { ChatView } from './components/ChatView';
import { KanbanView } from './components/KanbanView';
import { InstancesView } from './components/InstancesView';
import { ContactsView } from './components/ContactsView';
import { AutomationsView } from './components/AutomationsView';
import { ChatbotView } from './components/ChatbotView';
import { WebhooksView } from './components/WebhooksView';
import { SdkDocsView } from './components/SdkDocsView';
import { UsersView } from './components/UsersView';
import { AgentsView } from './components/AgentsView';
import { LogsView } from './components/LogsView';
import { DatabaseAdminView } from './components/DatabaseAdminView';
import { SettingsView } from './components/SettingsView';
import { CatalogView } from './components/CatalogView';
import { CampaignsView } from './components/CampaignsView';
import { CommandPalette } from './components/CommandPalette';
import { api, setAuthHandlers } from './services/api';
import {
  WhatsAppInstance,
  Conversation,
  Lead,
  Contact,
  Pipeline,
  AutomationRule,
  WebhookEndpoint,
  AnalyticsSummary,
  SystemLogEntry,
  SystemUser,
  ProductItem,
  Campaign,
  Project
} from './types';
import { X, Smartphone, AlertCircle, Plus, AlertTriangle, RefreshCw } from 'lucide-react';

interface AuthState {
  user: SystemUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
}

export default function App() {
  const [authState, setAuthState] = useState<AuthState>({
    user: null,
    isAuthenticated: false,
    isLoading: true
  });

  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [commandOpen, setCommandOpen] = useState(false);
  const [targetChatPhone, setTargetChatPhone] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [currentProjectId, setCurrentProjectId] = useState('whatsbot');
  const [instances, setInstances] = useState<WhatsAppInstance[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [automations, setAutomations] = useState<AutomationRule[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookEndpoint[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [logs, setLogs] = useState<SystemLogEntry[]>([]);
  const [users, setUsers] = useState<SystemUser[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [dashboardAgents, setDashboardAgents] = useState<any[]>([]);
  const [dashboardAgentTasks, setDashboardAgentTasks] = useState<any[]>([]);
  const [dashboardAgentApprovals, setDashboardAgentApprovals] = useState<any[]>([]);
  const [dashboardAgentRuns, setDashboardAgentRuns] = useState<any[]>([]);
  const [dashboardAgentStatus, setDashboardAgentStatus] = useState<Record<string, { status: 'loading' | 'success' | 'error'; error?: string }>>({
    agents: { status: 'loading' }, tasks: { status: 'loading' }, approvals: { status: 'loading' }, runs: { status: 'loading' },
  });
  const [dataError, setDataError] = useState<string | null>(null);

  // Global Modals
  const [newInstanceModal, setNewInstanceModal] = useState(false);
  const [newInstanceName, setNewInstanceName] = useState('');
  const [isCreatingInstance, setIsCreatingInstance] = useState(false);
  const [createInstanceError, setCreateInstanceError] = useState('');

  const [newLeadModal, setNewLeadModal] = useState(false);
  const [newLeadTitle, setNewLeadTitle] = useState('');
  const [newLeadValue, setNewLeadValue] = useState(3500);
  const [newLeadStageId, setNewLeadStageId] = useState('stage-novo');
  const [newLeadContactName, setNewLeadContactName] = useState('');
  const [newLeadContactPhone, setNewLeadContactPhone] = useState('');
  const [newLeadCompany, setNewLeadCompany] = useState('');
  const [newLeadPriority, setNewLeadPriority] = useState<Lead['priority']>('medium');
  const [newLeadProductId, setNewLeadProductId] = useState('');

  // Login State
  const [loginError, setLoginError] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  const [chatRealtimeTick, setChatRealtimeTick] = useState(0);

  const handleLogout = useCallback(async () => {
    try {
      await logOut();
    } catch {
      // ignore signOut errors
    }
    setAuthState({
      user: null,
      isAuthenticated: false,
      isLoading: false
    });
    setActiveTab('dashboard');
  }, []);

  useEffect(() => {
    setAuthHandlers({
      onAuthFailed: () => {
        setAuthState({
          user: null,
          isAuthenticated: false,
          isLoading: false
        });
      }
    });
  }, []);

  // Subscribe to Firebase Auth state changes
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) {
        setAuthState({
          user: null,
          isAuthenticated: false,
          isLoading: false
        });
        return;
      }

      try {
        const { user } = await api.getMe();
        setAuthState({
          user,
          isAuthenticated: true,
          isLoading: false
        });
        setLoginError('');
      } catch (err) {
        console.error('[Auth] Failed to sync user with backend:', err);
        setLoginError(
          err instanceof Error ? err.message : 'Falha ao autenticar sua conta no servidor.'
        );
        setAuthState({
          user: null,
          isAuthenticated: false,
          isLoading: false
        });
      }
    });

    return () => unsubscribe();
  }, []);

  // Load agent operational data independently: a failed endpoint must never be
  // represented as an empty successful result or hide the other dashboard data.
  const refreshAgentData = useCallback(async () => {
    const keys = ['agents', 'tasks', 'approvals', 'runs'] as const;
    setDashboardAgentStatus(Object.fromEntries(keys.map((key) => [key, { status: 'loading' as const }])));
    const results = await Promise.allSettled([
      api.getAgents(), api.getAgentTasks(), api.getAgentApprovals(), api.getAgentRuns(),
    ]);
    const setters = [setDashboardAgents, setDashboardAgentTasks, setDashboardAgentApprovals, setDashboardAgentRuns];
    const nextStatus: Record<string, { status: 'success' | 'error'; error?: string }> = {};
    results.forEach((result, index) => {
      const key = keys[index];
      if (result.status === 'fulfilled' && Array.isArray(result.value)) {
        setters[index](result.value);
        nextStatus[key] = { status: 'success' };
      } else {
        const message = result.status === 'rejected'
          ? (result.reason instanceof Error ? result.reason.message : String(result.reason || 'Erro desconhecido'))
          : 'A API retornou um formato inesperado (era esperado um array).';
        nextStatus[key] = { status: 'error', error: message };
        console.error('[Dashboard] Falha ao carregar ' + key + ':', message);
      }
    });
    setDashboardAgentStatus(nextStatus);
  }, []);

  useEffect(() => {
    api.setActiveProjectId(currentProjectId);
  }, [currentProjectId]);

  useEffect(() => {
    if (!authState.isAuthenticated) return;
    api.getProjects().then((items) => {
      setProjects(items);
      if (items.length && !items.some((item) => item.id === currentProjectId)) setCurrentProjectId(items[0].id);
    }).catch((error) => console.error('[Projects] Failed to load projects:', error));
  }, [authState.isAuthenticated]);

  // Load all workspace data
  const refreshAll = useCallback(async () => {
    if (!authState.isAuthenticated) return;

    // Keep agent health independent from CRM endpoints, even if one of them fails.
    void refreshAgentData();
    try {
      setDataError(null);
      const [
        insts,
        convs,
        lds,
        cnts,
        pipe,
        autos,
        whs,
        anlyt,
        lgs,
        usrs,
        prods,
        camps
      ] = await Promise.all([
        api.getInstances(currentProjectId),
        api.getConversations(currentProjectId),
        api.getLeads(currentProjectId),
        api.getContacts(currentProjectId),
        api.getPipelines(currentProjectId),
        api.getAutomations(currentProjectId),
        api.getWebhooks(currentProjectId),
        api.getAnalytics(currentProjectId),
        api.getLogs(),
        api.getUsers().catch(() => []),
        api.getProducts(currentProjectId),
        api.getCampaigns(currentProjectId)
      ]);

      setInstances(insts);
      setConversations(convs);
      setLeads(lds);
      setContacts(cnts);
      setPipelines(pipe);
      setAutomations(autos);
      setWebhooks(whs);
      setAnalytics(anlyt);
      setLogs(lgs);
      setUsers(usrs);
      setProducts(prods);
      setCampaigns(camps);

    } catch (err) {
      console.error('[App] Failed to load data:', err);
      const message = err instanceof Error ? err.message : 'Falha ao carregar dados.';
      setDataError(message);
      if (message.includes('401')) {
        void handleLogout();
      }
    }
  }, [authState.isAuthenticated, currentProjectId, handleLogout, refreshAgentData]);

  const handleCreateProject = useCallback(async (name: string) => {
    const project = await api.createProject({ name });
    setProjects((current) => [...current, project].sort((left, right) => left.name.localeCompare(right.name)));
    setCurrentProjectId(project.id);
  }, []);

  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleRefreshAll = useCallback(() => {
    if (refreshTimerRef.current) return;
    refreshTimerRef.current = setTimeout(() => {
      refreshTimerRef.current = null;
      void refreshAll();
    }, 250);
  }, [refreshAll]);

  useEffect(() => {
    if (authState.isAuthenticated) {
      void refreshAll();
    }
    return () => {
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
    };
  }, [authState.isAuthenticated, refreshAll]);

  // Server-Sent Events (SSE) live updates with fresh Firebase ID token
  useEffect(() => {
    if (!authState.isAuthenticated) return;

    let eventSource: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let closed = false;
    let reconnectDelay = 2000;

    const connectSse = async () => {
      if (closed) return;
      const token = await getFreshIdToken(false).catch(() => null);
      if (!token || closed) return;

      try {
        eventSource = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
        eventSource.onopen = () => {
          reconnectDelay = 2000;
        };
        eventSource.onmessage = (event) => {
          try {
            const parsed = JSON.parse(event.data);
            if (!parsed.event || parsed.event === 'connected') return;

            if (parsed.event === 'instance.updated' && parsed.data?.id) {
              setInstances(prev => {
                const exists = prev.some(i => i.id === parsed.data.id);
                return exists
                  ? prev.map(i => (i.id === parsed.data.id ? parsed.data : i))
                  : [...prev, parsed.data];
              });
              scheduleRefreshAll();
              return;
            }

            if (
              parsed.event === 'message.received' ||
              parsed.event === 'message.status_updated' ||
              parsed.event === 'conversation.updated'
            ) {
              setChatRealtimeTick(t => t + 1);
            }

            scheduleRefreshAll();
          } catch {
            // ignore malformed SSE chunk
          }
        };
        eventSource.onerror = () => {
          eventSource?.close();
          eventSource = null;
          if (!closed) {
            reconnectTimer = setTimeout(() => {
              reconnectDelay = Math.min(reconnectDelay * 1.5, 15000);
              void connectSse();
            }, reconnectDelay);
          }
        };
      } catch (err) {
        console.warn('SSE connection failed', err);
      }
    };

    void connectSse();

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (eventSource) eventSource.close();
    };
  }, [authState.isAuthenticated, scheduleRefreshAll]);

  const handleGoogleLogin = async () => {
    setLoginError('');
    setIsLoggingIn(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user') {
        setLoginError('Janela de login fechada antes da conclusão.');
      } else {
        setLoginError(err instanceof Error ? err.message : 'Falha ao entrar com Google.');
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleCreateInstance = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateInstanceError('');

    if (!newInstanceName || newInstanceName.trim().length < 2) {
      setCreateInstanceError('Informe um nome válido para a instância (mínimo 2 caracteres).');
      return;
    }

    const trimmedName = newInstanceName.trim();
    if (isCreatingInstance) return;
    setIsCreatingInstance(true);

    try {
      const existing = instances.find(i => i.name.toLowerCase() === trimmedName.toLowerCase());
      if (existing) {
        setCreateInstanceError(`Já existe uma instância chamada "${existing.name}".`);
        return;
      }

      await api.createInstance({ name: trimmedName, projectId: currentProjectId });

      setNewInstanceModal(false);
      setNewInstanceName('');
      setActiveTab('instances');
      void refreshAll();
    } catch (err: any) {
      const message = err.message || 'Falha ao criar instância. Tente novamente.';
      if (message.includes('Tempo limite excedido')) {
        try {
          const insts = await api.getInstances(currentProjectId);
          const alreadyExists = insts.find(i => i.name.toLowerCase() === trimmedName.toLowerCase());
          if (alreadyExists) {
            setNewInstanceModal(false);
            setNewInstanceName('');
            setActiveTab('instances');
            void refreshAll();
            return;
          }
        } catch {
          // ignore
        }
      }
      setCreateInstanceError(message);
    } finally {
      setIsCreatingInstance(false);
    }
  };

  const handleCreateLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLeadTitle || !newLeadStageId) return;

    const currentUser = authState.user;
    const prod = products.find(p => p.id === newLeadProductId);

    await api.createLead({
      projectId: currentProjectId,
      title: newLeadTitle,
      value: Number(newLeadValue),
      stageId: newLeadStageId,
      pipelineId: pipelines.find((pipeline) => pipeline.projectId === currentProjectId)?.id || (currentProjectId === 'whatsbot' ? 'pipeline-default' : `pipeline-${currentProjectId}-default`),
      contactName: newLeadContactName || 'Contato Novo',
      contactPhone: newLeadContactPhone || '5511999999999',
      company: newLeadCompany,
      priority: newLeadPriority,
      assignedAgentId: currentUser?.id,
      assignedAgentName: currentUser?.name,
      productId: prod?.id,
      productName: prod?.title
    });

    setNewLeadModal(false);
    setNewLeadTitle('');
    setNewLeadValue(3500);
    setNewLeadContactName('');
    setNewLeadContactPhone('');
    setNewLeadCompany('');
    setActiveTab('kanban');
    void refreshAll();
  };

  const openNewLeadWithContact = (contact: Contact) => {
    setNewLeadTitle(`Oportunidade - ${contact.name}`);
    setNewLeadContactName(contact.name);
    setNewLeadContactPhone(contact.phone);
    setNewLeadCompany(contact.company || '');
    setNewLeadModal(true);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen(prev => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const openChatWithPhone = (phone: string) => {
    setTargetChatPhone(phone);
    setActiveTab('chat');
  };

  const currentPipeline = pipelines[0] || {
    id: 'pipeline-default',
    name: 'Funil Comercial Padrão',
    isDefault: true,
    stages: []
  };

  if (authState.isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#09090B]">
        <div className="text-center">
          <div className="animate-spin rounded-full h-10 w-10 border-2 border-emerald-500 border-t-transparent mx-auto mb-4"></div>
          <p className="text-zinc-400 text-sm">Carregando...</p>
        </div>
      </div>
    );
  }

  if (!authState.isAuthenticated || !authState.user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#09090B] px-4">
        <div className="w-full max-w-md">
          <div className="bg-[#111113] border border-zinc-800 rounded-2xl shadow-2xl p-8">
            <div className="text-center mb-8">
              <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 mb-4">
                <Smartphone className="w-7 h-7 text-emerald-400" />
              </div>
              <h1 className="text-2xl font-bold text-zinc-100">WhatsBot</h1>
              <p className="text-zinc-400 text-sm mt-1">
                Automação de WhatsApp &amp; CRM Kanban
              </p>
            </div>

            {loginError && (
              <div className="flex items-center gap-2 p-3 mb-5 bg-rose-950/50 border border-rose-800/50 text-rose-200 rounded-lg text-sm">
                <AlertCircle className="w-5 h-5 flex-shrink-0" />
                <span>{loginError}</span>
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleGoogleLogin()}
              disabled={isLoggingIn}
              className="w-full py-3 px-4 bg-white hover:bg-zinc-100 text-zinc-900 font-semibold rounded-xl disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-3 shadow"
            >
              {isLoggingIn ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Conectando com Google...</span>
                </>
              ) : (
                <>
                  <svg className="w-5 h-5" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                    />
                  </svg>
                  <span>Entrar com Google</span>
                </>
              )}
            </button>

            <p className="text-center text-zinc-500 text-xs mt-6">
              Autenticação segura via conta Google
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <Layout
      activeTab={activeTab}
      setActiveTab={setActiveTab}
      projects={projects}
      currentProjectId={currentProjectId}
      onProjectChange={setCurrentProjectId}
      onCreateProject={(name) => void handleCreateProject(name)}
      instances={instances}
      conversations={conversations}
      users={users}
      currentUser={authState.user}
      setCurrentUser={(u) =>
        setAuthState(prev => (prev.user ? { ...prev, user: { ...prev.user, name: u.name, avatar: u.avatar } } : prev))
      }
      onOpenNewInstanceModal={() => setNewInstanceModal(true)}
      onOpenNewLeadModal={() => setNewLeadModal(true)}
      onOpenCommandPalette={() => setCommandOpen(true)}
      onLogout={() => void handleLogout()}
    >
      {dataError && (
        <div className="mx-6 mt-4 p-3 rounded-xl bg-rose-950/60 border border-rose-800/60 text-rose-200 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{dataError}</span>
          </div>
          <button
            type="button"
            onClick={() => void refreshAll()}
            className="px-2.5 py-1 rounded bg-rose-900/60 hover:bg-rose-800 text-white font-medium"
          >
            Tentar novamente
          </button>
        </div>
      )}

      {activeTab === 'dashboard' && (
        <DashboardView
          analytics={analytics}
          instances={instances}
          logs={logs}
          agents={dashboardAgents}
          agentTasks={dashboardAgentTasks}
          agentApprovals={dashboardAgentApprovals}
          agentRuns={dashboardAgentRuns}
          agentDataStatus={dashboardAgentStatus}
          onRefreshAgents={() => void refreshAgentData()}
          onNavigate={(tab) => setActiveTab(tab)}
        />
      )}

      {activeTab === 'chat' && (
        <ChatView
          conversations={conversations}
          contacts={contacts}
          leads={leads}
          instances={instances}
          currentUser={authState.user}
          users={users}
          products={products}
          projectId={currentProjectId}
          realtimeTick={chatRealtimeTick}
          initialPhone={targetChatPhone}
          onInitialPhoneHandled={() => setTargetChatPhone(null)}
          onOpenNewLeadWithContact={openNewLeadWithContact}
          onRefresh={refreshAll}
        />
      )}

      {activeTab === 'kanban' && (
        <KanbanView
          leads={leads}
          pipeline={currentPipeline}
          users={users}
          onOpenNewLeadModal={() => setNewLeadModal(true)}
          onOpenChatWithPhone={openChatWithPhone}
          onRefresh={refreshAll}
        />
      )}

      {activeTab === 'instances' && (
        <InstancesView
          instances={instances}
          conversations={conversations}
          onOpenNewInstanceModal={() => setNewInstanceModal(true)}
          onRefresh={refreshAll}
        />
      )}

      {activeTab === 'contacts' && (
        <ContactsView
          contacts={contacts}
          projectId={currentProjectId}
          onOpenChatWithPhone={openChatWithPhone}
          onRefresh={refreshAll}
        />
      )}

      {activeTab === 'automations' && (
        <AutomationsView
          automations={automations}
          projectId={currentProjectId}
          pipeline={currentPipeline}
          onRefresh={refreshAll}
        />
      )}

      {activeTab === 'chatbot' && (
        <ChatbotView
          projectId={currentProjectId}
          onRefresh={refreshAll}
        />
      )}

      {activeTab === 'webhooks' && (
        <WebhooksView
          webhooks={webhooks}
          projectId={currentProjectId}
          onRefresh={refreshAll}
        />
      )}

      {activeTab === 'sdk' && (
        <SdkDocsView />
      )}

      {activeTab === 'agents' && <AgentsView />}
      {activeTab === 'users' && (
        <UsersView
          users={users}
          currentUser={authState.user}
          onRefresh={() => void refreshAll()}
        />
      )}

      {activeTab === 'logs' && (
        <LogsView
          logs={logs}
          onRefresh={refreshAll}
        />
      )}

      {activeTab === 'database' &&
        (authState.user.role === 'super_admin' || authState.user.role === 'admin') && (
          <DatabaseAdminView />
        )}

      {activeTab === 'settings' && (
        <SettingsView />
      )}

      {activeTab === 'catalog' && (
        <CatalogView
          products={products}
          projectId={currentProjectId}
          onRefresh={refreshAll}
        />
      )}

      {activeTab === 'campaigns' && (
        <CampaignsView
          campaigns={campaigns}
          instances={instances}
          pipeline={currentPipeline}
          projectId={currentProjectId}
          onRefresh={refreshAll}
        />
      )}

      {/* Global Modals */}
      {newInstanceModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="bg-[#111827] border border-[#1E293B] rounded-2xl shadow-xl w-full max-w-md p-6">
            <div className="flex items-center justify-between pb-3 border-b border-[#1E293B]">
              <div className="flex items-center space-x-2 text-indigo-400">
                <Smartphone className="w-5 h-5" />
                <h2 className="text-xl font-bold text-white mb-0">Nova Conexão WhatsApp (Baileys)</h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setNewInstanceModal(false);
                  setCreateInstanceError('');
                  setNewInstanceName('');
                }}
                className="text-gray-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-gray-400 mb-5">
              Crie uma instância Baileys. Após salvar, gere o QR Code e escaneie com o WhatsApp do celular.
            </p>

            {createInstanceError && (
              <div className="mb-4 p-3 rounded-lg bg-rose-950/50 border border-rose-800/50 text-rose-200 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                <span>{createInstanceError}</span>
              </div>
            )}

            <form onSubmit={handleCreateInstance} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-1">Nome da Instância</label>
                <input
                  type="text"
                  value={newInstanceName}
                  onChange={(e) => setNewInstanceName(e.target.value)}
                  required
                  className="w-full px-4 py-2 border border-[#334155] rounded-lg bg-[#0F172A] text-gray-100 placeholder-gray-500 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
                  placeholder="Ex: Vendas Matriz"
                />
              </div>
              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  disabled={isCreatingInstance}
                  onClick={() => {
                    setNewInstanceModal(false);
                    setCreateInstanceError('');
                    setNewInstanceName('');
                  }}
                  className={`flex-1 px-4 py-2 rounded-lg transition-colors ${isCreatingInstance ? 'opacity-50 cursor-not-allowed' : 'border border-[#334155] text-gray-300 hover:text-white hover:bg-[#1E293B]'}`}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isCreatingInstance}
                  className={`flex-1 px-4 py-2 rounded-lg transition-colors ${isCreatingInstance ? 'bg-indigo-600/50 text-white cursor-not-allowed' : 'bg-indigo-600 text-white hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500'}`}
                >
                  {isCreatingInstance ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Criando...</span>
                    </>
                  ) : (
                    <>
                      <Plus className="w-4 h-4" />
                      <span>Criar Instância</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {newLeadModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white text-gray-900 rounded-2xl shadow-xl w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto">
            <h2 className="text-xl font-bold text-gray-900 mb-4">Nova Oportunidade</h2>
            <form onSubmit={handleCreateLead} className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Título *</label>
                  <input
                    type="text"
                    value={newLeadTitle}
                    onChange={(e) => setNewLeadTitle(e.target.value)}
                    required
                    className="w-full px-4 py-2 bg-white text-gray-900 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Valor (R$)</label>
                  <input
                    type="number"
                    value={newLeadValue}
                    onChange={(e) => setNewLeadValue(Number(e.target.value))}
                    step="0.01"
                    className="w-full px-4 py-2 bg-white text-gray-900 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Etapa *</label>
                <select
                  value={newLeadStageId}
                  onChange={(e) => setNewLeadStageId(e.target.value)}
                  required
                  className="w-full px-4 py-2 bg-white text-gray-900 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                >
                  {currentPipeline.stages.map(stage => (
                    <option key={stage.id} value={stage.id}>{stage.title}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Nome do Contato</label>
                  <input
                    type="text"
                    value={newLeadContactName}
                    onChange={(e) => setNewLeadContactName(e.target.value)}
                    className="w-full px-4 py-2 bg-white text-gray-900 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Telefone</label>
                  <input
                    type="text"
                    value={newLeadContactPhone}
                    onChange={(e) => setNewLeadContactPhone(e.target.value)}
                    className="w-full px-4 py-2 bg-white text-gray-900 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Empresa</label>
                <input
                  type="text"
                  value={newLeadCompany}
                  onChange={(e) => setNewLeadCompany(e.target.value)}
                  className="w-full px-4 py-2 bg-white text-gray-900 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Prioridade</label>
                  <select
                    value={newLeadPriority}
                    onChange={(e) => setNewLeadPriority(e.target.value as Lead['priority'])}
                    className="w-full px-4 py-2 bg-white text-gray-900 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                  >
                    <option value="low">Baixa</option>
                    <option value="medium">Média</option>
                    <option value="high">Alta</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Produto (opcional)</label>
                  <select
                    value={newLeadProductId}
                    onChange={(e) => setNewLeadProductId(e.target.value)}
                    className="w-full px-4 py-2 bg-white text-gray-900 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                  >
                    <option value="">Selecione um produto</option>
                    {products.map(p => (
                      <option key={p.id} value={p.id}>{p.title} - R$ {p.price}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setNewLeadModal(false)}
                  className="flex-1 px-4 py-2 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
                >
                  Criar Oportunidade
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {commandOpen && (
        <CommandPalette
          open={commandOpen}
          onClose={() => setCommandOpen(false)}
          onNavigate={(tab) => {
            setActiveTab(tab);
            setCommandOpen(false);
          }}
          onOpenChatWithPhone={openChatWithPhone}
          onOpenNewInstanceModal={() => setNewInstanceModal(true)}
          onOpenNewLeadModal={() => setNewLeadModal(true)}
          conversations={conversations}
          leads={leads}
          contacts={contacts}
        />
      )}
    </Layout>
  );
}
