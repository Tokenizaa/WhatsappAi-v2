import React, { useState } from 'react';
import { SafeAvatar } from './SafeMedia';
import { 
  UserCheck, 
  Plus, 
  ShieldCheck, 
  Mail, 
  Trash2, 
  CheckCircle2, 
  X,
  Shield,
  Key
} from 'lucide-react';
import { SystemUser } from '../types';
import { api } from '../services/api';

interface UsersViewProps {
  users: SystemUser[];
  currentUser: SystemUser;
  onRefresh: () => void;
}

export const UsersView: React.FC<UsersViewProps> = ({ users, currentUser, onRefresh }) => {
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<SystemUser['role']>('agent');
  const [inviteFeedback, setInviteFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isSubmittingInvite, setIsSubmittingInvite] = useState(false);

  const handleInvite = async () => {
    if (!inviteName.trim() || !inviteEmail.trim()) {
      setActionError('Informe o nome e o e-mail do usuário.');
      return;
    }
    setIsSubmittingInvite(true);
    setActionError(null);
    try {
      await api.inviteUser({
        name: inviteName.trim(),
        email: inviteEmail.trim(),
        role: inviteRole
      });
      setInviteFeedback(
        `Acesso pré-cadastrado para ${inviteEmail.trim()}. A pessoa deve entrar no WhatsBot com essa mesma conta Google.`
      );
      setInviteName('');
      setInviteEmail('');
      setInviteRole('agent');
      setInviteModalOpen(false);
      onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Não foi possível pré-cadastrar o usuário.');
    } finally {
      setIsSubmittingInvite(false);
    }
  };

  const handleUpdateUser = async (id: string, updates: Partial<SystemUser>) => {
    setActionError(null);
    try {
      await api.updateUser(id, updates);
      onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Não foi possível atualizar o usuário.');
    }
  };

  const handleDeleteUser = async (user: SystemUser) => {
    if (!window.confirm(`Excluir o acesso de ${user.name} (${user.email})?`)) return;
    setActionError(null);
    try {
      await api.deleteUser(user.id);
      onRefresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Não foi possível excluir o usuário.');
    }
  };

  const roleBadges: Record<SystemUser['role'], { label: string; style: string }> = {
    super_admin: { label: 'Super Admin', style: 'bg-purple-500/20 text-purple-300 border-purple-500/30' },
    admin: { label: 'Administrador', style: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30' },
    supervisor: { label: 'Supervisor', style: 'bg-amber-500/20 text-amber-300 border-amber-500/30' },
    agent: { label: 'Atendente', style: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' },
  };

  return (
    <div className="h-full flex flex-col bg-[#0B1120] overflow-y-auto p-6 space-y-6">
      {/* Top Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[#1E293B]">
        <div>
          <div className="flex items-center space-x-2 text-indigo-400 text-xs font-semibold uppercase tracking-wider mb-1">
            <UserCheck className="w-3.5 h-3.5" />
            <span>Controle de Acesso Baseado em Funções (RBAC)</span>
          </div>
          <h1 className="text-xl font-bold text-white tracking-tight">Equipe & Permissões Multi-Agente</h1>
          <p className="text-xs text-gray-400 mt-0.5">
            Gerencie atendentes, supervisores e administradores da sua organização com isolamento de acessos e auditoria.
          </p>
        </div>

        {(currentUser.role === 'super_admin' || currentUser.role === 'admin') && (
          <button
            onClick={() => { setActionError(null); setInviteModalOpen(true); }}
            className="flex items-center space-x-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Pré-cadastrar Acesso</span>
          </button>
        )}
      </div>

      {actionError && (
        <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-800/50 text-rose-200 text-xs">
          {actionError}
        </div>
      )}

      {inviteFeedback && (
        <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-emerald-950/50 border border-emerald-800/50 text-emerald-200 text-xs">
          <span>{inviteFeedback}</span>
          <button type="button" onClick={() => setInviteFeedback(null)} className="text-emerald-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Users Table */}
      <div className="bg-[#111827] border border-[#1E293B] rounded-2xl overflow-hidden shadow-lg">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#0F172A] border-b border-[#1E293B] text-[10px] text-gray-400 uppercase tracking-wider">
            <tr>
              <th className="py-3 px-4">Usuário</th>
              <th className="py-3 px-4">E-mail</th>
              <th className="py-3 px-4">Papel / Função</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1E293B]">
            {users.map(u => (
              <tr key={u.id} className="hover:bg-[#1E293B]/40 transition">
                <td className="py-3 px-4">
                  <div className="flex items-center space-x-3">
                    <SafeAvatar name={u.name} src={u.avatar} size="md" />
                    <div>
                      <p className="font-semibold text-white">{u.name}</p>
                      {u.id === currentUser.id && (
                        <span className="text-[9px] text-indigo-400 font-bold uppercase">(Você)</span>
                      )}
                    </div>
                  </div>
                </td>

                <td className="py-3 px-4 text-gray-300 font-mono text-[11px]">
                  {u.email}
                </td>

                <td className="py-3 px-4">
                  <select
                    aria-label={`Função de ${u.name}`}
                    value={u.role}
                    disabled={currentUser.role !== 'super_admin' || u.role === 'super_admin'}
                    onChange={e => void handleUpdateUser(u.id, { role: e.target.value as SystemUser['role'] })}
                    className={`max-w-[150px] px-2 py-1 rounded border text-[10px] font-bold uppercase bg-[#0F172A] border-[#334155] disabled:opacity-70 ${roleBadges[u.role].style}`}
                  >
                    <option value="agent">Atendente</option>
                    <option value="supervisor">Supervisor</option>
                    <option value="admin">Administrador</option>
                  </select>
                </td>

                <td className="py-3 px-4">
                  <select
                    aria-label={`Status de ${u.name}`}
                    value={u.status}
                    disabled={currentUser.role !== 'super_admin' || u.id === currentUser.id}
                    onChange={e => void handleUpdateUser(u.id, { status: e.target.value as SystemUser['status'] })}
                    className="max-w-[150px] bg-[#0F172A] border border-[#334155] rounded px-2 py-1 text-[10px] text-gray-200 disabled:opacity-70"
                  >
                    <option value="active">{u.invited ? 'Aguardando login' : 'Ativo'}</option>
                    <option value="pending">Pendente</option>
                    <option value="inactive">Inativo</option>
                  </select>
                </td>

                <td className="py-3 px-4 text-right">
                  {currentUser.role === 'super_admin' && u.id !== currentUser.id && u.role !== 'super_admin' && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteUser(u)}
                      className="p-1 rounded text-gray-400 hover:text-rose-400 hover:bg-[#1E293B] transition"
                      title="Excluir acesso"
                      aria-label={`Excluir acesso de ${u.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Role Descriptions Grid */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pt-2">
        <div className="p-4 rounded-xl bg-[#111827] border border-[#1E293B] space-y-1">
          <span className="text-xs font-bold text-purple-400 uppercase">Super Admin</span>
          <p className="text-[11px] text-gray-400">Acesso global a faturamento, todas as instâncias, API keys e banco de dados.</p>
        </div>
        <div className="p-4 rounded-xl bg-[#111827] border border-[#1E293B] space-y-1">
          <span className="text-xs font-bold text-indigo-400 uppercase">Administrador</span>
          <p className="text-[11px] text-gray-400">Gerencia configurações da organização, instâncias, relatórios e automações.</p>
        </div>
        <div className="p-4 rounded-xl bg-[#111827] border border-[#1E293B] space-y-1">
          <span className="text-xs font-bold text-amber-400 uppercase">Supervisor</span>
          <p className="text-[11px] text-gray-400">Monitora conversas em tempo real, transfere atendimentos e audita o CRM.</p>
        </div>
        <div className="p-4 rounded-xl bg-[#111827] border border-[#1E293B] space-y-1">
          <span className="text-xs font-bold text-emerald-400 uppercase">Atendente</span>
          <p className="text-[11px] text-gray-400">Atendimento a chats atribuídos, envio de mensagens e movimentação de cards no Kanban.</p>
        </div>
      </div>

      {/* Invite Modal */}
      {inviteModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#111827] border border-[#1E293B] rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between pb-3 border-b border-[#1E293B]">
              <h3 className="text-sm font-bold text-white">Pré-cadastrar Acesso</h3>
              <button onClick={() => setInviteModalOpen(false)} className="text-gray-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-gray-400 mb-1">Nome Completo</label>
              <input
                type="text"
                value={inviteName}
                onChange={e => setInviteName(e.target.value)}
                placeholder="Ex: Fernando Duarte"
                className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
              />
            </div>

            <div>
              <label className="block text-gray-400 mb-1">E-mail Corporativo</label>
              <input
                type="email"
                value={inviteEmail}
                onChange={e => setInviteEmail(e.target.value)}
                placeholder="fernando@empresa.com.br"
                className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
              />
            </div>

            <div>
              <label className="block text-gray-400 mb-1">Função / Nível de Acesso</label>
              <select
                value={inviteRole}
                onChange={e => setInviteRole(e.target.value as any)}
                className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
              >
                <option value="agent">Atendente</option>
                <option value="supervisor">Supervisor</option>
                {currentUser.role === 'super_admin' && <option value="admin">Administrador</option>}
              </select>
            </div>

            <div className="flex items-center justify-end space-x-2 pt-2 border-t border-[#1E293B]">
              <button
                onClick={() => setInviteModalOpen(false)}
                className="px-3 py-1.5 rounded-lg bg-[#1E293B] text-gray-300 hover:text-white"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isSubmittingInvite}
                onClick={() => void handleInvite()}
                className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold shadow disabled:opacity-50"
              >
                {isSubmittingInvite ? 'Salvando...' : 'Pré-cadastrar Acesso'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
