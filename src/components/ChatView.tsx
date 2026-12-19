import React, { useState, useEffect, useRef } from 'react';
import { 
  Search, 
  Send, 
  Paperclip, 
  Check, 
  CheckCheck, 
  FileText, 
  MapPin, 
  Sparkles, 
  UserPlus, 
  Star, 
  UserCheck, 
  Phone, 
  Tag, 
  Clock, 
  Building, 
  Mail, 
  AlertCircle,
  ExternalLink,
  Smile,
  X,
  Play,
  Pause,
  ShoppingBag,
  MousePointerClick,
  AlertTriangle,
  HelpCircle,
  Loader2
} from 'lucide-react';
import {
  Conversation,
  ChatMessage,
  Contact,
  Lead,
  WhatsAppInstance,
  SystemUser,
  ProductItem
} from '../types';
import { api } from '../services/api';
import { SafeAvatar, resolveProductImageSrc } from './SafeMedia';
import { getInstanceStatusMeta, getMessageStatusMeta } from '../utils/whatsappStatus';

interface ChatViewProps {
  conversations: Conversation[];
  contacts: Contact[];
  leads: Lead[];
  instances: WhatsAppInstance[];
  currentUser: SystemUser;
  users: SystemUser[];
  products?: ProductItem[];
  realtimeTick?: number;
  initialPhone?: string | null;
  onInitialPhoneHandled?: () => void;
  onOpenNewLeadWithContact: (contact: Contact) => void;
  onRefresh: () => void;
}

export const ChatView: React.FC<ChatViewProps> = ({
  conversations,
  contacts,
  leads,
  instances,
  currentUser,
  users,
  products = [],
  realtimeTick = 0,
  initialPhone,
  onInitialPhoneHandled,
  onOpenNewLeadWithContact,
  onRefresh
}) => {
  const [selectedConvId, setSelectedConvId] = useState<string>(conversations[0]?.id || '');
  const [activeTab, setActiveTab] = useState<'all' | 'mine' | 'unread' | 'closed'>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isGeneratingAi, setIsGeneratingAi] = useState(false);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [mediaType, setMediaType] = useState<'image' | 'video' | 'audio' | 'document'>('image');
  const [mediaUrl, setMediaUrl] = useState('');
  const [mediaCaption, setMediaCaption] = useState('');
  const [mediaFileName, setMediaFileName] = useState('');
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [showDetailsDrawer, setShowDetailsDrawer] = useState(true);
  const [isPlayingAudio, setIsPlayingAudio] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Business Action Modals
  const [catalogModalOpen, setCatalogModalOpen] = useState(false);
  const [interactiveModalOpen, setInteractiveModalOpen] = useState(false);

  // Interactive message state
  const [interHeader, setInterHeader] = useState('Escolha uma das opções abaixo:');
  const [interBtn1, setInterBtn1] = useState('Ver Planos');
  const [interBtn2, setInterBtn2] = useState('Falar com Consultor');

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const prevMessageCountRef = useRef<number>(0);
  const prevConvIdRef = useRef<string>('');

  useEffect(() => {
    if (!initialPhone || conversations.length === 0) return;
    const digits = initialPhone.replace(/\D/g, '');
    const match = conversations.find(
      c => c.whatsappJid === initialPhone || c.contactPhone === initialPhone || c.contactPhone.replace(/\D/g, '') === digits
    );
    if (match) {
      setSelectedConvId(match.id);
      setActiveTab('all');
    } else {
      setSearchTerm(initialPhone);
    }
    onInitialPhoneHandled?.();
  }, [initialPhone, conversations, onInitialPhoneHandled]);

  const currentConv = conversations.find(c => c.id === selectedConvId);
  const currentContact = currentConv?.contactId
    ? contacts.find(c => c.id === currentConv.contactId)
    : undefined;
  const currentLead = currentContact
    ? leads.find(l => l.contactId === currentContact.id)
    : undefined;
  // A conversation must only use the WhatsApp instance that owns it.
  // Never silently fall back to another connected number.
  const currentInstance = currentConv?.instanceId
    ? instances.find(i => i.id === currentConv.instanceId)
    : undefined;

  useEffect(() => {
    if (!selectedConvId) return;
    let active = true;
    const convChanged = prevConvIdRef.current !== selectedConvId;
    prevConvIdRef.current = selectedConvId;

    if (convChanged) {
      setMessages([]);
      prevMessageCountRef.current = 0;
      setErrorMessage(null);
    }
    api.getMessages(selectedConvId).then(msgs => {
      if (!active) return;
      const shouldScroll = convChanged || msgs.length > prevMessageCountRef.current;
      prevMessageCountRef.current = msgs.length;
      setMessages(msgs);
      if (shouldScroll) {
        scrollToBottom();
      }
    }).catch((err: unknown) => {
      if (!active) return;
      setMessages([]);
      setErrorMessage(err instanceof Error ? `Não foi possível carregar as mensagens: ${err.message}` : 'Não foi possível carregar as mensagens. Tente novamente.');
    });

    if ((currentConv?.unreadCount || 0) > 0) {
      api.markConversationRead(selectedConvId).catch(() => undefined);
    }
    return () => {
      active = false;
    };
  }, [selectedConvId, currentConv?.lastMessageTimestamp, currentConv?.lastMessage, realtimeTick]);

  const scrollToBottom = () => {
    setTimeout(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, 100);
  };

  const appendUniqueMessage = (newMsg: ChatMessage) => {
    setMessages(prev => (prev.some(m => m.id === newMsg.id) ? prev : [...prev, newMsg]));
  };

  const handleSendMessage = async (textToSend?: string) => {
    const text = textToSend || inputText;
    if (!text.trim() || !currentConv) return;
    if (!currentInstance) {
      setErrorMessage('Nenhuma instância WhatsApp configurada. Crie e conecte uma instância primeiro.');
      return;
    }

    setIsSending(true);
    setErrorMessage(null);
    try {
      const newMsg = await api.sendMessage({
        instanceId: currentInstance.id,
        conversationId: currentConv.id,
        conversationId: currentConv.id,
        conversationId: currentConv.id,
        to: currentConv.whatsappJid || currentConv.contactPhone,
        text: text.trim(),
        type: 'text'
      });

      appendUniqueMessage(newMsg);
      setInputText('');
      scrollToBottom();
      onRefresh();
    } catch (err: any) {
      setErrorMessage(err.message || 'Erro ao enviar mensagem.');
    } finally {
      setIsSending(false);
    }
  };

  const handleSendMedia = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentConv) return;
    if (!currentInstance) {
      setErrorMessage('Nenhuma instância WhatsApp configurada.');
      return;
    }
    if (!mediaUrl.trim()) {
      setErrorMessage('Informe a URL pública (HTTPS) da mídia.');
      return;
    }

    setIsSending(true);
    setErrorMessage(null);
    try {
      const newMsg = await api.sendMessage({
        instanceId: currentInstance.id,
        conversationId: currentConv.id,
        conversationId: currentConv.id,
        conversationId: currentConv.id,
        to: currentConv.whatsappJid || currentConv.contactPhone,
        text: mediaCaption.trim(),
        type: mediaType,
        mediaUrl: mediaUrl.trim(),
        fileName: mediaType === 'document' ? (mediaFileName.trim() || 'documento.pdf') : undefined
      });
      appendUniqueMessage(newMsg);
      setShowAttachMenu(false);
      setMediaUrl('');
      setMediaCaption('');
      setMediaFileName('');
      scrollToBottom();
      onRefresh();
    } catch (err: any) {
      setErrorMessage(err.message || 'Erro ao enviar mídia.');
    } finally {
      setIsSending(false);
    }
  };

  const handleSendProduct = async (prod: ProductItem) => {
    if (!currentConv) return;
    setCatalogModalOpen(false);
    if (!currentInstance) {
      setErrorMessage('Nenhuma instância WhatsApp configurada.');
      return;
    }
    try {
      const newMsg = await api.sendProduct({
        instanceId: currentInstance.id,
        conversationId: currentConv.id,
        conversationId: currentConv.id,
        conversationId: currentConv.id,
        to: currentConv.whatsappJid || currentConv.contactPhone,
        productId: prod.id
      });
      appendUniqueMessage(newMsg);
      scrollToBottom();
      onRefresh();
    } catch (err: any) {
      setErrorMessage(err.message || 'Erro ao enviar produto.');
    }
  };

  const handleSendInteractiveButtons = async () => {
    if (!currentConv) return;
    setInteractiveModalOpen(false);
    if (!currentInstance) {
      setErrorMessage('Nenhuma instância WhatsApp configurada.');
      return;
    }
    try {
      const newMsg = await api.sendInteractive({
        instanceId: currentInstance.id,
        conversationId: currentConv.id,
        conversationId: currentConv.id,
        conversationId: currentConv.id,
        to: currentConv.whatsappJid || currentConv.contactPhone,
        interactiveData: {
          type: 'buttons',
          header: interHeader,
          footer: 'Selecione tocando em um botão:',
          buttons: [
            { id: 'b1', title: interBtn1, type: 'reply' },
            { id: 'b2', title: interBtn2, type: 'reply' }
          ]
        }
      });
      appendUniqueMessage(newMsg);
      scrollToBottom();
      onRefresh();
    } catch (err: any) {
      setErrorMessage(err.message || 'Erro ao enviar interativo.');
    }
  };

  const handleAiCopilot = async () => {
    if (!currentConv) return;
    setIsGeneratingAi(true);

    const lastReceived = [...messages].reverse().find(m => !m.fromMe)?.content || 'Gostaria de saber mais sobre seus planos e condições.';

    try {
      const suggestion = await api.getAiCopilotSuggestion(lastReceived);
      if (suggestion) {
        setInputText(suggestion);
      }
    } catch (err) {
      console.error('AI copilot error:', err);
    } finally {
      setIsGeneratingAi(false);
    }
  };

  const handleTransfer = async (agent: SystemUser) => {
    if (!currentConv) return;
    await api.assignConversation(currentConv.id, agent.id, agent.name);
    setShowTransferModal(false);
    onRefresh();
  };

  const handleCloseConversation = async () => {
    if (!currentConv) return;
    await api.closeConversation(currentConv.id);
    onRefresh();
  };

  const handleToggleFavorite = async () => {
    if (!currentConv) return;
    await api.toggleConversationFavorite(currentConv.id);
    onRefresh();
  };

  // Filter conversations
  const filteredConversations = conversations.filter(conv => {
    if (searchTerm) {
      const match = conv.contactName.toLowerCase().includes(searchTerm.toLowerCase()) ||
                    conv.contactPhone.includes(searchTerm) ||
                    (conv.lastMessage && conv.lastMessage.toLowerCase().includes(searchTerm.toLowerCase()));
      if (!match) return false;
    }

    if (activeTab === 'mine') return conv.assignedAgentId === currentUser.id;
    if (activeTab === 'unread') return (conv.unreadCount || 0) > 0;
    if (activeTab === 'closed') return conv.status === 'closed';
    return conv.status !== 'closed';
  });

  const isInstanceConnected = currentInstance?.status === 'connected';
  const instanceStatusMeta = getInstanceStatusMeta(currentInstance?.status);

  return (
    <div className="flex h-full w-full bg-[#0B1120] overflow-hidden">
      {/* 1. LEFT COLUMN: CONVERSATIONS LIST */}
      <div className="w-80 lg:w-96 bg-[#0F172A] border-r border-[#1E293B] flex flex-col shrink-0">
        <div className="p-3.5 border-b border-[#1E293B] space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white tracking-wide">Mensagens & Conversas</h2>
            <span className="text-[11px] font-medium text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20">
              {conversations.filter(c => (c.unreadCount || 0) > 0).length} não lidas
            </span>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              placeholder="Buscar conversa ou telefone..."
              className="w-full bg-[#1E293B] border border-[#334155] rounded-lg pl-9 pr-3 py-1.5 text-xs text-white placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
          </div>

          <div className="flex items-center space-x-1 text-xs">
            {[
              { id: 'all', label: 'Todas' },
              { id: 'mine', label: 'Minhas' },
              { id: 'unread', label: 'Não lidas' },
              { id: 'closed', label: 'Encerradas' },
            ].map(tab => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as any)}
                className={`flex-1 py-1 rounded-md text-[11px] font-medium transition ${
                  activeTab === tab.id
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-gray-400 hover:text-white hover:bg-[#1E293B]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Conversation List */}
        <div className="flex-1 overflow-y-auto divide-y divide-[#1E293B]/40 scrollbar-thin scrollbar-thumb-gray-800">
          {filteredConversations.length === 0 ? (
            <div className="p-8 text-center text-xs text-gray-500">
              Nenhuma conversa encontrada neste filtro.
            </div>
          ) : (
            filteredConversations.map(conv => {
              const isSelected = conv.id === selectedConvId;
              const convInst = instances.find(i => i.id === conv.instanceId);

              return (
                <div
                  key={conv.id}
                  onClick={() => setSelectedConvId(conv.id)}
                  className={`p-3 cursor-pointer transition-colors flex items-start space-x-3 group ${
                    isSelected 
                      ? 'bg-indigo-950/40 border-l-2 border-indigo-500' 
                      : 'hover:bg-[#1E293B]/60'
                  }`}
                >
                  <div className="relative shrink-0">
                    <SafeAvatar name={conv.contactName} src={conv.contactAvatar} size="lg" />
                    {conv.unreadCount > 0 && (
                      <span className="absolute -top-1 -right-1 w-4 h-4 bg-emerald-500 text-white rounded-full text-[9px] font-bold flex items-center justify-center shadow">
                        {conv.unreadCount}
                      </span>
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between mb-0.5">
                      <div className="flex items-center space-x-1.5 truncate">
                        <p className={`text-xs font-semibold truncate ${isSelected ? 'text-white' : 'text-gray-200'}`}>
                          {conv.contactName}
                        </p>
                      </div>
                      <span className="text-[10px] text-gray-400 shrink-0">
                        {conv.lastMessageTimestamp ? new Date(conv.lastMessageTimestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                      </span>
                    </div>

                    <p className="text-[11px] text-gray-400 truncate mb-1.5">
                      {conv.lastMessage || 'Conversa iniciada'}
                    </p>

                    <div className="flex items-center space-x-1.5">
                      <span className="text-[9px] px-1.5 py-0.2 rounded font-semibold border bg-indigo-500/10 text-indigo-400 border-indigo-500/20">
                        Baileys
                      </span>
                      {conv.tags?.slice(0, 2).map((tag, i) => (
                        <span key={i} className="text-[9px] px-1.5 py-0.2 rounded bg-gray-800 text-gray-300 border border-gray-700">
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* 2. MIDDLE COLUMN: ACTIVE CHAT */}
      <div className="flex-1 flex flex-col bg-[#0B1120] min-w-0">
        {currentConv ? (
          <>
            {/* Top Bar with Provider & 24h Window Indicator */}
            <div className="h-14 border-b border-[#1E293B] bg-[#0F172A] px-5 flex items-center justify-between shrink-0">
              <div className="flex items-center space-x-3">
                <SafeAvatar name={currentConv.contactName} src={currentConv.contactAvatar} size="lg" className="w-9 h-9" />
                <div>
                  <div className="flex items-center space-x-2">
                    <h3 className="text-sm font-semibold text-white">{currentConv.contactName}</h3>
                    <span className="text-[10px] text-indigo-400 font-medium px-2 py-0.2 rounded bg-indigo-500/10 border border-indigo-500/20">
                      Baileys Web
                    </span>
                  </div>
                  <p className="text-xs text-gray-400">{currentConv.contactPhone.startsWith('LID:') ? 'Identificador privado do WhatsApp' : `+${currentConv.contactPhone}`} • Atendente: {currentConv.assignedAgentName || 'Sem atendente'}</p>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center space-x-2">
                <button
                  onClick={handleAiCopilot}
                  disabled={isGeneratingAi}
                  className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white text-xs font-semibold shadow transition disabled:opacity-50"
                  title="Gerar sugestão inteligente com Gemini"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{isGeneratingAi ? 'Pensando...' : 'Copilot IA'}</span>
                </button>

                <button
                  onClick={() => setShowTransferModal(true)}
                  className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-[#1E293B] transition"
                  title="Transferir atendimento"
                >
                  <UserCheck className="w-4 h-4" />
                </button>

                <button
                  onClick={handleToggleFavorite}
                  className={`p-1.5 rounded-lg transition ${currentConv.isFavorite ? 'text-amber-400' : 'text-gray-400 hover:text-white hover:bg-[#1E293B]'}`}
                  title="Favoritar conversa"
                >
                  <Star className="w-4 h-4" />
                </button>

                <button
                  onClick={handleCloseConversation}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-gray-300 hover:text-white bg-[#1E293B] hover:bg-rose-900/40 hover:text-rose-300 transition border border-[#334155]"
                >
                  Encerrar
                </button>

                <button
                  onClick={() => setShowDetailsDrawer(!showDetailsDrawer)}
                  className={`p-1.5 rounded-lg transition ${showDetailsDrawer ? 'text-indigo-400 bg-[#1E293B]' : 'text-gray-400 hover:text-white'}`}
                  title="Detalhes do contato e CRM"
                >
                  <ExternalLink className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* INSTANCE CONNECTIVITY NOTICE */}
            {!currentInstance ? (
              <div className="px-4 py-2 border-b flex items-center justify-between text-xs bg-amber-950/40 border-amber-800/40 text-amber-200">
                <div className="flex items-center space-x-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>
                    <strong>Nenhuma instância configurada:</strong> Crie e conecte uma instância em Conexões WhatsApp para responder mensagens.
                  </span>
                </div>
              </div>
            ) : !isInstanceConnected && (
              <div className="px-4 py-2 border-b flex items-center justify-between text-xs bg-amber-950/40 border-amber-800/40 text-amber-200">
                <div className="flex items-center space-x-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>
                    <strong>Instância "{currentInstance.name}" ({instanceStatusMeta.label}):</strong> Conecte a instância para enviar mensagens pelo WhatsApp.
                  </span>
                </div>
              </div>
            )}
            {/* Error Message Notification */}
            {errorMessage && (
              <div className="px-4 py-2 bg-rose-950/50 border-b border-rose-800/50 text-rose-200 text-xs flex items-center justify-between">
                <span>{errorMessage}</span>
                <button onClick={() => setErrorMessage(null)} className="text-rose-400 hover:text-white font-bold ml-2">×</button>
              </div>
            )}

            {/* Messages Feed */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#0B1120] bg-[radial-gradient(#1E293B_1px,transparent_1px)] [background-size:16px_16px] scrollbar-thin scrollbar-thumb-gray-800">
              {messages.map(msg => {
                const isMe = msg.fromMe;
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[78%] rounded-2xl p-3 shadow-md text-xs relative ${
                        isMe
                          ? 'bg-emerald-900/60 text-emerald-100 border border-emerald-700/40 rounded-tr-none'
                          : 'bg-[#1E293B] text-gray-100 border border-[#334155] rounded-tl-none'
                      }`}
                    >
                      {/* 2. Product Message from Catalog */}

                      {msg.type === 'product' && msg.productData && (
                        <div className="space-y-2">
                          <div className="flex items-center space-x-1.5 text-emerald-400 font-bold text-[10px] uppercase">
                            <ShoppingBag className="w-3.5 h-3.5" />
                            <span>Produto do Catálogo</span>
                          </div>
                          {msg.productData.imageUrl && (
                            <img
                              src={resolveProductImageSrc(msg.productData.productId || msg.productData.title, msg.productData.imageUrl)}
                              alt={msg.productData.title}
                              referrerPolicy="no-referrer"
                              className="w-full h-36 object-cover rounded-xl border border-white/10"
                            />
                          )}
                          <h4 className="font-bold text-white text-xs">{msg.productData.title}</h4>
                          <p className="text-[11px] text-gray-300">{msg.productData.description}</p>
                          <div className="flex items-center justify-between pt-1 border-t border-white/10">
                            <span className="text-emerald-400 font-bold text-sm">
                              R$ {msg.productData.price.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                            </span>
                            <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold">
                              Em Estoque
                            </span>
                          </div>
                        </div>
                      )}

                      {/* 4. Interactive Buttons */}

                      {msg.type === 'interactive' && msg.interactiveData && (
                        <div className="space-y-2">
                          <div className="flex items-center space-x-1.5 text-indigo-400 font-bold text-[10px] uppercase">
                            <MousePointerClick className="w-3.5 h-3.5" />
                            <span>Mensagem Interativa com Botões</span>
                          </div>
                          <p className="text-gray-100">{msg.content}</p>
                          <div className="space-y-1 pt-1">
                            {msg.interactiveData.buttons?.map(btn => (
                              <div key={btn.id} className="w-full py-1.5 px-3 rounded-lg bg-black/30 text-indigo-300 font-semibold text-center border border-white/10">
                                {btn.title}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* 5. Standard Document */}
                      {msg.type === 'document' && (
                        <div className="flex items-center space-x-3 p-2.5 rounded-lg bg-black/20 border border-white/10 mb-1">
                          <FileText className="w-8 h-8 text-emerald-400 shrink-0" />
                          <div className="min-w-0">
                            <p className="font-semibold text-white truncate">{msg.fileName || msg.content}</p>
                            <p className="text-[10px] text-gray-300">{msg.fileSize || 'PDF • 1.8 MB'}</p>
                          </div>
                        </div>
                      )}

                      {/* 6. Standard Image */}
                      {msg.type === 'image' && (
                        <div className="space-y-1.5">
                          {msg.mediaUrl && (
                            <div className="rounded-lg overflow-hidden border border-white/10">
                              <img
                                src={resolveProductImageSrc(msg.id, msg.mediaUrl)}
                                alt="Imagem enviada"
                                referrerPolicy="no-referrer"
                                className="w-full max-h-60 object-cover"
                              />
                            </div>
                          )}
                          {msg.content && <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>}
                        </div>
                      )}

                      {/* 6b. Video */}
                      {msg.type === 'video' && (
                        <div className="space-y-1.5">
                          {msg.mediaUrl ? (
                            <video
                              src={msg.mediaUrl}
                              controls
                              className="w-full max-h-60 rounded-lg border border-white/10 bg-black"
                            />
                          ) : (
                            <div className="flex items-center gap-2 p-2 rounded-lg bg-black/20 border border-white/10 text-gray-300">
                              <Play className="w-4 h-4 text-indigo-400 shrink-0" />
                              <span>Vídeo recebido via WhatsApp</span>
                            </div>
                          )}
                          {msg.content && <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>}
                        </div>
                      )}

                      {/* 6c. Location */}
                      {msg.type === 'location' && (
                        <div className="flex items-center gap-2 p-2 rounded-lg bg-black/20 border border-white/10 text-gray-200">
                          <MapPin className="w-4 h-4 text-emerald-400 shrink-0" />
                          <span>{msg.content}</span>
                        </div>
                      )}

                      {/* 7. Audio Type */}
                      {msg.type === 'audio' && (
                        <div className="flex items-center space-x-3 p-2 rounded-lg bg-black/20 border border-white/10 min-w-[200px]">
                          {msg.mediaUrl ? (
                            <audio src={msg.mediaUrl} controls className="h-8 max-w-[240px]" />
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => setIsPlayingAudio(isPlayingAudio === msg.id ? null : msg.id)}
                                aria-label="Reproduzir áudio"
                                className="w-7 h-7 rounded-full bg-emerald-500 text-white flex items-center justify-center shadow"
                              >
                                {isPlayingAudio === msg.id ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
                              </button>
                              <div className="flex-1">
                                <div className="h-1 bg-white/20 rounded-full overflow-hidden">
                                  <div className={`h-full bg-emerald-400 ${isPlayingAudio === msg.id ? 'w-2/3 animate-pulse' : 'w-1/4'}`}></div>
                                </div>
                                <span className="text-[9px] text-gray-300">{msg.content || 'Áudio do WhatsApp'}</span>
                              </div>
                            </>
                          )}
                        </div>
                      )}

                      {/* Standard Text */}
                      {msg.type === 'text' && (
                        <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                      )}

                      {/* Status & Time */}
                      <div className="flex items-center justify-end space-x-1 mt-1 text-[10px] text-gray-400">
                        <span>{new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        {isMe && (() => {
                          const statusMeta = getMessageStatusMeta(msg.status);
                          const title = msg.deliveryError ? `${statusMeta.title}: ${msg.deliveryError}` : statusMeta.title;
                          return (
                            <span title={title} className="inline-flex items-center gap-0.5">
                              {msg.status === 'read' ? (
                                <CheckCheck className="w-3.5 h-3.5 text-sky-400" />
                              ) : msg.status === 'delivered' ? (
                                <CheckCheck className="w-3.5 h-3.5 text-gray-300" />
                              ) : msg.status === 'sent' ? (
                                <Check className="w-3.5 h-3.5 text-gray-300" />
                              ) : msg.status === 'sending' ? (
                                <Loader2 className="w-3 h-3 text-indigo-300 animate-spin" />
                              ) : msg.status === 'failed' ? (
                                <AlertCircle className="w-3.5 h-3.5 text-rose-400" />
                              ) : msg.status === 'delivery_unknown' ? (
                                <HelpCircle className="w-3.5 h-3.5 text-amber-400" />
                              ) : (
                                <Clock className="w-3 h-3 text-gray-400" />
                              )}
                            </span>
                          );
                        })()}
                      </div>
                    </div>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
            </div>

            {/* WHATSAPP BUSINESS QUICK ACTION BAR */}
            <div className="px-4 py-2 bg-[#0F172A] border-t border-[#1E293B] flex items-center space-x-2 overflow-x-auto scrollbar-none">
              <span className="text-[10px] font-bold text-gray-400 uppercase shrink-0">Ferramentas Business:</span>

              <button
                onClick={() => setCatalogModalOpen(true)}
                className="flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-emerald-400 hover:text-emerald-300 text-xs font-semibold border border-emerald-500/30 transition whitespace-nowrap"
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span>Enviar Produto do Catálogo</span>
              </button>

              <button
                onClick={() => setInteractiveModalOpen(true)}
                className="flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-amber-400 hover:text-amber-300 text-xs font-semibold border border-amber-500/30 transition whitespace-nowrap"
              >
                <MousePointerClick className="w-3.5 h-3.5" />
                <span>Enviar Botões Interativos</span>
              </button>
            </div>

            {/* Composer */}
            <div className="p-3 bg-[#0F172A] border-t border-[#1E293B] relative">
              {showAttachMenu && (
                <form
                  onSubmit={handleSendMedia}
                  className="mb-3 p-3 rounded-xl bg-[#111827] border border-[#334155] space-y-2.5 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-white">Enviar Mídia via Baileys</span>
                    <button
                      type="button"
                      onClick={() => setShowAttachMenu(false)}
                      aria-label="Fechar anexo"
                      className="text-gray-400 hover:text-white"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      value={mediaType}
                      onChange={e => setMediaType(e.target.value as any)}
                      className="bg-[#1E293B] border border-[#334155] rounded-lg px-2.5 py-1.5 text-white"
                    >
                      <option value="image">Imagem</option>
                      <option value="video">Vídeo</option>
                      <option value="audio">Áudio</option>
                      <option value="document">Documento</option>
                    </select>
                    <input
                      type="url"
                      required
                      value={mediaUrl}
                      onChange={e => setMediaUrl(e.target.value)}
                      placeholder="https://exemplo.com/arquivo.png"
                      className="sm:col-span-2 bg-[#1E293B] border border-[#334155] rounded-lg px-2.5 py-1.5 text-white"
                    />
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    {mediaType === 'document' && (
                      <input
                        type="text"
                        value={mediaFileName}
                        onChange={e => setMediaFileName(e.target.value)}
                        placeholder="Nome do arquivo (ex: proposta.pdf)"
                        className="flex-1 bg-[#1E293B] border border-[#334155] rounded-lg px-2.5 py-1.5 text-white"
                      />
                    )}
                    {mediaType !== 'audio' && (
                      <input
                        type="text"
                        value={mediaCaption}
                        onChange={e => setMediaCaption(e.target.value)}
                        placeholder="Legenda (opcional)"
                        className="flex-1 bg-[#1E293B] border border-[#334155] rounded-lg px-2.5 py-1.5 text-white"
                      />
                    )}
                    <button
                      type="submit"
                      disabled={isSending || !isInstanceConnected}
                      className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold transition disabled:opacity-50"
                    >
                      Enviar Mídia
                    </button>
                  </div>
                </form>
              )}

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => setShowAttachMenu(prev => !prev)}
                  disabled={!isInstanceConnected}
                  className="p-2.5 rounded-xl bg-[#1E293B] hover:bg-[#283548] text-gray-300 hover:text-emerald-400 border border-[#334155] transition disabled:opacity-50"
                  title="Anexar imagem, vídeo, áudio ou documento"
                  aria-label="Anexar mídia"
                >
                  <Paperclip className="w-4 h-4" />
                </button>

                <textarea
                  value={inputText}
                  disabled={!isInstanceConnected}
                  onChange={e => setInputText(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSendMessage();
                    }
                  }}
                  rows={1}
                  placeholder={
                    !currentInstance
                      ? 'Configure uma instância WhatsApp para enviar mensagens.'
                      : !isInstanceConnected
                      ? `Instância ${instanceStatusMeta.label.toLowerCase()}. Conecte para enviar mensagens.`
                      : 'Digite uma mensagem (Pressione Enter para enviar)...'
                  }
                  className="flex-1 bg-[#1E293B] border border-[#334155] rounded-xl px-4 py-2.5 text-xs text-white placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-indigo-500 resize-none max-h-28 disabled:opacity-50"
                />

                <button
                  type="button"
                  onClick={() => void handleSendMessage()}
                  disabled={isSending || !isInstanceConnected || !inputText.trim()}
                  aria-label="Enviar mensagem"
                  className="p-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white shadow-md transition disabled:opacity-50"
                >
                  <Send className="w-4 h-4" />
                </button>
              </div>
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-8 text-gray-500">
            <div className="w-16 h-16 rounded-2xl bg-[#1E293B] flex items-center justify-center text-indigo-400 mb-3">
              <Phone className="w-8 h-8" />
            </div>
            <h3 className="text-base font-semibold text-white">Nenhuma conversa selecionada</h3>
            <p className="text-xs text-gray-400 max-w-sm mt-1">
              Selecione uma conversa à esquerda ou inicie atendimento com uma oportunidade do CRM Kanban.
            </p>
          </div>
        )}
      </div>

      {/* 3. RIGHT DRAWER: CONTACT & CRM */}
      {showDetailsDrawer && currentConv && (
        <div className="w-80 bg-[#0F172A] border-l border-[#1E293B] p-4 flex flex-col justify-between overflow-y-auto shrink-0">
          <div className="space-y-5">
            <div className="text-center pt-2">
              <SafeAvatar
                name={currentConv.contactName}
                src={currentConv.contactAvatar}
                size="lg"
                className="w-16 h-16 text-lg mx-auto mb-2 border-zinc-700"
              />
              <h4 className="text-sm font-bold text-white">{currentConv.contactName}</h4>
              <p className="text-xs text-emerald-400 font-medium">{currentConv.contactPhone.startsWith('LID:') ? 'Identificador privado do WhatsApp' : `+${currentConv.contactPhone}`}</p>
            </div>

            {/* Opt-in & Compliance Badge */}
            <div className="p-3 rounded-xl bg-[#111827] border border-[#1E293B] text-xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-gray-400">Consentimento (Opt-in):</span>
                <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                  {currentContact?.optInStatus || 'PENDING'}
                </span>
              </div>
              <p className="text-[10px] text-gray-500">Origem: {currentContact?.optInSource || 'Consentimento ainda não registrado'}</p>
            </div>

            {/* CRM Lead Integration Card */}
            <div className="p-3.5 rounded-xl bg-[#111827] border border-[#1E293B] space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-indigo-400" />
                  <span>CRM Kanban Lead</span>
                </span>
                {currentLead ? (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-semibold border border-emerald-500/30">
                    Ativo
                  </span>
                ) : (
                  <span className="text-[10px] text-gray-500">Não cadastrado</span>
                )}
              </div>

              {currentLead ? (
                <div className="space-y-1.5 text-xs">
                  <p className="font-medium text-white truncate">{currentLead.title}</p>
                  <div className="flex items-center justify-between text-gray-400">
                    <span>Valor estimado:</span>
                    <strong className="text-emerald-400">R$ {currentLead.value.toLocaleString('pt-BR')}</strong>
                  </div>
                  {currentLead.productName && (
                    <div className="text-[10px] text-indigo-300 truncate">
                      Item: {currentLead.productName}
                    </div>
                  )}
                </div>
              ) : (
                <button
                  onClick={() => currentContact && onOpenNewLeadWithContact(currentContact)}
                  className="w-full py-1.5 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center justify-center space-x-1.5 transition shadow"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Criar Lead no Funil</span>
                </button>
              )}
            </div>

            {/* Contact Metadata */}
            <div className="p-3 rounded-xl bg-[#111827] border border-[#1E293B] space-y-2 text-xs">
              <div className="flex items-center space-x-2 text-gray-300">
                <Building className="w-3.5 h-3.5 text-gray-500 shrink-0" />
                <span className="truncate">{currentContact?.company || 'Empresa não informada'}</span>
              </div>
              <div className="flex items-center space-x-2 text-gray-300">
                <Mail className="w-3.5 h-3.5 text-gray-500 shrink-0" />
                <span className="truncate">{currentContact?.email || 'email@exemplo.com'}</span>
              </div>
            </div>

            {/* Tags */}
            <div className="space-y-1 text-xs">
              <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Etiquetas</span>
              <div className="flex flex-wrap gap-1">
                {(currentContact?.tags || []).map((t, idx) => (
                  <span key={idx} className="px-2 py-0.5 rounded-md bg-indigo-500/20 text-indigo-300 text-[10px] font-medium border border-indigo-500/30">
                    {t}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: ENVIAR PRODUTO DO CATÁLOGO */}

      {catalogModalOpen && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#111827] border border-[#1E293B] rounded-2xl w-full max-w-lg p-5 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between pb-3 border-b border-[#1E293B]">
              <div className="flex items-center space-x-2 text-emerald-400">
                <ShoppingBag className="w-5 h-5" />
                <h3 className="text-sm font-bold text-white">Compartilhar Produto do Catálogo</h3>
              </div>
              <button onClick={() => setCatalogModalOpen(false)} className="text-gray-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 max-h-80 overflow-y-auto pr-1">
              {products.map(prod => (
                <div
                  key={prod.id}
                  onClick={() => handleSendProduct(prod)}
                  className="p-3 rounded-xl bg-[#0F172A] border border-[#1E293B] hover:border-emerald-500 cursor-pointer transition space-y-2 flex flex-col justify-between"
                >
                  <img
                    src={resolveProductImageSrc(prod.id, prod.imageUrl)}
                    alt={prod.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-24 object-cover rounded-lg"
                  />
                  <div>
                    <h4 className="font-bold text-white text-xs line-clamp-1">{prod.title}</h4>
                    <p className="text-emerald-400 font-bold text-sm mt-0.5">R$ {prod.price.toFixed(2)}</p>
                  </div>
                  <button className="w-full py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-[10px]">
                    Enviar ao Cliente
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: BOTÕES INTERATIVOS */}

      {interactiveModalOpen && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#111827] border border-[#1E293B] rounded-2xl w-full max-w-md p-5 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between pb-3 border-b border-[#1E293B]">
              <div className="flex items-center space-x-2 text-amber-400">
                <MousePointerClick className="w-5 h-5" />
                <h3 className="text-sm font-bold text-white">Enviar Mensagem Interativa com Botões</h3>
              </div>
              <button onClick={() => setInteractiveModalOpen(false)} className="text-gray-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-gray-400 mb-1">Texto da Mensagem</label>
                <input
                  type="text"
                  value={interHeader}
                  onChange={e => setInterHeader(e.target.value)}
                  className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                />
              </div>

              <div>
                <label className="block text-gray-400 mb-1">Texto do Botão 1</label>
                <input
                  type="text"
                  value={interBtn1}
                  onChange={e => setInterBtn1(e.target.value)}
                  className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                />
              </div>

              <div>
                <label className="block text-gray-400 mb-1">Texto do Botão 2</label>
                <input
                  type="text"
                  value={interBtn2}
                  onChange={e => setInterBtn2(e.target.value)}
                  className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                />
              </div>

              <button
                onClick={handleSendInteractiveButtons}
                className="w-full py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold shadow"
              >
                Disparar Botões
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Transfer Agent Modal */}
      {showTransferModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#111827] border border-[#1E293B] rounded-2xl w-full max-w-sm p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-bold text-white">Transferir Atendimento</h3>
              <button onClick={() => setShowTransferModal(false)} className="text-gray-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1.5 max-h-60 overflow-y-auto">
              {users.map(u => (
                <button
                  key={u.id}
                  onClick={() => handleTransfer(u)}
                  className="w-full flex items-center space-x-3 p-2.5 rounded-lg bg-[#0F172A] hover:bg-[#1E293B] border border-[#1E293B] text-left transition"
                >
                  <SafeAvatar name={u.name} src={u.avatar} size="md" />
                  <div>
                    <p className="text-xs font-semibold text-white">{u.name}</p>
                    <p className="text-[10px] text-gray-400 capitalize">{u.role.replace('_', ' ')}</p>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
