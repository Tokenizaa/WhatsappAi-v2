import React, { useState } from 'react';
import { 
  Zap, 
  Plus, 
  Play, 
  Trash2, 
  CheckCircle2, 
  ArrowRight, 
  Clock, 
  MessageSquare, 
  Tag, 
  Webhook, 
  Sparkles, 
  Filter, 
  UserCheck, 
  X,
  ToggleLeft,
  ToggleRight
} from 'lucide-react';
import { AutomationRule, AutomationTrigger, AutomationAction, Pipeline } from '../types';
import { api } from '../services/api';
import { ConfirmModal } from './ConfirmModal';

interface AutomationsViewProps {
  automations: AutomationRule[];
  pipeline: Pipeline;
  onRefresh: () => void;
}

export const AutomationsView: React.FC<AutomationsViewProps> = ({
  automations,
  pipeline,
  onRefresh
}) => {
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [trigger, setTrigger] = useState<AutomationTrigger>('keyword_matched');
  const [keyword, setKeyword] = useState('');
  const [actionType, setActionType] = useState<AutomationAction>('send_message');
  const [actionMessage, setActionMessage] = useState('');
  const [targetStageId, setTargetStageId] = useState('stage-novo');
  const [tagToAdd, setTagToAdd] = useState('');

  const handleToggleActive = async (rule: AutomationRule) => {
    await api.updateAutomation(rule.id, { isActive: !rule.isActive });
    onRefresh();
  };

  const handleDelete = async (id: string) => {
    await api.deleteAutomation(id);
    setConfirmDeleteId(null);
    onRefresh();
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title) return;

    let actionConfig: any = {};
    if (actionType === 'send_message') {
      actionConfig = { message: actionMessage || 'Mensagem automática disparada pelo fluxo.' };
    } else if (actionType === 'move_lead' || actionType === 'create_lead') {
      actionConfig = { stageId: targetStageId, pipelineId: 'pipeline-default', initialValue: 3000 };
    } else if (actionType === 'add_tag') {
      actionConfig = { tag: tagToAdd || 'Lead Qualificado' };
    } else if (actionType === 'trigger_webhook') {
      actionConfig = { event: 'custom.automation' };
    }

    await api.createAutomation({
      title,
      description,
      trigger,
      triggerConfig: { keyword: trigger === 'keyword_matched' ? keyword : undefined },
      actions: [{ type: actionType, config: actionConfig }],
      isActive: true
    });

    setNewModalOpen(false);
    setTitle('');
    setDescription('');
    setKeyword('');
    setActionMessage('');
    onRefresh();
  };

  const triggerLabels: Record<AutomationTrigger, string> = {
    message_received: 'Nova Mensagem Recebida',
    keyword_matched: 'Palavra-chave Identificada',
    contact_created: 'Novo Contato Cadastrado',
    lead_created: 'Novo Lead Criado no CRM',
    lead_stage_changed: 'Lead Movido de Etapa no Funil',
    no_response_timeout: 'Tempo Sem Resposta (Inatividade)',
    webhook_received: 'Webhook Externo Recebido'
  };

  const actionLabels: Record<AutomationAction, string> = {
    send_message: 'Enviar Mensagem WhatsApp',
    send_interactive: 'Enviar Mensagem Interativa',
    add_tag: 'Adicionar Etiqueta (Tag)',
    create_lead: 'Criar Oportunidade no Funil',
    move_lead: 'Mover Lead de Etapa no CRM',
    assign_agent: 'Atribuir Atendente Responsável',
    trigger_webhook: 'Disparar Webhook para Sistema Externo'
  };

  return (
    <div className="h-full flex flex-col bg-[#0B1120] overflow-y-auto p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[#1E293B]">
        <div>
          <div className="flex items-center space-x-2 text-amber-400 text-xs font-semibold uppercase tracking-wider mb-1">
            <Zap className="w-3.5 h-3.5" />
            <span>Motor de Regras & Workflows</span>
          </div>
          <h1 className="text-xl font-bold text-white tracking-tight">Automações de Atendimento & CRM</h1>
          <p className="text-xs text-gray-400 mt-0.5">
            Crie fluxos inteligentes no formato Gatilho → Condição → Ação para qualificar leads, enviar mensagens e sincronizar sistemas.
          </p>
        </div>

        <button
          onClick={() => setNewModalOpen(true)}
          className="flex items-center space-x-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow transition"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Criar Nova Automação</span>
        </button>
      </div>

      {/* Rules Grid */}
      <div className="space-y-4">
        {automations.map(rule => (
          <div
            key={rule.id}
            className={`bg-[#111827] border rounded-2xl p-5 shadow-sm transition ${
              rule.isActive ? 'border-[#1E293B] hover:border-[#334155]' : 'border-gray-800 opacity-60'
            }`}
          >
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center space-x-2.5">
                  <h3 className="text-sm font-bold text-white">{rule.title}</h3>
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                    rule.isActive
                      ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                      : 'bg-gray-800 text-gray-400 border-gray-700'
                  }`}>
                    {rule.isActive ? 'Ativo' : 'Pausado'}
                  </span>
                </div>
                <p className="text-xs text-gray-400">{rule.description || 'Fluxo sem descrição adicional.'}</p>
              </div>

              {/* Actions & Stats */}
              <div className="flex items-center space-x-4">
                <div className="text-right text-xs">
                  <span className="text-gray-400 block text-[11px]">Execuções:</span>
                  <strong className="text-white font-semibold">{rule.executionCount} vezes</strong>
                </div>

                <button
                  onClick={() => handleToggleActive(rule)}
                  className={`p-1.5 rounded-lg transition ${
                    rule.isActive ? 'text-emerald-400 hover:text-emerald-300' : 'text-gray-500 hover:text-gray-400'
                  }`}
                  title={rule.isActive ? 'Desativar automação' : 'Ativar automação'}
                >
                  {rule.isActive ? <ToggleRight className="w-6 h-6" /> : <ToggleLeft className="w-6 h-6" />}
                </button>

                <button
                  onClick={() => setConfirmDeleteId(rule.id)}
                  className="p-1.5 rounded-lg text-gray-400 hover:text-rose-400 hover:bg-[#1E293B] transition"
                  title="Excluir regra"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Visual Flow diagram: Trigger -> Action */}
            <div className="mt-4 pt-4 border-t border-[#1E293B] flex flex-wrap items-center gap-3 text-xs">
              {/* Trigger Block */}
              <div className="flex items-center space-x-2 bg-[#0F172A] border border-[#1E293B] px-3 py-2 rounded-xl">
                <div className="w-6 h-6 rounded-lg bg-amber-500/20 text-amber-400 flex items-center justify-center font-bold text-[10px]">
                  IF
                </div>
                <div>
                  <span className="text-[10px] text-gray-400 block uppercase font-bold">Gatilho</span>
                  <span className="font-semibold text-white">{triggerLabels[rule.trigger] || rule.trigger}</span>
                  {rule.triggerConfig?.keyword && (
                    <span className="ml-1 text-amber-400 font-mono">"{rule.triggerConfig.keyword}"</span>
                  )}
                </div>
              </div>

              <ArrowRight className="w-4 h-4 text-gray-500" />

              {/* Actions */}
              {rule.actions.map((act, aIdx) => (
                <div key={aIdx} className="flex items-center space-x-2 bg-[#0F172A] border border-[#1E293B] px-3 py-2 rounded-xl">
                  <div className="w-6 h-6 rounded-lg bg-indigo-500/20 text-indigo-400 flex items-center justify-center font-bold text-[10px]">
                    THEN
                  </div>
                  <div>
                    <span className="text-[10px] text-gray-400 block uppercase font-bold">Ação</span>
                    <span className="font-semibold text-white">{actionLabels[act.type] || act.type}</span>
                    {act.config?.message && (
                      <span className="block text-[11px] text-gray-400 max-w-xs truncate">"{act.config.message}"</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* New Automation Modal */}
      {newModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <form onSubmit={handleCreateRule} className="bg-[#111827] border border-[#1E293B] rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#1E293B]">
              <div className="flex items-center space-x-2 text-emerald-400">
                <Zap className="w-5 h-5" />
                <h3 className="text-sm font-bold text-white">Criar Regra de Automação</h3>
              </div>
              <button type="button" onClick={() => setNewModalOpen(false)} className="text-gray-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-gray-400 mb-1">Nome da Automação *</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                  placeholder="Ex: Resposta Automática para Palavra-chave #ORÇAMENTO"
                  className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                />
              </div>

              <div>
                <label className="block text-gray-400 mb-1">Gatilho (Quando isso acontecer...) *</label>
                <select
                  value={trigger}
                  onChange={e => setTrigger(e.target.value as any)}
                  className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                >
                  <option value="keyword_matched">Palavra-chave Identificada na Mensagem</option>
                  <option value="contact_created">Novo Contato Cadastrado</option>
                  <option value="message_received">Qualquer Mensagem Recebida</option>
                  
                </select>
              </div>

              {trigger === 'keyword_matched' && (
                <div>
                  <label className="block text-gray-400 mb-1">Palavra-chave a monitorar</label>
                  <input
                    type="text"
                    value={keyword}
                    onChange={e => setKeyword(e.target.value)}
                    placeholder="Ex: #orcamento ou preco ou contrato"
                    className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                  />
                </div>
              )}

              <div className="pt-2 border-t border-[#1E293B]">
                <label className="block text-gray-400 mb-1">Ação a Executar *</label>
                <select
                  value={actionType}
                  onChange={e => setActionType(e.target.value as any)}
                  className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                >
                  <option value="send_message">Enviar Mensagem WhatsApp</option>
                  <option value="create_lead">Criar Oportunidade no Funil CRM</option>
                  <option value="move_lead">Mover Lead de Etapa no CRM</option>
                  <option value="add_tag">Adicionar Tag ao Contato</option>
                  <option value="trigger_webhook">Disparar Webhook para URL Externa</option>
                </select>
              </div>

              {actionType === 'send_message' && (
                <div>
                  <label className="block text-gray-400 mb-1">Texto da Mensagem</label>
                  <textarea
                    rows={3}
                    value={actionMessage}
                    onChange={e => setActionMessage(e.target.value)}
                    placeholder="Olá! Recebemos sua mensagem sobre orçamentos..."
                    className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white resize-none"
                  />
                </div>
              )}

              {actionType === 'create_lead' && (
                <div>
                  <label className="block text-gray-400 mb-1">Etapa de Entrada no CRM</label>
                  <select
                    value={targetStageId}
                    onChange={e => setTargetStageId(e.target.value)}
                    className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                  >
                    {pipeline.stages.map(s => (
                      <option key={s.id} value={s.id}>{s.title}</option>
                    ))}
                  </select>
                </div>
              )}

              {actionType === 'add_tag' && (
                <div>
                  <label className="block text-gray-400 mb-1">Nome da Tag</label>
                  <input
                    type="text"
                    value={tagToAdd}
                    onChange={e => setTagToAdd(e.target.value)}
                    placeholder="Ex: Interessado em ERP"
                    className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                  />
                </div>
              )}
            </div>

            <div className="flex items-center justify-end space-x-2 pt-2 border-t border-[#1E293B]">
              <button
                type="button"
                onClick={() => setNewModalOpen(false)}
                className="px-3 py-1.5 rounded-lg bg-[#1E293B] text-gray-300 hover:text-white text-xs"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs shadow"
              >
                Ativar Automação
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmModal
        open={Boolean(confirmDeleteId)}
        title="Excluir Regra de Automação"
        message="Tem certeza que deseja excluir esta regra de automação?"
        confirmLabel="Excluir"
        onConfirm={() => {
          if (confirmDeleteId) void handleDelete(confirmDeleteId);
        }}
        onCancel={() => setConfirmDeleteId(null)}
      />
    </div>
  );
};
