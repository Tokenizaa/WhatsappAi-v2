import React, { useState, useEffect } from 'react';
import { 
  Webhook, 
  Plus, 
  Trash2, 
  Play, 
  CheckCircle2, 
  AlertCircle, 
  Clock, 
  Key, 
  Copy, 
  Check, 
  X,
  ExternalLink,
  Code
} from 'lucide-react';
import { WebhookEndpoint, WebhookLog } from '../types';
import { api } from '../services/api';
import { ConfirmModal } from './ConfirmModal';

interface WebhooksViewProps {
  webhooks: WebhookEndpoint[];
  projectId?: string;
  onRefresh: () => void;
}

export const WebhooksView: React.FC<WebhooksViewProps> = ({ webhooks, projectId = 'whatsbot', onRefresh }) => {
  const [logs, setLogs] = useState<WebhookLog[]>([]);
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [selectedEvents, setSelectedEvents] = useState<string[]>([
    'message.received',
    'lead.created',
    'lead.moved'
  ]);
  const [selectedLog, setSelectedLog] = useState<WebhookLog | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);

  const availableEvents = [
    { id: 'message.received', label: 'Mensagem Recebida' },
    { id: 'message.sent', label: 'Mensagem Enviada' },
    { id: 'contact.created', label: 'Contato Cadastrado' },
    { id: 'conversation.created', label: 'Conversa Aberta' },
    { id: 'conversation.closed', label: 'Conversa Encerrada' },
    { id: 'lead.created', label: 'Novo Lead Criado' },
    { id: 'lead.moved', label: 'Lead Movido de Etapa' },
    { id: 'instance.connected', label: 'Instância Conectada' },
    { id: 'instance.disconnected', label: 'Instância Desconectada' }
  ];

  useEffect(() => {
    api.getWebhookLogs(projectId).then(data => setLogs(data));
  }, [projectId]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url) return;

    await api.createWebhook({
      projectId,
      url,
      description,
      events: selectedEvents.length ? selectedEvents : ['*'],
      secret: `whsec_${Math.random().toString(36).substring(2, 12)}`,
      isActive: true
    });

    setNewModalOpen(false);
    setUrl('');
    setDescription('');
    onRefresh();
  };

  const handleDelete = async (id: string) => {
    await api.deleteWebhook(id);
    setConfirmDeleteId(null);
    onRefresh();
  };

  const handleTestPing = async (id: string) => {
    setTestingId(id);
    try {
      await api.testWebhook(id);
      const updatedLogs = await api.getWebhookLogs();
      setLogs(updatedLogs);
      onRefresh();
    } catch (err) {
      console.error('Test error:', err);
    } finally {
      setTestingId(null);
    }
  };

  const toggleEvent = (eventId: string) => {
    if (selectedEvents.includes(eventId)) {
      setSelectedEvents(selectedEvents.filter(e => e !== eventId));
    } else {
      setSelectedEvents([...selectedEvents, eventId]);
    }
  };

  return (
    <div className="h-full flex flex-col bg-[#0B1120] overflow-y-auto p-6 space-y-6">
      {/* Top Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[#1E293B]">
        <div>
          <div className="flex items-center space-x-2 text-indigo-400 text-xs font-semibold uppercase tracking-wider mb-1">
            <Webhook className="w-3.5 h-3.5" />
            <span>Notificações de Eventos em Tempo Real</span>
          </div>
          <h1 className="text-xl font-bold text-white tracking-tight">Gerenciamento de Webhooks</h1>
          <p className="text-xs text-gray-400 mt-0.5">
            Cadastre endpoints para receber notificações imediatas de mensagens, leads e status de instâncias no seu backend com assinatura HMAC-SHA256.
          </p>
        </div>

        <button
          onClick={() => setNewModalOpen(true)}
          className="flex items-center space-x-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow transition"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Novo Endpoint Webhook</span>
        </button>
      </div>

      {/* Webhook Endpoints List */}
      <div className="space-y-4">
        <h2 className="text-sm font-bold text-white">Endpoints Cadastrados</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {webhooks.map(wh => (
            <div
              key={wh.id}
              className="bg-[#111827] border border-[#1E293B] rounded-2xl p-5 space-y-3 shadow-sm hover:border-[#334155] transition"
            >
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="text-xs font-bold text-white">{wh.description || 'Webhook sem descrição'}</h3>
                  <p className="text-xs font-mono text-indigo-400 break-all mt-0.5">{wh.url}</p>
                </div>

                <div className="flex items-center space-x-1.5">
                  <button
                    onClick={() => handleTestPing(wh.id)}
                    disabled={testingId === wh.id}
                    className="p-1.5 rounded-lg bg-[#1E293B] hover:bg-indigo-600 hover:text-white text-indigo-400 text-xs font-medium transition disabled:opacity-50"
                    title="Enviar Ping de Teste"
                  >
                    <Play className="w-3.5 h-3.5" />
                  </button>

                  <button
                    onClick={() => setConfirmDeleteId(wh.id)}
                    className="p-1.5 rounded-lg text-gray-400 hover:text-rose-400 hover:bg-[#1E293B] transition"
                    title="Excluir Webhook"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Secret Key */}
              <div className="p-2 rounded-lg bg-[#0F172A] border border-[#1E293B] flex items-center justify-between text-xs">
                <span className="text-[10px] text-gray-400 font-mono">Segredo: {wh.secret.slice(0, 10)}...</span>
                <span className="text-[10px] text-emerald-400 font-medium">HMAC SHA-256</span>
              </div>

              {/* Event Tags */}
              <div className="flex flex-wrap gap-1">
                {wh.events.map((evt, idx) => (
                  <span key={idx} className="px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-300 text-[10px] font-medium border border-indigo-500/20">
                    {evt}
                  </span>
                ))}
              </div>

              {/* Status footer */}
              <div className="pt-2 border-t border-[#1E293B] flex items-center justify-between text-[11px] text-gray-400">
                <div className="flex items-center space-x-1.5">
                  <span className={`w-2 h-2 rounded-full ${wh.lastDeliveryStatus === 200 ? 'bg-emerald-400' : 'bg-amber-400'}`}></span>
                  <span>Último Status: HTTP {wh.lastDeliveryStatus || 200}</span>
                </div>
                <span>Falhas: {wh.failureCount || 0}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Delivery Logs */}
      <div className="bg-[#111827] border border-[#1E293B] rounded-2xl p-5 space-y-4 shadow-sm">
        <h2 className="text-sm font-bold text-white flex items-center gap-2">
          <Clock className="w-4 h-4 text-gray-400" />
          <span>Histórico de Entregas Recentes</span>
        </h2>

        <div className="divide-y divide-[#1E293B] overflow-x-auto">
          {logs.length === 0 ? (
            <p className="py-6 text-center text-xs text-gray-500">Nenhum disparo de webhook registrado ainda.</p>
          ) : (
            logs.slice(0, 10).map(log => (
              <div
                key={log.id}
                onClick={() => setSelectedLog(log)}
                className="py-3 flex items-center justify-between gap-4 text-xs hover:bg-[#1E293B]/40 px-2 rounded cursor-pointer transition"
              >
                <div className="flex items-center space-x-3">
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                    log.statusCode === 200 ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' : 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                  }`}>
                    HTTP {log.statusCode}
                  </span>

                  <div>
                    <p className="font-semibold text-white">{log.event}</p>
                    <p className="text-[11px] text-gray-400 font-mono truncate max-w-sm">{log.url}</p>
                  </div>
                </div>

                <div className="flex items-center space-x-4 text-right">
                  <span className="text-gray-400 font-mono">{log.latencyMs} ms</span>
                  <span className="text-gray-500 text-[10px]">
                    {new Date(log.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* New Webhook Modal */}
      {newModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <form onSubmit={handleCreate} className="bg-[#111827] border border-[#1E293B] rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#1E293B]">
              <h3 className="text-sm font-bold text-white">Cadastrar Webhook</h3>
              <button type="button" onClick={() => setNewModalOpen(false)} className="text-gray-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-gray-400 mb-1">Descrição</label>
                <input
                  type="text"
                  required
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  placeholder="Ex: Integração CRM Externo ou Zapier"
                  className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                />
              </div>

              <div>
                <label className="block text-gray-400 mb-1">URL de Destino (HTTPS) *</label>
                <input
                  type="url"
                  required
                  value={url}
                  onChange={e => setUrl(e.target.value)}
                  placeholder="https://api.seusistema.com/webhook"
                  className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white font-mono"
                />
              </div>

              <div>
                <label className="block text-gray-400 mb-2">Eventos Assinados:</label>
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {availableEvents.map(evt => (
                    <label key={evt.id} className="flex items-center space-x-2 text-gray-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedEvents.includes(evt.id)}
                        onChange={() => toggleEvent(evt.id)}
                        className="rounded border-gray-700 text-indigo-600 focus:ring-0"
                      />
                      <span>{evt.label} ({evt.id})</span>
                    </label>
                  ))}
                </div>
              </div>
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
                Salvar Webhook
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Payload Inspector Modal */}
      {selectedLog && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#111827] border border-[#1E293B] rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#1E293B]">
              <div className="flex items-center space-x-2 text-emerald-400">
                <Code className="w-5 h-5" />
                <h3 className="text-sm font-bold text-white">Inspetor de Payload Webhook</h3>
              </div>
              <button onClick={() => setSelectedLog(null)} className="text-gray-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-3 rounded-xl bg-[#0F172A] border border-[#1E293B] space-y-1">
                <p className="text-gray-400">Evento: <strong className="text-white">{selectedLog.event}</strong></p>
                <p className="text-gray-400">URL: <span className="text-indigo-400 font-mono">{selectedLog.url}</span></p>
                <p className="text-gray-400">Status: <strong className="text-emerald-400">HTTP {selectedLog.statusCode}</strong> ({selectedLog.latencyMs} ms)</p>
              </div>

              <div>
                <label className="block text-gray-400 mb-1">Payload Enviado (JSON):</label>
                <pre className="bg-[#0F172A] border border-[#334155] rounded-xl p-3 text-[11px] text-emerald-300 font-mono overflow-x-auto max-h-48">
                  {JSON.stringify(selectedLog.payload, null, 2)}
                </pre>
              </div>

              <div>
                <label className="block text-gray-400 mb-1">Resposta do Servidor:</label>
                <pre className="bg-[#0F172A] border border-[#334155] rounded-xl p-3 text-[11px] text-gray-300 font-mono overflow-x-auto">
                  {selectedLog.response}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(confirmDeleteId)}
        title="Excluir Webhook"
        message="Deseja excluir este endpoint de webhook?"
        confirmLabel="Excluir"
        onConfirm={() => {
          if (confirmDeleteId) void handleDelete(confirmDeleteId);
        }}
        onCancel={() => setConfirmDeleteId(null)}
      />
    </div>
  );
};
