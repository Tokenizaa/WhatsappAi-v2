import type { InstanceStatus, MessageStatus, WhatsAppInstance } from '../types';

export interface InstanceStatusMeta {
  label: string;
  color: string;
  bg: string;
  border: string;
  dot: string;
  isBusy: boolean;
  isProblem: boolean;
}

export const INSTANCE_STATUS_META: Record<InstanceStatus, InstanceStatusMeta> = {
  disconnected: {
    label: 'Desconectado',
    color: 'text-gray-400',
    bg: 'bg-gray-900/50',
    border: 'border-gray-700/50',
    dot: 'bg-gray-500',
    isBusy: false,
    isProblem: true
  },
  initializing: {
    label: 'Inicializando',
    color: 'text-sky-400',
    bg: 'bg-sky-900/20',
    border: 'border-sky-500/30',
    dot: 'bg-sky-500 animate-pulse',
    isBusy: true,
    isProblem: false
  },
  connecting: {
    label: 'Conectando',
    color: 'text-blue-400',
    bg: 'bg-blue-900/20',
    border: 'border-blue-500/30',
    dot: 'bg-blue-500 animate-pulse',
    isBusy: true,
    isProblem: false
  },
  qrcode: {
    label: 'Aguardando QR Code',
    color: 'text-indigo-400',
    bg: 'bg-indigo-900/20',
    border: 'border-indigo-500/30',
    dot: 'bg-indigo-500 animate-pulse',
    isBusy: true,
    isProblem: false
  },
  pairing: {
    label: 'Código de Pareamento',
    color: 'text-violet-400',
    bg: 'bg-violet-900/20',
    border: 'border-violet-500/30',
    dot: 'bg-violet-500 animate-pulse',
    isBusy: true,
    isProblem: false
  },
  authenticating: {
    label: 'Autenticando',
    color: 'text-cyan-400',
    bg: 'bg-cyan-900/20',
    border: 'border-cyan-500/30',
    dot: 'bg-cyan-500 animate-pulse',
    isBusy: true,
    isProblem: false
  },
  connected: {
    label: 'Conectado',
    color: 'text-emerald-400',
    bg: 'bg-emerald-900/20',
    border: 'border-emerald-500/30',
    dot: 'bg-emerald-500',
    isBusy: false,
    isProblem: false
  },
  reconnecting: {
    label: 'Reconectando',
    color: 'text-amber-400',
    bg: 'bg-amber-900/20',
    border: 'border-amber-500/30',
    dot: 'bg-amber-500 animate-pulse',
    isBusy: true,
    isProblem: false
  },
  disconnecting: {
    label: 'Desconectando',
    color: 'text-slate-400',
    bg: 'bg-slate-900/40',
    border: 'border-slate-600/40',
    dot: 'bg-slate-400 animate-pulse',
    isBusy: true,
    isProblem: false
  },
  logged_out: {
    label: 'Sessão encerrada',
    color: 'text-orange-400',
    bg: 'bg-orange-900/20',
    border: 'border-orange-500/30',
    dot: 'bg-orange-500',
    isBusy: false,
    isProblem: true
  },
  error: {
    label: 'Falha na conexão',
    color: 'text-rose-400',
    bg: 'bg-rose-900/20',
    border: 'border-rose-500/30',
    dot: 'bg-rose-500',
    isBusy: false,
    isProblem: true
  }
};

export interface MessageStatusMeta {
  label: string;
  title: string;
  tone: 'muted' | 'info' | 'success' | 'danger' | 'warning';
}

export const MESSAGE_STATUS_META: Record<MessageStatus, MessageStatusMeta> = {
  pending: {
    label: 'Pendente',
    title: 'Aguardando envio pelo socket WhatsApp',
    tone: 'muted'
  },
  sending: {
    label: 'Enviando',
    title: 'Transmitindo mensagem ao servidor WhatsApp',
    tone: 'info'
  },
  sent: {
    label: 'Enviada',
    title: 'Aceita pelo servidor WhatsApp',
    tone: 'muted'
  },
  delivered: {
    label: 'Entregue',
    title: 'Entregue no aparelho do destinatário',
    tone: 'muted'
  },
  read: {
    label: 'Lida',
    title: 'Visualizada pelo destinatário',
    tone: 'success'
  },
  failed: {
    label: 'Falhou',
    title: 'Não foi possível enviar a mensagem',
    tone: 'danger'
  },
  delivery_unknown: {
    label: 'Entrega incerta',
    title: 'Envio iniciado, mas sem confirmação definitiva do servidor',
    tone: 'warning'
  }
};

export function getInstanceStatusMeta(status?: string): InstanceStatusMeta {
  if (status && status in INSTANCE_STATUS_META) {
    return INSTANCE_STATUS_META[status as InstanceStatus];
  }
  return INSTANCE_STATUS_META.disconnected;
}

export function getMessageStatusMeta(status?: string): MessageStatusMeta {
  if (status && status in MESSAGE_STATUS_META) {
    return MESSAGE_STATUS_META[status as MessageStatus];
  }
  return MESSAGE_STATUS_META.pending;
}

export type PairingModalMode =
  | 'loading'
  | 'qr'
  | 'pairing_code'
  | 'pairing_form'
  | 'authenticating'
  | 'connected'
  | 'error'
  | 'idle';

export interface InstanceModalView {
  mode: PairingModalMode;
  showQr: boolean;
  showPairingCode: boolean;
  shouldAutoClose: boolean;
  qrCode?: string;
  qrExpiresAt?: string;
  pairingCode?: string;
  statusLabel: string;
  message: string;
}

export function deriveInstanceModalView(
  instance: Pick<
    WhatsAppInstance,
    'status' | 'qrCode' | 'qrExpiresAt' | 'pairingCode' | 'failureReason' | 'reconnectAttempt'
  > | null | undefined,
  selectedMethod: 'qr' | 'pairing_code' = 'qr'
): InstanceModalView {
  if (!instance) {
    return {
      mode: 'loading',
      showQr: false,
      showPairingCode: false,
      shouldAutoClose: false,
      statusLabel: 'Carregando',
      message: 'Consultando estado da instância...'
    };
  }

  const meta = getInstanceStatusMeta(instance.status);

  if (instance.status === 'connected') {
    return {
      mode: 'connected',
      showQr: false,
      showPairingCode: false,
      shouldAutoClose: true,
      statusLabel: meta.label,
      message: 'Instância autenticada e conectada ao WhatsApp.'
    };
  }

  if (instance.status === 'authenticating') {
    return {
      mode: 'authenticating',
      showQr: false,
      showPairingCode: false,
      shouldAutoClose: false,
      statusLabel: meta.label,
      message: 'Pareamento detectado! Autenticando chaves Signal e sincronizando sessão...'
    };
  }

  if (selectedMethod === 'pairing_code') {
    if (instance.status === 'pairing' && instance.pairingCode) {
      return {
        mode: 'pairing_code',
        showQr: false,
        showPairingCode: true,
        shouldAutoClose: false,
        pairingCode: instance.pairingCode,
        statusLabel: meta.label,
        message: 'Digite o código abaixo no WhatsApp do celular (Aparelhos conectados > Conectar com número de telefone).'
      };
    }

    if (instance.status === 'error' || instance.status === 'logged_out') {
      return {
        mode: 'error',
        showQr: false,
        showPairingCode: false,
        shouldAutoClose: false,
        statusLabel: meta.label,
        message:
          instance.failureReason ||
          (instance.status === 'logged_out'
            ? 'A sessão foi desvinculada no celular. Solicite um novo código para reconectar.'
            : 'Ocorreu uma falha ao conectar com o WhatsApp.')
      };
    }

    if (instance.status === 'disconnecting') {
      return {
        mode: 'loading',
        showQr: false,
        showPairingCode: false,
        shouldAutoClose: false,
        statusLabel: meta.label,
        message: 'Encerrando sessão anterior antes de gerar um novo pareamento...'
      };
    }

    return {
      mode: 'pairing_form',
      showQr: false,
      showPairingCode: false,
      shouldAutoClose: false,
      statusLabel: meta.label,
      message: 'Informe o número com DDI e DDD para solicitar o código de pareamento.'
    };
  }

  if (instance.status === 'qrcode' && instance.qrCode) {
    return {
      mode: 'qr',
      showQr: true,
      showPairingCode: false,
      shouldAutoClose: false,
      qrCode: instance.qrCode,
      qrExpiresAt: instance.qrExpiresAt,
      statusLabel: meta.label,
      message: 'Escaneie o QR Code com o aplicativo WhatsApp no celular.'
    };
  }

  if (instance.status === 'error' || instance.status === 'logged_out') {
    return {
      mode: 'error',
      showQr: false,
      showPairingCode: false,
      shouldAutoClose: false,
      statusLabel: meta.label,
      message:
        instance.failureReason ||
        (instance.status === 'logged_out'
          ? 'A sessão foi desvinculada no celular. Gere um novo pareamento para reconectar.'
          : 'Ocorreu uma falha ao conectar com o WhatsApp.')
    };
  }

  if (instance.status === 'pairing') {
    return {
      mode: 'idle',
      showQr: false,
      showPairingCode: false,
      shouldAutoClose: false,
      statusLabel: meta.label,
      message: 'Há um código de pareamento ativo. Clique abaixo para reiniciar a sessão e gerar um QR Code.'
    };
  }

  if (
    instance.status === 'initializing' ||
    instance.status === 'connecting' ||
    instance.status === 'reconnecting' ||
    instance.status === 'disconnecting' ||
    (instance.status === 'qrcode' && !instance.qrCode)
  ) {
    const attemptInfo =
      instance.status === 'reconnecting' && instance.reconnectAttempt
        ? ` (tentativa ${instance.reconnectAttempt})`
        : '';
    return {
      mode: 'loading',
      showQr: false,
      showPairingCode: false,
      shouldAutoClose: false,
      statusLabel: meta.label,
      message: `${meta.label}${attemptInfo}... Aguardando atualização em tempo real do servidor.`
    };
  }

  return {
    mode: 'idle',
    showQr: false,
    showPairingCode: false,
    shouldAutoClose: false,
    statusLabel: meta.label,
    message: 'Inicie a conexão para gerar um QR Code.'
  };
}
