import React, { useState } from 'react';
import { SafeAvatar } from './SafeMedia';
import { 
  UserCheck, 
  Plus, 
  ShieldCheck, 
  Mail, 
  Trash2, 
  Edit3, 
  CheckCircle2, 
  X,
  Shield,
  Key
} from 'lucide-react';
import { SystemUser } from '../types';

interface UsersViewProps {
  users: SystemUser[];
  currentUser: SystemUser;
}

export const UsersView: React.FC<UsersViewProps> = ({ users, currentUser }) => {
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<SystemUser['role']>('agent');
  const [inviteFeedback, setInviteFeedback] = useState<string | null>(null);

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

        <button
          onClick={() => setInviteModalOpen(true)}
          className="flex items-center space-x-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow transition"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Convidar Membro</span>
        </button>
      </div>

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
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase border ${roleBadges[u.role].style}`}>
                    {roleBadges[u.role].label}
                  </span>
                </td>

                <td className="py-3 px-4">
                  <span className="flex items-center space-x-1 text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span className="capitalize">Ativo</span>
                  </span>
                </td>

                <td className="py-3 px-4 text-right">
                  <div className="flex items-center justify-end space-x-2">
                    <button className="p-1 rounded text-gray-400 hover:text-white hover:bg-[#1E293B] transition">
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    {u.role !== 'super_admin' && (
                      <button className="p-1 rounded text-gray-400 hover:text-rose-400 hover:bg-[#1E293B] transition">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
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
              <h3 className="text-sm font-bold text-white">Convidar Membro para a Equipe</h3>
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
                <option value="admin">Administrador</option>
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
                onClick={() => {
                  const target = inviteEmail.trim() || 'novo membro';
                  setInviteFeedback(`Convite registrado para ${target}.`);
                  setInviteName('');
                  setInviteEmail('');
                  setInviteModalOpen(false);
                }}
                className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold shadow"
              >
                Enviar Convite
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
