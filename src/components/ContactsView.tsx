import React, { useState } from 'react';
import { SafeAvatar } from './SafeMedia';
import { 
  Users, 
  Search, 
  Plus, 
  Upload, 
  Download, 
  MessageSquare, 
  Building, 
  Mail, 
  Phone, 
  Tag, 
  Trash2, 
  Edit3, 
  Clock, 
  AlertCircle,
  X,
  FileSpreadsheet
} from 'lucide-react';
import { Contact } from '../types';
import { api } from '../services/api';
import { ConfirmModal } from './ConfirmModal';

interface ContactsViewProps {
  contacts: Contact[];
  projectId?: string;
  onOpenChatWithPhone: (phone: string) => void;
  onRefresh: () => void;
}

export const ContactsView: React.FC<ContactsViewProps> = ({
  contacts,
  projectId = 'whatsbot',
  onOpenChatWithPhone,
  onRefresh
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedTag, setSelectedTag] = useState<string>('all');
  const [newContactModal, setNewContactModal] = useState(false);
  const [importModal, setImportModal] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [csvRaw, setCsvRaw] = useState(`Nome,Telefone,Empresa,Email,Tags
Carlos Drumond,5511991122334,Editora Nacional,carlos@editora.com.br,Enterprise
Renata Vasconcelos,5521998877665,Rede Mídia,renata@midia.com.br,Mídia
Marcos Pontes,5512987654321,Aero Tech,marcos@aerotech.com,Tech`);

  // New Contact form
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState('');
  const [tags, setTags] = useState('');
  const [notes, setNotes] = useState('');

  // Collect all unique tags
  const allTags = Array.from(new Set(contacts.flatMap(c => c.tags || [])));

  const handleCreateContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name || !phone) return;

    await api.createContact({
        projectId,
      name,
      phone,
      email,
      company,
      tags: tags.split(',').map(t => t.trim()).filter(Boolean),
      notes,
      source: 'Cadastro Manual'
    });

    setNewContactModal(false);
    setName('');
    setPhone('');
    setEmail('');
    setCompany('');
    setTags('');
    setNotes('');
    onRefresh();
  };

  const handleDeleteContact = async (id: string) => {
    await api.deleteContact(id);
    setConfirmDeleteId(null);
    onRefresh();
  };

  const handleUpdateConsent = async (
    contact: Contact,
    status: NonNullable<Contact['optInStatus']>
  ) => {
    let source = '';
    if (status === 'OPT_IN') {
      source = window.prompt(
        'Informe a origem verificável do consentimento (ex.: formulário, contrato ou mensagem explícita):',
        contact.optInSource || ''
      )?.trim() || '';
      if (!source) return;
    }

    try {
      await api.updateContact(contact.id, {
        optInStatus: status,
        optInDate: status === 'OPT_IN' ? new Date().toISOString() : '',
        optInSource: status === 'OPT_IN' ? source : ''
      });
      onRefresh();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Não foi possível atualizar o consentimento.');
    }
  };

  const handleImportCsv = async () => {
    const lines = csvRaw.trim().split('\n');
    if (lines.length < 2) return;

    const parsedContacts: Partial<Contact>[] = [];
    // Skip header line
    for (let i = 1; i < lines.length; i++) {
      const parts = lines[i].split(',').map(p => p.trim());
      if (parts[0] && parts[1]) {
        parsedContacts.push({
          name: parts[0],
          phone: parts[1],
          company: parts[2] || '',
          email: parts[3] || '',
          tags: parts[4] ? parts[4].split(';').map(t => t.trim()) : ['Importado CSV'],
          source: 'Importação CSV'
        });
      }
    }

    if (parsedContacts.length > 0) {
      await api.importContacts(parsedContacts);
      setImportModal(false);
      onRefresh();
    }
  };

  const handleExportCsv = () => {
    const headers = ['Nome,Telefone,Email,Empresa,Tags,Origem'];
    const rows = contacts.map(c => `"${c.name}","${c.phone}","${c.email || ''}","${c.company || ''}","${(c.tags || []).join(';')}","${c.source}"`);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers, ...rows].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `contatos_waconnect_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Check for duplicates
  const phoneCounts: Record<string, number> = {};
  contacts.forEach(c => {
    phoneCounts[c.phone] = (phoneCounts[c.phone] || 0) + 1;
  });
  const hasDuplicates = Object.values(phoneCounts).some(cnt => cnt > 1);

  // Filter
  const filteredContacts = contacts.filter(c => {
    if (selectedTag !== 'all' && !c.tags?.includes(selectedTag)) return false;
    if (searchTerm) {
      const match = c.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
                    c.phone.includes(searchTerm) ||
                    (c.email && c.email.toLowerCase().includes(searchTerm.toLowerCase())) ||
                    (c.company && c.company.toLowerCase().includes(searchTerm.toLowerCase()));
      if (!match) return false;
    }
    return true;
  });

  return (
    <div className="h-full flex flex-col bg-[#0B1120] overflow-hidden p-6 space-y-4">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[#1E293B]">
        <div>
          <h1 className="text-xl font-bold text-white tracking-tight flex items-center space-x-2">
            <span>Base de Contatos</span>
            <span className="text-xs px-2.5 py-0.5 rounded-full bg-indigo-500/10 text-indigo-400 font-semibold border border-indigo-500/20">
              {contacts.length} cadastrados
            </span>
          </h1>
          <p className="text-xs text-gray-400 mt-0.5">
            Gerenciamento unificado de clientes, histórico de conversas e sincronização com o funil CRM.
          </p>
        </div>

        <div className="flex items-center space-x-2.5">
          <button
            onClick={() => setImportModal(true)}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-gray-300 hover:text-white border border-[#334155] text-xs font-medium transition"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Importar CSV</span>
          </button>

          <button
            onClick={handleExportCsv}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-gray-300 hover:text-white border border-[#334155] text-xs font-medium transition"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Exportar CSV</span>
          </button>

          <button
            onClick={() => setNewContactModal(true)}
            className="flex items-center space-x-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Novo Contato</span>
          </button>
        </div>
      </div>

      {/* Duplicate Alert */}
      {hasDuplicates && (
        <div className="p-3 bg-amber-950/40 border border-amber-800/50 rounded-xl flex items-center justify-between text-xs text-amber-200">
          <div className="flex items-center space-x-2">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>Atenção: Existem números de telefone duplicados em sua base de contatos.</span>
          </div>
          <span className="text-[10px] text-amber-400 font-semibold uppercase">Detector Ativo</span>
        </div>
      )}

      {/* Search & Tag Filter Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            placeholder="Buscar por nome, telefone, empresa ou e-mail..."
            className="w-full bg-[#111827] border border-[#1E293B] rounded-xl pl-9 pr-4 py-2 text-xs text-white placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>

        {/* Tags Pills */}
        <div className="flex items-center space-x-1.5 overflow-x-auto text-xs scrollbar-none">
          <button
            onClick={() => setSelectedTag('all')}
            className={`px-3 py-1 rounded-lg text-xs font-medium transition ${
              selectedTag === 'all'
                ? 'bg-indigo-600 text-white'
                : 'bg-[#111827] text-gray-400 hover:text-white border border-[#1E293B]'
            }`}
          >
            Todas as Tags
          </button>
          {allTags.map(tag => (
            <button
              key={tag}
              onClick={() => setSelectedTag(tag)}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium transition whitespace-nowrap ${
                selectedTag === tag
                  ? 'bg-indigo-600 text-white'
                  : 'bg-[#111827] text-gray-400 hover:text-white border border-[#1E293B]'
              }`}
            >
              #{tag}
            </button>
          ))}
        </div>
      </div>

      {/* Contacts Table */}
      <div className="flex-1 bg-[#111827] border border-[#1E293B] rounded-2xl overflow-hidden shadow-lg flex flex-col">
        <div className="overflow-y-auto flex-1">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#0F172A] border-b border-[#1E293B] text-[10px] text-gray-400 uppercase tracking-wider sticky top-0 z-10">
              <tr>
                <th className="py-3 px-4">Contato</th>
                <th className="py-3 px-4">Telefone (WhatsApp)</th>
                <th className="py-3 px-4">Empresa</th>
                <th className="py-3 px-4">Tags</th>
                <th className="py-3 px-4">Origem</th>
                <th className="py-3 px-4">Consentimento</th>
                <th className="py-3 px-4 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E293B]">
              {filteredContacts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-gray-500 text-xs">
                    Nenhum contato encontrado com os filtros selecionados.
                  </td>
                </tr>
              ) : (
                filteredContacts.map(contact => (
                  <tr key={contact.id} className="hover:bg-[#1E293B]/40 transition group">
                    <td className="py-3 px-4">
                      <div className="flex items-center space-x-3">
                        <SafeAvatar name={contact.name} src={contact.avatar} size="md" />
                        <div>
                          <p className="font-semibold text-white group-hover:text-indigo-300 transition">{contact.name}</p>
                          <p className="text-[10px] text-gray-400">{contact.email || 'Sem e-mail'}</p>
                        </div>
                      </div>
                    </td>

                    <td className="py-3 px-4">
                      <span className="font-mono text-emerald-400 font-medium">{contact.phone.startsWith('LID:') ? 'Identificador privado do WhatsApp' : `+${contact.phone}`}</span>
                    </td>

                    <td className="py-3 px-4 text-gray-300">
                      {contact.company || '-'}
                    </td>

                    <td className="py-3 px-4">
                      <div className="flex flex-wrap gap-1">
                        {contact.tags?.map((t, idx) => (
                          <span key={idx} className="px-2 py-0.2 rounded bg-indigo-500/20 text-indigo-300 text-[10px] font-medium border border-indigo-500/30">
                            {t}
                          </span>
                        ))}
                      </div>
                    </td>

                    <td className="py-3 px-4 text-gray-400 text-[11px]">
                      {contact.source}
                    </td>

                    <td className="py-3 px-4">
                      <select
                        aria-label={`Consentimento de ${contact.name}`}
                        value={contact.optInStatus || 'PENDING'}
                        onChange={e => void handleUpdateConsent(contact, e.target.value as NonNullable<Contact['optInStatus']>)}
                        className="max-w-[132px] bg-[#0F172A] border border-[#334155] rounded-lg px-2 py-1 text-[10px] text-gray-200"
                      >
                        <option value="PENDING">Pendente</option>
                        <option value="OPT_IN">Opt-in confirmado</option>
                        <option value="OPT_OUT">Opt-out</option>
                      </select>
                      {contact.optInStatus === 'OPT_IN' && contact.optInSource === 'WhatsApp Inbound' && (
                        <p className="mt-1 text-[9px] text-amber-400">Revisar consentimento antigo</p>
                      )}
                    </td>

                    <td className="py-3 px-4 text-right">
                      <div className="flex items-center justify-end space-x-2">
                        <button
                          onClick={() => onOpenChatWithPhone(contact.whatsappJid || contact.phone)}
                          className="p-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600 text-emerald-300 hover:text-white transition"
                          title="Abrir Chat WhatsApp"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => setConfirmDeleteId(contact.id)}
                          className="p-1.5 rounded-lg text-gray-400 hover:text-rose-400 hover:bg-[#1E293B] transition"
                          title="Excluir"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* New Contact Modal */}
      {newContactModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <form onSubmit={handleCreateContact} className="bg-[#111827] border border-[#1E293B] rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#1E293B]">
              <h3 className="text-sm font-bold text-white">Novo Contato</h3>
              <button type="button" onClick={() => setNewContactModal(false)} className="text-gray-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-gray-400 mb-1">Nome Completo *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="Ex: João Silva"
                  className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                />
              </div>

              <div>
                <label className="block text-gray-400 mb-1">Telefone WhatsApp (com DDI e DDD) *</label>
                <input
                  type="text"
                  required
                  value={phone}
                  onChange={e => setPhone(e.target.value)}
                  placeholder="5511999998888"
                  className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-gray-400 mb-1">Empresa</label>
                  <input
                    type="text"
                    value={company}
                    onChange={e => setCompany(e.target.value)}
                    placeholder="Empresa Ltda"
                    className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-gray-400 mb-1">E-mail</label>
                  <input
                    type="email"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    placeholder="joao@empresa.com"
                    className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-gray-400 mb-1">Tags (separadas por vírgula)</label>
                <input
                  type="text"
                  value={tags}
                  onChange={e => setTags(e.target.value)}
                  placeholder="Lead, Inbound, VIP"
                  className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                />
              </div>

              <div>
                <label className="block text-gray-400 mb-1">Observações Internas</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white resize-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end space-x-2 pt-2 border-t border-[#1E293B]">
              <button
                type="button"
                onClick={() => setNewContactModal(false)}
                className="px-3 py-1.5 rounded-lg bg-[#1E293B] text-gray-300 hover:text-white text-xs"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs shadow"
              >
                Salvar Contato
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Import CSV Modal */}
      {importModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#111827] border border-[#1E293B] rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#1E293B]">
              <div className="flex items-center space-x-2">
                <FileSpreadsheet className="w-5 h-5 text-emerald-400" />
                <h3 className="text-sm font-bold text-white">Importar Contatos via CSV</h3>
              </div>
              <button onClick={() => setImportModal(false)} className="text-gray-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-gray-400">
              Cole ou edite os dados em formato CSV (Nome, Telefone, Empresa, Email, Tags):
            </p>

            <textarea
              rows={7}
              value={csvRaw}
              onChange={e => setCsvRaw(e.target.value)}
              className="w-full bg-[#0F172A] border border-[#334155] rounded-xl p-3 text-xs text-white font-mono focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />

            <div className="flex items-center justify-end space-x-2 pt-2 border-t border-[#1E293B]">
              <button
                onClick={() => setImportModal(false)}
                className="px-3 py-1.5 rounded-lg bg-[#1E293B] text-gray-300 hover:text-white text-xs"
              >
                Cancelar
              </button>
              <button
                onClick={handleImportCsv}
                className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs shadow flex items-center space-x-1.5"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Processar Importação</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(confirmDeleteId)}
        title="Excluir Contato"
        message="Deseja excluir este contato permanentemente da base?"
        confirmLabel="Excluir"
        onConfirm={() => {
          if (confirmDeleteId) void handleDeleteContact(confirmDeleteId);
        }}
        onCancel={() => setConfirmDeleteId(null)}
      />
    </div>
  );
};
