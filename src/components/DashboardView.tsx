import React, { useState, useMemo } from 'react';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { AnalyticsSummary, WhatsAppInstance, SystemLogEntry } from '../types';
import { ActiveTab } from './Layout';
import { SafeAvatar } from './SafeMedia';

interface DashboardViewProps {
  analytics: AnalyticsSummary | null;
  instances: WhatsAppInstance[];
  logs: SystemLogEntry[];
  agents: any[];
  agentTasks: any[];
  agentApprovals: any[];
  agentRuns: any[];
  agentDataStatus: Record<string, { status: 'loading' | 'success' | 'error'; error?: string }>;
  onRefreshAgents: () => void;
  onNavigate: (tab: ActiveTab) => void;
}

type ChartSeries = 'both' | 'sent' | 'received';

const MODULE_LABELS: Record<string, string> = {
  baileys: 'Baileys',
  campaign: 'Campanha',
  automation: 'Automação',
  webhook: 'Webhook',
  crm: 'CRM',
  auth: 'Acesso',
  ai: 'IA'
};

export const DashboardView: React.FC<DashboardViewProps> = ({
  analytics,
  instances,
  logs,
  agents,
  agentTasks,
  agentApprovals,
  agentRuns,
  agentDataStatus,
  onRefreshAgents,
  onNavigate,
}) => {
  const [series, setSeries] = useState<ChartSeries>('both');
  const [hoveredDay, setHoveredDay] = useState<number | null>(null);

  const connectedCount = useMemo(
    () => instances.filter((i) => i.status === 'connected').length,
    [instances]
  );

  if (!analytics) {
    return (
      <div className="h-full overflow-y-auto p-6 md:p-8 space-y-6 bg-[#09090B]">
        <div className="h-8 w-64 bg-zinc-900 rounded animate-pulse" />
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 border border-zinc-800 rounded-xl overflow-hidden">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="p-5 bg-[#111113] border-r border-zinc-800 last:border-r-0 space-y-3">
              <div className="h-3 w-20 bg-zinc-800 rounded" />
              <div className="h-6 w-24 bg-zinc-800 rounded" />
              <div className="h-3 w-16 bg-zinc-900 rounded" />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 h-80 bg-[#111113] border border-zinc-800 rounded-xl" />
          <div className="h-80 bg-[#111113] border border-zinc-800 rounded-xl" />
        </div>
      </div>
    );
  }

  const kpis = [
    {
      label: 'Enviadas',
      value: analytics.totalSent.toLocaleString('pt-BR'),
      delta: `+${analytics.todaySent.toLocaleString('pt-BR')} hoje`,
      accent: false,
    },
    {
      label: 'Recebidas',
      value: analytics.totalReceived.toLocaleString('pt-BR'),
      delta: `+${analytics.todayReceived.toLocaleString('pt-BR')} hoje`,
      accent: false,
    },
    {
      label: 'Conversas abertas',
      value: analytics.openConversations.toLocaleString('pt-BR'),
      delta: `${analytics.closedConversations} finalizadas`,
      accent: false,
    },
    {
      label: 'Valor no funil',
      value: `R$ ${analytics.totalPipelineValue.toLocaleString('pt-BR')}`,
      delta: `${analytics.activeLeads} leads ativos`,
      accent: true,
    },
    {
      label: 'Conversão',
      value: `${analytics.conversionRate}%`,
      delta: `${analytics.convertedLeads} ganhos`,
      accent: false,
    },
    {
      label: 'Instâncias ativas',
      value: `${connectedCount}/${instances.length}`,
      delta: connectedCount > 0 ? 'Conectadas' : 'Sem conexão',
      accent: false,
    },
  ];

  const weeklyTotals = analytics.dailyMessages.reduce(
    (acc, d) => ({ sent: acc.sent + d.sent, received: acc.received + d.received }),
    { sent: 0, received: 0 }
  );

  const maxDayVal = Math.max(
    ...analytics.dailyMessages.map((d) => {
      if (series === 'sent') return d.sent;
      if (series === 'received') return d.received;
      return Math.max(d.sent, d.received);
    }),
    10
  );

  const gridTicks = [maxDayVal, Math.round(maxDayVal * 0.66), Math.round(maxDayVal * 0.33), 0];

  return (
    <div className="h-full overflow-y-auto bg-[#09090B]">
      <div className="max-w-[1380px] mx-auto px-6 md:px-8 py-7 space-y-7">
        {/* Executive Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-100">
              Visão geral da operação
            </h1>
            <p className="text-sm text-zinc-400">
              {connectedCount} {connectedCount === 1 ? 'instância conectada' : 'instâncias conectadas'}
              <span className="mx-2 text-zinc-700" aria-hidden="true">·</span>
              {analytics.openConversations} conversas em andamento
              <span className="mx-2 text-zinc-700" aria-hidden="true">·</span>
              {(weeklyTotals.sent + weeklyTotals.received).toLocaleString('pt-BR')} mensagens nos últimos 7 dias
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('kanban')}
              className="h-9 px-3.5 rounded-lg border border-zinc-800 bg-[#111113] hover:bg-zinc-900 text-xs font-medium text-zinc-200 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <span>Ver funil CRM</span>
              <ArrowUpRight className="w-3.5 h-3.5 text-zinc-500" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('chat')}
              className="h-9 px-4 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <span>Abrir atendimento</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Unified 6-column KPI strip — single elevation, hairline dividers */}
        <section
          aria-label="Indicadores principais"
          className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 bg-[#111113] border border-zinc-800 rounded-xl overflow-hidden divide-y md:divide-y-0 divide-x divide-zinc-800/80"
        >
          {kpis.map((kpi) => (
            <div key={kpi.label} className="p-4 sm:p-5 flex flex-col justify-between gap-3">
              <span className="text-xs text-zinc-400 truncate">{kpi.label}</span>
              <div>
                <div
                  className={`font-display text-xl font-semibold tracking-tight tabular-nums ${
                    kpi.accent ? 'text-emerald-400' : 'text-zinc-100'
                  }`}
                >
                  {kpi.value}
                </div>
                <div className="text-[11px] text-zinc-500 tabular-nums mt-0.5">{kpi.delta}</div>
              </div>
            </div>
          ))}
        </section>

        {/* Agent orchestration — operational visibility with explicit source states */}
        <section className="bg-[#111113] border border-zinc-800 rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-zinc-100">Agentes e orquestração</h2>
              <p className="text-xs text-zinc-500 mt-0.5">Estado operacional da equipe de IA, delegações e decisões pendentes</p>
            </div>
            <div className="flex items-center gap-3">
              <button type="button" onClick={onRefreshAgents} className="text-xs text-zinc-400 hover:text-white">Atualizar dados</button>
              <button type="button" onClick={() => onNavigate('agents')} className="text-xs text-zinc-300 hover:text-white inline-flex items-center gap-1">
                Abrir central de agentes <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {[
              { key: 'agents', label: 'Agentes ativos', value: agents.filter((a) => a.status === 'active').length, detail: agents.length ? `de ${agents.length} cadastrados` : 'Nenhum agente cadastrado' },
              { key: 'tasks', label: 'Em execução', value: agentTasks.filter((t) => ['in_progress', 'running'].includes(t.status)).length, detail: 'Tarefas em andamento' },
              { key: 'tasks', label: 'Aguardando revisão', value: agentTasks.filter((t) => t.status === 'review').length, detail: 'Entregas para validar' },
              { key: 'tasks', label: 'Bloqueadas', value: agentTasks.filter((t) => t.status === 'blocked').length, detail: 'Exigem tratamento' },
              { key: 'approvals', label: 'Aprovações pendentes', value: agentApprovals.filter((a) => a.status === 'pending').length, detail: 'Decisões do fundador' },
            ].map((item, index) => {
              const source = agentDataStatus[item.key];
              const loading = !source || source.status === 'loading';
              const failed = source?.status === 'error';
              return (
                <div key={item.label} className="rounded-lg border border-zinc-800 bg-[#09090B] p-3 min-w-0">
                  <div className="text-[11px] text-zinc-500">{item.label}</div>
                  <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-zinc-100">{loading ? '…' : failed ? '—' : item.value}</div>
                  <div className={`mt-0.5 text-[10px] truncate ${failed ? 'text-rose-300' : 'text-zinc-600'}`}>{loading ? 'Carregando…' : failed ? 'Falha ao consultar fonte' : item.detail}</div>
                </div>
              );
            })}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-lg border border-zinc-800 p-4">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h3 className="text-xs font-semibold text-zinc-200">Fila de trabalho</h3>
                <span className="text-[10px] text-zinc-500">{agentDataStatus.tasks?.status === 'success' ? `${agentTasks.length} tarefas registradas` : agentDataStatus.tasks?.status === 'loading' ? 'Carregando…' : 'Fonte indisponível'}</span>
              </div>
              {agentDataStatus.tasks?.status === 'loading' ? <p className="text-xs text-zinc-500 py-3">Carregando tarefas…</p>
                : agentDataStatus.tasks?.status === 'error' ? <div className="text-xs text-rose-300 py-2"><p>Não foi possível consultar a fila de trabalho.</p><p className="mt-1 text-[11px] text-rose-200/80 break-words">{agentDataStatus.tasks.error}</p></div>
                : agentTasks.length === 0 ? <p className="text-xs text-zinc-500 py-3">Nenhuma tarefa de agente registrada.</p>
                : <div className="space-y-2">
                  {agentTasks.filter((t) => !['done', 'cancelled'].includes(t.status)).slice(0, 4).map((task) => (
                    <div key={task.id} className="flex items-start justify-between gap-3 text-xs">
                      <div className="min-w-0"><div className="text-zinc-200 truncate">{task.title}</div><div className="text-[10px] text-zinc-500 mt-0.5">{task.agent_title || 'Agente não identificado'}</div></div>
                      <span className={`shrink-0 rounded-md px-2 py-1 text-[10px] ${task.status === 'blocked' ? 'bg-rose-950 text-rose-300' : task.status === 'review' || task.status === 'awaiting_approval' ? 'bg-amber-950 text-amber-300' : 'bg-zinc-800 text-zinc-300'}`}>{task.status}</span>
                    </div>
                  ))}
                  {agentTasks.every((t) => ['done', 'cancelled'].includes(t.status)) && <p className="text-xs text-zinc-500">Não há tarefas em aberto.</p>}
                </div>}
            </div>
            <div className="rounded-lg border border-zinc-800 p-4">
              <div className="flex items-center justify-between gap-2 mb-3"><h3 className="text-xs font-semibold text-zinc-200">Execuções recentes</h3><span className="text-[10px] text-zinc-500">{agentDataStatus.runs?.status === 'success' ? `${agentRuns.length} execuções carregadas` : agentDataStatus.runs?.status === 'loading' ? 'Carregando…' : 'Fonte indisponível'}</span></div>
              {agentDataStatus.runs?.status === 'loading' ? <p className="text-xs text-zinc-500 py-3">Carregando execuções…</p>
                : agentDataStatus.runs?.status === 'error' ? <div className="text-xs text-rose-300 py-2"><p>Não foi possível consultar as execuções.</p><p className="mt-1 text-[11px] text-rose-200/80 break-words">{agentDataStatus.runs.error}</p></div>
                : agentRuns.length === 0 ? <p className="text-xs text-zinc-500 py-3">Nenhuma execução registrada até o momento.</p>
                : <div className="space-y-2">{agentRuns.slice(0, 4).map((run) => <div key={run.id} className="flex items-start justify-between gap-3 text-xs"><div className="min-w-0"><div className="text-zinc-200 truncate">{run.task_title || 'Execução sem tarefa'}</div><div className="text-[10px] text-zinc-500 mt-0.5">{run.agent_title || 'Agente'} · {run.model || 'Modelo não informado'}</div></div><span className="shrink-0 text-[10px] text-zinc-400">{run.status}</span></div>)}</div>}
            </div>
          </div>
          {Object.entries(agentDataStatus).some(([, source]) => source.status === 'error') && (
            <div role="status" className="rounded-lg border border-rose-900/60 bg-rose-950/20 p-3 text-[11px] text-rose-200 space-y-1">
              <p className="font-medium">Uma ou mais fontes da central de agentes falharam. Os indicadores afetados foram ocultados para não apresentar falhas como valores zero.</p>
              {Object.entries(agentDataStatus).filter(([, source]) => source.status === 'error').map(([key, source]) => <p key={key} className="break-words">{key}: {source.error}</p>)}
            </div>
          )}
        </section>

        {/* Main Analytics Split */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
          {/* Weekly Message Volume */}
          <section className="lg:col-span-2 bg-[#111113] border border-zinc-800 rounded-xl p-5 sm:p-6 flex flex-col justify-between">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
              <div>
                <h2 className="font-display text-sm font-semibold text-zinc-100">
                  Volume de mensagens
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5 tabular-nums">
                  {weeklyTotals.sent.toLocaleString('pt-BR')} enviadas
                  <span className="mx-1.5 text-zinc-700" aria-hidden="true">·</span>
                  {weeklyTotals.received.toLocaleString('pt-BR')} recebidas na semana
                </p>
              </div>

              {/* Interactive segmented filter */}
              <div
                className="inline-flex items-center p-0.5 bg-[#09090B] border border-zinc-800 rounded-lg self-start sm:self-auto"
                role="tablist"
                aria-label="Filtrar série do gráfico"
              >
                {(
                  [
                    { id: 'both', label: 'Ambas' },
                    { id: 'sent', label: 'Enviadas' },
                    { id: 'received', label: 'Recebidas' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={series === opt.id}
                    onClick={() => setSeries(opt.id)}
                    className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap ${
                      series === opt.id
                        ? 'bg-zinc-800 text-zinc-100 font-medium'
                        : 'text-zinc-500 hover:text-zinc-300'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Chart area with horizontal gridlines */}
            <div className="relative h-60 flex gap-3">
              <div className="flex flex-col justify-between pb-6 text-[11px] font-mono tabular-nums text-zinc-600 text-right w-9 shrink-0">
                {gridTicks.map((tick, i) => (
                  <span key={i}>{tick}</span>
                ))}
              </div>

              <div className="flex-1 relative flex flex-col">
                {/* Horizontal guide lines */}
                <div className="absolute inset-x-0 top-0 bottom-6 flex flex-col justify-between pointer-events-none">
                  {gridTicks.map((_, i) => (
                    <div key={i} className="w-full border-t border-zinc-800/70" />
                  ))}
                </div>

                {/* Bars */}
                <div className="relative z-10 flex-1 flex items-end justify-between gap-2 sm:gap-4 px-1">
                  {analytics.dailyMessages.map((day, idx) => {
                    const sentPct = (day.sent / maxDayVal) * 100;
                    const recPct = (day.received / maxDayVal) * 100;
                    const isHovered = hoveredDay === idx;

                    return (
                      <div
                        key={day.date}
                        onMouseEnter={() => setHoveredDay(idx)}
                        onMouseLeave={() => setHoveredDay(null)}
                        className="flex-1 h-full flex flex-col justify-end items-center relative"
                      >
                        {isHovered && (
                          <div className="absolute -top-9 left-1/2 -translate-x-1/2 bg-zinc-900 border border-zinc-700 text-[11px] font-mono tabular-nums text-zinc-100 px-2.5 py-1 rounded-md shadow-lg whitespace-nowrap z-20 pointer-events-none">
                            {day.date}: {day.sent} env · {day.received} rec
                          </div>
                        )}

                        <div className="w-full max-w-[44px] h-full flex items-end justify-center gap-1 pt-2">
                          {(series === 'both' || series === 'sent') && (
                            <div
                              style={{ height: day.sent === 0 ? '0%' : `${Math.max(sentPct, 2)}%` }}
                              className={`flex-1 rounded-t-sm transition-opacity duration-150 bg-zinc-300 ${
                                hoveredDay !== null && !isHovered ? 'opacity-40' : 'opacity-100'
                              }`}
                            />
                          )}
                          {(series === 'both' || series === 'received') && (
                            <div
                              style={{ height: day.received === 0 ? '0%' : `${Math.max(recPct, 2)}%` }}
                              className={`flex-1 rounded-t-sm transition-opacity duration-150 bg-emerald-500 ${
                                hoveredDay !== null && !isHovered ? 'opacity-40' : 'opacity-100'
                              }`}
                            />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* X-axis labels */}
                <div className="h-6 flex items-center justify-between gap-2 sm:gap-4 px-1 pt-2">
                  {analytics.dailyMessages.map((day, idx) => (
                    <span
                      key={day.date}
                      className={`flex-1 text-center text-[11px] font-mono tabular-nums truncate ${
                        hoveredDay === idx ? 'text-zinc-200' : 'text-zinc-500'
                      }`}
                    >
                      {day.date}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-zinc-800/80 flex items-center gap-5 text-xs text-zinc-400">
              <span className="inline-flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-[2px] bg-zinc-300" />
                Enviadas
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-[2px] bg-emerald-500" />
                Recebidas
              </span>
            </div>
          </section>

          {/* CRM Funnel Distribution */}
          <section className="bg-[#111113] border border-zinc-800 rounded-xl p-5 sm:p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-start justify-between gap-2 mb-5">
                <div>
                  <h2 className="font-display text-sm font-semibold text-zinc-100">
                    Funil comercial
                  </h2>
                  <p className="text-xs text-zinc-500 mt-0.5">Distribuição por etapa</p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('kanban')}
                  className="text-xs text-zinc-400 hover:text-zinc-100 inline-flex items-center gap-0.5 transition-colors whitespace-nowrap"
                >
                  <span>Abrir quadro</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="space-y-4">
                {analytics.leadsByStage.map((stage) => {
                  const total = analytics.totalLeads || 1;
                  const percent = Math.round((stage.count / total) * 100);
                  return (
                    <button
                      key={stage.stageId}
                      type="button"
                      onClick={() => onNavigate('kanban')}
                      className="w-full text-left group space-y-1.5"
                    >
                      <div className="flex items-baseline justify-between gap-2 text-xs">
                        <span className="text-zinc-200 group-hover:text-white font-medium truncate">
                          {stage.stageName}
                        </span>
                        <span className="font-mono text-[11px] text-zinc-400 tabular-nums shrink-0">
                          {stage.count} · R$ {stage.value.toLocaleString('pt-BR')}
                        </span>
                      </div>
                      <div className="h-1.5 w-full bg-zinc-800/90 rounded-full overflow-hidden">
                        <div
                          style={{ width: `${Math.max(percent, 3)}%` }}
                          className="h-full bg-emerald-500 group-hover:bg-emerald-400 rounded-full transition-colors"
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-zinc-800/80 flex items-center justify-between text-xs">
              <span className="text-zinc-500">Total em negociação</span>
              <span className="font-mono font-semibold text-emerald-400 tabular-nums">
                R$ {analytics.totalPipelineValue.toLocaleString('pt-BR')}
              </span>
            </div>
          </section>
        </div>

        {/* Bottom Row: Team Table & Recent Events */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
          {/* Team Performance Table */}
          <section className="bg-[#111113] border border-zinc-800 rounded-xl p-5 sm:p-6">
            <div className="flex items-start justify-between gap-2 mb-4">
              <div>
                <h2 className="font-display text-sm font-semibold text-zinc-100">
                  Desempenho da equipe
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Fila ativa, conversas resolvidas e tempo médio de resposta
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('users')}
                className="text-xs text-zinc-400 hover:text-zinc-100 inline-flex items-center gap-0.5 transition-colors whitespace-nowrap"
              >
                <span>Equipe</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-zinc-800 text-zinc-500 font-medium">
                    <th className="text-left pb-2.5 font-medium">Atendente</th>
                    <th className="text-right pb-2.5 font-medium">Abertas</th>
                    <th className="text-right pb-2.5 font-medium">Resolvidas</th>
                    <th className="text-right pb-2.5 font-medium">TMR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/70">
                  {analytics.agentPerformance.length === 0 ? (
                    <tr><td colSpan={4} className="py-6 text-center text-xs text-zinc-500">Sem dados de desempenho por atendente no período. O tempo médio de resposta não está disponível.</td></tr>
                  ) : analytics.agentPerformance.map((agent) => (
                    <tr key={agent.agentName} className="hover:bg-zinc-900/50 transition-colors">
                      <td className="py-3 pr-3">
                        <div className="flex items-center gap-2.5">
                          <SafeAvatar name={agent.agentName} size="sm" />
                          <span className="font-medium text-zinc-200 truncate">
                            {agent.agentName}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-2 text-right font-mono tabular-nums text-zinc-400">
                        {agent.openChats}
                      </td>
                      <td className="py-3 px-2 text-right font-mono tabular-nums text-zinc-100 font-medium">
                        {agent.resolvedChats}
                      </td>
                      <td className="py-3 pl-2 text-right font-mono tabular-nums text-emerald-400">
                        {agent.avgResponseMin === null ? '—' : `${agent.avgResponseMin} min`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Recent Events Feed */}
          <section className="bg-[#111113] border border-zinc-800 rounded-xl p-5 sm:p-6 flex flex-col">
            <div className="flex items-start justify-between gap-2 mb-4">
              <div>
                <h2 className="font-display text-sm font-semibold text-zinc-100">
                  Atividade recente
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Eventos de conexões, webhooks e automações
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('logs')}
                className="text-xs text-zinc-400 hover:text-zinc-100 inline-flex items-center gap-0.5 transition-colors whitespace-nowrap"
              >
                <span>Ver todos</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {logs.length === 0 ? (
              <div className="flex-1 flex items-center justify-center py-8 text-xs text-zinc-500">
                Nenhum evento registrado até o momento.
              </div>
            ) : (
              <div className="divide-y divide-zinc-800/70">
                {logs.slice(0, 6).map((log) => (
                  <div
                    key={log.id}
                    className="py-3 first:pt-1 last:pb-0 flex items-start justify-between gap-4 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-zinc-200 leading-snug">{log.message}</p>
                      <div className="text-[11px] text-zinc-500 flex items-center gap-1.5">
                        <span>{MODULE_LABELS[log.module] || log.module}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {new Date(log.timestamp).toLocaleTimeString('pt-BR', {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
