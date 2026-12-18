import React, { useState, useEffect } from 'react';
import {
  Settings,
  Key,
  Plus,
  Trash2,
  Copy,
  Check,
  ShieldCheck,
  Building,
  Save,
  Server,
  X
} from 'lucide-react';
import { ApiKey, SystemSettings } from '../types';
import { api } from '../services/api';
import { ConfirmModal } from './ConfirmModal';

export const SettingsView: React.FC = () => {
  const [apiKeys, setApiKeys] = useState<ApiKey[]>([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [newKeyModal, setNewKeyModal] = useState(false);
  const [newKeyName, setNewKeyName] = useState('');
  const [generatedKey, setGeneratedKey] = useState<string | null>(null);

  // Persisted system settings
  const [orgName, setOrgName] = useState('Matriz Corporativa - WhatsBot');
  const [timezone, setTimezone] = useState('America/Sao_Paulo');
  const [campaignDelayMs, setCampaignDelayMs] = useState('3500');
  const [isSaved, setIsSaved] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [deleteKeyId, setDeleteKeyId] = useState<string | null>(null);

  useEffect(() => {
    void api.getApiKeys()
      .then(data => setApiKeys(data))
      .catch(err => setSettingsError(err instanceof Error ? err.message : 'Falha ao carregar chaves de API.'));
    void api.getSettings()
      .then((settings: SystemSettings) => {
        setOrgName(settings.orgName);
        setTimezone(settings.timezone);
        setCampaignDelayMs(String(settings.campaignDelayMs));
      })
      .catch(err => setSettingsError(err instanceof Error ? err.message : 'Falha ao carregar configurações.'))
      .finally(() => setSettingsLoading(false));
  }, []);

  const handleSave = async () => {
    setIsSaving(true);
    setSettingsError(null);
    try {
      const saved = await api.updateSettings({
        orgName,
        timezone,
        campaignDelayMs: Number(campaignDelayMs)
      });
      setOrgName(saved.orgName);
      setTimezone(saved.timezone);
      setCampaignDelayMs(String(saved.campaignDelayMs));
      setIsSaved(true);
      setTimeout(() => setIsSaved(false), 2500);
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : 'Falha ao salvar configurações.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKeyName.trim()) return;
    setSettingsError(null);
    try {
      const res = await api.createApiKey(newKeyName.trim(), ['*']);
      setGeneratedKey(res.key);
      const updated = await api.getApiKeys();
      setApiKeys(updated);
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : 'Falha ao criar chave de API.');
    }
  };

  const handleDeleteKey = async (id: string) => {
    setSettingsError(null);
    try {
      await api.deleteApiKey(id);
      const updated = await api.getApiKeys();
      setApiKeys(updated);
      setDeleteKeyId(null);
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : 'Falha ao revogar chave de API.');
    }
  };

  const copyKey = (val: string, id: string) => {
    navigator.clipboard.writeText(val);
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  return (
    <div className="h-full flex flex-col bg-[#0B1120] overflow-y-auto p-6 space-y-6">
      {/* Top Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[#1E293B]">
        <div>
          <div className="flex items-center space-x-2 text-indigo-400 text-xs font-semibold uppercase tracking-wider mb-1">
            <Settings className="w-3.5 h-3.5" />
            <span>Configurações Globais do Sistema</span>
          </div>
          <h1 className="text-xl font-bold text-white tracking-tight">Configurações & Chaves de API</h1>
          <p className="text-xs text-gray-400 mt-0.5">
            Gerencie credenciais de desenvolvedor, dados da organização e parâmetros de conexão do motor Baileys.
          </p>
        </div>

        <button
          onClick={() => void handleSave()}
          disabled={isSaving || settingsLoading}
          className="flex items-center space-x-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow transition disabled:opacity-50"
        >
          {isSaved ? <Check className="w-4 h-4" /> : <Save className="w-4 h-4" />}
          <span>{isSaving ? 'Salvando...' : isSaved ? 'Salvo no banco' : 'Salvar Alterações'}</span>
        </button>
      </div>

      {settingsError && (
        <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-800/50 text-rose-200 text-xs">
          {settingsError}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left: Organization & Security */}
        <div className="space-y-6">
          <div className="bg-[#111827] border border-[#1E293B] rounded-2xl p-5 space-y-4 text-xs">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Building className="w-4 h-4 text-indigo-400" />
              <span>Dados da Organização</span>
            </h2>

            <div>
              <label className="block text-gray-400 mb-1">Nome da Empresa / Tenant</label>
              <input
                type="text"
                value={orgName}
                onChange={e => setOrgName(e.target.value)}
                className="w-full bg-[#0F172A] border border-[#334155] rounded-lg px-3 py-2 text-white"
              />
            </div>

            <div>
              <label className="block text-gray-400 mb-1">Fuso Horário Padrão</label>
              <input
                type="text"
                value={timezone}
                onChange={e => setTimezone(e.target.value)}
                className="w-full bg-[#0F172A] border border-[#334155] rounded-lg px-3 py-2 text-white"
              />
            </div>


          </div>

          {/* Campaign runtime setting */}
          <div className="bg-[#111827] border border-[#1E293B] rounded-2xl p-5 space-y-4 text-xs">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Server className="w-4 h-4 text-emerald-400" />
              <span>Execução de Campanhas</span>
            </h2>
            <div>
              <label className="block text-gray-400 mb-1">Intervalo base entre mensagens (ms)</label>
              <input
                type="number"
                min="1000"
                max="60000"
                step="500"
                value={campaignDelayMs}
                onChange={e => setCampaignDelayMs(e.target.value)}
                className="w-full bg-[#0F172A] border border-[#334155] rounded-lg px-3 py-2 text-white"
              />
              <span className="text-[10px] text-gray-500 mt-1 block">
                Aplicado pelo worker às próximas campanhas. Faixa permitida: 1.000 a 60.000 ms, com variação adicional entre envios.
              </span>
            </div>
            <div className="p-3 rounded-xl bg-[#0F172A] border border-[#1E293B] space-y-1">
              <div className="flex items-center space-x-1.5 text-emerald-400 font-semibold">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Comportamento atual do worker</span>
              </div>
              <p className="text-[11px] text-gray-400 leading-relaxed">
                As campanhas são processadas sequencialmente neste processo. Uma reinicialização interrompe a execução em andamento; o sistema não retoma automaticamente os destinatários.
              </p>
            </div>
          </div>
        </div>

        {/* Right: API Keys Management */}
        <div className="bg-[#111827] border border-[#1E293B] rounded-2xl p-5 space-y-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                  <Key className="w-4 h-4 text-amber-400" />
                  <span>Chaves de API</span>
                </h2>
                <p className="text-xs text-gray-400">Chaves de acesso administrativo total para integrações externas. Use como Bearer token, guarde em segredo e revogue imediatamente se houver exposição. A chave completa será exibida somente uma vez.</p>
              </div>

              <button
                onClick={() => {
                  setGeneratedKey(null);
                  setNewKeyName('');
                  setNewKeyModal(true);
                }}
                className="flex items-center space-x-1 px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-white text-xs font-semibold border border-[#334155] transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Nova Chave</span>
              </button>
            </div>

            {/* Keys List */}
            <div className="space-y-3">
              {apiKeys.map(k => (
                <div key={k.id} className="p-3.5 rounded-xl bg-[#0F172A] border border-[#1E293B] space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="font-semibold text-white">{k.name}</h4>
                      <p className="text-[11px] font-mono text-gray-400 mt-0.5">{k.keyMasked}</p>
                    </div>

                    <button
                      onClick={() => setDeleteKeyId(k.id)}
                      className="p-1.5 text-gray-500 hover:text-rose-400 rounded hover:bg-[#1E293B] transition"
                      title="Revogar chave"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="pt-2 border-t border-[#1E293B] flex items-center justify-between text-[10px] text-gray-400">
                    <span>Permissões: {k.permissions.join(', ')}</span>
                    <span>Criada em: {new Date(k.createdAt).toLocaleDateString('pt-BR')}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* New API Key Modal */}
      {newKeyModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#111827] border border-[#1E293B] rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between pb-3 border-b border-[#1E293B]">
              <div className="flex items-center space-x-2 text-amber-400">
                <Key className="w-5 h-5" />
                <h3 className="text-sm font-bold text-white">Criar Nova Chave de API</h3>
              </div>
              <button onClick={() => setNewKeyModal(false)} className="text-gray-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            {generatedKey ? (
              <div className="space-y-4">
                <div className="p-3.5 rounded-xl bg-emerald-950/40 border border-emerald-800/40 text-emerald-200">
                  <p className="font-semibold mb-1">Chave gerada com sucesso!</p>
                  <p className="text-[11px]">Copie esta chave agora. Por motivos de segurança, ela não será exibida novamente.</p>
                </div>

                <div className="p-3 rounded-xl bg-[#0F172A] border border-[#334155] flex items-center justify-between font-mono text-[11px] text-white">
                  <span className="truncate pr-2">{generatedKey}</span>
                  <button
                    onClick={() => copyKey(generatedKey, 'gen')}
                    className="p-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-gray-300 hover:text-white transition shrink-0"
                  >
                    {copiedKey === 'gen' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>

                <button
                  onClick={() => setNewKeyModal(false)}
                  className="w-full py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
                >
                  Concluir
                </button>
              </div>
            ) : (
              <form onSubmit={handleCreateKey} className="space-y-4">
                <div>
                  <label className="block text-gray-400 mb-1">Nome de Identificação da Chave</label>
                  <input
                    type="text"
                    required
                    value={newKeyName}
                    onChange={e => setNewKeyName(e.target.value)}
                    placeholder="Ex: Integração Backend ERP ou Zapier"
                    className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                  />
                </div>

                <div className="flex items-center justify-end space-x-2 pt-2 border-t border-[#1E293B]">
                  <button
                    type="button"
                    onClick={() => setNewKeyModal(false)}
                    className="px-3 py-1.5 rounded-lg bg-[#1E293B] text-gray-300 hover:text-white"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold shadow"
                  >
                    Gerar Chave
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteKeyId)}
        title="Revogar Chave de API"
        message="Revogar esta chave de API? As próximas requisições que a utilizarem serão recusadas."
        confirmLabel="Revogar"
        onConfirm={() => {
          if (deleteKeyId) void handleDeleteKey(deleteKeyId);
        }}
        onCancel={() => setDeleteKeyId(null)}
      />
    </div>
  );
};
