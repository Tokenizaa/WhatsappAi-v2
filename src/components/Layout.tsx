import React, { useState, useMemo } from 'react';
import {
  LayoutDashboard,
  MessageSquare,
  Kanban,
  Users,
  Smartphone,
  Zap,
  Bot,
  Webhook,
  Code2,
  UserCheck,
  Network,
  Activity,
  Settings,
  Plus,
  ChevronDown,
  ChevronRight,
  ShoppingBag,
  Send,
  Search,
  Menu,
  X,
  LogOut,
  Database,
} from 'lucide-react';
import { WhatsAppInstance, Conversation, SystemUser, Project } from '../types';
import { SafeAvatar } from './SafeMedia';

export type ActiveTab =
  | 'dashboard'
  | 'chat'
  | 'kanban'
  | 'contacts'
  | 'catalog'
  | 'campaigns'
  | 'instances'
  | 'automations'
  | 'chatbot'
  | 'webhooks'
  | 'sdk'
  | 'agents'
  | 'users'
  | 'logs'
  | 'database'
  | 'settings';

interface LayoutProps {
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  projects: Project[];
  currentProjectId: string;
  onProjectChange: (projectId: string) => void;
  onCreateProject: (name: string) => void;
  instances: WhatsAppInstance[];
  conversations: Conversation[];
  users: SystemUser[];
  currentUser: SystemUser;
  setCurrentUser: (u: SystemUser) => void;
  onOpenNewInstanceModal: () => void;
  onOpenNewLeadModal: () => void;
  onOpenCommandPalette: () => void;
  onLogout: () => void;
  children: React.ReactNode;
}

interface NavItem {
  id: ActiveTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  meta?: string | number;
  highlightMeta?: boolean;
}

interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

export const Layout: React.FC<LayoutProps> = ({
  activeTab,
  setActiveTab,
  projects,
  currentProjectId,
  onProjectChange,
  onCreateProject,
  instances,
  conversations,
  users,
  currentUser,
  setCurrentUser,
  onOpenNewInstanceModal,
  onOpenNewLeadModal,
  onOpenCommandPalette,
  onLogout,
  children,
}) => {
  const [showUserDropdown, setShowUserDropdown] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [newProjectName, setNewProjectName] = useState('');

  const unreadCount = useMemo(
    () => conversations.reduce((acc, c) => acc + (c.unreadCount || 0), 0),
    [conversations]
  );

  const activeInstancesCount = useMemo(
    () => instances.filter((i) => i.status === 'connected').length,
    [instances]
  );

  const canManageWorkspace = currentUser.role === 'super_admin' || currentUser.role === 'admin';
  const canMonitorWorkspace = canManageWorkspace || currentUser.role === 'supervisor';

  const navGroups: NavGroup[] = useMemo(
    () => [
      {
        id: 'crm',
        label: 'Atendimento e CRM',
        items: [
          { id: 'dashboard', label: 'Visão Geral', icon: LayoutDashboard },
          {
            id: 'chat',
            label: 'Atendimento',
            icon: MessageSquare,
            meta: unreadCount > 0 ? unreadCount : undefined,
            highlightMeta: unreadCount > 0,
          },
          { id: 'kanban', label: 'Funil Kanban', icon: Kanban },
          { id: 'contacts', label: 'Contatos', icon: Users },
        ],
      },
      {
        id: 'commerce',
        label: 'Catálogo e Campanhas',
        items: [
          { id: 'catalog', label: 'Catálogo', icon: ShoppingBag },
          { id: 'campaigns', label: 'Campanhas', icon: Send },
        ],
      },
      {
        id: 'automation',
        label: 'Conexões e Automação',
        items: [
          {
            id: 'instances',
            label: 'Conexões WhatsApp',
            icon: Smartphone,
            meta: `${activeInstancesCount}/${instances.length}`,
            highlightMeta: activeInstancesCount > 0
          },
          { id: 'automations', label: 'Automações', icon: Zap },
          { id: 'chatbot', label: 'Chatbot IA', icon: Bot },
        ],
      },
      {
        id: 'organization',
        label: 'Organização de IA',
        items: [
          ...(canManageWorkspace ? [{ id: 'agents' as ActiveTab, label: 'Agentes e Orquestração', icon: Network }] : []),
        ],
      },
      {
        id: 'dev',
        label: 'Desenvolvedores',
        items: [
          ...(canManageWorkspace ? [{ id: 'webhooks' as ActiveTab, label: 'Webhooks', icon: Webhook }] : []),
          { id: 'sdk', label: 'API e SDK', icon: Code2 },
        ],
      },
      ...(canManageWorkspace
        ? [
            {
              id: 'infra',
              label: 'Infraestrutura',
              items: [
                { id: 'database' as ActiveTab, label: 'Banco de Dados', icon: Database },
              ],
            },
          ]
        : []),
      {
        id: 'system',
        label: 'Administração',
        items: [
          ...(canManageWorkspace ? [{ id: 'users' as ActiveTab, label: 'Equipe', icon: UserCheck }] : []),
          ...(canMonitorWorkspace ? [{ id: 'logs' as ActiveTab, label: 'Registros', icon: Activity }] : []),
          ...(canManageWorkspace ? [{ id: 'settings' as ActiveTab, label: 'Configurações', icon: Settings }] : []),
        ],
      },
    ],
    [unreadCount, activeInstancesCount, instances.length, canManageWorkspace, canMonitorWorkspace]
  );

  const activeBreadcrumb = useMemo(() => {
    for (const group of navGroups) {
      const found = group.items.find((item) => item.id === activeTab);
      if (found) return { section: group.label, page: found.label };
    }
    return { section: 'Atendimento e CRM', page: 'Visão Geral' };
  }, [navGroups, activeTab]);

  const toggleGroup = (id: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleSelectTab = (tab: ActiveTab) => {
    setActiveTab(tab);
    setMobileOpen(false);
  };

  const renderSidebarContent = () => (
    <>
      <div className="px-3 py-3 border-b border-zinc-800/80">
        <label htmlFor="workspace-project" className="block text-[10px] uppercase tracking-wider text-zinc-500 font-semibold mb-1.5">Projeto ativo</label>
        <select id="workspace-project" value={currentProjectId} onChange={(event) => onProjectChange(event.target.value)} className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-emerald-500">
          {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
        </select>
        {canManageWorkspace && <form className="mt-2 flex gap-1.5" onSubmit={(event) => { event.preventDefault(); const name = newProjectName.trim(); if (!name) return; onCreateProject(name); setNewProjectName(''); }}>
          <input aria-label="Nome do novo projeto" value={newProjectName} onChange={(event) => setNewProjectName(event.target.value)} placeholder="Novo projeto" className="min-w-0 flex-1 rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600" />
          <button type="submit" disabled={!newProjectName.trim()} className="rounded-md bg-emerald-600 px-2.5 text-xs font-semibold text-white disabled:opacity-40">Criar</button>
        </form>}
      </div>
      <div className="flex flex-col min-h-0 flex-1">
        {/* Brand lockup — single clean line */}
        <div className="h-14 px-4 border-b border-zinc-800/80 flex items-center justify-between shrink-0">
          <button
            type="button"
            onClick={() => handleSelectTab('dashboard')}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0"
          >
            <span className="w-7 h-7 rounded-md bg-emerald-500 text-zinc-950 font-display font-bold text-xs flex items-center justify-center tracking-tight">
              W
            </span>
            <span className="font-display font-semibold text-[15px] tracking-tight text-zinc-100">
              WhatsBot
            </span>
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Fechar menu"
            className="md:hidden p-1.5 text-zinc-400 hover:text-zinc-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation groups */}
        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
          {navGroups.map((group) => {
            const isCollapsed = !!collapsedGroups[group.id];
            return (
              <div key={group.id}>
                <button
                  type="button"
                  onClick={() => toggleGroup(group.id)}
                  className="w-full flex items-center justify-between px-2.5 pb-1.5 text-[11px] font-medium text-zinc-500 hover:text-zinc-300 transition-colors"
                >
                  <span className="truncate">{group.label}</span>
                  {isCollapsed ? (
                    <ChevronRight className="w-3 h-3 shrink-0" />
                  ) : (
                    <ChevronDown className="w-3 h-3 shrink-0 opacity-60" />
                  )}
                </button>

                {!isCollapsed && (
                  <div className="space-y-0.5">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const isActive = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSelectTab(item.id)}
                          aria-current={isActive ? 'page' : undefined}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[13px] transition-colors whitespace-nowrap ${
                            isActive
                              ? 'bg-zinc-800/90 text-white font-medium'
                              : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900'
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <Icon
                              className={`w-4 h-4 shrink-0 ${
                                isActive ? 'text-emerald-400' : 'text-zinc-500'
                              }`}
                            />
                            <span className="truncate">{item.label}</span>
                          </span>

                          {item.meta !== undefined && (
                            <span
                              className={`font-mono text-[11px] tabular-nums shrink-0 ${
                                item.highlightMeta ? 'text-emerald-400 font-medium' : 'text-zinc-500'
                              }`}
                            >
                              {item.meta}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>
      </div>

      {/* Account switcher footer */}
      <div className="p-3 border-t border-zinc-800/80 shrink-0">
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowUserDropdown((prev) => !prev)}
            className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-zinc-800/70 transition-colors"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <SafeAvatar name={currentUser.name} src={currentUser.avatar} size="sm" />
              <div className="text-left min-w-0">
                <p className="text-xs font-medium text-zinc-100 truncate">{currentUser.name}</p>
                <p className="text-[11px] text-zinc-500 capitalize truncate">
                  {currentUser.role.replace('_', ' ')}
                </p>
              </div>
            </div>
            <ChevronDown className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
          </button>

          {showUserDropdown && (
            <div className="absolute bottom-12 left-0 right-0 bg-[#18181B] border border-zinc-800 rounded-lg shadow-xl p-1 z-50">
              <div className="px-2.5 py-1.5 text-[11px] font-medium text-zinc-500">
                Alternar atendente
              </div>
              {users.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => {
                    setCurrentUser(u);
                    setShowUserDropdown(false);
                  }}
                  className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs text-left transition-colors ${
                    currentUser.id === u.id
                      ? 'bg-zinc-800 text-white font-medium'
                      : 'text-zinc-300 hover:bg-zinc-800/60'
                  }`}
                >
                  <SafeAvatar name={u.name} src={u.avatar} size="xs" />
                  <span className="truncate">{u.name}</span>
                </button>
              ))}
              <hr className="border-zinc-800 my-1" />
              <button
                type="button"
                onClick={() => {
                  onLogout();
                  setShowUserDropdown(false);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs text-left transition-colors text-red-400 hover:bg-zinc-800/60"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sair</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </>
  );

  return (
    <div className="wb-workspace flex h-screen w-full bg-[#09090B] text-zinc-100 overflow-hidden">
      {/* Desktop sidebar */}
      <aside className="hidden md:flex w-[248px] bg-[#111113] border-r border-zinc-800/80 flex-col justify-between shrink-0">
        {renderSidebarContent()}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/70 md:hidden flex"
          onClick={() => setMobileOpen(false)}
        >
          <aside
            className="w-[260px] bg-[#111113] border-r border-zinc-800 flex flex-col justify-between h-full"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main viewport */}
      <div className="flex-1 flex flex-col min-w-0 bg-[#09090B]">
        {/* Top bar — contextual breadcrumb + command search + primary action */}
        <header className="h-14 border-b border-zinc-800/80 bg-[#09090B] px-4 md:px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Abrir menu"
              className="md:hidden p-1.5 text-zinc-400 hover:text-zinc-100 rounded-md hover:bg-zinc-900"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-2 text-xs min-w-0 whitespace-nowrap">
              <span className="text-zinc-500 hidden sm:inline truncate">
                {activeBreadcrumb.section}
              </span>
              <span className="text-zinc-700 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="text-zinc-100 font-medium truncate">
                {activeBreadcrumb.page}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onOpenCommandPalette}
              className="hidden sm:flex items-center gap-2 h-8 px-3 rounded-lg bg-[#111113] hover:bg-zinc-900 border border-zinc-800 text-xs text-zinc-400 hover:text-zinc-200 transition-colors whitespace-nowrap shrink-0"
            >
              <Search className="w-3.5 h-3.5 text-zinc-500" />
              <span>Buscar</span>
              <span className="font-mono text-[10px] text-zinc-500 ml-2">Ctrl K</span>
            </button>

            <button
              type="button"
              onClick={onOpenNewInstanceModal}
              className="hidden lg:inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#111113] hover:bg-zinc-900 text-zinc-200 border border-zinc-800 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <Smartphone className="w-3.5 h-3.5 text-zinc-400" />
              <span>Nova conexão</span>
            </button>

            <button
              type="button"
              onClick={onOpenNewLeadModal}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.25]" />
              <span>Novo lead</span>
            </button>
          </div>
        </header>

        {/* Active view container */}
        <main className="flex-1 overflow-hidden relative">{children}</main>
      </div>
    </div>
  );
};
