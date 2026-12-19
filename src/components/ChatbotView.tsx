import React, { useState, useEffect } from 'react';
import { 
  Bot, 
  Sparkles, 
  Clock, 
  Plus, 
  Trash2, 
  Save, 
  Check, 
  HelpCircle, 
  MessageSquare, 
  UserCheck, 
  ToggleLeft, 
  ToggleRight 
} from 'lucide-react';
import { ChatbotConfig } from '../types';
import { api } from '../services/api';

interface ProjectChannelBinding {
  projectId: string;
  enabled: boolean;
  isDefault: boolean;
  routingAliases: string[];
  routingKeywords: string[];
  routingPriority: number;
}

interface ChannelDraft {
  enabled: boolean;
  aliases: string;
  keywords: string;
}

interface CustomerAgentConfig {
  id: string;
  agentId: string;
  name: string;
  title: string;
  channelRole: 'frontdesk' | 'sales' | 'support' | 'specialist';
  enabled: boolean;
  intentKeywords: string[];
  priority: number;
}

interface ChatbotViewProps {
  projectId?: string;
  onRefresh: () => void;
}

export const ChatbotView: React.FC<ChatbotViewProps> = ({ projectId = 'whatsbot', onRefresh }) => {
  const [config, setConfig] = useState<ChatbotConfig | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [customerAgents, setCustomerAgents] = useState<CustomerAgentConfig[]>([]);
  const [agentKeywordDrafts, setAgentKeywordDrafts] = useState<Record<string, string>>({});
  const [agentSavingId, setAgentSavingId] = useState<string | null>(null);
  const [agentSaveMessage, setAgentSaveMessage] = useState('');
  const [channelInstances, setChannelInstances] = useState<Array<{ id: string; name: string; phone?: string | null; status: string }>>([]);
  const [channelDrafts, setChannelDrafts] = useState<Record<string, ChannelDraft>>({});
  const [channelSavingId, setChannelSavingId] = useState<string | null>(null);
  const [channelSaveMessage, setChannelSaveMessage] = useState('');

  useEffect(() => {
    api.getChatbot(projectId).then(cfg => setConfig(cfg));
    api.getWhatsAppCustomerAgents(projectId).then(agents => {
      setCustomerAgents(agents);
      setAgentKeywordDrafts(Object.fromEntries(agents.map(agent => [agent.agentId, agent.intentKeywords.join(', ')])));
    }).catch(err => {
      console.error('Failed to load project customer agents:', err);
      setCustomerAgents([]);
    });
    api.getAllInstances().then(async instances => {
      setChannelInstances(instances);
      const configs = await Promise.all(instances.map(async instance => ({ instanceId: instance.id, bindings: await api.getWhatsAppProjectChannels(instance.id) })));
      const drafts: Record<string, ChannelDraft> = {};
      for (const item of configs) {
        const binding = item.bindings.find(entry => entry.projectId === projectId);
        drafts[item.instanceId] = { enabled: binding?.enabled ?? false, aliases: binding?.routingAliases.join(', ') ?? '', keywords: binding?.routingKeywords.join(', ') ?? '' };
      }
      setChannelDrafts(drafts);
    }).catch(err => {
      console.error('Failed to load shared WhatsApp channels:', err);
      setChannelInstances([]);
    });
  }, [projectId]);

  if (!config) {
    return <div className="p-8 text-center text-xs text-gray-500">Carregando configurações do Chatbot...</div>;
  }

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await api.updateChatbot(config, projectId);
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 2000);
      onRefresh();
    } catch (err) {
      console.error('Failed to save chatbot config:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveChannelBinding = async (instanceId: string) => {
    const draft = channelDrafts[instanceId];
    if (!draft) return;
    setChannelSavingId(instanceId);
    setChannelSaveMessage('');
    try {
      const existing = (await api.getWhatsAppProjectChannels(instanceId)).find(binding => binding.projectId === projectId);
      await api.updateWhatsAppProjectChannel(instanceId, {
        projectId, enabled: draft.enabled, isDefault: existing?.isDefault ?? false,
        routingAliases: draft.aliases.split(',').map(value => value.trim()).filter(Boolean),
        routingKeywords: draft.keywords.split(',').map(value => value.trim()).filter(Boolean),
        routingPriority: existing?.routingPriority ?? 100,
      });
      setChannelSaveMessage('Vínculo do canal atualizado.');
    } catch (error) {
      console.error('Failed to save shared WhatsApp channel:', error);
      setChannelSaveMessage('Não foi possível atualizar o vínculo do canal.');
    } finally {
      setChannelSavingId(null);
    }
  };
  const handleSaveCustomerAgent = async (agent: CustomerAgentConfig) => {
    setAgentSavingId(agent.agentId);
    setAgentSaveMessage('');
    try {
      const intentKeywords = (agentKeywordDrafts[agent.agentId] || '').split(',').map(value => value.trim()).filter(Boolean);
      await api.updateWhatsAppCustomerAgent(projectId, agent.agentId, { enabled: agent.enabled, channelRole: agent.channelRole, intentKeywords, priority: agent.priority });
      setCustomerAgents(await api.getWhatsAppCustomerAgents(projectId));
      setAgentSaveMessage('Configuração dos agentes atualizada.');
    } catch (error) {
      console.error('Failed to update customer agent:', error);
      setAgentSaveMessage('Não foi possível salvar a configuração do agente.');
    } finally {
      setAgentSavingId(null);
    }
  };
  const handleAddMenuOption = () => {
    const nextKey = (config.menuOptions.length + 1).toString();
    setConfig({
      ...config,
      menuOptions: [
        ...config.menuOptions,
        {
          id: `opt-${Date.now()}`,
          key: nextKey,
          title: `Nova Opção ${nextKey}`,
          response: 'Esta é a resposta automática para esta opção selecionada.'
        }
      ]
    });
  };

  const handleRemoveMenuOption = (id: string) => {
    setConfig({
      ...config,
      menuOptions: config.menuOptions.filter(o => o.id !== id)
    });
  };

  return (
    <div className="h-full flex flex-col bg-[#0B1120] overflow-y-auto p-6 space-y-6">
      {/* Top Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[#1E293B]">
        <div>
          <div className="flex items-center space-x-2 text-indigo-400 text-xs font-semibold uppercase tracking-wider mb-1">
            <Bot className="w-3.5 h-3.5" />
            <span>Fluxos Conversacionais & Atendente Virtual</span>
          </div>
          <h1 className="text-xl font-bold text-white tracking-tight">Chatbot & Agente de IA com Gemini</h1>
          <p className="text-xs text-gray-400 mt-0.5">
            Configure menus numéricos, respostas por palavra-chave, regras de ausência e ative o Agente com IA para responder dúvidas frequentes.
          </p>
        </div>

        <button
          onClick={handleSave}
          disabled={isSaving}
          className="flex items-center space-x-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow transition disabled:opacity-50"
        >
          {saveSuccess ? <Check className="w-4 h-4" /> : <Save className="w-4 h-4" />}
          <span>{isSaving ? 'Salvando...' : saveSuccess ? 'Salvo com Sucesso!' : 'Salvar Alterações'}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left Column: General & IA Settings */}
        <div className="space-y-6">
          {/* Main Switches Card */}
          <div className="bg-[#111827] border border-[#1E293B] rounded-2xl p-5 space-y-4">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Bot className="w-4 h-4 text-emerald-400" />
              <span>Status do Chatbot Geral</span>
            </h2>

            <div className="flex items-center justify-between p-3 rounded-xl bg-[#0F172A] border border-[#1E293B]">
              <div>
                <p className="text-xs font-semibold text-white">Ativar Chatbot Automático</p>
                <p className="text-[11px] text-gray-400">Responde automaticamente mensagens de novos contatos</p>
              </div>
              <button
                onClick={() => setConfig({ ...config, enabled: !config.enabled })}
                className="text-emerald-400"
              >
                {config.enabled ? <ToggleRight className="w-7 h-7" /> : <ToggleLeft className="w-7 h-7 text-gray-600" />}
              </button>
            </div>

            {/* AI Agent Switch */}
            <div className="p-4 rounded-xl bg-gradient-to-r from-indigo-950/40 to-[#111827] border border-indigo-500/30 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-2">
                  <Sparkles className="w-4 h-4 text-indigo-400" />
                  <div>
                    <p className="text-xs font-bold text-white">Agente de IA (Gemini 2.5 Flash)</p>
                    <p className="text-[11px] text-gray-400">Responde com inteligência quando o usuário digita livremente</p>
                  </div>
                </div>

                <button
                  onClick={() => setConfig({ ...config, aiEnabled: !config.aiEnabled })}
                  className="text-indigo-400"
                >
                  {config.aiEnabled ? <ToggleRight className="w-7 h-7" /> : <ToggleLeft className="w-7 h-7 text-gray-600" />}
                </button>
              </div>

              {config.aiEnabled && (
                <div className="space-y-2 pt-2 border-t border-indigo-500/20 text-xs">
                  <label className="block text-gray-300 font-medium">Instrução de Personalidade (Prompt do Sistema):</label>
                  <textarea
                    rows={4}
                    value={config.aiPrompt}
                    onChange={e => setConfig({ ...config, aiPrompt: e.target.value })}
                    className="w-full bg-[#0F172A] border border-[#334155] rounded-xl p-3 text-xs text-white resize-none focus:outline-none focus:ring-1 focus:ring-indigo-500 leading-relaxed"
                  />
                  <p className="text-[10px] text-indigo-300">
                    O modelo utilizará a chave de API configurada no ambiente e pausará assim que um atendente assumir a conversa.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Welcome & Out-of-Office Messages */}
          <div className="bg-[#111827] border border-[#1E293B] rounded-2xl p-5 space-y-4 text-xs">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-indigo-400" />
              <span>Mensagens Padrão</span>
            </h2>

            <div>
              <label className="block text-gray-400 mb-1">Mensagem de Boas-Vindas</label>
              <textarea
                rows={3}
                value={config.welcomeMessage}
                onChange={e => setConfig({ ...config, welcomeMessage: e.target.value })}
                className="w-full bg-[#0F172A] border border-[#334155] rounded-xl p-3 text-white resize-none"
              />
            </div>

            <div>
              <label className="block text-gray-400 mb-1">Mensagem de Fora do Horário Comercial</label>
              <textarea
                rows={3}
                value={config.outOfOfficeMessage}
                onChange={e => setConfig({ ...config, outOfOfficeMessage: e.target.value })}
                className="w-full bg-[#0F172A] border border-[#334155] rounded-xl p-3 text-white resize-none"
              />
            </div>

            {/* Business Hours */}
            <div className="pt-2 border-t border-[#1E293B] space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-white flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-amber-400" />
                  <span>Horário Comercial</span>
                </span>
                <span className="text-[11px] text-gray-400">Segunda a Sexta</span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] text-gray-400 mb-1">Início do Expediente</label>
                  <input
                    type="time"
                    value={config.businessHours.start}
                    onChange={e => setConfig({
                      ...config,
                      businessHours: { ...config.businessHours, start: e.target.value }
                    })}
                    className="w-full bg-[#0F172A] border border-[#334155] rounded-lg px-3 py-1.5 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-gray-400 mb-1">Término do Expediente</label>
                  <input
                    type="time"
                    value={config.businessHours.end}
                    onChange={e => setConfig({
                      ...config,
                      businessHours: { ...config.businessHours, end: e.target.value }
                    })}
                    className="w-full bg-[#0F172A] border border-[#334155] rounded-lg px-3 py-1.5 text-white"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Menu Options Builder */}
        <div className="bg-[#111827] border border-[#1E293B] rounded-2xl p-5 space-y-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <div>
                <h2 className="text-sm font-bold text-white">Menu Numérico Interativo</h2>
                <p className="text-xs text-gray-400">Opções acionadas pelo cliente ao digitar o número (1, 2, 3...)</p>
              </div>
              <button
                onClick={handleAddMenuOption}
                className="flex items-center space-x-1 px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-white text-xs font-semibold border border-[#334155] transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Adicionar Opção</span>
              </button>
            </div>

            <div className="space-y-3 max-h-[560px] overflow-y-auto pr-1">
              {config.menuOptions.map((opt, idx) => (
                <div key={opt.id} className="p-4 rounded-xl bg-[#0F172A] border border-[#1E293B] space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <span className="w-6 h-6 rounded-lg bg-indigo-600 text-white font-bold text-xs flex items-center justify-center">
                        {opt.key}
                      </span>
                      <input
                        type="text"
                        value={opt.title}
                        onChange={e => {
                          const newOpts = [...config.menuOptions];
                          newOpts[idx].title = e.target.value;
                          setConfig({ ...config, menuOptions: newOpts });
                        }}
                        className="bg-transparent font-semibold text-white focus:outline-none border-b border-transparent focus:border-indigo-500 px-1"
                      />
                    </div>

                    <button
                      onClick={() => handleRemoveMenuOption(opt.id)}
                      className="text-gray-500 hover:text-rose-400 p-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div>
                    <label className="block text-[10px] text-gray-400 mb-1">Resposta Automática do Robô:</label>
                    <textarea
                      rows={2}
                      value={opt.response}
                      onChange={e => {
                        const newOpts = [...config.menuOptions];
                        newOpts[idx].response = e.target.value;
                        setConfig({ ...config, menuOptions: newOpts });
                      }}
                      className="w-full bg-[#111827] border border-[#334155] rounded-lg p-2 text-white resize-none"
                    />
                  </div>

                  {opt.action && (
                    <div className="flex items-center space-x-1.5 text-[10px] text-emerald-400">
                      <UserCheck className="w-3 h-3" />
                      <span>Transfere automaticamente para atendente humano</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <section className="bg-[#111827] border border-[#1E293B] rounded-2xl p-5 space-y-4">
        <div>
          <h2 className="text-sm font-bold text-white">Conexões WhatsApp compartilhadas</h2>
          <p className="text-xs text-gray-400 mt-1">Habilite a mesma conexão para este projeto sem transferir a propriedade do número. Os aliases e palavras-chave ajudam a identificar a intenção antes de abrir o CRM.</p>
        </div>
        {channelInstances.length === 0 ? (
          <p className="text-xs text-gray-500">Nenhuma conexão disponível para configuração. É necessário ter permissão de administração das instâncias.</p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {channelInstances.map(instance => {
              const draft = channelDrafts[instance.id] || { enabled: false, aliases: '', keywords: '' };
              return (
                <div key={instance.id} className="rounded-xl bg-[#0F172A] border border-[#334155] p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold text-white">{instance.name}</p>
                      <p className="text-[10px] text-gray-400">{instance.phone || 'Número não identificado'} · {instance.status}</p>
                    </div>
                    <label className="flex items-center gap-2 text-[11px] text-gray-300">
                      <input type="checkbox" checked={draft.enabled} onChange={event => setChannelDrafts(current => ({ ...current, [instance.id]: { ...draft, enabled: event.target.checked } }))} />
                      Habilitar neste projeto
                    </label>
                  </div>
                  <div className="grid grid-cols-1 gap-2">
                    <label className="text-[10px] text-gray-400">Aliases do projeto (vírgulas)</label>
                    <input value={draft.aliases} onChange={event => setChannelDrafts(current => ({ ...current, [instance.id]: { ...draft, aliases: event.target.value } }))} className="w-full bg-[#111827] border border-[#334155] rounded-lg p-2 text-[11px] text-white" placeholder="Ex.: beleza, estética, salão" />
                    <label className="text-[10px] text-gray-400">Palavras-chave de intenção (vírgulas)</label>
                    <input value={draft.keywords} onChange={event => setChannelDrafts(current => ({ ...current, [instance.id]: { ...draft, keywords: event.target.value } }))} className="w-full bg-[#111827] border border-[#334155] rounded-lg p-2 text-[11px] text-white" placeholder="Ex.: consulta, procedimento, agendamento" />
                  </div>
                  <button onClick={() => handleSaveChannelBinding(instance.id)} disabled={channelSavingId === instance.id} className="w-full px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-[11px] font-semibold">
                    {channelSavingId === instance.id ? 'Salvando...' : 'Salvar vínculo do canal'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
        {channelSaveMessage && <p className="text-[11px] text-emerald-300">{channelSaveMessage}</p>}
      </section>
      <section className="bg-[#111827] border border-[#1E293B] rounded-2xl p-5 space-y-4">
        <div>
          <h2 className="text-sm font-bold text-white">Agentes de atendimento deste projeto</h2>
          <p className="text-xs text-gray-400 mt-1">Recepção identifica a intenção; Vendas e Suporte assumem conforme as palavras-chave. Cada agente usa somente o contexto e os dados deste projeto.</p>
        </div>
        {customerAgents.length === 0 ? (
          <p className="text-xs text-gray-500">Nenhum agente de atendimento foi provisionado para este projeto. Verifique a migração da etapa 3.</p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            {customerAgents.map(agent => (
              <div key={agent.agentId} className="rounded-xl bg-[#0F172A] border border-[#334155] p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold text-white">{agent.name}</p>
                    <p className="text-[11px] text-gray-400">{agent.title}</p>
                    <p className="text-[10px] text-indigo-300 mt-1">{agent.channelRole === 'frontdesk' ? 'Recepção e triagem' : agent.channelRole === 'sales' ? 'Comercial e vendas' : agent.channelRole === 'support' ? 'Suporte e sucesso do cliente' : 'Especialista'}</p>
                  </div>
                  <button onClick={() => setCustomerAgents(current => current.map(item => item.agentId === agent.agentId ? { ...item, enabled: !item.enabled } : item))} className={agent.enabled ? 'text-emerald-400' : 'text-gray-600'} aria-label={agent.enabled ? 'Desativar agente' : 'Ativar agente'}>
                    {agent.enabled ? <ToggleRight className="w-7 h-7" /> : <ToggleLeft className="w-7 h-7" />}
                  </button>
                </div>
                <div>
                  <label className="block text-[10px] text-gray-400 mb-1">Palavras-chave de encaminhamento (separadas por vírgula)</label>
                  <textarea rows={3} value={agentKeywordDrafts[agent.agentId] ?? agent.intentKeywords.join(', ')} onChange={event => setAgentKeywordDrafts(current => ({ ...current, [agent.agentId]: event.target.value }))} className="w-full bg-[#111827] border border-[#334155] rounded-lg p-2 text-[11px] text-white resize-y" placeholder="Ex.: preço, orçamento, contratar" />
                </div>
                <button onClick={() => handleSaveCustomerAgent(agent)} disabled={agentSavingId === agent.agentId} className="w-full px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-[11px] font-semibold">
                  {agentSavingId === agent.agentId ? 'Salvando...' : 'Salvar agente'}
                </button>
              </div>
            ))}
          </div>
        )}
        {agentSaveMessage && <p className="text-[11px] text-emerald-300">{agentSaveMessage}</p>}
      </section>
    </div>
  );
};
