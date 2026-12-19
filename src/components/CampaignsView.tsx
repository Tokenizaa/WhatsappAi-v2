import React, { useState, useEffect } from 'react';
import {
  Send,
  Plus,
  Play,
  Tag,
  Clock,
  X,
  Phone,
  AlertTriangle,
  PauseCircle
} from 'lucide-react';
import { Campaign, WhatsAppInstance, Pipeline } from '../types';
import { api } from '../services/api';

interface CampaignsViewProps {
  campaigns: Campaign[];
  projectId?: string;
  instances: WhatsAppInstance[];
  pipeline: Pipeline;
  onRefresh: () => void;
}

export const CampaignsView: React.FC<CampaignsViewProps> = ({
  campaigns,
  projectId = 'whatsbot',
  instances,
  pipeline,
  onRefresh
}) => {
  const connectedInstances = instances.filter(i => i.status === 'connected');

  const [newModalOpen, setNewModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [instanceId, setInstanceId] = useState(connectedInstances[0]?.id || '');
  const [selectedTag, setSelectedTag] = useState('');
  const [isStartingId, setIsStartingId] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [campaignError, setCampaignError] = useState<string | null>(null);

  useEffect(() => {
    if (connectedInstances.length === 0) {
      if (instanceId) setInstanceId('');
      return;
    }
    if (!connectedInstances.some(i => i.id === instanceId)) {
      setInstanceId(connectedInstances[0].id);
    }
  }, [instances, instanceId, connectedInstances.length]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !message.trim() || !instanceId) {
      setCampaignError('Preencha nome, mensagem e selecione uma instância conectada.');
      return;
    }

    setIsCreating(true);
    setCampaignError(null);
    try {
      const targetTags = selectedTag.trim() ? [selectedTag.trim()] : [];
      const contacts = await api.getContacts();
      const audienceCount = contacts.filter(
        c => c.optInStatus === 'OPT_IN' &&
          Boolean(c.optInDate) &&
          Boolean(c.optInSource?.trim()) &&
          (c.optInSource || '').trim().toLowerCase() !== 'whatsapp inbound' &&
          (targetTags.length === 0 || targetTags.some(t => c.tags.includes(t)))
      ).length;

      await api.createCampaign({
        projectId,
        name: name.trim(),
        message: message.trim(),
        instanceId,
        targetTags,
        audienceCount
      });

      setNewModalOpen(false);
      setName('');
      setMessage('');
      setSelectedTag('');
      onRefresh();
    } catch (err: any) {
      setCampaignError(err?.message || 'Falha ao criar campanha.');
    } finally {
      setIsCreating(false);
    }
  };

  const handleStartCampaign = async (id: string) => {
    setIsStartingId(id);
    setCampaignError(null);
    try {
      await api.startCampaign(id);
      onRefresh();
    } catch (err: any) {
      setCampaignError(err?.message || 'Falha ao iniciar disparo da campanha.');
    } finally {
      setIsStartingId(null);
    }
  };

  const handleCancelCampaign = async (id: string) => {
    setIsStartingId(id);
    setCampaignError(null);
    try {
      await api.cancelCampaign(id);
      onRefresh();
    } catch (err: any) {
      setCampaignError(err?.message || 'Falha ao cancelar campanha.');
    } finally {
      setIsStartingId(null);
    }
  };

  return (
    <div className="h-full flex flex-col bg-[#0B1120] overflow-y-auto p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[#1E293B]">
        <div>
          <div className="flex items-center space-x-2 text-indigo-400 text-xs font-semibold uppercase tracking-wider mb-1">
            <Send className="w-3.5 h-3.5" />
            <span>Campanhas Baileys</span>
          </div>
          <h1 className="text-xl font-bold text-white tracking-tight">Campanhas de Disparo</h1>
          <p className="text-xs text-gray-400 mt-0.5">
            Disparos de mensagens em massa para contatos com opt-in, enviados pelas instâncias Baileys conectadas.
          </p>
        </div>

        {connectedInstances.length > 0 ? (
          <button
            onClick={() => setNewModalOpen(true)}
            className="flex items-center space-x-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nova Campanha</span>
          </button>
        ) : (
          <button
            disabled
            className="flex items-center space-x-1.5 px-4 py-2 rounded-lg bg-[#1E293B] text-gray-500 text-xs font-semibold"
          >
            <Phone className="w-3.5 h-3.5" />
            <span>Sem instâncias conectadas</span>
          </button>
        )}
      </div>

      {campaignError && (
        <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-rose-950/50 border border-rose-800/50 text-rose-200 text-xs">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{campaignError}</span>
          </div>
          <button type="button" onClick={() => setCampaignError(null)} aria-label="Fechar erro" className="text-rose-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {connectedInstances.length === 0 && (
        <div className="bg-[#111827] border border-[#1E293B] rounded-2xl p-6 text-center">
          <div className="w-10 h-10 rounded-full bg-rose-500/20 text-rose-400 flex items-center justify-center mx-auto mb-3">
            <Phone className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-bold text-white mb-1">Nenhuma instância Baileys conectada</h3>
          <p className="text-xs text-gray-400 mb-4">
            Crie e conecte uma instância na aba <strong>Conexões WhatsApp</strong> antes de disparar campanhas.
          </p>
        </div>
      )}

      {/* Campaigns Grid */}
      <div className="space-y-4">
        {campaigns.map(camp => {
          const inst = instances.find(i => i.id === camp.instanceId);
          const isRunning = camp.status === 'running';
          const isCompleted = camp.status === 'completed';
          const isCancelled = camp.status === 'cancelled';
          const deliveryRate = camp.sentCount > 0 ? Math.round((camp.deliveredCount / camp.sentCount) * 100) : 0;
          const readRate = camp.deliveredCount > 0 ? Math.round((camp.readCount / camp.deliveredCount) * 100) : 0;

          return (
            <div
              key={camp.id}
              className="bg-[#111827] border border-[#1E293B] hover:border-[#334155] rounded-2xl p-5 shadow-sm space-y-4 transition"
            >
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center space-x-2.5">
                    <h3 className="text-sm font-bold text-white">{camp.name}</h3>
                    <span className={`text-[10px] uppercase font-bold px-2 py-0.5 rounded-full border ${
                      isCompleted
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                        : isRunning
                        ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30 animate-pulse'
                        : 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                    }`}>
                      {isCompleted ? 'Concluída' : isCancelled ? 'Cancelada' : isRunning ? 'Em Disparo...' : 'Agendada'}
                    </span>
                  </div>

                  <p className="text-xs text-gray-400">
                    Instância: <strong className="text-indigo-400 font-mono">{inst?.name || camp.instanceId}</strong>
                  </p>
                  <p className="text-xs text-gray-400 truncate max-w-xs">
                    "{camp.message}"
                  </p>
                </div>

                {isRunning ? (
                  <button
                    onClick={() => handleCancelCampaign(camp.id)}
                    disabled={isStartingId === camp.id}
                    className="flex items-center space-x-1.5 px-3.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-600 text-white text-xs font-semibold shadow transition disabled:opacity-50"
                  >
                    <PauseCircle className="w-3.5 h-3.5" />
                    <span>{isStartingId === camp.id ? 'Cancelando...' : 'Cancelar fila'}</span>
                  </button>
                ) : !isCompleted && !isCancelled && connectedInstances.length > 0 ? (
                  <button
                    onClick={() => handleStartCampaign(camp.id)}
                    disabled={isStartingId === camp.id}
                    className="flex items-center space-x-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow transition disabled:opacity-50"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{isStartingId === camp.id ? 'Iniciando...' : 'Iniciar Disparos'}</span>
                  </button>
                ) : null}
              </div>

              {/* Progress and KPIs */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 bg-[#0F172A] p-3.5 rounded-xl border border-[#1E293B] text-xs">
                <div>
                  <span className="text-gray-400 block text-[10px]">Público Alvo</span>
                  <span className="text-white font-bold text-sm">{camp.audienceCount} contatos</span>
                </div>
                <div>
                  <span className="text-gray-400 block text-[10px]">Enviadas</span>
                  <span className="text-indigo-400 font-bold text-sm">{camp.sentCount} ({camp.audienceCount > 0 ? Math.round((camp.sentCount / camp.audienceCount) * 100) : 0}%)</span>
                </div>
                <div>
                  <span className="text-gray-400 block text-[10px]">Entregues</span>
                  <span className="text-teal-400 font-bold text-sm">{camp.deliveredCount} ({deliveryRate}%)</span>
                </div>
                <div>
                  <span className="text-gray-400 block text-[10px]">Lidas</span>
                  <span className="text-emerald-400 font-bold text-sm">{camp.readCount} ({readRate}%)</span>
                </div>
              </div>
              {camp.failedCount > 0 && (
                <div className="text-[11px] text-rose-400">
                  {camp.failedCount} envio(s) com falha registrados para esta campanha.
                </div>
              )}

              {/* Segment criteria */}
              <div className="flex flex-wrap items-center justify-between text-[11px] text-gray-400 pt-1">
                <div className="flex items-center space-x-2">
                  <Tag className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Segmentação: <strong>{camp.targetTags.length > 0 ? camp.targetTags.join(', ') : 'Todos os contatos Opt-in'}</strong></span>
                </div>
                <div className="flex items-center space-x-1.5">
                  <Clock className="w-3.5 h-3.5" />
                  <span>Criada em: {new Date(camp.createdAt).toLocaleDateString('pt-BR')}</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* New Campaign Modal */}
      {newModalOpen && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <form onSubmit={handleCreate} className="bg-[#111827] border border-[#1E293B] rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between pb-3 border-b border-[#1E293B]">
              <div className="flex items-center space-x-2 text-emerald-400">
                <Send className="w-5 h-5" />
                <h3 className="text-sm font-bold text-white">Criar Nova Campanha de Disparo</h3>
              </div>
              <button type="button" onClick={() => setNewModalOpen(false)} className="text-gray-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-gray-400 mb-1">Nome da Campanha *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="Ex: Reativação Clientes Q4"
                  className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-gray-400 mb-1">Mensagem *</label>
                  <textarea
                    required
                    value={message}
                    onChange={e => setMessage(e.target.value)}
                    rows={3}
                    placeholder="Ex: Olá {{nome}}, temos uma oferta especial para você!"
                    className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                  />
                </div>

                <div>
                  <label className="block text-gray-400 mb-1">Instância Disparadora *</label>
                  <select
                    value={instanceId}
                    onChange={e => setInstanceId(e.target.value)}
                    className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                  >
                    {connectedInstances.map(inst => (
                      <option key={inst.id} value={inst.id}>
                        {inst.name} ({inst.phone ? `+${inst.phone}` : 'sem número'})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-gray-400 mb-1">Filtrar por Tag de Contato</label>
                <input
                  type="text"
                  value={selectedTag}
                  onChange={e => setSelectedTag(e.target.value)}
                  placeholder="Ex: Enterprise, Quente (deixe vazio para todos)"
                  className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                />
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#0F172A] border border-[#1E293B] text-[11px] text-gray-400">
              <span className="text-emerald-400 font-semibold block mb-0.5">Conformidade com Opt-in:</span>
              Apenas contatos com consentimento explícito registrado (Opt-in) receberão os disparos da campanha. O disparo é feito pela instância Baileys selecionada.
            </div>

            <div className="flex items-center justify-end space-x-2 pt-2 border-t border-[#1E293B]">
              <button
                type="button"
                onClick={() => setNewModalOpen(false)}
                className="px-3 py-1.5 rounded-lg bg-[#1E293B] text-gray-300 hover:text-white"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isCreating}
                className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold shadow"
              >
                {isCreating ? 'Agendando...' : 'Agendar Campanha'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
