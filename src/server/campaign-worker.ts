import type { Campaign, Contact, SystemSettings } from '../types/index.ts';
import type { EventBus } from './whatsapp/observability.ts';
import type { IWhatsAppProvider } from './whatsapp/types.ts';

export interface CampaignWorkerStore {
  getCampaigns(): Promise<Campaign[]>;
  getCampaign?(id: string): Promise<Campaign | null>;
  claimCampaign?(id: string): Promise<Campaign | null>;
  cancelStaleCampaign?(id: string, cutoffIso: string): Promise<Campaign | null>;
  updateCampaign(id: string, updates: Partial<Campaign>): Promise<Campaign | null>;
  recalculateCampaignStats(campaignId: string): Promise<Campaign | null>;
  getContacts(): Promise<Contact[]>;
  getSettings(): Promise<SystemSettings>;
  addLog(
    level: 'info' | 'warn' | 'error',
    module: 'baileys' | 'webhook' | 'crm' | 'auth' | 'automation' | 'ai' | 'campaign',
    message: string,
    details?: unknown,
  ): Promise<unknown>;
}

export function personalizeCampaignMessage(template: string, contact: Contact): string {
  const firstName = (contact.name || '').trim().split(/\s+/)[0] || 'cliente';
  return template
    .replace(/\{\{\s*nome\s*\}\}/gi, contact.name || firstName)
    .replace(/\{\{\s*primeiro_nome\s*\}\}/gi, firstName)
    .replace(/\{\{\s*empresa\s*\}\}/gi, contact.company || '');
}

export function filterEligibleCampaignContacts(contacts: Contact[], targetTags: string[]): Contact[] {
  return contacts.filter(
    (c) =>
      c.optInStatus === 'OPT_IN' &&
      Boolean(c.optInDate) &&
      Boolean(c.optInSource?.trim()) &&
      (c.optInSource || '').trim().toLowerCase() !== 'whatsapp inbound' &&
      (targetTags.length === 0 || targetTags.some((tag) => c.tags.includes(tag))),
  );
}

export class CampaignWorker {
  private readonly activeJobs = new Map<string, { cancelled: boolean }>();
  private readonly delayFn: (ms: number) => Promise<void>;

  constructor(
    private readonly provider: Pick<IWhatsAppProvider, 'isConnected' | 'sendMessage'>,
    private readonly store: CampaignWorkerStore,
    private readonly eventBus: Pick<EventBus, 'broadcast'>,
    options: { delayFn?: (ms: number) => Promise<void> } = {},
  ) {
    this.delayFn = options.delayFn || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  isRunning(campaignId: string): boolean {
    return this.activeJobs.has(campaignId);
  }

  async recoverStaleRunningCampaigns(): Promise<number> {
    const campaigns = await this.store.getCampaigns();
    const cutoffIso = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    let recovered = 0;
    for (const camp of campaigns) {
      if (camp.status !== 'running' || this.activeJobs.has(camp.id)) continue;
      const lastUpdate = new Date(camp.updatedAt || camp.createdAt).getTime();
      if (Number.isFinite(lastUpdate) && lastUpdate >= Date.parse(cutoffIso)) continue;

      const stopped = this.store.cancelStaleCampaign
        ? await this.store.cancelStaleCampaign(camp.id, cutoffIso)
        : await this.store.updateCampaign(camp.id, { status: 'cancelled' });
      if (!stopped) continue;

      await this.store.addLog(
        'warn',
        'campaign',
        `Campanha "${camp.name}" estava sem progresso há mais de 10 minutos e foi marcada como cancelada. Confira o histórico antes de criar um novo disparo.`,
      );
      recovered++;
    }
    return recovered;
  }

  async enqueue(campaignId: string): Promise<Campaign> {
    const camp = (await this.store.getCampaigns()).find((c) => c.id === campaignId);
    if (!camp) {
      throw new Error('Campanha não encontrada');
    }
    if (this.activeJobs.has(camp.id) || camp.status === 'running' || camp.status === 'completed' || camp.status === 'cancelled') {
      throw new Error('Esta campanha já foi iniciada, concluída ou cancelada; crie uma nova campanha para um novo disparo');
    }
    if (!this.provider.isConnected(camp.instanceId)) {
      throw new Error('A instância WhatsApp da campanha não está conectada');
    }

    const jobState = { cancelled: false };
    this.activeJobs.set(camp.id, jobState);

    let running: Campaign | null;
    try {
      // PostgreSQL atomically grants one worker ownership of this campaign.
      running = this.store.claimCampaign
        ? await this.store.claimCampaign(camp.id)
        : await this.store.updateCampaign(camp.id, { status: 'running' });
      if (!running) throw new Error('Esta campanha já foi iniciada em outra execução ou não está mais disponível.');
    } catch (error) {
      this.activeJobs.delete(camp.id);
      throw error;
    }
    this.eventBus.broadcast('campaign.updated', running);

    void this.runCampaignJob(running, jobState)
      .catch(async (error: unknown) => {
        console.error(`[CampaignWorker] Falha inesperada na campanha ${camp.id}:`, error);
        try {
          const stopped = await this.store.updateCampaign(camp.id, { status: 'cancelled' });
          if (stopped) this.eventBus.broadcast('campaign.updated', stopped);
          await this.store.addLog(
            'error',
            'campaign',
            `Campanha "${camp.name}" interrompida por erro inesperado. Revise as mensagens já registradas antes de criar outro disparo.`,
            { error: error instanceof Error ? error.message : String(error) },
          );
        } catch (persistError) {
          console.error('[CampaignWorker] Não foi possível persistir a falha da campanha:', persistError);
        }
      })
      .finally(() => {
        if (this.activeJobs.get(camp.id) === jobState) {
          this.activeJobs.delete(camp.id);
        }
      });

    return running;
  }

  async cancel(campaignId: string): Promise<Campaign | null> {
    const job = this.activeJobs.get(campaignId);
    if (job) {
      job.cancelled = true;
    }
    const updated = await this.store.updateCampaign(campaignId, { status: 'cancelled' });
    if (updated) {
      this.eventBus.broadcast('campaign.updated', updated);
      await this.store.addLog('warn', 'campaign', `Campanha "${updated.name}" cancelada.`);
    }
    return updated;
  }

  private async runCampaignJob(camp: Campaign, jobState: { cancelled: boolean }): Promise<void> {
    const allContacts = await this.store.getContacts();
    const eligibleContacts = filterEligibleCampaignContacts(allContacts, camp.targetTags || []);
    const settings = await this.store.getSettings().catch(() => ({ campaignDelayMs: 3500 }));
    const baseDelayMs = Math.max(0, Number(settings.campaignDelayMs ?? 3500));

    let sent = 0;
    let failed = 0;
    let interrupted = false;

    for (let i = 0; i < eligibleContacts.length; i++) {
      if (jobState.cancelled) {
        break;
      }
      // Read the persisted state so cancellation from another Cloud Run instance is observed.
      if (this.store.getCampaign) {
        const persisted = await this.store.getCampaign(camp.id);
        if (!persisted || persisted.status !== 'running') {
          jobState.cancelled = true;
          break;
        }
      }

      const contact = eligibleContacts[i];
      if (!this.provider.isConnected(camp.instanceId)) {
        failed++;
        interrupted = true;
        await this.store.addLog(
          'error',
          'campaign',
          `Campanha "${camp.name}" interrompida: instância desconectou durante a fila.`,
        );
        break;
      }

      try {
        await this.provider.sendMessage({
          instanceId: camp.instanceId,
          to: contact.whatsappJid || contact.phone,
          text: personalizeCampaignMessage(camp.message, contact),
          type: 'text',
          campaignId: camp.id,
        });
        sent++;
      } catch (err) {
        failed++;
        await this.store.addLog(
          'error',
          'campaign',
          `Falha no envio da campanha "${camp.name}" para o contato ${contact.id}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }

      const progress = await this.store.updateCampaign(camp.id, {
        sentCount: sent,
        failedCount: failed,
        audienceCount: eligibleContacts.length,
      });
      if (progress) {
        this.eventBus.broadcast('campaign.updated', progress);
      }

      if (i < eligibleContacts.length - 1 && !jobState.cancelled && baseDelayMs > 0) {
        const jitter = Math.round(baseDelayMs * (0.85 + Math.random() * 0.3));
        await this.delayFn(jitter);
      }
    }

    await this.store.recalculateCampaignStats(camp.id);
    const finalStatus: Campaign['status'] = jobState.cancelled || interrupted ? 'cancelled' : 'completed';
    const updated = await this.store.updateCampaign(camp.id, {
      status: finalStatus,
      sentCount: sent,
      failedCount: failed,
      audienceCount: eligibleContacts.length,
    });
    if (updated) {
      this.eventBus.broadcast('campaign.updated', updated);
      await this.store.addLog(
        'info',
        'campaign',
        `Campanha "${camp.name}" ${interrupted ? 'interrompida por desconexão' : finalStatus === 'cancelled' ? 'cancelada' : 'concluída'}: ${sent} aceitas pelo socket, ${failed} falhas.`,
      );
    }
  }
}
