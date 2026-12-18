import React, { useState } from 'react';
import { 
  Plus, 
  Search, 
  DollarSign, 
  MessageSquare, 
  Phone, 
  Clock, 
  MoreVertical, 
  User, 
  Calendar, 
  Tag, 
  Trash2, 
  Edit3, 
  CheckCircle2, 
  ArrowRight, 
  Building,
  Filter
} from 'lucide-react';
import { Lead, Pipeline, PipelineStage, SystemUser } from '../types';
import { api } from '../services/api';
import { ConfirmModal } from './ConfirmModal';

interface KanbanViewProps {
  leads: Lead[];
  pipeline: Pipeline;
  users: SystemUser[];
  onOpenNewLeadModal: () => void;
  onOpenChatWithPhone: (phone: string) => void;
  onRefresh: () => void;
}

export const KanbanView: React.FC<KanbanViewProps> = ({
  leads,
  pipeline,
  users,
  onOpenNewLeadModal,
  onOpenChatWithPhone,
  onRefresh
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedAgentId, setSelectedAgentId] = useState<string>('all');
  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);
  const [confirmDeleteLeadId, setConfirmDeleteLeadId] = useState<string | null>(null);
  const [isEditing, setIsEditing] = useState(false);

  // Lead modal edit state
  const [editTitle, setEditTitle] = useState('');
  const [editValue, setEditValue] = useState<number>(0);
  const [editPriority, setEditPriority] = useState<Lead['priority']>('medium');
  const [editNotes, setEditNotes] = useState('');
  const [editReturnDate, setEditReturnDate] = useState('');
  const [editStageId, setEditStageId] = useState('');
  const [editAgentId, setEditAgentId] = useState('');

  const openLeadDetails = (lead: Lead) => {
    setSelectedLead(lead);
    setEditTitle(lead.title);
    setEditValue(lead.value);
    setEditPriority(lead.priority);
    setEditNotes(lead.notes || '');
    setEditReturnDate(lead.returnDate || '');
    setEditStageId(lead.stageId);
    setEditAgentId(lead.assignedAgentId);
    setIsEditing(false);
  };

  const handleSaveLead = async () => {
    if (!selectedLead) return;
    const agent = users.find(u => u.id === editAgentId);

    await api.updateLead(selectedLead.id, {
      title: editTitle,
      value: Number(editValue),
      priority: editPriority,
      notes: editNotes,
      returnDate: editReturnDate,
      stageId: editStageId,
      assignedAgentId: editAgentId,
      assignedAgentName: agent ? agent.name : selectedLead.assignedAgentName
    });

    setIsEditing(false);
    setSelectedLead(null);
    onRefresh();
  };

  const handleQuickMove = async (leadId: string, targetStageId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    await api.moveLead(leadId, targetStageId);
    onRefresh();
  };

  const handleDeleteLead = async (leadId: string) => {
    await api.deleteLead(leadId);
    setConfirmDeleteLeadId(null);
    setSelectedLead(null);
    onRefresh();
  };

  // Filter leads
  const filteredLeads = leads.filter(lead => {
    if (selectedAgentId !== 'all' && lead.assignedAgentId !== selectedAgentId) return false;
    if (searchTerm) {
      const match = lead.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
                    lead.contactName.toLowerCase().includes(searchTerm.toLowerCase()) ||
                    lead.contactPhone.includes(searchTerm) ||
                    (lead.company && lead.company.toLowerCase().includes(searchTerm.toLowerCase()));
      if (!match) return false;
    }
    return true;
  });

  const totalValue = filteredLeads.reduce((acc, l) => acc + (l.value || 0), 0);

  return (
    <div className="h-full flex flex-col bg-[#0B1120] overflow-hidden">
      {/* Top Filter Bar */}
      <div className="h-14 border-b border-[#1E293B] bg-[#0F172A] px-6 flex items-center justify-between shrink-0">
        <div className="flex items-center space-x-4">
          <div className="flex items-center space-x-2">
            <h2 className="text-sm font-bold text-white tracking-wide">CRM Kanban</h2>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 font-semibold border border-emerald-500/20">
              R$ {totalValue.toLocaleString('pt-BR')} no Funil
            </span>
          </div>

          <div className="relative w-64">
            <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              placeholder="Buscar lead, contato ou empresa..."
              className="w-full bg-[#1E293B] border border-[#334155] rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
          </div>

          <div className="flex items-center space-x-1.5 text-xs text-gray-400">
            <Filter className="w-3.5 h-3.5" />
            <span>Atendente:</span>
            <select
              value={selectedAgentId}
              onChange={e => setSelectedAgentId(e.target.value)}
              className="bg-[#1E293B] border border-[#334155] rounded-lg px-2 py-1 text-xs text-white focus:outline-none"
            >
              <option value="all">Todos os Atendentes</option>
              {users.map(u => (
                <option key={u.id} value={u.id}>{u.name}</option>
              ))}
            </select>
          </div>
        </div>

        <button
          onClick={onOpenNewLeadModal}
          className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow transition"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Nova Oportunidade</span>
        </button>
      </div>

      {/* Kanban Board Horizontal Scroll */}
      <div className="flex-1 overflow-x-auto overflow-y-hidden p-6 flex space-x-4 scrollbar-thin scrollbar-thumb-gray-800">
        {pipeline.stages.map((stage, sIdx) => {
          const stageLeads = filteredLeads.filter(l => l.stageId === stage.id);
          const stageTotalValue = stageLeads.reduce((acc, l) => acc + (l.value || 0), 0);
          const nextStage = pipeline.stages[sIdx + 1];

          return (
            <div
              key={stage.id}
              className="w-72 shrink-0 bg-[#0F172A] border border-[#1E293B] rounded-2xl flex flex-col h-full shadow-lg"
            >
              {/* Column Header */}
              <div className="p-3.5 border-b border-[#1E293B] flex items-center justify-between">
                <div className="flex items-center space-x-2">
                  <span
                    className="w-2.5 h-2.5 rounded-full shadow-sm"
                    style={{ backgroundColor: stage.color }}
                  ></span>
                  <h3 className="text-xs font-bold text-white tracking-wide truncate max-w-[140px]">{stage.title}</h3>
                  <span className="text-[10px] font-semibold text-gray-400 bg-[#1E293B] px-1.5 py-0.2 rounded">
                    {stageLeads.length}
                  </span>
                </div>
                <span className="text-[10px] font-semibold text-emerald-400">
                  R$ {stageTotalValue.toLocaleString('pt-BR')}
                </span>
              </div>

              {/* Cards Container */}
              <div className="flex-1 overflow-y-auto p-3 space-y-3 scrollbar-thin scrollbar-thumb-gray-800">
                {stageLeads.length === 0 ? (
                  <div className="h-32 border-2 border-dashed border-[#1E293B] rounded-xl flex items-center justify-center text-[11px] text-gray-500 text-center p-3">
                    Nenhum lead nesta etapa
                  </div>
                ) : (
                  stageLeads.map(lead => {
                    const priorityColors = {
                      high: 'bg-rose-500/20 text-rose-300 border-rose-500/30',
                      medium: 'bg-amber-500/20 text-amber-300 border-amber-500/30',
                      low: 'bg-blue-500/20 text-blue-300 border-blue-500/30'
                    };

                    return (
                      <div
                        key={lead.id}
                        onClick={() => openLeadDetails(lead)}
                        className="bg-[#111827] border border-[#1E293B] hover:border-indigo-500/50 rounded-xl p-3.5 space-y-2.5 cursor-pointer transition shadow hover:shadow-indigo-500/10 group"
                      >
                        {/* Title & Priority */}
                        <div className="flex items-start justify-between gap-2">
                          <h4 className="text-xs font-semibold text-white group-hover:text-indigo-300 transition line-clamp-2">
                            {lead.title}
                          </h4>
                          <span className={`text-[9px] uppercase font-bold px-1.5 py-0.2 rounded border shrink-0 ${priorityColors[lead.priority]}`}>
                            {lead.priority}
                          </span>
                        </div>

                        {/* Value */}
                        <div className="flex items-center space-x-1 text-emerald-400 font-bold text-sm">
                          <DollarSign className="w-3.5 h-3.5 -mr-1" />
                          <span>R$ {lead.value.toLocaleString('pt-BR')}</span>
                        </div>

                        {/* Contact & Company */}
                        <div className="space-y-1 text-[11px] text-gray-300">
                          <div className="flex items-center space-x-1.5">
                            <User className="w-3 h-3 text-gray-500 shrink-0" />
                            <span className="truncate">{lead.contactName}</span>
                          </div>
                          {lead.company && (
                            <div className="flex items-center space-x-1.5 text-gray-400">
                              <Building className="w-3 h-3 text-gray-500 shrink-0" />
                              <span className="truncate">{lead.company}</span>
                            </div>
                          )}
                        </div>

                        {/* Tags */}
                        {lead.tags && lead.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {lead.tags.slice(0, 2).map((t, i) => (
                              <span key={i} className="text-[9px] px-1.5 py-0.2 rounded bg-gray-800 text-gray-400 border border-gray-700">
                                {t}
                              </span>
                            ))}
                          </div>
                        )}

                        {/* Footer: Assignee & Action Buttons */}
                        <div className="pt-2 border-t border-[#1E293B] flex items-center justify-between text-[10px] text-gray-400">
                          <span className="truncate max-w-[90px]">{lead.assignedAgentName}</span>

                          <div className="flex items-center space-x-1.5">
                            <button
                              onClick={e => {
                                e.stopPropagation();
                                onOpenChatWithPhone(lead.contactPhone);
                              }}
                              className="p-1 rounded bg-[#1E293B] hover:bg-emerald-600 hover:text-white text-emerald-400 transition"
                              title="Abrir WhatsApp"
                            >
                              <MessageSquare className="w-3 h-3" />
                            </button>

                            {nextStage && (
                              <button
                                onClick={e => handleQuickMove(lead.id, nextStage.id, e)}
                                className="p-1 rounded bg-[#1E293B] hover:bg-indigo-600 hover:text-white text-indigo-400 transition flex items-center"
                                title={`Mover para "${nextStage.title}"`}
                              >
                                <ArrowRight className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Lead Details & Edit Modal */}
      {selectedLead && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#111827] border border-[#1E293B] rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#1E293B]">
              <div className="flex items-center space-x-2">
                <span className="text-xs uppercase font-bold text-indigo-400 tracking-wider">Oportunidade CRM</span>
                <span className="text-xs text-gray-500">• {selectedLead.id}</span>
              </div>
              <div className="flex items-center space-x-2">
                <button
                  onClick={() => setIsEditing(!isEditing)}
                  className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-[#1E293B] transition"
                  title="Editar dados"
                >
                  <Edit3 className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setConfirmDeleteLeadId(selectedLead.id)}
                  className="p-1.5 rounded-lg text-rose-400 hover:text-rose-300 hover:bg-[#1E293B] transition"
                  title="Excluir lead"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setSelectedLead(null)}
                  className="text-gray-400 hover:text-white text-xs px-2 py-1 rounded bg-[#1E293B]"
                >
                  Fechar
                </button>
              </div>
            </div>

            {isEditing ? (
              <div className="space-y-3 text-xs">
                <div>
                  <label className="block text-gray-400 mb-1">Título da Negociação</label>
                  <input
                    type="text"
                    value={editTitle}
                    onChange={e => setEditTitle(e.target.value)}
                    className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-gray-400 mb-1">Valor da Oportunidade (R$)</label>
                    <input
                      type="number"
                      value={editValue}
                      onChange={e => setEditValue(Number(e.target.value))}
                      className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-400 mb-1">Prioridade</label>
                    <select
                      value={editPriority}
                      onChange={e => setEditPriority(e.target.value as any)}
                      className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                    >
                      <option value="low">Baixa</option>
                      <option value="medium">Média</option>
                      <option value="high">Alta</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-gray-400 mb-1">Etapa do Funil</label>
                    <select
                      value={editStageId}
                      onChange={e => setEditStageId(e.target.value)}
                      className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                    >
                      {pipeline.stages.map(s => (
                        <option key={s.id} value={s.id}>{s.title}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-gray-400 mb-1">Responsável</label>
                    <select
                      value={editAgentId}
                      onChange={e => setEditAgentId(e.target.value)}
                      className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                    >
                      {users.map(u => (
                        <option key={u.id} value={u.id}>{u.name}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-gray-400 mb-1">Data de Retorno / Follow-up</label>
                  <input
                    type="date"
                    value={editReturnDate}
                    onChange={e => setEditReturnDate(e.target.value)}
                    className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                  />
                </div>

                <div>
                  <label className="block text-gray-400 mb-1">Notas e Histórico</label>
                  <textarea
                    rows={3}
                    value={editNotes}
                    onChange={e => setEditNotes(e.target.value)}
                    className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white resize-none"
                  />
                </div>

                <div className="flex items-center justify-end space-x-2 pt-2">
                  <button
                    onClick={() => setIsEditing(false)}
                    className="px-3 py-1.5 rounded-lg bg-[#1E293B] text-gray-300 hover:text-white"
                  >
                    Cancelar
                  </button>
                  <button
                    onClick={handleSaveLead}
                    className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
                  >
                    Salvar Alterações
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4 text-xs">
                <div>
                  <h3 className="text-base font-bold text-white">{selectedLead.title}</h3>
                  <div className="flex items-center space-x-2 mt-1">
                    <span className="text-emerald-400 font-bold text-lg">R$ {selectedLead.value.toLocaleString('pt-BR')}</span>
                    <span className="text-gray-400">• Etapa: {pipeline.stages.find(s => s.id === selectedLead.stageId)?.title}</span>
                  </div>
                </div>

                {/* Contact Card */}
                <div className="p-3.5 rounded-xl bg-[#0F172A] border border-[#1E293B] flex items-center justify-between">
                  <div className="space-y-1">
                    <p className="font-semibold text-white">{selectedLead.contactName}</p>
                    <p className="text-gray-400">+{selectedLead.contactPhone}</p>
                    {selectedLead.company && <p className="text-gray-400">{selectedLead.company}</p>}
                  </div>

                  <button
                    onClick={() => {
                      onOpenChatWithPhone(selectedLead.contactPhone);
                      setSelectedLead(null);
                    }}
                    className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold shadow"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>Conversar</span>
                  </button>
                </div>

                {/* Additional Info */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="p-3 rounded-xl bg-[#0F172A] border border-[#1E293B]">
                    <span className="text-[10px] text-gray-400 block mb-1">Responsável:</span>
                    <span className="font-semibold text-white">{selectedLead.assignedAgentName}</span>
                  </div>
                  <div className="p-3 rounded-xl bg-[#0F172A] border border-[#1E293B]">
                    <span className="text-[10px] text-gray-400 block mb-1">Data de Retorno:</span>
                    <span className="font-semibold text-white">{selectedLead.returnDate || 'Não definida'}</span>
                  </div>
                </div>

                {/* Notes */}
                <div className="p-3.5 rounded-xl bg-[#0F172A] border border-[#1E293B] space-y-1">
                  <span className="text-[10px] font-bold text-gray-400 uppercase">Observações Internas</span>
                  <p className="text-gray-300 leading-relaxed">{selectedLead.notes || 'Sem observações adicionais.'}</p>
                </div>

                {/* Stage switcher quick actions */}
                <div className="pt-2">
                  <span className="text-[10px] font-bold text-gray-400 uppercase block mb-2">Mover para etapa:</span>
                  <div className="flex flex-wrap gap-1.5">
                    {pipeline.stages.map(stage => (
                      <button
                        key={stage.id}
                        disabled={stage.id === selectedLead.stageId}
                        onClick={() => handleQuickMove(selectedLead.id, stage.id, {} as any)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition ${
                          stage.id === selectedLead.stageId
                            ? 'bg-indigo-600 text-white'
                            : 'bg-[#1E293B] text-gray-300 hover:text-white hover:bg-[#283548]'
                        }`}
                      >
                        {stage.title}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(confirmDeleteLeadId)}
        title="Excluir Oportunidade"
        message="Tem certeza que deseja excluir esta oportunidade do CRM?"
        confirmLabel="Excluir"
        onConfirm={() => {
          if (confirmDeleteLeadId) void handleDeleteLead(confirmDeleteLeadId);
        }}
        onCancel={() => setConfirmDeleteLeadId(null)}
      />
    </div>
  );
};
