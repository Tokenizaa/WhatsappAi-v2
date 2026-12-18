import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  LayoutDashboard,
  MessageSquare,
  Kanban,
  Users,
  ShoppingBag,
  Send,
  Smartphone,
  Zap,
  Bot,
  Webhook,
  Code2,
  UserCheck,
  Activity,
  Settings,
  Plus,
  ArrowRight,
  X,
} from 'lucide-react';
import { ActiveTab } from './Layout';
import { Contact, Conversation, Lead } from '../types';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (tab: ActiveTab) => void;
  onOpenChatWithPhone: (phone: string) => void;
  onOpenNewInstanceModal: () => void;
  onOpenNewLeadModal: () => void;
  conversations: Conversation[];
  leads: Lead[];
  contacts: Contact[];
}

interface PaletteItem {
  id: string;
  group: 'Ações rápidas' | 'Navegação' | 'Conversas' | 'Leads CRM' | 'Contatos';
  title: string;
  subtitle?: string;
  icon: React.ComponentType<{ className?: string }>;
  action: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  onNavigate,
  onOpenChatWithPhone,
  onOpenNewInstanceModal,
  onOpenNewLeadModal,
  conversations,
  leads,
  contacts,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();

    const quickActions: PaletteItem[] = [
      {
        id: 'act-new-lead',
        group: 'Ações rápidas',
        title: 'Criar novo lead no CRM',
        subtitle: 'Adicionar oportunidade ao funil comercial',
        icon: Plus,
        action: () => {
          onClose();
          onOpenNewLeadModal();
        },
      },
      {
        id: 'act-new-instance',
        group: 'Ações rápidas',
        title: 'Adicionar conexão WhatsApp',
        subtitle: 'WhatsApp Web via Baileys Multi-Device',
        icon: Smartphone,
        action: () => {
          onClose();
          onOpenNewInstanceModal();
        },
      },
    ];

    const navEntries: Array<{ id: ActiveTab; title: string; subtitle: string; icon: React.ComponentType<{ className?: string }> }> = [
      { id: 'dashboard', title: 'Visão Geral', subtitle: 'Métricas, volume e desempenho', icon: LayoutDashboard },
      { id: 'chat', title: 'Atendimento', subtitle: 'Central de conversas multi-agente', icon: MessageSquare },
      { id: 'kanban', title: 'Funil CRM', subtitle: 'Quadro Kanban de oportunidades', icon: Kanban },
      { id: 'contacts', title: 'Contatos', subtitle: 'Base de clientes e tags', icon: Users },
      { id: 'catalog', title: 'Catálogo', subtitle: 'Produtos e serviços', icon: ShoppingBag },
      { id: 'campaigns', title: 'Campanhas', subtitle: 'Disparos segmentados em massa', icon: Send },
      { id: 'instances', title: 'Conexões WhatsApp', subtitle: 'Instâncias Baileys Multi-Device', icon: Smartphone },
      { id: 'automations', title: 'Automações', subtitle: 'Regras e gatilhos de fluxo', icon: Zap },
      { id: 'chatbot', title: 'Chatbot IA', subtitle: 'Agente conversacional Gemini', icon: Bot },
      { id: 'webhooks', title: 'Webhooks', subtitle: 'Callbacks HTTP e eventos', icon: Webhook },
      { id: 'sdk', title: 'API & SDK', subtitle: 'Documentação REST e Node.js', icon: Code2 },
      { id: 'users', title: 'Equipe', subtitle: 'Atendentes e permissões', icon: UserCheck },
      { id: 'logs', title: 'Registros', subtitle: 'Histórico de eventos e auditoria', icon: Activity },
      { id: 'settings', title: 'Configurações', subtitle: 'Preferências da organização', icon: Settings },
    ];

    const navItems: PaletteItem[] = navEntries.map((entry) => ({
      id: `nav-${entry.id}`,
      group: 'Navegação',
      title: entry.title,
      subtitle: entry.subtitle,
      icon: entry.icon,
      action: () => {
        onNavigate(entry.id);
        onClose();
      },
    }));

    const convItems: PaletteItem[] = q
      ? conversations
          .filter(
            (c) =>
              c.contactName.toLowerCase().includes(q) ||
              c.contactPhone.toLowerCase().includes(q) ||
              (c.lastMessage || '').toLowerCase().includes(q)
          )
          .slice(0, 4)
          .map((c) => ({
            id: `conv-${c.id}`,
            group: 'Conversas',
            title: c.contactName,
            subtitle: `${c.contactPhone} · ${c.lastMessage || 'Abrir conversa'}`,
            icon: MessageSquare,
            action: () => {
              onOpenChatWithPhone(c.contactPhone);
              onClose();
            },
          }))
      : [];

    const leadItems: PaletteItem[] = q
      ? leads
          .filter(
            (l) =>
              l.title.toLowerCase().includes(q) ||
              l.contactName.toLowerCase().includes(q) ||
              (l.company || '').toLowerCase().includes(q)
          )
          .slice(0, 4)
          .map((l) => ({
            id: `lead-${l.id}`,
            group: 'Leads CRM',
            title: l.title,
            subtitle: `${l.contactName} · R$ ${(l.value || 0).toLocaleString('pt-BR')}`,
            icon: Kanban,
            action: () => {
              onNavigate('kanban');
              onClose();
            },
          }))
      : [];

    const contactItems: PaletteItem[] = q
      ? contacts
          .filter(
            (c) =>
              c.name.toLowerCase().includes(q) ||
              c.phone.toLowerCase().includes(q) ||
              (c.company || '').toLowerCase().includes(q)
          )
          .slice(0, 4)
          .map((c) => ({
            id: `contact-${c.id}`,
            group: 'Contatos',
            title: c.name,
            subtitle: c.company ? `${c.company} · ${c.phone}` : c.phone,
            icon: Users,
            action: () => {
              onOpenChatWithPhone(c.phone);
              onClose();
            },
          }))
      : [];

    const all = [...quickActions, ...navItems, ...convItems, ...leadItems, ...contactItems];
    if (!q) return [...quickActions, ...navItems.slice(0, 8)];

    return all.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        (item.subtitle || '').toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q)
    );
  }, [
    query,
    conversations,
    leads,
    contacts,
    onClose,
    onNavigate,
    onOpenChatWithPhone,
    onOpenNewInstanceModal,
    onOpenNewLeadModal,
  ]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) => (items.length > 0 ? (prev + 1) % items.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) => (items.length > 0 ? (prev - 1 + items.length) % items.length : 0));
      } else if (e.key === 'Enter' && items[selectedIndex]) {
        e.preventDefault();
        items[selectedIndex].action();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, items, selectedIndex, onClose]);

  if (!open) return null;

  const grouped = items.reduce<Record<string, Array<{ item: PaletteItem; flatIndex: number }>>>(
    (acc, item, flatIndex) => {
      if (!acc[item.group]) acc[item.group] = [];
      acc[item.group].push({ item, flatIndex });
      return acc;
    },
    {}
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-start justify-center pt-[14vh] px-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Busca rápida"
    >
      <div
        className="w-full max-w-xl bg-[#111113] border border-zinc-800 rounded-xl overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 h-12 border-b border-zinc-800">
          <Search className="w-4 h-4 text-zinc-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ir para módulo, buscar conversa, contato ou lead..."
            className="flex-1 bg-transparent text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar busca"
            className="p-1 text-zinc-400 hover:text-zinc-200 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-2">
          {items.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-500">
              Nenhum resultado para "{query}".
            </div>
          ) : (
            Object.entries(grouped).map(([groupName, groupItems]) => (
              <div key={groupName} className="mb-2 last:mb-0">
                <div className="px-2.5 py-1.5 text-[11px] font-medium text-zinc-500">
                  {groupName}
                </div>
                {groupItems.map(({ item, flatIndex }) => {
                  const Icon = item.icon;
                  const active = flatIndex === selectedIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setSelectedIndex(flatIndex)}
                      onClick={item.action}
                      className={`w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg text-left transition-colors ${
                        active ? 'bg-zinc-800/90 text-white' : 'text-zinc-300 hover:bg-zinc-800/50'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-emerald-400' : 'text-zinc-500'}`} />
                        <div className="min-w-0">
                          <div className="text-xs font-medium truncate">{item.title}</div>
                          {item.subtitle && (
                            <div className="text-[11px] text-zinc-500 truncate">{item.subtitle}</div>
                          )}
                        </div>
                      </div>
                      {active && <ArrowRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="px-4 py-2 border-t border-zinc-800 flex items-center justify-between text-[11px] text-zinc-500">
          <span>Use as setas para navegar e Enter para abrir</span>
          <span className="font-mono">Esc</span>
        </div>
      </div>
    </div>
  );
};
