import React, { useState } from 'react';
import { 
  Activity, 
  Cpu, 
  HardDrive, 
  Server, 
  AlertTriangle, 
  CheckCircle, 
  Search, 
  RefreshCw, 
  ShieldAlert, 
  Clock,
  Layers
} from 'lucide-react';
import { SystemLogEntry } from '../types';

interface LogsViewProps {
  logs: SystemLogEntry[];
  onRefresh: () => void;
}

export const LogsView: React.FC<LogsViewProps> = ({ logs, onRefresh }) => {
  const [levelFilter, setLevelFilter] = useState<'all' | 'info' | 'warn' | 'error'>('all');
  const [moduleFilter, setModuleFilter] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState('');

  const filteredLogs = logs.filter(log => {
    if (levelFilter !== 'all' && log.level !== levelFilter) return false;
    if (moduleFilter !== 'all' && log.module !== moduleFilter) return false;
    if (searchTerm && !log.message.toLowerCase().includes(searchTerm.toLowerCase())) return false;
    return true;
  });

  return (
    <div className="h-full flex flex-col bg-[#0B1120] overflow-y-auto p-6 space-y-6">
      {/* Top Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[#1E293B]">
        <div>
          <div className="flex items-center space-x-2 text-emerald-400 text-xs font-semibold uppercase tracking-wider mb-1">
            <Activity className="w-3.5 h-3.5" />
            <span>Observabilidade & Saúde da Infraestrutura</span>
          </div>
          <h1 className="text-xl font-bold text-white tracking-tight">Logs Estruturados & Monitoramento</h1>
          <p className="text-xs text-gray-400 mt-0.5">
            Acompanhe em tempo real conexões do Baileys, processamento de filas BullMQ, eventos de webhooks e execuções de automações.
          </p>
        </div>

        <button
          onClick={onRefresh}
          className="flex items-center space-x-1.5 px-3.5 py-2 rounded-lg bg-[#1E293B] hover:bg-[#283548] text-white border border-[#334155] text-xs font-semibold transition"
        >
          <RefreshCw className="w-3.5 h-3.5 text-emerald-400" />
          <span>Atualizar Logs</span>
        </button>
      </div>

      {/* Summary derived strictly from real log records */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-[#111827] border border-[#1E293B] rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs text-gray-400">Eventos Registrados</span>
            <Server className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="text-lg font-bold text-white">{logs.length}</p>
          <span className="text-[11px] text-gray-400">Histórico persistido no SQLite</span>
        </div>

        <div className="bg-[#111827] border border-[#1E293B] rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs text-gray-400">Eventos Baileys</span>
            <Layers className="w-4 h-4 text-indigo-400" />
          </div>
          <p className="text-lg font-bold text-white">
            {logs.filter(l => l.module === 'baileys').length}
          </p>
          <span className="text-[11px] text-gray-400">Conexão, pareamento e entrega</span>
        </div>

        <div className="bg-[#111827] border border-[#1E293B] rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs text-gray-400">Alertas (Warn)</span>
            <AlertTriangle className="w-4 h-4 text-amber-400" />
          </div>
          <p className="text-lg font-bold text-amber-400">
            {logs.filter(l => l.level === 'warn').length}
          </p>
          <span className="text-[11px] text-gray-400">Reconexões e avisos</span>
        </div>

        <div className="bg-[#111827] border border-[#1E293B] rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs text-gray-400">Erros Registrados</span>
            <ShieldAlert className="w-4 h-4 text-rose-400" />
          </div>
          <p className="text-lg font-bold text-rose-400">
            {logs.filter(l => l.level === 'error').length}
          </p>
          <span className="text-[11px] text-gray-400">Falhas auditáveis</span>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            placeholder="Filtrar logs por texto..."
            className="w-full bg-[#111827] border border-[#1E293B] rounded-xl pl-9 pr-3 py-1.5 text-xs text-white placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>

        <div className="flex items-center space-x-2 text-xs">
          {/* Level Filter */}
          <div className="flex items-center bg-[#111827] border border-[#1E293B] p-1 rounded-xl">
            {(['all', 'info', 'warn', 'error'] as const).map(lvl => (
              <button
                key={lvl}
                onClick={() => setLevelFilter(lvl)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium uppercase transition ${
                  levelFilter === lvl
                    ? 'bg-indigo-600 text-white'
                    : 'text-gray-400 hover:text-white'
                }`}
              >
                {lvl}
              </button>
            ))}
          </div>

          {/* Module Filter */}
          <select
            value={moduleFilter}
            onChange={e => setModuleFilter(e.target.value)}
            className="bg-[#111827] border border-[#1E293B] rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none"
          >
            <option value="all">Todos os Módulos</option>
            <option value="baileys">Baileys Engine</option>
            <option value="automation">Automações</option>
            <option value="webhook">Webhooks</option>
            <option value="crm">CRM & Leads</option>
            <option value="ai">Inteligência Artificial</option>
          </select>
        </div>
      </div>

      {/* Logs Table */}
      <div className="bg-[#111827] border border-[#1E293B] rounded-2xl overflow-hidden shadow-lg flex-1">
        <div className="overflow-y-auto max-h-[500px] divide-y divide-[#1E293B]">
          {filteredLogs.length === 0 ? (
            <div className="p-8 text-center text-xs text-gray-500">
              Nenhum log encontrado para os critérios selecionados.
            </div>
          ) : (
            filteredLogs.map(log => {
              const levelStyles = {
                info: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
                warn: 'text-amber-400 bg-amber-500/10 border-amber-500/20',
                error: 'text-rose-400 bg-rose-500/10 border-rose-500/20'
              };

              return (
                <div key={log.id} className="p-3 hover:bg-[#1E293B]/40 transition flex items-start justify-between gap-4 text-xs font-mono">
                  <div className="flex items-start space-x-3 min-w-0">
                    <span className={`px-2 py-0.5 rounded text-[10px] uppercase font-bold border shrink-0 ${levelStyles[log.level]}`}>
                      {log.level}
                    </span>

                    <span className="px-2 py-0.5 rounded bg-gray-800 text-gray-300 text-[10px] uppercase border border-gray-700 shrink-0">
                      {log.module}
                    </span>

                    <p className="text-gray-200 leading-relaxed break-all font-sans">{log.message}</p>
                  </div>

                  <span className="text-[11px] text-gray-500 shrink-0">
                    {new Date(log.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
