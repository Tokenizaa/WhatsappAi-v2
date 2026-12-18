import React, { useState } from 'react';
import { 
  Code2, 
  Copy, 
  Check, 
  Terminal, 
  ExternalLink, 
  Server, 
  Zap, 
  Layers, 
  BookOpen,
  Send,
  Smartphone
} from 'lucide-react';

export const SdkDocsView: React.FC = () => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'sdk' | 'rest' | 'examples'>('sdk');

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const sdkCode = `/**
 * Cliente REST de exemplo para WhatsBot
 * Copie este cliente para seu projeto e forneça um Firebase ID Token ou uma chave administrativa wbk_
 */

export interface WAClientConfig {
  baseUrl: string;
  accessToken: string; // Firebase ID Token ou chave administrativa wbk_
}

export class WhatsAppClient {
  private baseUrl: string;
  private accessToken: string;

  constructor(config: WAClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\\/$/, '');
    this.accessToken = config.accessToken;
  }

  private async request(endpoint: string, options: RequestInit = {}) {
    const res = await fetch(\`\${this.baseUrl}\${endpoint}\`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': \`Bearer \${this.accessToken}\`,
        ...options.headers,
      },
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(err.error || 'Erro na requisição');
    }
    return res.json();
  }

  // --- MENSAGENS ---
  public messages = {
    send: (params: { instanceId: string; to: string; text: string; mediaUrl?: string }) =>
      this.request('/api/messages/send', {
        method: 'POST',
        body: JSON.stringify(params),
      }),
    list: (conversationId: string) =>
      this.request(\`/api/messages/\${conversationId}\`),
  };

  // --- CONTATOS ---
  public contacts = {
    create: (params: { name: string; phone: string; company?: string; email?: string; tags?: string[] }) =>
      this.request('/api/contacts', {
        method: 'POST',
        body: JSON.stringify(params),
      }),
    list: () => this.request('/api/contacts'),
  };

  // --- CRM & KANBAN ---
  public leads = {
    create: (params: { title: string; stageId: string; value: number; contactName: string; contactPhone: string }) =>
      this.request('/api/leads', {
        method: 'POST',
        body: JSON.stringify(params),
      }),
    move: (leadId: string, stageId: string) =>
      this.request(\`/api/leads/\${leadId}/move\`, {
        method: 'POST',
        body: JSON.stringify({ stageId }),
      }),
    list: () => this.request('/api/leads'),
  };

  // --- INSTÂNCIAS ---
  public instances = {
    create: (name: string) =>
      this.request('/api/instances', {
        method: 'POST',
        body: JSON.stringify({ name }),
      }),
    status: (id: string) =>
      this.request(\`/api/instances/\${id}/status\`),
    connect: (id: string) =>
      this.request(\`/api/instances/\${id}/connect\`, { method: 'POST' }),
    requestPairingCode: (id: string, phoneNumber: string) =>
      this.request(\`/api/instances/\${id}/pairing-code\`, {
        method: 'POST',
        body: JSON.stringify({ phoneNumber }),
      }),
    disconnect: (id: string) =>
      this.request(\`/api/instances/\${id}/disconnect\`, { method: 'POST' }),
    restart: (id: string) =>
      this.request(\`/api/instances/\${id}/restart\`, { method: 'POST' }),
    list: () => this.request('/api/instances'),
  };
}
`;

  const expressExample = `// Exemplo de integração em backend Node.js / Express
import express from 'express';
// Reutilize a classe WhatsAppClient apresentada no exemplo anterior.

const app = express();
app.use(express.json());

const whatsapp = new WhatsAppClient({
  baseUrl: process.env.WA_CONNECT_URL || 'http://localhost:3000',
  accessToken: process.env.WA_ACCESS_TOKEN || 'wbk_sua_chave_administrativa',
});

// Endpoint que recebe notificação de compra e dispara WhatsApp + cria Lead
app.post('/webhook/compra-aprovada', async (req, res) => {
  const { clienteNome, clienteTelefone, valor } = req.body;

  // 1. Enviar mensagem de confirmação no WhatsApp
  await whatsapp.messages.send({
    instanceId: 'inst-vendas',
    to: clienteTelefone,
    text: \`Olá \${clienteNome}! Seu pedido de R$ \${valor} foi aprovado com sucesso! 🚀\`,
  });

  // 2. Mover lead no CRM Kanban para "Fechado Ganho"
  await whatsapp.leads.create({
    title: \`Compra E-commerce - \${clienteNome}\`,
    stageId: 'stage-fechado',
    value: valor,
    contactName: clienteNome,
    contactPhone: clienteTelefone,
  });

  res.json({ success: true });
});

app.listen(4000, () => console.log('Servidor rodando na porta 4000'));
`;

  const nextjsExample = `// Exemplo no Next.js (App Router: app/api/contato/route.ts)
import { NextResponse } from 'next/server';
// Reutilize a classe WhatsAppClient apresentada no exemplo anterior.

const whatsapp = new WhatsAppClient({
  baseUrl: process.env.WA_CONNECT_URL!,
  accessToken: process.env.WA_ACCESS_TOKEN!,
});

export async function POST(req: Request) {
  const { nome, telefone, mensagem } = await req.json();

  // Cria contato na plataforma WA Connect
  const contact = await whatsapp.contacts.create({
    name: nome,
    phone: telefone,
    tags: ['Site Inbound', 'Contato'],
  });

  // Notifica o cliente imediatamente
  await whatsapp.messages.send({
    instanceId: 'inst-vendas',
    to: telefone,
    text: \`Olá \${nome}! Recebemos sua mensagem: "\${mensagem}". Em breve nosso time falará com você.\`,
  });

  return NextResponse.json({ ok: true, contactId: contact.id });
}
`;

  return (
    <div className="h-full flex flex-col bg-[#0B1120] overflow-y-auto p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[#1E293B]">
        <div>
          <div className="flex items-center space-x-2 text-indigo-400 text-xs font-semibold uppercase tracking-wider mb-1">
            <Code2 className="w-3.5 h-3.5" />
            <span>Desenvolvedores & Acoplamento Modular</span>
          </div>
          <h1 className="text-xl font-bold text-white tracking-tight">API REST & cliente Node.js</h1>
          <p className="text-xs text-gray-400 mt-0.5">
            Instale o motor WhatsApp uma única vez e conecte qualquer aplicação externa através da API REST e Webhooks, usando um Firebase ID Token ou uma chave administrativa de API (acesso total).
          </p>
        </div>

        {/* Tab switch */}
        <div className="flex items-center space-x-1 bg-[#111827] border border-[#1E293B] p-1 rounded-xl text-xs">
          <button
            onClick={() => setActiveTab('sdk')}
            className={`px-3 py-1.5 rounded-lg font-medium transition ${
              activeTab === 'sdk' ? 'bg-indigo-600 text-white' : 'text-gray-400 hover:text-white'
            }`}
          >
            Cliente Node.js
          </button>
          <button
            onClick={() => setActiveTab('rest')}
            className={`px-3 py-1.5 rounded-lg font-medium transition ${
              activeTab === 'rest' ? 'bg-indigo-600 text-white' : 'text-gray-400 hover:text-white'
            }`}
          >
            Endpoints REST API
          </button>
          <button
            onClick={() => setActiveTab('examples')}
            className={`px-3 py-1.5 rounded-lg font-medium transition ${
              activeTab === 'examples' ? 'bg-indigo-600 text-white' : 'text-gray-400 hover:text-white'
            }`}
          >
            Exemplos (Express & Next.js)
          </button>
        </div>
      </div>

      {/* Tab 1: SDK View */}
      {activeTab === 'sdk' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Terminal className="w-4 h-4 text-emerald-400" />
                <span>Cliente HTTP TypeScript / JavaScript (exemplo)</span>
              </h2>
              <p className="text-xs text-gray-400">Exemplo para copiar e adaptar; este repositório não publica um pacote npm.</p>
            </div>

            <button
              onClick={() => copyToClipboard(sdkCode, 'sdk')}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-white text-xs font-semibold border border-[#334155] transition"
            >
              {copiedKey === 'sdk' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedKey === 'sdk' ? 'Copiado!' : 'Copiar SDK Completo'}</span>
            </button>
          </div>

          <pre className="p-4 bg-[#0F172A] border border-[#1E293B] rounded-2xl text-[11px] font-mono text-emerald-300 overflow-x-auto max-h-[580px] leading-relaxed shadow-lg">
            {sdkCode}
          </pre>
        </div>
      )}

      {/* Tab 2: REST Endpoints */}
      {activeTab === 'rest' && (
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Instance Endpoints */}
            <div className="bg-[#111827] border border-[#1E293B] rounded-2xl p-4 space-y-2.5">
              <span className="text-[10px] font-bold text-indigo-400 uppercase tracking-wider block">Instâncias WhatsApp</span>
              <div className="space-y-1.5 font-mono text-[11px]">
                <div className="p-2 rounded bg-[#0F172A] border border-[#1E293B] flex items-center justify-between">
                  <span className="text-emerald-400 font-bold">GET</span>
                  <span className="text-gray-300">/api/instances</span>
                </div>
                <div className="p-2 rounded bg-[#0F172A] border border-[#1E293B] flex items-center justify-between">
                  <span className="text-blue-400 font-bold">POST</span>
                  <span className="text-gray-300">/api/instances</span>
                </div>
                <div className="p-2 rounded bg-[#0F172A] border border-[#1E293B] flex items-center justify-between">
                  <span className="text-emerald-400 font-bold">GET</span>
                  <span className="text-gray-300">/api/instances/:id/status</span>
                </div>
                <div className="p-2 rounded bg-[#0F172A] border border-[#1E293B] flex items-center justify-between">
                  <span className="text-emerald-400 font-bold">GET</span>
                  <span className="text-gray-300">/api/instances/:id/qrcode</span>
                </div>
                <div className="p-2 rounded bg-[#0F172A] border border-[#1E293B] flex items-center justify-between">
                  <span className="text-amber-400 font-bold">POST</span>
                  <span className="text-gray-300">/api/instances/:id/connect</span>
                </div>
                <div className="p-2 rounded bg-[#0F172A] border border-[#1E293B] flex items-center justify-between">
                  <span className="text-amber-400 font-bold">POST</span>
                  <span className="text-gray-300">/api/instances/:id/pairing-code</span>
                </div>
                <div className="p-2 rounded bg-[#0F172A] border border-[#1E293B] flex items-center justify-between">
                  <span className="text-amber-400 font-bold">POST</span>
                  <span className="text-gray-300">/api/instances/:id/restart</span>
                </div>
                <div className="p-2 rounded bg-[#0F172A] border border-[#1E293B] flex items-center justify-between">
                  <span className="text-rose-400 font-bold">POST</span>
                  <span className="text-gray-300">/api/instances/:id/disconnect</span>
                </div>
              </div>
            </div>

            {/* Message Endpoints */}
            <div className="bg-[#111827] border border-[#1E293B] rounded-2xl p-4 space-y-2.5">
              <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider block">Mensagens & Envio</span>
              <div className="space-y-1.5 font-mono text-[11px]">
                <div className="p-2 rounded bg-[#0F172A] border border-[#1E293B] flex items-center justify-between">
                  <span className="text-blue-400 font-bold">POST</span>
                  <span className="text-gray-300">/api/messages/send</span>
                </div>
                <div className="p-2 rounded bg-[#0F172A] border border-[#1E293B] flex items-center justify-between">
                  <span className="text-emerald-400 font-bold">GET</span>
                  <span className="text-gray-300">/api/messages/:conversationId</span>
                </div>
                <div className="p-2 rounded bg-[#0F172A] border border-[#1E293B] flex items-center justify-between">
                  <span className="text-purple-400 font-bold">GET</span>
                  <span className="text-gray-300">/api/events (SSE Stream)</span>
                </div>
              </div>
            </div>

            {/* CRM Endpoints */}
            <div className="bg-[#111827] border border-[#1E293B] rounded-2xl p-4 space-y-2.5">
              <span className="text-[10px] font-bold text-amber-400 uppercase tracking-wider block">CRM Leads & Funil</span>
              <div className="space-y-1.5 font-mono text-[11px]">
                <div className="p-2 rounded bg-[#0F172A] border border-[#1E293B] flex items-center justify-between">
                  <span className="text-emerald-400 font-bold">GET</span>
                  <span className="text-gray-300">/api/leads</span>
                </div>
                <div className="p-2 rounded bg-[#0F172A] border border-[#1E293B] flex items-center justify-between">
                  <span className="text-blue-400 font-bold">POST</span>
                  <span className="text-gray-300">/api/leads</span>
                </div>
                <div className="p-2 rounded bg-[#0F172A] border border-[#1E293B] flex items-center justify-between">
                  <span className="text-amber-400 font-bold">POST</span>
                  <span className="text-gray-300">/api/leads/:id/move</span>
                </div>
              </div>
            </div>

            {/* Webhook Endpoints */}
            <div className="bg-[#111827] border border-[#1E293B] rounded-2xl p-4 space-y-2.5">
              <span className="text-[10px] font-bold text-pink-400 uppercase tracking-wider block">Webhooks & Logs</span>
              <div className="space-y-1.5 font-mono text-[11px]">
                <div className="p-2 rounded bg-[#0F172A] border border-[#1E293B] flex items-center justify-between">
                  <span className="text-emerald-400 font-bold">GET</span>
                  <span className="text-gray-300">/api/webhooks</span>
                </div>
                <div className="p-2 rounded bg-[#0F172A] border border-[#1E293B] flex items-center justify-between">
                  <span className="text-blue-400 font-bold">POST</span>
                  <span className="text-gray-300">/api/webhooks</span>
                </div>
                <div className="p-2 rounded bg-[#0F172A] border border-[#1E293B] flex items-center justify-between">
                  <span className="text-emerald-400 font-bold">GET</span>
                  <span className="text-gray-300">/api/webhooks/logs</span>
                </div>
              </div>
            </div>
          </div>

          {/* cURL Example */}
          <div className="bg-[#111827] border border-[#1E293B] rounded-2xl p-5 space-y-3">
            <h3 className="text-xs font-bold text-white">Exemplo de Requisição cURL: Enviar Mensagem</h3>
            <pre className="p-3 bg-[#0F172A] border border-[#1E293B] rounded-xl text-emerald-400 font-mono text-[11px] overflow-x-auto">
{`curl -X POST http://localhost:3000/api/messages/send \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer $WA_ACCESS_TOKEN" \\
  -d '{
    "instanceId": "inst-vendas",
    "to": "5511998877665",
    "text": "Olá! Sua proposta comercial foi gerada pelo sistema WA Connect."
  }'`}
            </pre>
          </div>
        </div>
      )}

      {/* Tab 3: Integration Examples */}
      {activeTab === 'examples' && (
        <div className="space-y-6">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Server className="w-4 h-4 text-indigo-400" />
                <span>Backend Express.js / Node.js</span>
              </h3>
              <button
                onClick={() => copyToClipboard(expressExample, 'express')}
                className="text-xs text-indigo-400 hover:text-indigo-300 flex items-center gap-1"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copiar código</span>
              </button>
            </div>
            <pre className="p-4 bg-[#0F172A] border border-[#1E293B] rounded-2xl text-[11px] font-mono text-emerald-300 overflow-x-auto leading-relaxed">
              {expressExample}
            </pre>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Zap className="w-4 h-4 text-emerald-400" />
                <span>Next.js App Router (app/api/contato/route.ts)</span>
              </h3>
              <button
                onClick={() => copyToClipboard(nextjsExample, 'next')}
                className="text-xs text-indigo-400 hover:text-indigo-300 flex items-center gap-1"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copiar código</span>
              </button>
            </div>
            <pre className="p-4 bg-[#0F172A] border border-[#1E293B] rounded-2xl text-[11px] font-mono text-emerald-300 overflow-x-auto leading-relaxed">
              {nextjsExample}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};
