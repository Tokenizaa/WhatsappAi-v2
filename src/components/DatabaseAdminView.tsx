import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  ExternalLink,
  FileCode2,
  GitBranch,
  HardDrive,
  History,
  Lock,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Table2,
  Terminal,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../services/api';

type DbTab =
  | 'overview'
  | 'diagnostics'
  | 'migrations'
  | 'permissions'
  | 'explorer'
  | 'backups'
  | 'monitoring';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(2)} ${units[idx]}`;
}

function formatDate(raw?: string | null): string {
  if (!raw) return '—';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleString('pt-BR');
}

function severityClasses(severity: string): string {
  switch (severity) {
    case 'critical':
      return 'border-rose-800/70 bg-rose-950/40 text-rose-200';
    case 'high':
      return 'border-orange-800/70 bg-orange-950/40 text-orange-200';
    case 'medium':
      return 'border-amber-800/70 bg-amber-950/30 text-amber-200';
    case 'info':
      return 'border-sky-800/60 bg-sky-950/30 text-sky-200';
    default:
      return 'border-zinc-800 bg-zinc-900/60 text-zinc-300';
  }
}

function statusBadgeClasses(status: string): string {
  switch (status) {
    case 'conectado':
    case 'saudavel':
    case 'integro':
    case 'applied':
    case 'success':
    case 'ok':
    case 'confirmed':
    case 'api_verified':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    case 'atencao':
    case 'warning':
    case 'pending':
    case 'medium':
    case 'declared_unverified':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'degradado':
    case 'divergente':
    case 'critico':
    case 'checksum_mismatch':
    case 'error':
    case 'blocked':
    case 'critical':
    case 'desconectado':
    case 'sem_permissao':
    case 'api_not_found':
    case 'api_failed':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    default:
      return 'bg-zinc-800 text-zinc-300 border-zinc-700';
  }
}

function backupStatusLabel(status: string): string {
  switch (status) {
    case 'api_verified':
      return 'Verificado na API Cloud SQL';
    case 'declared_unverified':
      return 'Declarado · não verificado na API';
    case 'api_not_found':
      return 'Não encontrado na API';
    case 'api_failed':
      return 'Falha na validação API';
    case 'confirmed':
      return 'Legado (sem fonte API)';
    default:
      return status;
  }
}

export const DatabaseAdminView: React.FC = () => {
  const [tab, setTab] = useState<DbTab>('overview');
  const [expandedMenuGroups, setExpandedMenuGroups] = useState<string[]>(['main', 'governance', 'access', 'operations']);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Overview
  const [overview, setOverview] = useState<any | null>(null);

  // Diagnostics
  const [diagnostics, setDiagnostics] = useState<any | null>(null);

  // Migrations
  const [migrations, setMigrations] = useState<any | null>(null);
  const [migrationPlan, setMigrationPlan] = useState<any | null>(null);
  const [selectedMigration, setSelectedMigration] = useState<any | null>(null);
  const [selectedMigrationNames, setSelectedMigrationNames] = useState<string[]>([]);
  const [backupConfirmed, setBackupConfirmed] = useState(false);
  const [backupRef, setBackupRef] = useState('');
  const [confirmProduction, setConfirmProduction] = useState(false);
  const [confirmDestructive, setConfirmDestructive] = useState(false);

  // Permissions
  const [permissions, setPermissions] = useState<any | null>(null);

  // Explorer
  const [explorerSchema, setExplorerSchema] = useState<any | null>(null);
  const [selectedTableName, setSelectedTableName] = useState<string>('');
  const [tableDetail, setTableDetail] = useState<any | null>(null);
  const [tableDetailTab, setTableDetailTab] = useState<'columns' | 'indexes' | 'constraints' | 'relations'>('columns');
  const [sqlInput, setSqlInput] = useState('SELECT table_name, table_type FROM information_schema.tables WHERE table_schema = \'public\' ORDER BY table_name LIMIT 50');
  const [queryResult, setQueryResult] = useState<any | null>(null);
  const [tableSearch, setTableSearch] = useState('');

  // Backups
  const [backups, setBackups] = useState<any | null>(null);
  const [newBackupRef, setNewBackupRef] = useState('');
  const [newBackupType, setNewBackupType] = useState<'manual' | 'automated' | 'pitr'>('manual');
  const [newBackupMigration, setNewBackupMigration] = useState('');
  const [newBackupStrategy, setNewBackupStrategy] = useState('');
  const [newBackupNotes, setNewBackupNotes] = useState('');

  // Monitoring & Audit
  const [monitoring, setMonitoring] = useState<any | null>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [auditFilter, setAuditFilter] = useState('');

  const loadOverview = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      setOverview(await api.getDbAdminOverview());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao carregar visão geral.');
    } finally {
      setBusy(false);
    }
  }, []);

  const loadMigrations = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const data = await api.getDbMigrations();
      setMigrations(data);
      setMigrationPlan(null);
      setSelectedMigrationNames((current) =>
        current.filter((name) => data.items?.some((item: any) => item.name === name && item.status === 'pending')),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao listar migrações.');
    } finally {
      setBusy(false);
    }
  }, []);

  const loadPermissions = useCallback(async (audit = false) => {
    setBusy(true);
    setError('');
    try {
      setPermissions(await api.getDbPermissions(audit));
      if (audit) setNotice('Teste de conexão e permissões registrado na auditoria.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao verificar permissões.');
    } finally {
      setBusy(false);
    }
  }, []);

  const loadExplorer = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const data = await api.getDbExplorerSchema();
      setExplorerSchema(data);
      if (data.tables?.length > 0 && !selectedTableName) {
        const first = data.tables[0].name;
        setSelectedTableName(first);
        setTableDetail(await api.inspectDbTable(first));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao carregar explorador de schema.');
    } finally {
      setBusy(false);
    }
  }, [selectedTableName]);

  const loadBackups = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      setBackups(await api.getDbBackups());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao consultar backups.');
    } finally {
      setBusy(false);
    }
  }, []);

  const loadMonitoring = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const [m, a] = await Promise.all([
        api.getDbMonitoring(),
        api.getDbAuditLogs(100, auditFilter || undefined),
      ]);
      setMonitoring(m);
      setAuditLogs(a);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao carregar métricas e auditoria.');
    } finally {
      setBusy(false);
    }
  }, [auditFilter]);

  useEffect(() => {
    if (tab === 'overview') void loadOverview();
    if (tab === 'migrations') void loadMigrations();
    if (tab === 'permissions') void loadPermissions(false);
    if (tab === 'explorer') void loadExplorer();
    if (tab === 'backups') void loadBackups();
    if (tab === 'monitoring') void loadMonitoring();
  }, [tab, loadOverview, loadMigrations, loadPermissions, loadExplorer, loadBackups, loadMonitoring]);

  const handleRunDiagnostics = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api.runDbDiagnostics();
      setDiagnostics(res);
      setNotice(`Diagnóstico completo concluído em ${res.durationMs} ms.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao executar diagnóstico.');
    } finally {
      setBusy(false);
    }
  };

  const handleGeneratePlan = async () => {
    setBusy(true);
    setError('');
    try {
      if (selectedMigrationNames.length === 0) {
        setError('Selecione ao menos uma migração pendente para preparar a aplicação.');
        setBusy(false);
        return;
      }
      const plan = await api.generateDbMigrationPlan(selectedMigrationNames);
      setMigrationPlan(plan);
      setNotice('Plano de migração gerado com análise de impacto.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao gerar plano de migração.');
    } finally {
      setBusy(false);
    }
  };

  const handleApplyMigrations = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (selectedMigrationNames.length === 0) throw new Error('Selecione ao menos uma migração pendente.');
      const res = await api.applyDbMigrations({
        selectedMigrationNames,
        backupConfirmed,
        backupRef: backupRef.trim(),
        confirmProduction,
        confirmDestructive,
      });
      setNotice(
        res.status === 'up_to_date'
          ? res.message
          : `${res.applied?.length || 0} migração(ões) aplicada(s) e verificada(s).`,
      );
      setBackupConfirmed(false);
      setConfirmDestructive(false);
      await loadMigrations();
      await loadOverview();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao aplicar migrações.');
    } finally {
      setBusy(false);
    }
  };

  const handleSelectTable = async (name: string) => {
    setSelectedTableName(name);
    setError('');
    try {
      setTableDetail(await api.inspectDbTable(name));
      setSqlInput(`SELECT * FROM public.${name} LIMIT 50`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao inspecionar tabela.');
    }
  };

  const handleRunQuery = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await api.executeDbReadOnlyQuery(sqlInput, 100);
      setQueryResult(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao executar consulta.');
      setQueryResult(null);
    } finally {
      setBusy(false);
    }
  };

  const handleExportCsv = async () => {
    setBusy(true);
    setError('');
    try {
      const csv = await api.exportDbQueryCsv(sqlInput);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `whatsbot-sql-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice('Exportação CSV concluída e registrada na auditoria.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao exportar CSV.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBackupRef.trim()) return;
    setBusy(true);
    setError('');
    try {
      const res = await api.recordDbBackup({
        backupRef: newBackupRef.trim(),
        backupType: newBackupType,
        relatedMigration: newBackupMigration.trim() || undefined,
        recoveryStrategy: newBackupStrategy.trim() || undefined,
        notes: newBackupNotes.trim() || undefined,
      });
      setNewBackupRef('');
      setNewBackupMigration('');
      setNewBackupStrategy('');
      setNewBackupNotes('');
      setNotice(
        res?.verification?.message ||
          'Referência de backup registrada no PostgreSQL.',
      );
      await loadBackups();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao registrar backup.');
    } finally {
      setBusy(false);
    }
  };

  const filteredTables = (explorerSchema?.tables || []).filter((t: any) =>
    t.name.toLowerCase().includes(tableSearch.trim().toLowerCase()),
  );

  const pendingMigrationNames: string[] = (migrations?.items || [])
    .filter((item: any) => item.status === 'pending')
    .map((item: any) => item.name);

  const handleToggleMigration = (name: string, checked: boolean) => {
    const index = pendingMigrationNames.indexOf(name);
    if (index < 0) return;
    // A seleção sempre é um prefixo contínuo: nenhuma migração pode pular uma anterior.
    setSelectedMigrationNames(checked
      ? pendingMigrationNames.slice(0, index + 1)
      : pendingMigrationNames.slice(0, index));
    setMigrationPlan(null);
    setBackupConfirmed(false);
    setConfirmDestructive(false);
  };

  const handleSelectAllPending = () => {
    setSelectedMigrationNames((current) =>
      current.length === pendingMigrationNames.length ? [] : [...pendingMigrationNames],
    );
    setMigrationPlan(null);
    setBackupConfirmed(false);
    setConfirmDestructive(false);
  };

  const navGroups: Array<{
    id: string;
    label: string;
    items: Array<{ id: DbTab; label: string; icon: React.ComponentType<{ className?: string }> }>;
  }> = [
    { id: 'main', label: 'Painel', items: [{ id: 'overview', label: 'Visão geral', icon: Database }] },
    { id: 'governance', label: 'Governança', items: [
      { id: 'diagnostics', label: 'Diagnóstico', icon: ShieldCheck },
      { id: 'migrations', label: 'Migrações', icon: GitBranch },
    ] },
    { id: 'access', label: 'Administração', items: [
      { id: 'permissions', label: 'Conexão e permissões', icon: Lock },
      { id: 'explorer', label: 'Explorador SQL', icon: Terminal },
    ] },
    { id: 'operations', label: 'Operação', items: [
      { id: 'backups', label: 'Backups', icon: HardDrive },
      { id: 'monitoring', label: 'Monitoramento e auditoria', icon: Activity },
    ] },
  ];

  return (
    <main className="h-full overflow-y-auto bg-[#09090B] text-zinc-100 p-5 md:p-7">
      <div className="max-w-[1480px] mx-auto space-y-5">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-widest text-emerald-400 flex items-center gap-2 font-medium">
              <Database className="w-3.5 h-3.5" />
              Infraestrutura · PostgreSQL &amp; Cloud SQL
            </p>
            <h1 className="text-2xl md:text-3xl font-semibold mt-1.5 tracking-tight">
              Central de Administração do Banco de Dados
            </h1>
            <p className="text-sm text-zinc-400 mt-1">
              Diagnóstico real, governança de migrações, permissões, inspeção somente leitura e auditoria persistida no PostgreSQL.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setTab('diagnostics');
                void handleRunDiagnostics();
              }}
              className="inline-flex items-center gap-2 h-9 px-3.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 text-xs font-semibold transition-colors"
            >
              <ShieldCheck className="w-4 h-4" />
              Executar verificação
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (tab === 'overview') void loadOverview();
                if (tab === 'diagnostics') void handleRunDiagnostics();
                if (tab === 'migrations') void loadMigrations();
                if (tab === 'permissions') void loadPermissions(false);
                if (tab === 'explorer') void loadExplorer();
                if (tab === 'backups') void loadBackups();
                if (tab === 'monitoring') void loadMonitoring();
              }}
              className="inline-flex items-center gap-2 h-9 px-3 rounded-lg bg-[#111113] hover:bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
              Atualizar
            </button>
          </div>
        </header>

        {error && (
          <div className="p-3 rounded-xl border border-rose-800/70 bg-rose-950/40 text-rose-200 text-xs flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <XCircle className="w-4 h-4 shrink-0" />
              {error}
            </span>
            <button type="button" onClick={() => setError('')} className="text-rose-300 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {notice && (
          <div className="p-3 rounded-xl border border-emerald-800/70 bg-emerald-950/30 text-emerald-200 text-xs flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {notice}
            </span>
            <button type="button" onClick={() => setNotice('')} className="text-emerald-300 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-[248px_minmax(0,1fr)] gap-5 items-start">
          <aside className="rounded-xl border border-zinc-800 bg-[#111113] p-3 lg:sticky lg:top-4">
            <div className="px-2 pb-3 mb-2 border-b border-zinc-800">
              <p className="text-[10px] uppercase tracking-[0.16em] text-zinc-500 font-semibold">Navegação</p>
              <p className="text-sm font-semibold text-zinc-100 mt-1">Banco de Dados</p>
            </div>
            <nav aria-label="Navegação do módulo Banco de Dados" className="space-y-3">
              {navGroups.map((group) => {
                const expanded = expandedMenuGroups.includes(group.id);
                return (
                  <div key={group.id}>
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => setExpandedMenuGroups((current) =>
                        expanded ? current.filter((id) => id !== group.id) : [...current, group.id],
                      )}
                      className="w-full flex items-center justify-between px-2 py-1.5 text-[10px] uppercase tracking-wider font-semibold text-zinc-500 hover:text-zinc-200"
                    >
                      {group.label}
                      {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                    </button>
                    {expanded && (
                      <div className="mt-1 ml-1 pl-2 border-l border-zinc-800 space-y-1">
                        {group.items.map((item) => {
                          const Icon = item.icon;
                          const active = tab === item.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => setTab(item.id)}
                              aria-current={active ? 'page' : undefined}
                              className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs transition-colors ${
                                active
                                  ? 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/20'
                                  : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100 border border-transparent'
                              }`}
                            >
                              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-emerald-400' : 'text-zinc-500'}`} />
                              <span className="min-w-0 truncate">{item.label}</span>
                              {item.id === 'migrations' && pendingMigrationNames.length > 0 && (
                                <span className="ml-auto rounded-full bg-amber-500/15 text-amber-300 px-1.5 py-0.5 text-[10px] tabular-nums">
                                  {pendingMigrationNames.length}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </nav>
          </aside>
          <div className="min-w-0 space-y-5">

        {/* OVERVIEW */}
        {tab === 'overview' && (
          <section className="space-y-5">
            {!overview ? (
              <div className="p-8 text-center text-sm text-zinc-500 rounded-xl border border-zinc-800 bg-[#111113]">
                {busy ? 'Consultando PostgreSQL em tempo real...' : 'Sem dados carregados.'}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="rounded-xl border border-zinc-800 bg-[#111113] p-4">
                    <div className="text-[11px] text-zinc-500 uppercase tracking-wider">Status da conexão</div>
                    <div className="mt-2 flex items-center gap-2">
                      <span className={`text-xs font-semibold px-2 py-0.5 rounded border uppercase ${statusBadgeClasses(overview.status)}`}>
                        {overview.status}
                      </span>
                      {overview.latencyMs !== null && (
                        <span className="font-mono text-xs text-zinc-400 tabular-nums">{overview.latencyMs} ms</span>
                      )}
                    </div>
                    <p className="text-xs text-zinc-500 mt-2 truncate">{overview.connection.connectedDatabase || overview.connection.database}</p>
                  </div>

                  <div className="rounded-xl border border-zinc-800 bg-[#111113] p-4">
                    <div className="text-[11px] text-zinc-500 uppercase tracking-wider">Integridade do schema</div>
                    <div className="mt-2">
                      <span className={`text-xs font-semibold px-2 py-0.5 rounded border uppercase ${statusBadgeClasses(overview.schemaIntegrity.status)}`}>
                        {overview.schemaIntegrity.status}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-500 mt-2">
                      {overview.schemaIntegrity.missingTablesCount} tab. / {overview.schemaIntegrity.missingColumnsCount} col. ausentes
                    </p>
                  </div>

                  <div className="rounded-xl border border-zinc-800 bg-[#111113] p-4">
                    <div className="text-[11px] text-zinc-500 uppercase tracking-wider">Migrações</div>
                    <div className="mt-2 text-2xl font-semibold font-mono tabular-nums">
                      {overview.migrations.totalApplied}
                      <span className="text-sm text-zinc-500 font-normal"> / {overview.migrations.totalLocal}</span>
                    </div>
                    <p className="text-xs text-zinc-500 mt-1">
                      {overview.migrations.pendingCount} pendente(s) · {overview.migrations.checksumMismatchCount} divergência(s)
                    </p>
                  </div>

                  <div className="rounded-xl border border-zinc-800 bg-[#111113] p-4">
                    <div className="text-[11px] text-zinc-500 uppercase tracking-wider">Tamanho e volume</div>
                    <div className="mt-2 text-2xl font-semibold font-mono tabular-nums">
                      {formatBytes(overview.server?.databaseSizeBytes || 0)}
                    </div>
                    <p className="text-xs text-zinc-500 mt-1">
                      {overview.server?.tableCount || 0} tabelas · {(overview.server?.totalRows || 0).toLocaleString('pt-BR')} registros
                    </p>
                  </div>
                </div>

                {overview.auditLoadError && (
                  <div className="rounded-xl border border-amber-800/70 bg-amber-950/30 p-3.5 text-xs text-amber-200 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      Aviso ao consultar trilha de auditoria (<span className="font-mono">db_admin_audit_logs</span>): {overview.auditLoadError}
                    </span>
                  </div>
                )}

                {overview.alerts?.length > 0 && (
                  <div className="space-y-2">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">Alertas ativos</h2>
                    {overview.alerts.map((alert: any) => (
                      <div key={alert.id} className={`rounded-xl border p-3.5 text-xs ${severityClasses(alert.severity)}`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold flex items-center gap-2">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            {alert.title}
                          </span>
                          <span className="font-mono text-[10px] opacity-80">{alert.code}</span>
                        </div>
                        <p className="mt-1 opacity-90">{alert.message}</p>
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid lg:grid-cols-2 gap-4">
                  <div className="rounded-xl border border-zinc-800 bg-[#111113] p-5 space-y-3">
                    <h2 className="text-sm font-semibold text-zinc-100">Identidade e infraestrutura Cloud SQL</h2>
                    <dl className="grid grid-cols-2 gap-y-2.5 gap-x-4 text-xs">
                      <dt className="text-zinc-500">Projeto GCP</dt>
                      <dd className="font-mono text-zinc-200">{overview.connection.gcpProject}</dd>
                      <dt className="text-zinc-500">Instância Cloud SQL</dt>
                      <dd className="font-mono text-zinc-200">{overview.connection.cloudSqlInstance}</dd>
                      <dt className="text-zinc-500">Região</dt>
                      <dd className="font-mono text-zinc-200">{overview.connection.gcpRegion}</dd>
                      <dt className="text-zinc-500">Mecanismo</dt>
                      <dd className="text-zinc-200">{overview.connection.hostLabel}</dd>
                      <dt className="text-zinc-500">Usuário conectado</dt>
                      <dd className="font-mono text-emerald-300">{overview.connection.connectedUser || overview.connection.runtimeUser}</dd>
                      <dt className="text-zinc-500">Schemas / Extensões</dt>
                      <dd className="font-mono text-zinc-200">{overview.server?.schemaCount ?? 0} / {overview.server?.extensionCount ?? 0}</dd>
                      <dt className="text-zinc-500">Serviço Cloud Run</dt>
                      <dd className="font-mono text-zinc-300 truncate">{overview.connection.cloudRunService || 'local'}</dd>
                      <dt className="text-zinc-500">Última verificação</dt>
                      <dd className="text-zinc-300">{formatDate(overview.lastCheckedAt || overview.checkedAt)}</dd>
                    </dl>
                  </div>

                  <div className="rounded-xl border border-zinc-800 bg-[#111113] p-5 space-y-3">
                    <h2 className="text-sm font-semibold text-zinc-100">PostgreSQL &amp; Pool de conexões</h2>
                    <dl className="grid grid-cols-2 gap-y-2.5 gap-x-4 text-xs">
                      <dt className="text-zinc-500">Versão</dt>
                      <dd className="text-zinc-200 col-span-1 truncate" title={overview.server?.version || ''}>
                        {overview.server?.version?.split(' on ')[0] || '—'}
                      </dd>
                      <dt className="text-zinc-500">Conexões na instância</dt>
                      <dd className="font-mono text-zinc-200 tabular-nums">
                        {overview.pool.pgTotalConnections} / {overview.pool.pgMaxConnections}
                      </dd>
                      <dt className="text-zinc-500">Ativas / Ociosas</dt>
                      <dd className="font-mono text-zinc-200 tabular-nums">
                        {overview.pool.pgActiveConnections} / {overview.pool.pgIdleConnections}
                      </dd>
                      <dt className="text-zinc-500">Pool da aplicação</dt>
                      <dd className="font-mono text-zinc-200 tabular-nums">
                        {overview.pool.appPoolTotal} total · {overview.pool.appPoolIdle} idle · {overview.pool.appPoolWaiting} fila
                      </dd>
                      <dt className="text-zinc-500">SSL da instância</dt>
                      <dd className="text-zinc-200">{overview.connection.sslEnabled ? 'Ativo' : 'Desativado'}</dd>
                      <dt className="text-zinc-500">Última migração</dt>
                      <dd className="font-mono text-zinc-200 truncate">{overview.migrations.lastAppliedName || 'Nenhuma'}</dd>
                      <dt className="text-zinc-500">Aplicada em</dt>
                      <dd className="text-zinc-300">{formatDate(overview.migrations.lastAppliedAt)}</dd>
                      <dt className="text-zinc-500">DDL no runtime</dt>
                      <dd className="text-zinc-200">{overview.permissions.canCreateInPublic ? 'Habilitado' : 'Bloqueado (menor privilégio)'}</dd>
                    </dl>
                  </div>
                </div>
              </>
            )}
          </section>
        )}

        {/* DIAGNOSTICS */}
        {tab === 'diagnostics' && (
          <section className="space-y-4">
            <div className="rounded-xl border border-zinc-800 bg-[#111113] p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold">Verificação completa de integridade</h2>
                <p className="text-xs text-zinc-400 mt-1">
                  Valida conectividade, permissões, consistência Drizzle vs PostgreSQL, índices, foreign keys, checksums de migração e logs recentes.
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRunDiagnostics()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 text-xs font-semibold"
              >
                <Play className="w-3.5 h-3.5" />
                {busy ? 'Executando...' : 'Executar diagnóstico agora'}
              </button>
            </div>

            {diagnostics && (
              <>
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className={`px-2.5 py-1 rounded border font-semibold uppercase ${statusBadgeClasses(diagnostics.overallStatus)}`}>
                    Status: {diagnostics.overallStatus}
                  </span>
                  <span className="font-mono text-zinc-400">Execução: {diagnostics.executionId}</span>
                  <span className="font-mono text-zinc-400">{diagnostics.durationMs} ms</span>
                  <span className="text-zinc-500">{formatDate(diagnostics.ranAt)}</span>
                </div>

                <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {diagnostics.checks.map((chk: any, idx: number) => (
                    <div key={idx} className="rounded-xl border border-zinc-800 bg-[#111113] p-4 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-zinc-100">{chk.name}</span>
                        <span className={`text-[10px] px-2 py-0.5 rounded border uppercase font-semibold ${statusBadgeClasses(chk.status)}`}>
                          {chk.status}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-400">{chk.detail}</p>
                      <p className="text-[11px] font-mono text-zinc-500">{chk.durationMs} ms</p>
                    </div>
                  ))}
                </div>

                <div className="space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    Achados e recomendações ({diagnostics.issues.length})
                  </h3>
                  {diagnostics.issues.length === 0 ? (
                    <div className="rounded-xl border border-emerald-800/50 bg-emerald-950/20 p-4 text-xs text-emerald-200 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4" />
                      Nenhuma inconsistência detectada no banco de dados.
                    </div>
                  ) : (
                    diagnostics.issues.map((issue: any) => (
                      <article key={issue.id} className={`rounded-xl border p-4 space-y-2 text-xs ${severityClasses(issue.severity)}`}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-sm">{issue.title}</span>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded border border-current/30">
                              {issue.severity}
                            </span>
                            <span className="font-mono text-[10px] uppercase opacity-80">{issue.category}</span>
                          </div>
                        </div>
                        <dl className="grid md:grid-cols-2 gap-2 pt-1">
                          <div><dt className="opacity-70 font-medium">Evidência</dt><dd className="mt-0.5 font-mono text-[11px]">{issue.evidence}</dd></div>
                          <div><dt className="opacity-70 font-medium">Impacto</dt><dd className="mt-0.5">{issue.impact}</dd></div>
                          <div><dt className="opacity-70 font-medium">Causa provável</dt><dd className="mt-0.5">{issue.probableCause}</dd></div>
                          <div><dt className="opacity-70 font-medium">Correção recomendada</dt><dd className="mt-0.5">{issue.recommendedFix}</dd></div>
                        </dl>
                        <div className="text-[11px] opacity-75">
                          Correção automática segura: {issue.autoFixable ? 'Disponível' : 'Requer revisão/autorização humana'}
                        </div>
                      </article>
                    ))
                  )}
                </div>
              </>
            )}
          </section>
        )}

        {/* MIGRATIONS */}
        {tab === 'migrations' && (
          <section className="space-y-4">
            <div className="rounded-xl border border-zinc-800 bg-[#111113] p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold">Gerenciador de Migrações (public.whatsbot_schema_migrations)</h2>
                <p className="text-xs text-zinc-400 mt-1">
                  Integrado ao runner oficial <span className="font-mono text-zinc-300">scripts/db-migrate.mjs</span> com validação SHA-256 e advisory lock.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy || selectedMigrationNames.length === 0 || !migrations?.valid}
                  onClick={() => void handleGeneratePlan()}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-zinc-950 text-xs font-semibold"
                >
                  <FileCode2 className="w-3.5 h-3.5" />
                  Preparar aplicação ({selectedMigrationNames.length})
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void loadMigrations()}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-xs font-medium"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Verificar integridade
                </button>
              </div>
            </div>

            {migrations && !migrations.migrationCredentialsConfigured && (
              <div className="rounded-xl border border-sky-800/60 bg-sky-950/30 p-4 text-xs text-sky-200">
                <b>Menor privilégio ativo:</b> este runtime não possui <span className="font-mono">SQL_MIGRATION_USER</span> / <span className="font-mono">SQL_MIGRATION_PASSWORD</span> configurados. A inspeção, validação de checksum e geração de plano funcionam normalmente; para aplicar novas migrações pela interface, configure a identidade dedicada de migração via Secret Manager.
              </div>
            )}

            {migrations?.errors?.length > 0 && (
              <div className="rounded-xl border border-rose-800/70 bg-rose-950/40 p-4 space-y-1 text-xs text-rose-200">
                <b className="block">Erros de validação do ledger:</b>
                {migrations.errors.map((err: any, i: number) => (
                  <p key={i} className="font-mono">{err.code}: {err.message}</p>
                ))}
              </div>
            )}

            {migrations && (
              <div className="rounded-xl border border-zinc-800 bg-[#111113] p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-zinc-100">
                    {selectedMigrationNames.length} de {pendingMigrationNames.length} migração(ões) pendente(s) selecionada(s)
                  </p>
                  <p className="text-[11px] text-zinc-400 mt-1">
                    A seleção respeita a ordem do histórico: ao marcar uma versão posterior, as anteriores pendentes também são incluídas.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy || pendingMigrationNames.length === 0 || !migrations.valid}
                  onClick={handleSelectAllPending}
                  className="px-3 py-2 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 text-xs"
                >
                  {selectedMigrationNames.length === pendingMigrationNames.length && pendingMigrationNames.length > 0
                    ? 'Limpar seleção'
                    : 'Selecionar todas as pendentes'}
                </button>
              </div>
            )}

            {migrations && (
              <div className="rounded-xl border border-zinc-800 bg-[#111113] overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-zinc-800 text-zinc-500 uppercase text-[10px]">
                    <tr>
                      <th className="py-3 px-4">Selecionar</th>
                      <th className="py-3 px-4">Versão</th>
                      <th className="py-3 px-4">Arquivo</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Risco</th>
                      <th className="py-3 px-4">Checksum SHA-256</th>
                      <th className="py-3 px-4">Aplicada em</th>
                      <th className="py-3 px-4 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/70">
                    {migrations.items.map((m: any) => (
                      <tr key={m.name} className="hover:bg-zinc-900/60">
                        <td className="py-3 px-4">
                          <input
                            type="checkbox"
                            aria-label={`Selecionar migração ${m.name}`}
                            checked={selectedMigrationNames.includes(m.name)}
                            disabled={m.status !== 'pending' || !migrations.valid || busy}
                            onChange={(event) => handleToggleMigration(m.name, event.target.checked)}
                            className="h-4 w-4 accent-emerald-500 disabled:opacity-30"
                          />
                        </td>
                        <td className="py-3 px-4 font-mono text-zinc-300">{m.version}</td>
                        <td className="py-3 px-4 font-mono text-zinc-100">{m.name}</td>
                        <td className="py-3 px-4">
                          <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold uppercase ${statusBadgeClasses(m.status)}`}>
                            {m.status === 'applied' ? 'Aplicada' : m.status === 'pending' ? 'Pendente' : 'Checksum divergente'}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold uppercase ${severityClasses(m.impact.riskLevel)}`}>
                            {m.impact.riskLevel}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-zinc-400" title={m.checksum}>
                          {m.checksum.slice(0, 14)}…
                        </td>
                        <td className="py-3 px-4 text-zinc-400">
                          {formatDate(m.appliedAt)}
                          {m.appliedBy && <span className="block text-[10px] text-zinc-500">{m.appliedBy}</span>}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => setSelectedMigration(m)}
                            className="px-2.5 py-1 rounded border border-zinc-700 hover:bg-zinc-800 text-[11px]"
                          >
                            Ver SQL e impacto
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {migrationPlan && (
              <div className="rounded-xl border border-zinc-800 bg-[#111113] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">Plano de execução ({migrationPlan.pendingCount} selecionada(s))</h3>
                  <span className="text-xs text-zinc-500">{formatDate(migrationPlan.generatedAt)}</span>
                </div>

                {migrationPlan.pendingCount === 0 ? (
                  <p className="text-xs text-emerald-300">Banco atualizado: nenhuma migração pendente para executar.</p>
                ) : (
                  <div className="space-y-3">
                    {migrationPlan.steps.map((step: any) => (
                      <div key={step.name} className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <b className="font-mono">{step.order}. {step.name}</b>
                          <span className={`px-2 py-0.5 rounded border text-[10px] uppercase font-semibold ${severityClasses(step.riskLevel)}`}>
                            {step.riskLevel} {step.isDestructive ? '· destrutiva' : ''}
                          </span>
                        </div>
                        <p className="text-zinc-400">
                          Tabelas: {step.tablesAffected.join(', ') || 'nenhuma'} · Transacional: {step.isTransactional ? 'Sim' : 'Não'}
                        </p>
                        <p className="text-zinc-500">Recuperação: {step.recoveryStrategy}</p>
                      </div>
                    ))}

                    {migrationPlan.recordsLoadError && (
                      <div className="rounded-lg border border-rose-800/70 bg-rose-950/40 p-3 text-xs text-rose-200">
                        <b>Erro ao ler registros de backup:</b> {migrationPlan.recordsLoadError}
                      </div>
                    )}

                    <div
                      className={`rounded-lg border p-3 text-xs ${
                        migrationPlan.hasRealBackupVerificationAvailable
                          ? 'border-emerald-800/60 bg-emerald-950/20 text-emerald-200'
                          : 'border-amber-800/70 bg-amber-950/30 text-amber-200'
                      }`}
                    >
                      <b>Verificação de backup na Cloud SQL Admin API:</b>{' '}
                      {migrationPlan.cloudSqlApiMessage ||
                        'Status da verificação automática indisponível.'}
                    </div>

                    {migrationPlan.hasDestructive && !migrationPlan.hasRealBackupVerificationAvailable && (
                      <div className="rounded-lg border border-rose-800/80 bg-rose-950/50 p-3 text-xs text-rose-200 font-medium">
                        Execução bloqueada: este plano contém operações destrutivas e a verificação real via Cloud SQL Admin API (<span className="font-mono">roles/cloudsql.viewer</span>) não está disponível neste ambiente.
                      </div>
                    )}

                    <div className="rounded-lg border border-zinc-700 bg-zinc-900 p-4 space-y-3 text-xs">
                      <h4 className="font-semibold text-zinc-100">Confirmação obrigatória antes de aplicar</h4>
                      <label className="block text-zinc-400">
                        ID / Referência do backup no Cloud SQL
                        <input
                          value={backupRef}
                          onChange={(e) => setBackupRef(e.target.value)}
                          placeholder="Ex: 1734567890000"
                          className="mt-1 block w-full rounded-lg bg-[#09090B] border border-zinc-700 px-3 py-2 text-zinc-100 font-mono text-xs"
                        />
                      </label>
                      <label className="flex items-center gap-2 text-zinc-300">
                        <input type="checkbox" checked={backupConfirmed} onChange={(e) => setBackupConfirmed(e.target.checked)} />
                        Confirmo que existe backup recente e verificável do Cloud SQL.
                      </label>
                      <label className="flex items-center gap-2 text-zinc-300">
                        <input type="checkbox" checked={confirmProduction} onChange={(e) => setConfirmProduction(e.target.checked)} />
                        Autorizo execução sequencial controlada com advisory lock.
                      </label>
                      {migrationPlan.hasDestructive && (
                        <label className="flex items-center gap-2 text-rose-300 font-medium">
                          <input type="checkbox" checked={confirmDestructive} onChange={(e) => setConfirmDestructive(e.target.checked)} />
                          Estou ciente de que há operações destrutivas/irreversíveis neste plano.
                        </label>
                      )}
                      <button
                        type="button"
                        disabled={
                          busy ||
                          selectedMigrationNames.length === 0 ||
                          !migrations?.canApplyViaUi ||
                          !backupConfirmed ||
                          !backupRef.trim() ||
                          (migrationPlan.hasDestructive &&
                            (!confirmDestructive || !migrationPlan.hasRealBackupVerificationAvailable))
                        }
                        onClick={() => void handleApplyMigrations()}
                        className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-zinc-950 font-semibold"
                      >
                        Aplicar {selectedMigrationNames.length} migração(ões) selecionada(s)
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* PERMISSIONS */}
        {tab === 'permissions' && (
          <section className="space-y-4">
            <div className="rounded-xl border border-zinc-800 bg-[#111113] p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold">Conexão e matriz de permissões PostgreSQL</h2>
                <p className="text-xs text-zinc-400 mt-1">
                  Senhas, tokens e segredos nunca são exibidos. O teste de escrita usa transação revertida automaticamente.
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void loadPermissions(true)}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 text-xs font-semibold"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Testar conexão e permissões
              </button>
            </div>

            {permissions && (
              <>
                <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {permissions.matrix.map((item: any, idx: number) => (
                    <div key={idx} className="rounded-xl border border-zinc-800 bg-[#111113] p-4 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-zinc-100">{item.capability}</span>
                        <span className={`text-[10px] px-2 py-0.5 rounded border font-semibold uppercase ${item.granted ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : 'bg-zinc-800 text-zinc-400 border-zinc-700'}`}>
                          {item.granted ? 'Ativo' : 'Restrito'}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-400">{item.detail}</p>
                      <p className="text-[11px] text-zinc-500">{item.leastPrivilegeNote}</p>
                    </div>
                  ))}
                </div>

                <div className="rounded-xl border border-zinc-800 bg-[#111113] p-5 space-y-3">
                  <h3 className="text-sm font-semibold">Separação de identidades (IAM &amp; PostgreSQL)</h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-zinc-800 text-zinc-500 uppercase text-[10px]">
                        <tr>
                          <th className="py-2.5 px-3">Camada</th>
                          <th className="py-2.5 px-3">Identidade</th>
                          <th className="py-2.5 px-3">Permissão recomendada</th>
                          <th className="py-2.5 px-3">Finalidade</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-800/70">
                        {permissions.iamGuidance.map((row: any, i: number) => (
                          <tr key={i}>
                            <td className="py-2.5 px-3 font-medium text-zinc-200">{row.layer}</td>
                            <td className="py-2.5 px-3 font-mono text-emerald-300">{row.identity}</td>
                            <td className="py-2.5 px-3 font-mono text-[11px] text-zinc-300">{row.permission}</td>
                            <td className="py-2.5 px-3 text-zinc-400">{row.purpose}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </section>
        )}

        {/* EXPLORER */}
        {tab === 'explorer' && (
          <section className="grid lg:grid-cols-[270px_1fr] gap-4">
            <aside className="rounded-xl border border-zinc-800 bg-[#111113] p-3 space-y-2.5 h-fit max-h-[760px] overflow-y-auto">
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                  <Table2 className="w-3.5 h-3.5 text-emerald-400" />
                  Tabelas ({explorerSchema?.tables?.length || 0})
                </span>
                <span className="text-[10px] font-mono text-zinc-500">public</span>
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-2.5" />
                <input
                  value={tableSearch}
                  onChange={(e) => setTableSearch(e.target.value)}
                  placeholder="Filtrar tabelas..."
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-[#09090B] border border-zinc-800 text-xs text-zinc-200"
                />
              </div>
              <div className="space-y-0.5">
                {filteredTables.map((t: any) => (
                  <button
                    key={t.name}
                    type="button"
                    onClick={() => void handleSelectTable(t.name)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-xs transition-colors ${
                      selectedTableName === t.name
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100 border border-transparent'
                    }`}
                  >
                    <span className="font-mono truncate">{t.name}</span>
                    <span className="font-mono text-[10px] text-zinc-500 tabular-nums shrink-0">
                      {t.rowCount}
                    </span>
                  </button>
                ))}
              </div>
            </aside>

            <div className="space-y-4 min-w-0">
              {tableDetail && (
                <div className="rounded-xl border border-zinc-800 bg-[#111113] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold font-mono text-zinc-100">public.{tableDetail.tableName}</h3>
                      <p className="text-xs text-zinc-500">{tableDetail.rowCount.toLocaleString('pt-BR')} registro(s)</p>
                    </div>
                    <div className="flex gap-1">
                      {([
                        ['columns', 'Colunas'],
                        ['indexes', 'Índices'],
                        ['constraints', 'Constraints'],
                        ['relations', 'Relacionamentos'],
                      ] as const).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setTableDetailTab(id)}
                          className={`px-2.5 py-1 rounded-md text-xs ${
                            tableDetailTab === id ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="overflow-x-auto max-h-60 overflow-y-auto">
                    {tableDetailTab === 'columns' && (
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-zinc-800 text-zinc-500 uppercase text-[10px]">
                          <tr>
                            <th className="py-2 px-2">Coluna</th>
                            <th className="py-2 px-2">Tipo</th>
                            <th className="py-2 px-2">Nulo</th>
                            <th className="py-2 px-2">Default</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-800/60 font-mono text-[11px]">
                          {tableDetail.columns.map((c: any) => (
                            <tr key={c.column_name}>
                              <td className="py-1.5 px-2 text-zinc-200">{c.column_name}</td>
                              <td className="py-1.5 px-2 text-emerald-300">{c.data_type}</td>
                              <td className="py-1.5 px-2 text-zinc-400">{c.is_nullable}</td>
                              <td className="py-1.5 px-2 text-zinc-500 truncate max-w-[240px]">{c.column_default || '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                    {tableDetailTab === 'indexes' && (
                      <ul className="space-y-2 font-mono text-[11px]">
                        {tableDetail.indexes.map((ix: any) => (
                          <li key={ix.indexname} className="p-2 rounded bg-zinc-900/70 border border-zinc-800">
                            <span className="text-emerald-300">{ix.indexname}</span>
                            <span className="ml-2 text-zinc-500">{ix.is_valid === false ? '(INVÁLIDO)' : '(válido)'}</span>
                            <div className="text-zinc-400 mt-1 break-all">{ix.indexdef}</div>
                          </li>
                        ))}
                      </ul>
                    )}
                    {tableDetailTab === 'constraints' && (
                      <ul className="space-y-2 font-mono text-[11px]">
                        {tableDetail.constraints.map((ct: any) => (
                          <li key={ct.constraint_name} className="p-2 rounded bg-zinc-900/70 border border-zinc-800">
                            <span className="text-zinc-200">{ct.constraint_name}</span>
                            <span className="ml-2 text-zinc-500">[{ct.constraint_type}]</span>
                            <div className="text-zinc-400 mt-1 break-all">{ct.definition}</div>
                          </li>
                        ))}
                      </ul>
                    )}
                    {tableDetailTab === 'relations' && (
                      tableDetail.relationships.length === 0 ? (
                        <p className="text-xs text-zinc-500 py-2">Nenhuma foreign key declarada nesta tabela.</p>
                      ) : (
                        <ul className="space-y-1.5 font-mono text-[11px]">
                          {tableDetail.relationships.map((rel: any) => (
                            <li key={rel.constraint_name} className="p-2 rounded bg-zinc-900/70 border border-zinc-800 text-zinc-300">
                              {rel.column_name} → <span className="text-emerald-300">{rel.foreign_table_name}.{rel.foreign_column_name}</span>
                            </li>
                          ))}
                        </ul>
                      )
                    )}
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-zinc-800 bg-[#111113] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-200 flex items-center gap-2">
                    <Terminal className="w-3.5 h-3.5 text-emerald-400" />
                    Editor SQL somente leitura (limite 200 linhas · timeout 5s)
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleExportCsv()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-xs"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Exportar CSV
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRunQuery()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 text-xs font-semibold"
                    >
                      <Play className="w-3.5 h-3.5" />
                      Executar SELECT
                    </button>
                  </div>
                </div>
                <p className="text-[11px] text-zinc-400 bg-zinc-900/60 border border-zinc-800 rounded-lg px-3 py-2">
                  Fronteira real de segurança imposta pelo PostgreSQL: <span className="font-mono text-zinc-200">BEGIN READ ONLY</span> + <span className="font-mono text-zinc-200">default_transaction_read_only = on</span> + <span className="font-mono text-zinc-200">lock_timeout = 2s</span> + role restrita de runtime (validação léxica é apenas camada adicional).
                </p>
                <textarea
                  value={sqlInput}
                  onChange={(e) => setSqlInput(e.target.value)}
                  rows={4}
                  spellCheck={false}
                  className="w-full rounded-lg bg-[#09090B] border border-zinc-800 p-3 font-mono text-xs text-emerald-200 focus:outline-none focus:border-emerald-500/60"
                />

                {queryResult && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-3 text-[11px] font-mono text-zinc-400">
                      <span>{queryResult.rowCount} linha(s)</span>
                      <span>{queryResult.durationMs} ms</span>
                      <span>{queryResult.statementType}</span>
                      {queryResult.limitApplied && <span>LIMIT {queryResult.limitApplied} aplicado</span>}
                    </div>
                    <div className="overflow-x-auto max-h-96 overflow-y-auto rounded-lg border border-zinc-800">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-zinc-900 text-zinc-400 font-mono text-[10px] sticky top-0">
                          <tr>
                            {queryResult.columns.map((col: string) => (
                              <th key={col} className="py-2 px-3 border-b border-zinc-800 whitespace-nowrap">{col}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-800/60 font-mono text-[11px]">
                          {queryResult.rows.map((row: Record<string, unknown>, rIdx: number) => (
                            <tr key={rIdx} className="hover:bg-zinc-900/50">
                              {queryResult.columns.map((col: string) => {
                                const val = row[col];
                                const str =
                                  val === null || val === undefined
                                    ? 'NULL'
                                    : typeof val === 'object'
                                      ? JSON.stringify(val)
                                      : String(val);
                                return (
                                  <td key={col} className="py-1.5 px-3 text-zinc-300 max-w-[300px] truncate" title={str}>
                                    {str}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {/* BACKUPS */}
        {tab === 'backups' && (
          <section className="space-y-4">
            {backups && (
              <>
                <div className="rounded-xl border border-zinc-800 bg-[#111113] p-5 flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <h2 className="text-sm font-semibold">Integração Cloud SQL Backup ({backups.instanceName})</h2>
                    <p className="text-xs text-zinc-400 max-w-3xl">{backups.cloudSqlApiMessage}</p>
                    <p className="text-[11px] font-mono text-zinc-500">
                      Status da API Cloud SQL: {backups.cloudSqlApiStatus}
                    </p>
                  </div>
                  <a
                    href={backups.consoleUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-xs font-medium"
                  >
                    Abrir console Cloud SQL
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>

                <div className="grid lg:grid-cols-[1fr_360px] gap-4">
                  <div className="rounded-xl border border-zinc-800 bg-[#111113] p-5 space-y-3">
                    <h3 className="text-sm font-semibold">Registros de backup e status de verificação</h3>
                    {backups.recordsLoadError && (
                      <div className="rounded-lg border border-rose-800/70 bg-rose-950/40 p-3 text-xs text-rose-200">
                        <b>Erro ao carregar registros de backup no banco:</b> {backups.recordsLoadError}
                      </div>
                    )}
                    {backups.liveBackups?.length > 0 && (
                      <div className="space-y-2 mb-4">
                        <p className="text-[11px] uppercase tracking-wider text-emerald-400 font-semibold">Cloud SQL (ao vivo)</p>
                        {backups.liveBackups.map((b: any) => (
                          <div key={b.id} className="p-3 rounded-lg border border-zinc-800 bg-zinc-900/60 text-xs flex justify-between gap-2">
                            <span className="font-mono">{b.id} · {b.type}</span>
                            <span className="text-emerald-300">{b.status} · {formatDate(b.startTime)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    {backups.recordedBackups?.length === 0 ? (
                      <p className="text-xs text-zinc-500">Nenhuma referência de backup registrada ainda neste banco.</p>
                    ) : (
                      <div className="space-y-2">
                        {backups.recordedBackups.map((b: any) => (
                          <div key={b.id} className="p-3.5 rounded-lg border border-zinc-800 bg-zinc-900/60 text-xs space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <b className="font-mono text-zinc-100">{b.backup_ref}</b>
                              <span className={`px-2 py-0.5 rounded border text-[10px] uppercase font-semibold ${statusBadgeClasses(b.status)}`}>
                                {b.backup_type} · {backupStatusLabel(b.status)}
                              </span>
                            </div>
                            <p className="text-zinc-400">
                              {b.related_migration ? `Migração: ${b.related_migration} · ` : ''}Registrado por {b.recorded_by} em {formatDate(b.created_at)}
                              {b.verification_source ? ` · Fonte: ${b.verification_source}` : ''}
                              {b.cloudsql_backup_status ? ` · API: ${b.cloudsql_backup_status}` : ''}
                            </p>
                            {b.verified_at && (
                              <p className="text-emerald-400/90 text-[11px]">Verificado na API em {formatDate(b.verified_at)}</p>
                            )}
                            {b.recovery_strategy && <p className="text-zinc-500">Recuperação: {b.recovery_strategy}</p>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <form onSubmit={handleRecordBackup} className="rounded-xl border border-zinc-800 bg-[#111113] p-5 space-y-3 h-fit">
                    <h3 className="text-sm font-semibold">Registrar referência de backup</h3>
                    <p className="text-[11px] text-zinc-400">
                      {backups.cloudSqlApiStatus === 'connected'
                        ? 'A referência será validada diretamente na Cloud SQL Admin API (existência, instância, status SUCCESSFUL e idade máxima de 7 dias).'
                        : 'Sem acesso à Cloud SQL Admin API neste ambiente: o registro será salvo como declarado pelo operador (não verificado automaticamente) e não libera migrações destrutivas.'}
                    </p>
                    <label className="block text-xs text-zinc-400">
                      ID / Referência do backup *
                      <input
                        required
                        value={newBackupRef}
                        onChange={(e) => setNewBackupRef(e.target.value)}
                        placeholder="Ex: 1734567890000"
                        className="mt-1 block w-full rounded-lg bg-[#09090B] border border-zinc-700 px-3 py-2 text-xs text-zinc-100 font-mono"
                      />
                    </label>
                    <label className="block text-xs text-zinc-400">
                      Tipo
                      <select
                        value={newBackupType}
                        onChange={(e) => setNewBackupType(e.target.value as 'manual' | 'automated' | 'pitr')}
                        className="mt-1 block w-full rounded-lg bg-[#09090B] border border-zinc-700 px-3 py-2 text-xs text-zinc-100"
                      >
                        <option value="manual">Manual</option>
                        <option value="automated">Automático</option>
                        <option value="pitr">Point-in-Time Recovery (PITR)</option>
                      </select>
                    </label>
                    <label className="block text-xs text-zinc-400">
                      Migração relacionada (opcional)
                      <input
                        value={newBackupMigration}
                        onChange={(e) => setNewBackupMigration(e.target.value)}
                        placeholder="Ex: 0016_nova_migracao.sql"
                        className="mt-1 block w-full rounded-lg bg-[#09090B] border border-zinc-700 px-3 py-2 text-xs text-zinc-100 font-mono"
                      />
                    </label>
                    <label className="block text-xs text-zinc-400">
                      Estratégia de recuperação
                      <textarea
                        rows={2}
                        value={newBackupStrategy}
                        onChange={(e) => setNewBackupStrategy(e.target.value)}
                        className="mt-1 block w-full rounded-lg bg-[#09090B] border border-zinc-700 px-3 py-2 text-xs text-zinc-100"
                      />
                    </label>
                    <label className="block text-xs text-zinc-400">
                      Observações
                      <textarea
                        rows={2}
                        value={newBackupNotes}
                        onChange={(e) => setNewBackupNotes(e.target.value)}
                        className="mt-1 block w-full rounded-lg bg-[#09090B] border border-zinc-700 px-3 py-2 text-xs text-zinc-100"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 text-xs font-semibold"
                    >
                      Salvar registro de backup
                    </button>
                  </form>
                </div>
              </>
            )}
          </section>
        )}

        {/* MONITORING & AUDIT */}
        {tab === 'monitoring' && (
          <section className="space-y-5">
            {monitoring && (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="rounded-xl border border-zinc-800 bg-[#111113] p-4">
                    <div className="text-[11px] text-zinc-500 uppercase">Conexões</div>
                    <div className="text-2xl font-semibold font-mono mt-1.5 tabular-nums">
                      {monitoring.connections.total_connections}
                      <span className="text-sm text-zinc-500"> / {monitoring.connections.max_connections}</span>
                    </div>
                    <p className="text-xs text-zinc-500 mt-1">
                      {monitoring.connections.active_connections} ativa(s) · {monitoring.connections.idle_in_tx} idle in tx
                    </p>
                  </div>
                  <div className="rounded-xl border border-zinc-800 bg-[#111113] p-4">
                    <div className="text-[11px] text-zinc-500 uppercase">Cache hit ratio</div>
                    <div className="text-2xl font-semibold font-mono mt-1.5 tabular-nums">
                      {monitoring.database.cacheHitRatio !== null ? `${monitoring.database.cacheHitRatio}%` : '—'}
                    </div>
                    <p className="text-xs text-zinc-500 mt-1">Deadlocks: {monitoring.database.deadlocks}</p>
                  </div>
                  <div className="rounded-xl border border-zinc-800 bg-[#111113] p-4">
                    <div className="text-[11px] text-zinc-500 uppercase">Transações</div>
                    <div className="text-2xl font-semibold font-mono mt-1.5 tabular-nums">
                      {monitoring.database.xactCommit.toLocaleString('pt-BR')}
                    </div>
                    <p className="text-xs text-zinc-500 mt-1">
                      Rollbacks: {monitoring.database.xactRollback.toLocaleString('pt-BR')}
                    </p>
                  </div>
                  <div className="rounded-xl border border-zinc-800 bg-[#111113] p-4">
                    <div className="text-[11px] text-zinc-500 uppercase">Consultas lentas (&gt;1s)</div>
                    <div className="text-2xl font-semibold font-mono mt-1.5 tabular-nums">
                      {monitoring.slowQueries.length}
                    </div>
                    <p className="text-xs text-zinc-500 mt-1">Temp bytes: {formatBytes(monitoring.database.tempBytes)}</p>
                  </div>
                </div>

                <div className="rounded-xl border border-zinc-800 bg-[#111113] overflow-x-auto">
                  <div className="px-4 py-3 border-b border-zinc-800 text-xs font-semibold">
                    Estatísticas de tabelas (pg_stat_user_tables)
                  </div>
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-zinc-800 text-zinc-500 uppercase text-[10px]">
                      <tr>
                        <th className="py-2.5 px-4">Tabela</th>
                        <th className="py-2.5 px-4">Tuplas vivas</th>
                        <th className="py-2.5 px-4">Tuplas mortas</th>
                        <th className="py-2.5 px-4">Seq scans</th>
                        <th className="py-2.5 px-4">Idx scans</th>
                        <th className="py-2.5 px-4">Tamanho total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-800/60 font-mono text-[11px]">
                      {monitoring.tables.map((t: any) => (
                        <tr key={t.tableName}>
                          <td className="py-2 px-4 text-zinc-200">{t.tableName}</td>
                          <td className="py-2 px-4 text-zinc-300 tabular-nums">{t.liveTuples}</td>
                          <td className="py-2 px-4 text-zinc-400 tabular-nums">{t.deadTuples}</td>
                          <td className="py-2 px-4 text-zinc-400 tabular-nums">{t.seqScans}</td>
                          <td className="py-2 px-4 text-emerald-300 tabular-nums">{t.idxScans}</td>
                          <td className="py-2 px-4 text-zinc-300 tabular-nums">{formatBytes(t.totalBytes)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            <div className="rounded-xl border border-zinc-800 bg-[#111113] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold flex items-center gap-2">
                  <History className="w-4 h-4 text-emerald-400" />
                  Trilha permanente de auditoria (db_admin_audit_logs)
                </h3>
                <select
                  value={auditFilter}
                  onChange={(e) => setAuditFilter(e.target.value)}
                  className="rounded-lg bg-[#09090B] border border-zinc-700 px-2.5 py-1.5 text-xs text-zinc-200"
                >
                  <option value="">Todos os status</option>
                  <option value="success">Sucesso</option>
                  <option value="warning">Atenção</option>
                  <option value="blocked">Bloqueado</option>
                  <option value="error">Erro</option>
                </select>
              </div>

              {auditLogs.length === 0 ? (
                <p className="text-xs text-zinc-500">Nenhum evento de auditoria registrado para este filtro.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-zinc-800 text-zinc-500 uppercase text-[10px]">
                      <tr>
                        <th className="py-2 px-3">Data</th>
                        <th className="py-2 px-3">Ação</th>
                        <th className="py-2 px-3">Operador</th>
                        <th className="py-2 px-3">Status</th>
                        <th className="py-2 px-3">Duração</th>
                        <th className="py-2 px-3">Resumo</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-800/60">
                      {auditLogs.map((log: any) => (
                        <tr key={log.id} className="hover:bg-zinc-900/50">
                          <td className="py-2 px-3 text-zinc-400 whitespace-nowrap">{formatDate(log.created_at)}</td>
                          <td className="py-2 px-3 font-mono text-[11px] text-zinc-200">{log.action}</td>
                          <td className="py-2 px-3 text-zinc-400">{log.actor_email || 'sistema'}</td>
                          <td className="py-2 px-3">
                            <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold uppercase ${statusBadgeClasses(log.status)}`}>
                              {log.status}
                            </span>
                          </td>
                          <td className="py-2 px-3 font-mono text-[11px] text-zinc-400 tabular-nums">{log.duration_ms} ms</td>
                          <td className="py-2 px-3 text-zinc-300 max-w-[420px]">{log.summary}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        )}

          </div>
        </div>

        {/* MIGRATION SQL MODAL */}
        {selectedMigration && (
          <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4" onClick={() => setSelectedMigration(null)}>
            <div className="w-full max-w-3xl max-h-[85vh] overflow-y-auto rounded-2xl bg-[#111113] border border-zinc-700 p-6 space-y-4" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[11px] font-mono text-emerald-400 uppercase">Migração {selectedMigration.version}</p>
                  <h3 className="text-lg font-semibold font-mono">{selectedMigration.name}</h3>
                </div>
                <button type="button" onClick={() => setSelectedMigration(null)} className="text-zinc-400 hover:text-white">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="grid sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg bg-zinc-900/70 border border-zinc-800 p-3">
                  <b className="text-zinc-300">Tabelas afetadas</b>
                  <p className="font-mono text-zinc-400 mt-1">{selectedMigration.impact.tablesAffected.join(', ') || 'nenhuma'}</p>
                </div>
                <div className="rounded-lg bg-zinc-900/70 border border-zinc-800 p-3">
                  <b className="text-zinc-300">Operações</b>
                  <p className="font-mono text-zinc-400 mt-1">{selectedMigration.impact.operations.join(', ') || 'nenhuma'}</p>
                </div>
              </div>
              <div className="rounded-lg bg-zinc-900/70 border border-zinc-800 p-3 text-xs text-zinc-300">
                <b>Estratégia de recuperação:</b> {selectedMigration.impact.recoveryStrategy}
              </div>
              <pre className="rounded-xl bg-[#09090B] border border-zinc-800 p-4 font-mono text-[11px] text-emerald-200 overflow-x-auto whitespace-pre-wrap">
                {selectedMigration.sqlPreview}
              </pre>
            </div>
          </div>
        )}
      </div>
    </main>
  );
};
