import React, { useState, useEffect } from 'react';
import {
  Plus,
  Smartphone,
  QrCode,
  Power,
  RotateCw,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Check,
  X,
  Send,
  ShieldCheck,
  RefreshCw,
  Phone,
  MessageCircle,
  KeyRound,
  Loader2
} from 'lucide-react';
import { WhatsAppInstance, Conversation } from '../types';
import { api } from '../services/api';
import {
  deriveInstanceModalView,
  getInstanceStatusMeta
} from '../utils/whatsappStatus';

interface InstancesViewProps {
  instances: WhatsAppInstance[];
  conversations: Conversation[];
  onOpenNewInstanceModal: () => void;
  onRefresh: () => void;
}

export const InstancesView: React.FC<InstancesViewProps> = ({
  instances,
  conversations,
  onOpenNewInstanceModal,
  onRefresh
}) => {
  const [connectModalInstanceId, setConnectModalInstanceId] = useState<string | null>(null);
  const [pairingMethod, setPairingMethod] = useState<'qr' | 'pairing_code'>('qr');
  const [pairingPhone, setPairingPhone] = useState('');
  const [pairingError, setPairingError] = useState('');
  const [isStartingConnect, setIsStartingConnect] = useState(false);
  const [isRequestingPairingCode, setIsRequestingPairingCode] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const [detailsModalInstanceId, setDetailsModalInstanceId] = useState<string | null>(null);
  const [polledInstanceState, setPolledInstanceState] = useState<Partial<WhatsAppInstance> | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    type: 'disconnect' | 'restart' | 'delete';
    instance: WhatsAppInstance;
  } | null>(null);
  const [isConfirmExecuting, setIsConfirmExecuting] = useState(false);

  // Modal de envio de teste
  const [sendTestModal, setSendTestModal] = useState<WhatsAppInstance | null>(null);
  const [testPhone, setTestPhone] = useState('');
  const [testMessage, setTestMessage] = useState('');
  const [isSendingTest, setIsSendingTest] = useState(false);
  const [testError, setTestError] = useState('');
  const [testResult, setTestResult] = useState<{
    destination: string;
    providerMessageId?: string;
    status: string;
  } | null>(null);

  const connectedCount = instances.filter(i => i.status === 'connected').length;
  const pairingActiveCount = instances.filter(i =>
    ['initializing', 'connecting', 'qrcode', 'pairing', 'authenticating', 'reconnecting'].includes(i.status)
  ).length;
  const issueCount = instances.filter(i =>
    ['error', 'logged_out', 'disconnected'].includes(i.status)
  ).length;

  const baseConnectInstance = connectModalInstanceId
    ? instances.find(i => i.id === connectModalInstanceId)
    : undefined;
  const liveConnectInstance = baseConnectInstance
    ? { ...baseConnectInstance, ...(polledInstanceState || {}) }
    : undefined;
  const liveDetailsInstance = detailsModalInstanceId
    ? instances.find(i => i.id === detailsModalInstanceId)
    : undefined;

  const modalView = deriveInstanceModalView(liveConnectInstance, pairingMethod);

  // Poll /status while pairing modal is open so QR/pairing/auth transitions update promptly
  useEffect(() => {
    if (!connectModalInstanceId) {
      setPolledInstanceState(null);
      return;
    }

    let cancelled = false;
    const poll = async () => {
      try {
        const snap = await api.getInstanceStatus(connectModalInstanceId);
        if (cancelled) return;
        setPolledInstanceState(prev => {
          const changed =
            !prev ||
            prev.status !== snap.status ||
            prev.qrCode !== snap.qrCode ||
            prev.pairingCode !== snap.pairingCode ||
            prev.failureReason !== snap.failureReason;
          if (changed) {
            onRefresh();
          }
          return snap;
        });
      } catch {
        // ignore transient poll error
      }
    };

    void poll();
    const interval = setInterval(() => {
      void poll();
    }, 2000);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [connectModalInstanceId, onRefresh]);

  // Fecha o modal de pareamento automaticamente quando a conexão conclui no backend
  useEffect(() => {
    if (connectModalInstanceId && modalView.shouldAutoClose) {
      const timer = setTimeout(() => {
        setConnectModalInstanceId(null);
        setPolledInstanceState(null);
        setPairingError('');
      }, 600);
      return () => clearTimeout(timer);
    }
  }, [connectModalInstanceId, modalView.shouldAutoClose]);

  const handleOpenConnectModal = async (
    inst: WhatsAppInstance,
    method: 'qr' | 'pairing_code' = 'qr'
  ) => {
    setConnectModalInstanceId(inst.id);
    setPolledInstanceState(null);
    setPairingMethod(inst.status === 'pairing' && method !== 'qr' ? 'pairing_code' : method);
    setPairingPhone(inst.phone || '');
    setPairingError('');

    const alreadyInQrFlow = ['initializing', 'connecting', 'qrcode', 'authenticating', 'reconnecting', 'connected'].includes(
      inst.status
    );
    if (method === 'qr' && !alreadyInQrFlow) {
      setIsStartingConnect(true);
      try {
        await api.connectInstance(inst.id, inst.status === 'pairing');
        onRefresh();
      } catch (err: any) {
        setPairingError(err?.message || 'Falha ao iniciar conexão Baileys.');
      } finally {
        setIsStartingConnect(false);
      }
    }
  };

  const handleTriggerQrConnect = async (forceQr = true) => {
    if (!connectModalInstanceId) return;
    setPairingMethod('qr');
    setPairingError('');
    setIsStartingConnect(true);
    try {
      await api.connectInstance(connectModalInstanceId, forceQr);
      const snap = await api.getInstanceStatus(connectModalInstanceId);
      setPolledInstanceState(snap);
      onRefresh();
    } catch (err: any) {
      setPairingError(err?.message || 'Falha ao iniciar conexão Baileys.');
    } finally {
      setIsStartingConnect(false);
    }
  };

  const handleRequestPairingCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connectModalInstanceId) return;

    const digits = pairingPhone.replace(/\D/g, '');
    if (digits.length < 10) {
      setPairingError('Informe o número completo com DDI e DDD (ex: 5511999999999).');
      return;
    }

    setIsRequestingPairingCode(true);
    setPairingError('');
    try {
      await api.requestPairingCode(connectModalInstanceId, digits);
      const snap = await api.getInstanceStatus(connectModalInstanceId);
      setPolledInstanceState(snap);
      onRefresh();
    } catch (err: any) {
      setPairingError(err?.message || 'Falha ao solicitar código de pareamento.');
    } finally {
      setIsRequestingPairingCode(false);
    }
  };

  const handleExecuteConfirmAction = async () => {
    if (!confirmAction) return;
    setIsConfirmExecuting(true);
    setActionError(null);
    const { type, instance } = confirmAction;
    try {
      if (type === 'disconnect') {
        await api.disconnectInstance(instance.id);
      } else if (type === 'restart') {
        await api.restartInstance(instance.id);
      } else if (type === 'delete') {
        await api.deleteInstance(instance.id);
        if (connectModalInstanceId === instance.id) setConnectModalInstanceId(null);
        if (detailsModalInstanceId === instance.id) setDetailsModalInstanceId(null);
      }
      setConfirmAction(null);
      onRefresh();
    } catch (err: any) {
      setActionError(err?.message || 'Falha ao executar ação na instância.');
      setConfirmAction(null);
    } finally {
      setIsConfirmExecuting(false);
    }
  };

  const handleDisconnect = (inst: WhatsAppInstance) => {
    setConfirmAction({ type: 'disconnect', instance: inst });
  };

  const handleRestart = (inst: WhatsAppInstance) => {
    setConfirmAction({ type: 'restart', instance: inst });
  };

  const handleDelete = (inst: WhatsAppInstance) => {
    setConfirmAction({ type: 'delete', instance: inst });
  };

  const handleSendTest = (inst: WhatsAppInstance) => {
    setSendTestModal(inst);
    setTestPhone('');
    setTestMessage('');
    setTestError('');
    setTestResult(null);
  };

  const handleSubmitTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sendTestModal) return;

    const phone = testPhone.replace(/\D/g, '');
    if (!phone || phone.length < 10) {
      setTestError('Informe um número completo com DDI e DDD (ex: 5511999999999).');
      return;
    }
    if (!testMessage.trim()) {
      setTestError('Informe uma mensagem.');
      return;
    }

    setIsSendingTest(true);
    setTestError('');
    setTestResult(null);

    try {
      const normalizePhone = (value: string) => value.replace(/\D/g, '');
      const conversation = conversations.find((item) =>
        item.instanceId === sendTestModal.id &&
        [item.contactPhone, item.whatsappJid || ''].some((candidate) => normalizePhone(candidate) === phone)
      );
      if (!conversation) {
        setTestError('Não existe uma conversa deste número nesta instância e neste projeto. Abra o atendimento antes de enviar o teste.');
        return;
      }
      const sent = await api.sendMessage({
        conversationId: conversation.id,
        instanceId: sendTestModal.id,
        to: phone,
        text: testMessage.trim(),
        type: 'text'
      });
      const destDigits = sent.providerJid
        ? sent.providerJid.split('@')[0]
        : phone;
      setTestResult({
        destination: sent.providerJid?.endsWith('@lid') ? sent.providerJid : `+${destDigits}`,
        providerMessageId: sent.providerMessageId,
        status: sent.status
      });
      setTestMessage('');
      onRefresh();
    } catch (err: any) {
      setTestError(err.message || 'Falha ao enviar mensagem de teste.');
    } finally {
      setIsSendingTest(false);
    }
  };

  const formatLastSeen = (inst: WhatsAppInstance): string => {
    if (inst.lastConnectedAt) {
      return `Última conexão: ${new Date(inst.lastConnectedAt).toLocaleString('pt-BR')}`;
    }
    if (inst.createdAt) {
      return `Criada em: ${new Date(inst.createdAt).toLocaleString('pt-BR')}`;
    }
    return 'Sem histórico';
  };

  return (
    <div className="h-full flex flex-col bg-[#0B1120] overflow-y-auto p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[#1E293B]">
        <div>
          <div className="flex items-center space-x-2 text-indigo-400 text-xs font-semibold uppercase tracking-wider mb-1">
            <Smartphone className="w-3.5 h-3.5" />
            <span>Conexões Baileys</span>
          </div>
          <h1 className="text-xl font-bold text-white tracking-tight">Conexões WhatsApp</h1>
          <p className="text-xs text-gray-400 mt-0.5">
            Gerencie suas instâncias WhatsApp via Baileys com pareamento por QR Code ou Código de Telefone e persistência isolada.
          </p>
        </div>

        <button
          onClick={onOpenNewInstanceModal}
          className="flex items-center space-x-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow transition"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Adicionar WhatsApp</span>
        </button>
      </div>

      {actionError && (
        <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-rose-950/50 border border-rose-800/50 text-rose-200 text-xs">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label="Fechar erro"
            className="text-rose-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Resumo */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-[#111827] border border-[#1E293B] rounded-2xl p-4">
          <div className="text-xs text-gray-400 uppercase tracking-wider font-semibold mb-1">Total de Instâncias</div>
          <div className="text-2xl font-bold text-white">{instances.length}</div>
        </div>
        <div className="bg-[#111827] border border-[#1E293B] rounded-2xl p-4">
          <div className="text-xs text-emerald-400 uppercase tracking-wider font-semibold mb-1">Conectadas</div>
          <div className="text-2xl font-bold text-emerald-400">{connectedCount}</div>
        </div>
        <div className="bg-[#111827] border border-[#1E293B] rounded-2xl p-4">
          <div className="text-xs text-indigo-400 uppercase tracking-wider font-semibold mb-1">Em Pareamento / Reconexão</div>
          <div className="text-2xl font-bold text-indigo-400">{pairingActiveCount}</div>
        </div>
        <div className="bg-[#111827] border border-[#1E293B] rounded-2xl p-4">
          <div className="text-xs text-rose-400 uppercase tracking-wider font-semibold mb-1">Desconectadas / Falha</div>
          <div className="text-2xl font-bold text-rose-400">{issueCount}</div>
        </div>
      </div>

      {/* Lista de instâncias */}
      <div className="space-y-3">
        {instances.length === 0 ? (
          <div className="bg-[#111827] border border-[#1E293B] rounded-2xl p-8 text-center">
            <div className="w-12 h-12 rounded-full bg-gray-800 flex items-center justify-center mx-auto mb-3">
              <Smartphone className="w-6 h-6 text-gray-400" />
            </div>
            <h3 className="text-sm font-bold text-white mb-1">Nenhuma instância cadastrada</h3>
            <p className="text-xs text-gray-400 mb-4">
              Clique em <strong>Adicionar WhatsApp</strong> para criar uma nova instância Baileys.
            </p>
          </div>
        ) : (
          instances.map(inst => {
            const status = getInstanceStatusMeta(inst.status);
            const inProgressState = [
              'initializing',
              'connecting',
              'qrcode',
              'pairing',
              'authenticating',
              'reconnecting'
            ].includes(inst.status);

            return (
              <div
                key={inst.id}
                className="bg-[#111827] border border-[#1E293B] rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 transition hover:border-[#334155]"
              >
                <div className="flex items-center space-x-3 min-w-0">
                  <div className="relative">
                    <img
                      src={inst.profilePicUrl || `https://api.dicebear.com/7.x/identicon/svg?seed=${inst.id}`}
                      alt=""
                      className="w-10 h-10 rounded-xl object-cover ring-1 ring-gray-700 bg-gray-900"
                    />
                    <span className={`absolute -bottom-1 -right-1 w-3 h-3 rounded-full border-2 border-[#0B1120] ${status.dot}`}></span>
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center space-x-2 flex-wrap gap-y-1">
                      <h3 className="text-sm font-bold text-white truncate max-w-[200px]">{inst.name}</h3>
                      <span className={`text-[10px] uppercase font-bold px-2 py-0.5 rounded-full border ${status.bg} ${status.border} ${status.color}`}>
                        {status.label}
                      </span>
                    </div>
                    <p className="text-[10px] text-gray-400 truncate max-w-[320px]">
                      ID: {inst.id} {inst.phone ? `• +${inst.phone}` : ''}
                      {inst.profileName ? ` • ${inst.profileName}` : ''}
                    </p>
                    <p className="text-[10px] text-gray-500">{formatLastSeen(inst)}</p>
                    {inst.failureReason && (
                      <p
                        className={`text-[10px] mt-1 ${
                          inst.status === 'reconnecting' ? 'text-amber-300' : 'text-rose-400'
                        }`}
                      >
                        {inst.failureReason}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center space-x-1.5 md:min-w-[320px]">
                  {inst.status === 'connected' ? (
                    <>
                      <button
                        onClick={() => handleSendTest(inst)}
                        className="flex-1 flex items-center justify-center space-x-1.5 px-3 py-1.5 rounded-lg bg-emerald-900/30 hover:bg-emerald-900/50 text-emerald-300 hover:text-emerald-400 text-xs font-semibold transition"
                        title="Enviar mensagem de teste"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>Enviar Teste</span>
                      </button>
                      <button
                        onClick={() => handleRestart(inst)}
                        className="p-2 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-gray-300 hover:text-white transition"
                        title="Reiniciar socket mantendo sessão"
                        aria-label={`Reiniciar ${inst.name}`}
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => handleDisconnect(inst)}
                        className="p-2 rounded-lg bg-rose-900/30 hover:bg-rose-900/50 text-rose-300 hover:text-rose-400 transition"
                        title="Desconectar e encerrar sessão"
                        aria-label={`Desconectar ${inst.name}`}
                      >
                        <Power className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => setDetailsModalInstanceId(inst.id)}
                        className="p-2 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-gray-300 hover:text-white transition"
                        title="Detalhes da sessão"
                        aria-label={`Detalhes de ${inst.name}`}
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                      </button>
                    </>
                  ) : inProgressState ? (
                    <>
                      <button
                        onClick={() => handleOpenConnectModal(inst, inst.status === 'pairing' ? 'pairing_code' : 'qr')}
                        className="flex-1 flex items-center justify-center space-x-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow transition"
                      >
                        {inst.status === 'pairing' ? <KeyRound className="w-3.5 h-3.5" /> : <QrCode className="w-3.5 h-3.5" />}
                        <span>
                          {inst.status === 'qrcode'
                            ? 'Ver QR Code'
                            : inst.status === 'pairing'
                            ? 'Ver Código'
                            : 'Acompanhar Conexão'}
                        </span>
                      </button>
                      <button
                        onClick={() => handleRestart(inst)}
                        className="p-2 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-gray-300 hover:text-white transition"
                        title="Reiniciar tentativa"
                        aria-label={`Reiniciar ${inst.name}`}
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => handleDisconnect(inst)}
                        className="p-2 rounded-lg bg-rose-900/30 hover:bg-rose-900/50 text-rose-300 hover:text-rose-400 transition"
                        title="Cancelar / Desconectar"
                        aria-label={`Desconectar ${inst.name}`}
                      >
                        <Power className="w-3.5 h-3.5" />
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        onClick={() => handleOpenConnectModal(inst, 'qr')}
                        disabled={inst.status === 'disconnecting'}
                        className="flex-1 flex items-center justify-center space-x-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow transition disabled:opacity-50"
                      >
                        <QrCode className="w-3.5 h-3.5" />
                        <span>Conectar</span>
                      </button>
                      <button
                        onClick={() => handleOpenConnectModal(inst, 'pairing_code')}
                        disabled={inst.status === 'disconnecting'}
                        className="p-2 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-indigo-300 hover:text-white transition disabled:opacity-50"
                        title="Conectar com código de pareamento"
                        aria-label={`Conectar ${inst.name} com código de pareamento`}
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                  <button
                    onClick={() => handleDelete(inst)}
                    className="p-2 rounded-lg bg-[#1E293B] hover:bg-rose-900/40 text-gray-400 hover:text-rose-400 transition"
                    title="Excluir instância"
                    aria-label={`Excluir ${inst.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Modal de Pareamento (QR Code / Pairing Code) */}
      {connectModalInstanceId && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#111827] border border-[#1E293B] rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#1E293B]">
              <div className="flex items-center space-x-2">
                {pairingMethod === 'pairing_code' ? (
                  <KeyRound className="w-5 h-5 text-violet-400" />
                ) : (
                  <QrCode className="w-5 h-5 text-indigo-400" />
                )}
                <div>
                  <h3 className="text-sm font-bold text-white">
                    Conectar WhatsApp — {liveConnectInstance?.name || connectModalInstanceId}
                  </h3>
                  <span className="text-[11px] text-gray-400">Status: {modalView.statusLabel}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setConnectModalInstanceId(null);
                  setPolledInstanceState(null);
                  setPairingError('');
                }}
                aria-label="Fechar modal de conexão"
                className="text-gray-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Alternar método quando ainda não conectado/autenticando */}
            {modalView.mode !== 'connected' && modalView.mode !== 'authenticating' && (
              <div className="grid grid-cols-2 gap-1.5 bg-[#0F172A] p-1 rounded-xl border border-[#1E293B] text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setPairingMethod('qr');
                    setPairingError('');
                  }}
                  className={`py-1.5 px-3 rounded-lg font-medium flex items-center justify-center gap-1.5 transition ${
                    pairingMethod === 'qr'
                      ? 'bg-indigo-600 text-white'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>QR Code</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPairingMethod('pairing_code');
                    setPairingError('');
                  }}
                  className={`py-1.5 px-3 rounded-lg font-medium flex items-center justify-center gap-1.5 transition ${
                    pairingMethod === 'pairing_code'
                      ? 'bg-violet-600 text-white'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Código por Telefone</span>
                </button>
              </div>
            )}

            {pairingError && (
              <div className="flex items-center gap-2 p-3 rounded-lg bg-rose-950/50 border border-rose-800/50 text-rose-200 text-xs">
                <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                <span>{pairingError}</span>
              </div>
            )}

            {/* Corpo do modal guiado estritamente pelo estado real do backend */}
            {modalView.mode === 'connected' && (
              <div className="py-8 text-center space-y-2">
                <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
                <p className="text-sm font-bold text-white">WhatsApp conectado!</p>
                <p className="text-xs text-gray-400">{modalView.message}</p>
              </div>
            )}

            {modalView.mode === 'authenticating' && (
              <div className="py-10 text-center space-y-3">
                <Loader2 className="w-9 h-9 text-cyan-400 animate-spin mx-auto" />
                <p className="text-xs font-semibold text-white">Autenticando sessão</p>
                <p className="text-xs text-gray-400">{modalView.message}</p>
              </div>
            )}

            {modalView.mode === 'qr' && modalView.showQr && modalView.qrCode && (
              <div className="space-y-4 text-center">
                <div className="p-4 bg-white rounded-2xl inline-block shadow-2xl mx-auto ring-4 ring-indigo-500/20">
                  <img
                    src={modalView.qrCode}
                    alt="WhatsApp QR Code"
                    className="w-56 h-56 mx-auto object-contain"
                  />
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-white">{modalView.message}</p>
                  <p className="text-[10px] text-gray-500">
                    WhatsApp &gt; Aparelhos conectados &gt; Conectar aparelho. A conexão é confirmada automaticamente após a leitura.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleTriggerQrConnect(true)}
                  disabled={isStartingConnect}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-indigo-300 hover:text-white text-xs font-medium transition disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isStartingConnect ? 'animate-spin' : ''}`} />
                  <span>{isStartingConnect ? 'Gerando...' : 'Atualizar QR Code'}</span>
                </button>
              </div>
            )}

            {modalView.mode === 'pairing_code' && modalView.showPairingCode && modalView.pairingCode && (
              <div className="space-y-4 text-center py-2">
                <p className="text-xs text-gray-300">{modalView.message}</p>
                <div className="p-4 bg-[#0F172A] border border-violet-500/40 rounded-xl flex items-center justify-between">
                  <strong className="text-violet-300 font-mono text-xl tracking-[0.25em] mx-auto">
                    {modalView.pairingCode}
                  </strong>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(modalView.pairingCode || '');
                      setCopiedCode(true);
                      setTimeout(() => setCopiedCode(false), 2000);
                    }}
                    className="p-2 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-gray-300 hover:text-white transition"
                    title="Copiar código"
                    aria-label="Copiar código de pareamento"
                  >
                    {copiedCode ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>
                <p className="text-[10px] text-gray-500">
                  Aguardando confirmação no aparelho WhatsApp...
                </p>
              </div>
            )}

            {modalView.mode === 'pairing_form' && (
              <form onSubmit={handleRequestPairingCode} className="space-y-3 pt-1">
                <p className="text-xs text-gray-400">{modalView.message}</p>
                <div>
                  <label htmlFor="pairing-phone-input" className="block text-xs font-medium text-gray-300 mb-1">
                    Número do WhatsApp (DDI + DDD + Número)
                  </label>
                  <input
                    id="pairing-phone-input"
                    type="tel"
                    value={pairingPhone}
                    onChange={(e) => setPairingPhone(e.target.value)}
                    placeholder="5511999999999"
                    className="w-full px-3 py-2 border border-[#334155] rounded-lg bg-[#0F172A] text-gray-100 text-xs focus:ring-2 focus:ring-violet-500 outline-none"
                    autoComplete="off"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isRequestingPairingCode}
                  className="w-full py-2.5 px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold transition disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {isRequestingPairingCode ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Solicitando código...</span>
                    </>
                  ) : (
                    <>
                      <KeyRound className="w-4 h-4" />
                      <span>Gerar Código de Pareamento</span>
                    </>
                  )}
                </button>
              </form>
            )}

            {modalView.mode === 'loading' && (
              <div className="py-10 text-center text-gray-400 space-y-2">
                <div className="w-8 h-8 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin mx-auto"></div>
                <p className="text-xs">{modalView.message}</p>
              </div>
            )}

            {modalView.mode === 'error' && (
              <div className="space-y-4">
                <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-800/40 text-xs text-rose-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{modalView.message}</span>
                </div>
                {pairingMethod === 'qr' ? (
                  <button
                    type="button"
                    onClick={() => void handleTriggerQrConnect(true)}
                    disabled={isStartingConnect}
                    className="w-full py-2 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition disabled:opacity-50"
                  >
                    {isStartingConnect ? 'Reiniciando...' : 'Tentar Gerar Novo QR Code'}
                  </button>
                ) : (
                  <form onSubmit={handleRequestPairingCode} className="space-y-3">
                    <div>
                      <label htmlFor="pairing-phone-retry" className="block text-xs font-medium text-gray-300 mb-1">
                        Número do WhatsApp (DDI + DDD + Número)
                      </label>
                      <input
                        id="pairing-phone-retry"
                        type="tel"
                        value={pairingPhone}
                        onChange={(e) => setPairingPhone(e.target.value)}
                        placeholder="5511999999999"
                        className="w-full px-3 py-2 border border-[#334155] rounded-lg bg-[#0F172A] text-gray-100 text-xs focus:ring-2 focus:ring-violet-500 outline-none"
                        autoComplete="off"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={isRequestingPairingCode}
                      className="w-full py-2.5 px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold transition disabled:opacity-50 flex items-center justify-center gap-2"
                    >
                      {isRequestingPairingCode ? 'Solicitando...' : 'Solicitar Novo Código'}
                    </button>
                  </form>
                )}
              </div>
            )}

            {modalView.mode === 'idle' && (
              <div className="space-y-3 text-center py-4">
                <p className="text-xs text-gray-400">{modalView.message}</p>
                <button
                  type="button"
                  onClick={() => void handleTriggerQrConnect(true)}
                  disabled={isStartingConnect}
                  className="w-full py-2 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition disabled:opacity-50"
                >
                  {isStartingConnect ? 'Conectando...' : 'Gerar QR Code'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal de Detalhes da Sessão */}
      {liveDetailsInstance && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#111827] border border-[#1E293B] rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between pb-3 border-b border-[#1E293B]">
              <div className="flex items-center space-x-2">
                <ShieldCheck className="w-5 h-5 text-emerald-400" />
                <h3 className="text-sm font-bold text-white">Detalhes da Instância — {liveDetailsInstance.name}</h3>
              </div>
              <button onClick={() => setDetailsModalInstanceId(null)} className="text-gray-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2 bg-[#0F172A] border border-[#1E293B] rounded-xl p-4">
              <div className="flex justify-between"><span className="text-gray-400">ID:</span><span className="text-white font-mono">{liveDetailsInstance.id}</span></div>
              <div className="flex justify-between"><span className="text-gray-400">Status:</span><span className="text-emerald-400 font-semibold">{getInstanceStatusMeta(liveDetailsInstance.status).label}</span></div>
              <div className="flex justify-between"><span className="text-gray-400">Telefone:</span><span className="text-white">{liveDetailsInstance.phone ? `+${liveDetailsInstance.phone}` : '—'}</span></div>
              <div className="flex justify-between"><span className="text-gray-400">WhatsApp JID:</span><span className="text-white font-mono truncate max-w-[220px]">{liveDetailsInstance.whatsappJid || '—'}</span></div>
              <div className="flex justify-between"><span className="text-gray-400">Perfil:</span><span className="text-white">{liveDetailsInstance.profileName || '—'}</span></div>
              <div className="flex justify-between"><span className="text-gray-400">Enviadas / Recebidas:</span><span className="text-white">{liveDetailsInstance.messagesSent} / {liveDetailsInstance.messagesReceived}</span></div>
              <div className="flex justify-between"><span className="text-gray-400">Tentativas reconexão:</span><span className="text-white">{liveDetailsInstance.reconnectAttempt ?? 0}</span></div>
            </div>
          </div>
        </div>
      )}

      {/* Envio de Mensagem de Teste Modal */}
      {sendTestModal && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="send-test-modal-title">
          <div className="bg-[#111827] border border-[#1E293B] rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-[#1E293B]">
              <div className="flex items-center space-x-2">
                <Phone className="w-5 h-5 text-emerald-400" />
                <h3 id="send-test-modal-title" className="text-sm font-bold text-white">Enviar Teste - {sendTestModal.name}</h3>
              </div>
              <button
                type="button"
                onClick={() => setSendTestModal(null)}
                aria-label="Fechar modal de teste"
                className="text-gray-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-gray-400 mb-2">
              Envie uma mensagem real e aguarde a confirmação do servidor WhatsApp para o número informado.
            </p>

            {testResult ? (
              <div className="bg-emerald-900/20 border border-emerald-500/30 rounded-xl p-4 text-center space-y-2">
                <CheckCircle2 className="w-6 h-6 text-emerald-400 mx-auto" />
                <p className="text-xs font-semibold text-emerald-400">
                  Mensagem aceita pelo servidor WhatsApp!
                </p>
                <div className="text-[11px] text-gray-300 space-y-0.5">
                  <p>
                    Destino verificado: <strong className="text-white font-mono">{testResult.destination}</strong>
                  </p>
                  {testResult.providerMessageId && (
                    <p className="text-[10px] text-gray-400 font-mono truncate">
                      ID: {testResult.providerMessageId}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setTestResult(null)}
                  className="mt-2 px-3 py-1.5 rounded-lg bg-emerald-500/20 text-emerald-300 text-xs font-medium hover:bg-emerald-500/30 transition"
                >
                  Enviar outra
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmitTest} className="space-y-4">
                {testError && (
                  <div role="alert" className="flex items-start gap-2 p-3 rounded-lg bg-rose-950/50 border border-rose-800/50 text-rose-200 text-xs">
                    <AlertTriangle className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />
                    <span>{testError}</span>
                  </div>
                )}
                <div>
                  <label htmlFor="test-phone-input" className="block text-xs font-medium text-gray-300 mb-1">
                    Telefone com DDI e DDD
                  </label>
                  <input
                    id="test-phone-input"
                    type="tel"
                    value={testPhone}
                    onChange={(e) => setTestPhone(e.target.value)}
                    placeholder="5511999999999"
                    className="w-full px-3 py-2 border border-[#334155] rounded-lg bg-[#0F172A] text-gray-100 focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none"
                    autoComplete="off"
                  />
                  <p className="text-[10px] text-gray-500 mt-1">
                    Inclua o código do país (ex: 55 para Brasil) + DDD + número.
                  </p>
                </div>
                <div>
                  <label htmlFor="test-message-input" className="block text-xs font-medium text-gray-300 mb-1">
                    Mensagem
                  </label>
                  <textarea
                    id="test-message-input"
                    value={testMessage}
                    onChange={(e) => setTestMessage(e.target.value)}
                    rows={3}
                    placeholder="Olá! Esta é uma mensagem de teste."
                    className="w-full px-3 py-2 border border-[#334155] rounded-lg bg-[#0F172A] text-gray-100 focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none"
                  />
                </div>
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => setSendTestModal(null)}
                    className="flex-1 px-3 py-2 rounded-lg border border-[#334155] text-gray-300 hover:bg-[#1E293B] transition"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isSendingTest}
                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isSendingTest ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        <span>Validando e enviando...</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-4 h-4" />
                        <span>Enviar Teste</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
      {/* Modal de Confirmação de Ação */}
      {confirmAction && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-[#111827] border border-[#1E293B] rounded-2xl w-full max-w-sm p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#1E293B]">
              <div className="flex items-center gap-2 text-amber-400">
                <AlertTriangle className="w-5 h-5" />
                <h3 className="text-sm font-bold text-white">
                  {confirmAction.type === 'delete'
                    ? 'Excluir Instância'
                    : confirmAction.type === 'disconnect'
                    ? 'Desconectar WhatsApp'
                    : 'Reiniciar Conexão'}
                </h3>
              </div>
              <button
                type="button"
                disabled={isConfirmExecuting}
                onClick={() => setConfirmAction(null)}
                aria-label="Fechar confirmação"
                className="text-gray-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-gray-300 leading-relaxed">
              {confirmAction.type === 'delete'
                ? `Tem certeza que deseja excluir permanentemente a instância "${confirmAction.instance.name}"?`
                : confirmAction.type === 'disconnect'
                ? `Deseja encerrar a sessão de "${confirmAction.instance.name}"? As credenciais serão removidas e será necessário parear novamente.`
                : `Reiniciar o socket Baileys de "${confirmAction.instance.name}" mantendo as credenciais atuais?`}
            </p>

            <div className="flex gap-2.5 pt-2">
              <button
                type="button"
                disabled={isConfirmExecuting}
                onClick={() => setConfirmAction(null)}
                className="flex-1 px-3 py-2 rounded-lg border border-[#334155] text-gray-300 hover:bg-[#1E293B] text-xs font-medium transition disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isConfirmExecuting}
                onClick={() => void handleExecuteConfirmAction()}
                className={`flex-1 px-3 py-2 rounded-lg text-white text-xs font-semibold transition disabled:opacity-50 ${
                  confirmAction.type === 'restart'
                    ? 'bg-indigo-600 hover:bg-indigo-500'
                    : 'bg-rose-600 hover:bg-rose-500'
                }`}
              >
                {isConfirmExecuting
                  ? 'Processando...'
                  : confirmAction.type === 'delete'
                  ? 'Excluir'
                  : confirmAction.type === 'disconnect'
                  ? 'Desconectar'
                  : 'Reiniciar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
