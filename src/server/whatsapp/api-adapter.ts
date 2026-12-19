import { Router, type Response } from 'express';
import { requireAuth, requirePermission, type AuthRequest } from '../../middleware/auth.ts';
import { canAccessAssignedRecord } from '../auth-helpers.ts';
import type { CrmOrchestrator, OrchestratorRepository } from '../crm-orchestrator.ts';
import { ConnectionAttemptConflictError } from './session-manager.ts';
import { InvalidRecipientError } from './recipient-resolver.ts';
import { InstanceNotConnectedError, WhatsAppRejectedMessageError } from './message-service.ts';
import type { IWhatsAppProvider } from './types.ts';

export interface WhatsAppApiAdapterDeps {
  provider: IWhatsAppProvider;
  db: OrchestratorRepository;
  orchestrator: CrmOrchestrator;
}

export function createWhatsAppApiRouter(deps: WhatsAppApiAdapterDeps): Router {
  const { provider, db, orchestrator } = deps;
  const router = Router();

  const ensureRecipientAccess = async (
    req: AuthRequest,
    res: Response,
    conversationId: string,
    instanceId: string,
    recipient: string
  ): Promise<boolean> => {
    if (!conversationId) {
      res.status(400).json({ error: 'conversationId é obrigatório para enviar mensagens em um atendimento.' });
      return false;
    }
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : typeof req.body?.projectId === 'string' ? req.body.projectId : 'whatsbot';
    const conversation = await db.getConversation(conversationId, projectId);
    if (!conversation) {
      res.status(404).json({ error: 'Conversa não encontrada.' });
      return false;
    }
    if (conversation.instanceId !== instanceId) {
      res.status(409).json({ error: 'A instância informada não pertence a esta conversa. Atualize o atendimento antes de enviar.' });
      return false;
    }
    const expectedRecipient = conversation.whatsappJid || conversation.contactPhone;
    const normalizeDigits = (value: string) => value.replace(/\D/g, '');
    const sameRecipient = expectedRecipient === recipient || (
      !expectedRecipient.includes('@') && !expectedRecipient.startsWith('LID:') &&
      !recipient.includes('@') && !recipient.startsWith('LID:') &&
      normalizeDigits(expectedRecipient) === normalizeDigits(recipient)
    );
    if (!sameRecipient) {
      res.status(409).json({ error: 'O destinatário informado não corresponde ao contato desta conversa.' });
      return false;
    }
    if (req.auth?.user && !canAccessAssignedRecord(req.auth.user, conversation.assignedAgentId)) {
      res.status(403).json({ error: 'Esta conversa está atribuída a outro atendente.' });
      return false;
    }
    return true;
  };

  const mergeInstanceWithRuntime = async (instanceId: string, projectId = 'whatsbot') => {
    const record = await db.getInstance(instanceId, projectId);
    if (!record) return null;
    const runtime = provider.getInstanceState(instanceId);
    return {
      ...record,
      status: runtime.status,
      qrCode: runtime.qrCode,
      qrExpiresAt: runtime.qrExpiresAt,
      pairingCode: runtime.pairingCode,
      pairingMethod: runtime.pairingMethod,
      phone: runtime.phone || record.phone,
      whatsappJid: runtime.whatsappJid || record.whatsappJid,
      profileName: runtime.profileName || record.profileName,
      failureReason: runtime.failureReason,
      errorCode: runtime.errorCode,
      reconnectAttempt: runtime.reconnectAttempt ?? 0,
      lastConnectedAt: runtime.lastConnectedAt || record.lastConnectedAt
    };
  };

  // --- Customer-facing agent roster, isolated by project ---
  router.get('/projects/:projectId/customer-agents', requirePermission('instances', 'read'), async (req, res) => {
    try {
      const project = (await db.getProjects()).find((item) => item.id === req.params.projectId);
      if (!project) return res.status(404).json({ error: 'Projeto não encontrado' });
      res.json(await db.getWhatsAppProjectAgentConfigs(req.params.projectId));
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Falha ao listar agentes do projeto' });
    }
  });

  router.put('/projects/:projectId/customer-agents/:agentId', requirePermission('instances', 'write'), async (req: AuthRequest, res) => {
    try {
      const project = (await db.getProjects()).find((item) => item.id === req.params.projectId);
      if (!project) return res.status(404).json({ error: 'Projeto não encontrado' });
      const allowedRoles = ['frontdesk', 'sales', 'support', 'specialist'];
      if (req.body?.channelRole !== undefined && !allowedRoles.includes(req.body.channelRole)) return res.status(400).json({ error: 'channelRole inválido' });
      const keywords = Array.isArray(req.body?.intentKeywords) ? req.body.intentKeywords.filter((value: unknown) => typeof value === 'string').map((value: string) => value.trim()).filter(Boolean) : undefined;
      await db.updateWhatsAppProjectAgent(req.params.projectId, req.params.agentId, {
        enabled: typeof req.body?.enabled === 'boolean' ? req.body.enabled : undefined,
        channelRole: req.body?.channelRole, intentKeywords: keywords,
        priority: Number.isFinite(Number(req.body?.priority)) ? Number(req.body.priority) : undefined,
      });
      res.json({ message: 'Configuração do agente atualizada', agents: await db.getWhatsAppProjectAgentConfigs(req.params.projectId) });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Falha ao atualizar agente do projeto' });
    }
  });
  // --- Project bindings for the shared WhatsApp channel ---
  router.get('/instances/:id/projects', requirePermission('instances', 'read'), async (req, res) => {
    try {
      if (!(await db.getInstance(req.params.id))) return res.status(404).json({ error: 'Instância não encontrada' });
      res.json(await db.getWhatsAppProjectChannels(req.params.id));
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Falha ao listar projetos do canal' });
    }
  });

  router.put('/instances/:id/projects', requirePermission('instances', 'write'), async (req: AuthRequest, res) => {
    try {
      if (!(await db.getInstance(req.params.id))) return res.status(404).json({ error: 'Instância não encontrada' });
      const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId.trim() : '';
      if (!projectId) return res.status(400).json({ error: 'projectId é obrigatório' });
      const project = (await db.getProjects()).find((item) => item.id === projectId);
      if (!project) return res.status(404).json({ error: 'Projeto não encontrado ou inativo' });
      const aliases = Array.isArray(req.body?.routingAliases) ? req.body.routingAliases.filter((value: unknown) => typeof value === 'string').map((value: string) => value.trim()).filter(Boolean) : [];
      const keywords = Array.isArray(req.body?.routingKeywords) ? req.body.routingKeywords.filter((value: unknown) => typeof value === 'string').map((value: string) => value.trim()).filter(Boolean) : [];
      await db.upsertWhatsAppProjectChannel({ instanceId: req.params.id, projectId, enabled: req.body?.enabled !== false, isDefault: req.body?.isDefault === true, routingAliases: aliases, routingKeywords: keywords, routingPriority: Number.isFinite(Number(req.body?.routingPriority)) ? Number(req.body.routingPriority) : 100 });
      res.json({ message: 'Vínculo do projeto atualizado', projects: await db.getWhatsAppProjectChannels(req.params.id) });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Falha ao configurar projeto no canal' });
    }
  });

  router.delete('/instances/:id/projects/:projectId', requirePermission('instances', 'write'), async (req, res) => {
    try {
      if (!(await db.getInstance(req.params.id))) return res.status(404).json({ error: 'Instância não encontrada' });
      await db.deleteWhatsAppProjectChannel(req.params.id, req.params.projectId);
      res.json({ message: 'Projeto desvinculado do canal', projects: await db.getWhatsAppProjectChannels(req.params.id) });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Falha ao desvincular projeto' });
    }
  });
  router.get('/instances/all', requirePermission('instances', 'write'), async (_req, res) => {
    try {
      res.json(await db.getAllInstances());
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Falha ao listar conexões WhatsApp' });
    }
  });
  router.get('/instances', async (req, res) => {
    try {
      const requestedProjectId = typeof req.query.projectId === 'string' ? req.query.projectId : 'whatsbot';
      const records = await db.getInstances(requestedProjectId);
      const merged = await Promise.all(
        records.map(async (inst) => {
          const runtime = provider.getInstanceState(inst.id);
          return {
            ...inst,
            status: runtime.status,
            qrCode: runtime.qrCode,
            qrExpiresAt: runtime.qrExpiresAt,
            pairingCode: runtime.pairingCode,
            pairingMethod: runtime.pairingMethod,
            phone: runtime.phone || inst.phone,
            whatsappJid: runtime.whatsappJid || inst.whatsappJid,
            profileName: runtime.profileName || inst.profileName,
            failureReason: runtime.failureReason,
            errorCode: runtime.errorCode,
            reconnectAttempt: runtime.reconnectAttempt ?? 0,
            lastConnectedAt: runtime.lastConnectedAt || inst.lastConnectedAt
          };
        })
      );
      res.json(merged);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Falha ao listar instâncias';
      res.status(500).json({ error: message });
    }
  });

  router.post('/instances', requirePermission('instances', 'write'), async (req: AuthRequest, res) => {
    try {
      const { name, phone, projectId } = req.body;
      if (!name || !String(name).trim()) {
        return res.status(400).json({ error: 'Nome da instância é obrigatório' });
      }
      const userId = req.auth?.dbUser?.id;
      const inst = await db.createInstance({ name, provider: 'baileys', phone, projectId: typeof projectId === 'string' ? projectId : 'whatsbot', userId });
      res.status(201).json((await mergeInstanceWithRuntime(inst.id, typeof projectId === 'string' ? projectId : 'whatsbot')) || inst);
    } catch (err: any) {
      const message = err.message || 'Falha ao criar instância';
      if (message.includes('Já existe uma instância') || message.includes('already exists')) {
        return res.status(409).json({ error: message });
      }
      if (message.includes('pelo menos 2 caracteres')) {
        return res.status(400).json({ error: message });
      }
      await db.addLog('error', 'baileys', `Falha ao criar instância: ${message}`);
      return res.status(500).json({ error: message });
    }
  });

  router.get('/instances/:id', async (req, res) => {
    try {
      const merged = await mergeInstanceWithRuntime(req.params.id, typeof req.query.projectId === 'string' ? req.query.projectId : 'whatsbot');
      if (!merged) return res.status(404).json({ error: 'Instância não encontrada' });
      res.json(merged);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Falha ao buscar instância';
      res.status(500).json({ error: message });
    }
  });

  router.get('/instances/:id/status', async (req, res) => {
    try {
      const record = await db.getInstance(req.params.id, typeof req.query.projectId === 'string' ? req.query.projectId : 'whatsbot');
      if (!record) return res.status(404).json({ error: 'Instância não encontrada' });
      const snapshot = provider.getInstanceState(req.params.id);
      res.json(snapshot);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Falha ao consultar status';
      res.status(500).json({ error: message });
    }
  });

  const handleStartConnection = async (instanceId: string, res: any, forceQr = false) => {
    try {
      const record = await db.getInstance(instanceId);
      if (!record) {
        return res.status(404).json({ error: 'Instância não encontrada' });
      }

      const currentState = provider.getInstanceState(instanceId);
      if (currentState.status === 'connected') {
        return res.status(200).json({
          instanceId,
          status: 'connected',
          attemptId: currentState.attemptId
        });
      }

      const result = await provider.connect(instanceId, {
        forceQr: forceQr || currentState.status === 'pairing'
      });
      return res.status(202).json(result);
    } catch (err: any) {
      if (err instanceof ConnectionAttemptConflictError) {
        return res.status(409).json({ error: err.message, code: err.code });
      }
      return res.status(500).json({ error: err.message || 'Falha ao iniciar conexão Baileys' });
    }
  };

  router.get('/instances/:id/qrcode', requirePermission('instances', 'write'), (req, res) => {
    void handleStartConnection(req.params.id, res, req.query?.force === 'true');
  });

  router.post('/instances/:id/connect', requirePermission('instances', 'write'), (req, res) => {
    void handleStartConnection(req.params.id, res, Boolean(req.body?.forceQr));
  });

  router.post('/instances/:id/pairing-code', requirePermission('instances', 'write'), async (req, res) => {
    try {
      const record = await db.getInstance(req.params.id);
      if (!record) return res.status(404).json({ error: 'Instância não encontrada' });

      const phoneNumber = req.body?.phoneNumber || req.body?.phone;
      if (!phoneNumber) {
        return res.status(400).json({ error: 'phoneNumber é obrigatório para gerar código de pareamento.' });
      }

      const result = await provider.requestPairingCode(req.params.id, String(phoneNumber));
      return res.status(200).json(result);
    } catch (err: any) {
      const message = err?.message || 'Falha ao solicitar código de pareamento';
      const isConflict = message.includes('já está conectada') || message.includes('já possui credenciais');
      const isBadInput = message.includes('número de telefone válido');
      return res.status(isConflict ? 409 : isBadInput ? 400 : 500).json({
        error: message,
        code: isConflict ? 'PAIRING_CONFLICT' : isBadInput ? 'INVALID_PHONE_NUMBER' : 'PAIRING_CODE_FAILED'
      });
    }
  });

  router.post('/instances/:id/disconnect', requirePermission('instances', 'write'), async (req, res) => {
    try {
      const record = await db.getInstance(req.params.id);
      if (!record) return res.status(404).json({ error: 'Instância não encontrada' });
      const snapshot = await provider.disconnect(req.params.id);
      res.json({ message: 'Instância desconectada com sucesso', state: snapshot });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/instances/:id/restart', requirePermission('instances', 'write'), async (req, res) => {
    try {
      const record = await db.getInstance(req.params.id);
      if (!record) return res.status(404).json({ error: 'Instância não encontrada' });
      const result = await provider.restart(req.params.id);
      res.status(202).json({ message: 'Reinício da instância iniciado', ...result });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.delete('/instances/:id', requirePermission('instances', 'write'), async (req, res) => {
    try {
      if (!(await db.getInstance(req.params.id))) {
        return res.status(404).json({ error: 'Instância não encontrada' });
      }
      await provider.removeInstance(req.params.id);
      await db.deleteProviderMessagesByInstance(req.params.id);
      const success = await db.deleteInstance(req.params.id, typeof req.query.projectId === 'string' ? req.query.projectId : 'whatsbot');
      if (!success) return res.status(404).json({ error: 'Instância não encontrada' });
      res.json({ message: 'Instância removida com sucesso' });
    } catch (err: any) {
      console.error(`[API] Failed to delete WhatsApp instance ${req.params.id}:`, err);
      res.status(500).json({ error: 'Falha ao encerrar e excluir a instância' });
    }
  });

  // --- Messages (Baileys) ---
  router.post('/messages/send', requirePermission('contacts', 'write'), async (req: AuthRequest, res) => {
    try {
      const { conversationId, instanceId, to, text, content, type, mediaUrl, fileName } = req.body;
      const messageContent = text || content;
      if (!instanceId || !to || (!messageContent && !mediaUrl)) {
        return res.status(400).json({ error: 'Campos instanceId, to e text/mediaUrl são obrigatórios' });
      }
      if (!(await ensureRecipientAccess(req, res, conversationId, instanceId, to))) return;
      const msg = await provider.sendMessage({
        instanceId,
        to,
        text: messageContent || '',
        type: type || 'text',
        mediaUrl,
        fileName
      });
      res.status(201).json(msg);
    } catch (err: any) {
      const notConnected = err instanceof InstanceNotConnectedError;
      const invalidRecipient = err instanceof InvalidRecipientError;
      const rejected = err instanceof WhatsAppRejectedMessageError;
      res.status(notConnected ? 409 : rejected ? 422 : 400).json({
        error: err.message,
        ackCode: rejected ? err.ackCode : undefined,
        code: notConnected
          ? 'WHATSAPP_INSTANCE_NOT_CONNECTED'
          : invalidRecipient
          ? 'INVALID_RECIPIENT'
          : rejected
          ? 'WHATSAPP_MESSAGE_REJECTED'
          : 'MESSAGE_SEND_FAILED'
      });
    }
  });

  router.post('/messages/send-product', requirePermission('contacts', 'write'), async (req: AuthRequest, res) => {
    try {
      const { conversationId, instanceId, to, productId } = req.body;
      if (!instanceId || !to || !productId) {
        return res.status(400).json({ error: 'instanceId, to e productId são obrigatórios' });
      }
      if (!(await ensureRecipientAccess(req, res, conversationId, instanceId, to))) return;
      const prod = await db.getProduct(productId);
      if (!prod) {
        return res.status(404).json({ error: 'Produto não encontrado no catálogo' });
      }
      const msg = await provider.sendMessage({
        instanceId,
        to,
        type: 'product',
        text: `Produto: ${prod.title}`,
        productData: {
          productId: prod.id,
          title: prod.title,
          price: prod.price,
          currency: prod.currency,
          imageUrl: prod.imageUrl,
          description: prod.description
        }
      });
      res.status(201).json(msg);
    } catch (err: any) {
      const notConnected = err instanceof InstanceNotConnectedError;
      const invalidRecipient = err instanceof InvalidRecipientError;
      const rejected = err instanceof WhatsAppRejectedMessageError;
      res.status(notConnected ? 409 : rejected ? 422 : 400).json({
        error: err.message,
        ackCode: rejected ? err.ackCode : undefined,
        code: notConnected
          ? 'WHATSAPP_INSTANCE_NOT_CONNECTED'
          : invalidRecipient
          ? 'INVALID_RECIPIENT'
          : rejected
          ? 'WHATSAPP_MESSAGE_REJECTED'
          : 'MESSAGE_SEND_FAILED'
      });
    }
  });

  router.post('/messages/send-interactive', requirePermission('contacts', 'write'), async (req: AuthRequest, res) => {
    try {
      const { conversationId, instanceId, to, interactiveData } = req.body;
      if (!instanceId || !to || !interactiveData) {
        return res.status(400).json({ error: 'instanceId, to e interactiveData são obrigatórios' });
      }
      if (!(await ensureRecipientAccess(req, res, conversationId, instanceId, to))) return;
      const msg = await provider.sendMessage({
        instanceId,
        to,
        type: 'interactive',
        text: interactiveData.header || 'Escolha uma opção:',
        interactiveData
      });
      res.status(201).json(msg);
    } catch (err: any) {
      const notConnected = err instanceof InstanceNotConnectedError;
      const invalidRecipient = err instanceof InvalidRecipientError;
      const rejected = err instanceof WhatsAppRejectedMessageError;
      res.status(notConnected ? 409 : rejected ? 422 : 400).json({
        error: err.message,
        ackCode: rejected ? err.ackCode : undefined,
        code: notConnected
          ? 'WHATSAPP_INSTANCE_NOT_CONNECTED'
          : invalidRecipient
          ? 'INVALID_RECIPIENT'
          : rejected
          ? 'WHATSAPP_MESSAGE_REJECTED'
          : 'MESSAGE_SEND_FAILED'
      });
    }
  });

  router.post('/messages/simulate-incoming', requireAuth(['super_admin', 'admin']), async (req, res) => {
    try {
      const { instanceId, from, name, content, type, mediaUrl } = req.body;
      if (!instanceId || !from || !content) {
        return res.status(400).json({ error: 'Campos instanceId, from e content são obrigatórios' });
      }
      const isLid = String(from).includes('@lid');
      const chatJid = String(from).includes('@') ? String(from) : `${String(from).replace(/\D/g, '')}@s.whatsapp.net`;
      const displayPhone = isLid ? `LID:${chatJid.split('@')[0]}` : chatJid.split('@')[0];

      const msg = await orchestrator.handleIncomingConversationMessage({
        instanceId,
        chatJid,
        senderPhone: isLid ? undefined : displayPhone,
        displayPhone,
        pushName: name || 'Contato Teste',
        content,
        type: type || 'text',
        mediaUrl
      });
      res.status(201).json(msg);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/messages/:conversationId', async (req: AuthRequest, res) => {
    try {
      const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : 'whatsbot';
      const conversation = await db.getConversation(req.params.conversationId, projectId);
      if (!conversation) return res.status(404).json({ error: 'Conversa não encontrada' });
      if (req.auth?.user && !canAccessAssignedRecord(req.auth.user, conversation.assignedAgentId)) {
        return res.status(403).json({ error: 'Esta conversa está atribuída a outro atendente.' });
      }
      const msgs = await db.getMessages(req.params.conversationId, projectId);
      res.json(msgs);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Falha ao buscar mensagens';
      res.status(500).json({ error: message });
    }
  });

  return router;
}
