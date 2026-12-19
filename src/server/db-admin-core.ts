import crypto from 'crypto';

export type DiagnosticSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export interface DiagnosticIssue {
  id: string;
  severity: DiagnosticSeverity;
  category:
    | 'connectivity'
    | 'authentication'
    | 'permissions'
    | 'schema'
    | 'migrations'
    | 'integrity'
    | 'pool'
    | 'backup'
    | 'logs';
  title: string;
  evidence: string;
  impact: string;
  probableCause: string;
  recommendedFix: string;
  autoFixable: boolean;
}

export interface DbAlert {
  id: string;
  severity: DiagnosticSeverity;
  code: string;
  title: string;
  message: string;
  source: string;
}

export interface SqlImpactAnalysis {
  tablesAffected: string[];
  columnsAffected: string[];
  indexesAffected: string[];
  constraintsAffected: string[];
  operations: string[];
  isDestructive: boolean;
  isTransactional: boolean;
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  riskReasons: string[];
  recoveryStrategy: string;
}

export interface LocalMigrationFile {
  name: string;
  version: string;
  sql: string;
  checksum: string;
  impact: SqlImpactAnalysis;
}

export interface AppliedMigrationRow {
  migration_name: string;
  checksum_sha256: string;
  applied_at: string | Date;
  applied_by: string;
  execution_ms: number;
}

export interface MigrationLedgerValidation {
  valid: boolean;
  errors: Array<{
    code: 'DUPLICATE_PREFIX' | 'MISSING_LOCAL_FILE' | 'CHECKSUM_MISMATCH' | 'OUT_OF_ORDER';
    migrationName: string;
    message: string;
  }>;
  pending: LocalMigrationFile[];
  mismatches: string[];
}

export interface ExpectedColumnSpec {
  tableName: string;
  columnName: string;
  dataType: string;
  notNull: boolean;
}

export interface ActualColumnRow {
  table_name: string;
  column_name: string;
  data_type: string;
  udt_name?: string;
  is_nullable: string;
}

export interface ReadOnlySqlValidationResult {
  valid: boolean;
  sanitizedSql?: string;
  statementType?: 'SELECT' | 'WITH' | 'EXPLAIN' | 'SHOW';
  reason?: string;
  limitApplied?: number;
}

const MUTATING_KEYWORDS = new Set([
  'INSERT',
  'UPDATE',
  'DELETE',
  'DROP',
  'ALTER',
  'TRUNCATE',
  'CREATE',
  'GRANT',
  'REVOKE',
  'VACUUM',
  'ANALYZE',
  'COPY',
  'CALL',
  'DO',
  'SET',
  'RESET',
  'LISTEN',
  'NOTIFY',
  'LOCK',
  'DISCARD',
  'REINDEX',
  'CLUSTER',
  'COMMENT',
  'SECURITY',
  'PREPARE',
  'EXECUTE',
  'DEALLOCATE',
  'MERGE',
  'REFRESH',
  'IMPORT',
  'BEGIN',
  'COMMIT',
  'ROLLBACK',
  'SAVEPOINT',
]);

const DANGEROUS_FUNCTIONS = [
  'PG_TERMINATE_BACKEND',
  'PG_CANCEL_BACKEND',
  'PG_RELOAD_CONF',
  'PG_ROTATE_LOGFILE',
  'PG_READ_FILE',
  'PG_READ_BINARY_FILE',
  'PG_LS_DIR',
  'LO_IMPORT',
  'LO_EXPORT',
  'LO_UNLINK',
  'DBLINK',
  'DBLINK_EXEC',
];

export function sha256Hex(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

/**
 * Strips SQL comments and replaces string literal contents with empty quotes
 * so keyword/semicolon scanning cannot be bypassed or fooled by literals.
 */
export function stripSqlCommentsAndLiterals(input: string): string {
  let out = '';
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];
    const next = input[i + 1];

    // Single-line comment
    if (ch === '-' && next === '-') {
      i += 2;
      while (i < len && input[i] !== '\n') i++;
      out += ' ';
      continue;
    }

    // Block comment (supports nesting)
    if (ch === '/' && next === '*') {
      let depth = 1;
      i += 2;
      while (i < len && depth > 0) {
        if (input[i] === '/' && input[i + 1] === '*') {
          depth++;
          i += 2;
        } else if (input[i] === '*' && input[i + 1] === '/') {
          depth--;
          i += 2;
        } else {
          i++;
        }
      }
      out += ' ';
      continue;
    }

    // Single-quoted string literal
    if (ch === "'") {
      out += "''";
      i++;
      while (i < len) {
        if (input[i] === "'" && input[i + 1] === "'") {
          i += 2;
        } else if (input[i] === "'") {
          i++;
          break;
        } else {
          i++;
        }
      }
      continue;
    }

    // Dollar-quoted string literal ($tag$...$tag$)
    if (ch === '$') {
      const tagMatch = /^\$[a-zA-Z_][a-zA-Z0-9_]*\$|^\$\$/.exec(input.slice(i));
      if (tagMatch) {
        const tag = tagMatch[0];
        const endIdx = input.indexOf(tag, i + tag.length);
        out += "''";
        i = endIdx === -1 ? len : endIdx + tag.length;
        continue;
      }
    }

    out += ch;
    i++;
  }

  return out;
}

export function validateReadOnlySql(
  rawSql: string,
  maxRows = 200,
): ReadOnlySqlValidationResult {
  if (typeof rawSql !== 'string' || !rawSql.trim()) {
    return { valid: false, reason: 'Informe uma consulta SQL de leitura.' };
  }

  const boundedMax = Math.max(1, Math.min(200, Math.floor(maxRows || 200)));
  const stripped = stripSqlCommentsAndLiterals(rawSql).trim();
  if (!stripped) {
    return { valid: false, reason: 'Consulta vazia após remoção de comentários.' };
  }

  // Allow at most one trailing semicolon; reject multi-statement payloads
  const withoutTrailingSemi = stripped.replace(/;+\s*$/, '');
  if (withoutTrailingSemi.includes(';')) {
    return {
      valid: false,
      reason: 'Apenas uma única instrução SQL é permitida por execução.',
    };
  }

  // Match first statement keyword
  const firstTokenMatch = /^([a-zA-Z_]+)/.exec(withoutTrailingSemi);
  const firstKeyword = firstTokenMatch ? firstTokenMatch[1].toUpperCase() : '';

  if (
    firstKeyword !== 'SELECT' &&
    firstKeyword !== 'WITH' &&
    firstKeyword !== 'EXPLAIN' &&
    firstKeyword !== 'SHOW'
  ) {
    return {
      valid: false,
      reason: 'O editor permite apenas instruções SELECT, WITH, EXPLAIN ou SHOW.',
    };
  }

  // Scan all identifier tokens against mutating keywords and dangerous functions
  const tokens = withoutTrailingSemi.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) || [];
  for (const token of tokens) {
    const upper = token.toUpperCase();
    if (MUTATING_KEYWORDS.has(upper)) {
      return {
        valid: false,
        reason: `Instrução ou palavra-chave não permitida no modo somente leitura: ${upper}.`,
      };
    }
    if (DANGEROUS_FUNCTIONS.includes(upper)) {
      return {
        valid: false,
        reason: `Função administrativa não permitida no editor de leitura: ${upper}.`,
      };
    }
  }

  // Trim trailing semicolon from original SQL cleanly
  let sanitized = rawSql.trim().replace(/;+\s*$/, '');
  let limitApplied: number | undefined;

  if (firstKeyword === 'SELECT' || firstKeyword === 'WITH') {
    const hasTopLevelLimit = /\bLIMIT\s+(\d+|ALL)\b/i.test(withoutTrailingSemi);
    if (!hasTopLevelLimit) {
      sanitized = `${sanitized} LIMIT ${boundedMax}`;
      limitApplied = boundedMax;
    } else {
      const limitMatch = /\bLIMIT\s+(\d+)\b/i.exec(withoutTrailingSemi);
      if (limitMatch && Number(limitMatch[1]) > boundedMax) {
        sanitized = `SELECT * FROM (${sanitized}) AS _wb_limited LIMIT ${boundedMax}`;
        limitApplied = boundedMax;
      }
    }
  }

  return {
    valid: true,
    sanitizedSql: sanitized,
    statementType: firstKeyword,
    limitApplied,
  };
}

export function extractSqlImpact(sql: string): SqlImpactAnalysis {
  const cleaned = stripSqlCommentsAndLiterals(sql);
  const tables = new Set<string>();
  const columns = new Set<string>();
  const indexes = new Set<string>();
  const constraints = new Set<string>();
  const operations = new Set<string>();
  const riskReasons: string[] = [];

  const capture = (regex: RegExp, target: Set<string>, label?: string) => {
    let m: RegExpExecArray | null;
    while ((m = regex.exec(cleaned)) !== null) {
      if (m[1]) target.add(m[1].replace(/"/g, '').toLowerCase());
      if (label) operations.add(label);
    }
  };

  capture(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?("?[a-zA-Z0-9_]+"?)/gi, tables, 'CREATE TABLE');
  capture(/ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(?:public\.)?("?[a-zA-Z0-9_]+"?)/gi, tables, 'ALTER TABLE');
  capture(/DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:public\.)?("?[a-zA-Z0-9_]+"?)/gi, tables, 'DROP TABLE');
  capture(/TRUNCATE\s+(?:TABLE\s+)?(?:public\.)?("?[a-zA-Z0-9_]+"?)/gi, tables, 'TRUNCATE');
  capture(/INSERT\s+INTO\s+(?:public\.)?("?[a-zA-Z0-9_]+"?)/gi, tables, 'INSERT');
  capture(/UPDATE\s+(?:public\.)?("?[a-zA-Z0-9_]+"?)/gi, tables, 'UPDATE');
  capture(/DELETE\s+FROM\s+(?:public\.)?("?[a-zA-Z0-9_]+"?)/gi, tables, 'DELETE');

  capture(/ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?("?[a-zA-Z0-9_]+"?)/gi, columns, 'ADD COLUMN');
  capture(/DROP\s+COLUMN\s+(?:IF\s+EXISTS\s+)?("?[a-zA-Z0-9_]+"?)/gi, columns, 'DROP COLUMN');
  capture(/ALTER\s+COLUMN\s+("?[a-zA-Z0-9_]+"?)/gi, columns, 'ALTER COLUMN');

  capture(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?("?[a-zA-Z0-9_]+"?)/gi, indexes, 'CREATE INDEX');
  capture(/DROP\s+INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+EXISTS\s+)?(?:public\.)?("?[a-zA-Z0-9_]+"?)/gi, indexes, 'DROP INDEX');

  capture(/ADD\s+CONSTRAINT\s+("?[a-zA-Z0-9_]+"?)/gi, constraints, 'ADD CONSTRAINT');
  capture(/DROP\s+CONSTRAINT\s+(?:IF\s+EXISTS\s+)?("?[a-zA-Z0-9_]+"?)/gi, constraints, 'DROP CONSTRAINT');

  const isNonTransactional = /\bCONCURRENTLY\b|\bVACUUM\b|\bCREATE\s+DATABASE\b/i.test(cleaned);
  const isTransactional = !isNonTransactional;

  let isDestructive = false;
  if (/\bDROP\s+TABLE\b/i.test(cleaned)) {
    isDestructive = true;
    riskReasons.push('Remove tabela(s) existente(s) com perda potencial irreversível de dados.');
  }
  if (/\bDROP\s+COLUMN\b/i.test(cleaned)) {
    isDestructive = true;
    riskReasons.push('Remove coluna(s) existente(s) com perda potencial de dados.');
  }
  if (/\bTRUNCATE\b/i.test(cleaned)) {
    isDestructive = true;
    riskReasons.push('Executa TRUNCATE, apagando todos os registros da(s) tabela(s) afetada(s).');
  }
  if (/\bALTER\s+COLUMN\b[\s\S]{0,80}\bTYPE\b/i.test(cleaned)) {
    isDestructive = true;
    riskReasons.push('Altera tipo de coluna, podendo truncar/falhar em dados existentes e gerar lock exclusivo.');
  }
  if (/\bDELETE\s+FROM\b/i.test(cleaned) && !/\bWHERE\b/i.test(cleaned)) {
    isDestructive = true;
    riskReasons.push('Contém DELETE sem cláusula WHERE.');
  }
  if (/\bDROP\s+CONSTRAINT\b/i.test(cleaned) || /\bDROP\s+INDEX\b/i.test(cleaned)) {
    riskReasons.push('Remove índice ou constraint existente; valide impacto em integridade e performance.');
  }
  if (isNonTransactional) {
    riskReasons.push('Contém instrução não transacional (ex.: CONCURRENTLY/VACUUM); não suporta rollback automático.');
  }

  let riskLevel: SqlImpactAnalysis['riskLevel'] = 'low';
  if (/\bDROP\s+TABLE\b|\bTRUNCATE\b/i.test(cleaned) || (/\bDELETE\s+FROM\b/i.test(cleaned) && !/\bWHERE\b/i.test(cleaned))) {
    riskLevel = 'critical';
  } else if (isDestructive) {
    riskLevel = 'high';
  } else if (operations.has('ALTER TABLE') || operations.has('UPDATE') || isNonTransactional) {
    riskLevel = 'medium';
  }

  let recoveryStrategy = 'Alteração aditiva/transacional: em falha durante execução ocorre ROLLBACK automático. Se já aplicada, crie uma nova migração corretiva.';
  if (isDestructive) {
    recoveryStrategy = 'Operação destrutiva/irreversível: exige backup verificado do Cloud SQL antes da execução. Restauração deve ser feita via Cloud SQL Point-in-Time Recovery ou backup manual em nova instância.';
  } else if (!isTransactional) {
    recoveryStrategy = 'Instrução não transacional: não há ROLLBACK automático. Em falha parcial, inspecione objetos inválidos (ex.: pg_index.indisvalid) e crie migração corretiva.';
  }

  return {
    tablesAffected: Array.from(tables).sort(),
    columnsAffected: Array.from(columns).sort(),
    indexesAffected: Array.from(indexes).sort(),
    constraintsAffected: Array.from(constraints).sort(),
    operations: Array.from(operations).sort(),
    isDestructive,
    isTransactional,
    riskLevel,
    riskReasons,
    recoveryStrategy,
  };
}

/**
 * Selects a contiguous prefix of pending migrations.
 *
 * SQL migrations are an ordered history, not independent checkboxes. A later
 * migration may depend on every earlier pending migration, so the API only
 * accepts the first N pending files in their canonical order.
 */
export function selectPendingMigrationPrefix<T extends { name: string }>(
  pending: T[],
  requestedNames?: string[],
): T[] {
  if (requestedNames === undefined) return pending;

  const names = requestedNames.map((name) => String(name).trim());
  const selectionError = (message: string) => {
    const error = new Error(message) as Error & { statusCode?: number; code?: string };
    error.statusCode = 400;
    error.code = 'INVALID_MIGRATION_SELECTION';
    return error;
  };

  if (names.length === 0) {
    throw selectionError('Selecione ao menos uma migração pendente.');
  }
  if (names.some((name) => !name) || new Set(names).size !== names.length) {
    throw selectionError('A seleção de migrações contém nomes vazios ou duplicados.');
  }
  if (names.length > pending.length) {
    throw selectionError('A seleção contém migrações que não estão pendentes.');
  }

  const requiredPrefix = pending.slice(0, names.length).map((migration) => migration.name);
  if (requiredPrefix.some((name, index) => name !== names[index])) {
    throw selectionError(
      'Seleção fora de ordem: inclua todas as migrações pendentes anteriores à última selecionada.',
    );
  }

  return pending.slice(0, names.length);
}

export function validateMigrationLedger(
  localMigrations: LocalMigrationFile[],
  appliedRows: AppliedMigrationRow[],
): MigrationLedgerValidation {
  const errors: MigrationLedgerValidation['errors'] = [];
  const mismatches: string[] = [];
  const seenPrefixes = new Map<string, string>();
  const localByName = new Map<string, LocalMigrationFile>();

  for (const item of localMigrations) {
    localByName.set(item.name, item);
    const prefix = item.name.split('_', 1)[0];
    const existing = seenPrefixes.get(prefix);
    if (existing) {
      errors.push({
        code: 'DUPLICATE_PREFIX',
        migrationName: item.name,
        message: `Prefixo numérico duplicado (${prefix}) entre ${existing} e ${item.name}.`,
      });
    } else {
      seenPrefixes.set(prefix, item.name);
    }
  }

  const appliedByName = new Map<string, AppliedMigrationRow>();
  let maxAppliedName = '';
  for (const row of appliedRows) {
    appliedByName.set(row.migration_name, row);
    if (row.migration_name > maxAppliedName) maxAppliedName = row.migration_name;
    const local = localByName.get(row.migration_name);
    if (!local) {
      errors.push({
        code: 'MISSING_LOCAL_FILE',
        migrationName: row.migration_name,
        message: `Migração ${row.migration_name} consta no banco, mas o arquivo SQL não está presente no repositório.`,
      });
      continue;
    }
    const dbChecksum = String(row.checksum_sha256 || '').trim();
    if (dbChecksum !== local.checksum) {
      mismatches.push(row.migration_name);
      errors.push({
        code: 'CHECKSUM_MISMATCH',
        migrationName: row.migration_name,
        message: `Checksum SHA-256 divergente em ${row.migration_name}. Migrações aplicadas são imutáveis; crie uma nova migração corretiva.`,
      });
    }
  }

  const pending = localMigrations.filter((item) => !appliedByName.has(item.name));
  for (const item of pending) {
    if (maxAppliedName && item.name < maxAppliedName) {
      errors.push({
        code: 'OUT_OF_ORDER',
        migrationName: item.name,
        message: `Migração pendente ${item.name} tem versão anterior à última migração aplicada (${maxAppliedName}).`,
      });
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    pending,
    mismatches,
  };
}

function normalizePgType(raw: string): string {
  const t = (raw || '').toLowerCase().trim();
  if (t === 'int4' || t === 'int' || t === 'integer' || t === 'serial') return 'integer';
  if (t === 'int8' || t === 'bigint' || t === 'bigserial') return 'bigint';
  if (t === 'bool' || t === 'boolean') return 'boolean';
  if (t === 'float8' || t === 'double precision') return 'double precision';
  if (t === 'timestamptz' || t === 'timestamp with time zone') return 'timestamp with time zone';
  if (t === 'timestamp' || t === 'timestamp without time zone') return 'timestamp without time zone';
  if (t === 'varchar' || t === 'character varying') return 'character varying';
  if (t === 'bpchar' || t === 'char' || t === 'character') return 'character';
  if (t.startsWith('numeric')) return 'numeric';
  if (t.startsWith('char(')) return 'character';
  return t;
}

export function compareSchemaExpectations(
  expected: ExpectedColumnSpec[],
  actual: ActualColumnRow[],
): {
  missingTables: string[];
  missingColumns: Array<{ tableName: string; columnName: string; expectedType: string }>;
  typeMismatches: Array<{ tableName: string; columnName: string; expectedType: string; actualType: string }>;
  extraTables: string[];
  issues: DiagnosticIssue[];
} {
  const actualTables = new Set(actual.map((r) => r.table_name));
  const actualColMap = new Map<string, ActualColumnRow>();
  for (const r of actual) {
    actualColMap.set(`${r.table_name}.${r.column_name}`, r);
  }

  const expectedTables = new Set(expected.map((e) => e.tableName));
  const missingTables = Array.from(expectedTables).filter((t) => !actualTables.has(t)).sort();
  const extraTables = Array.from(actualTables).filter((t) => !expectedTables.has(t)).sort();

  const missingColumns: Array<{ tableName: string; columnName: string; expectedType: string }> = [];
  const typeMismatches: Array<{
    tableName: string;
    columnName: string;
    expectedType: string;
    actualType: string;
  }> = [];

  for (const col of expected) {
    if (!actualTables.has(col.tableName)) continue;
    const found = actualColMap.get(`${col.tableName}.${col.columnName}`);
    if (!found) {
      missingColumns.push({
        tableName: col.tableName,
        columnName: col.columnName,
        expectedType: col.dataType,
      });
      continue;
    }
    const expNorm = normalizePgType(col.dataType);
    const actNorm = normalizePgType(found.data_type);
    if (expNorm !== actNorm) {
      typeMismatches.push({
        tableName: col.tableName,
        columnName: col.columnName,
        expectedType: col.dataType,
        actualType: found.data_type,
      });
    }
  }

  const issues: DiagnosticIssue[] = [];

  for (const tbl of missingTables) {
    issues.push({
      id: `schema-missing-table-${tbl}`,
      severity: 'critical',
      category: 'schema',
      title: `Tabela ausente: public.${tbl}`,
      evidence: `Esperada em src/db/schema.ts, mas não encontrada em information_schema.tables.`,
      impact: 'Funcionalidades que consultam esta tabela falharão com erro relation does not exist.',
      probableCause: 'Migração ou sincronização de schema ainda não aplicada neste ambiente.',
      recommendedFix: 'Gere ou revise a migração SQL correspondente e aplique com o usuário de migração após confirmar backup.',
      autoFixable: false,
    });
  }

  for (const mc of missingColumns) {
    issues.push({
      id: `schema-missing-col-${mc.tableName}-${mc.columnName}`,
      severity: 'high',
      category: 'schema',
      title: `Coluna ausente: ${mc.tableName}.${mc.columnName}`,
      evidence: `Coluna esperada (tipo ${mc.expectedType}) não existe na tabela real public.${mc.tableName}.`,
      impact: 'Consultas SELECT/INSERT/UPDATE que usam essa coluna falharão em runtime.',
      probableCause: 'Evolução de schema não aplicada ou banco desatualizado em relação ao código.',
      recommendedFix: 'Crie e aplique uma migração versionada com ALTER TABLE ADD COLUMN.',
      autoFixable: false,
    });
  }

  for (const tm of typeMismatches) {
    issues.push({
      id: `schema-type-mismatch-${tm.tableName}-${tm.columnName}`,
      severity: 'medium',
      category: 'schema',
      title: `Tipo divergente: ${tm.tableName}.${tm.columnName}`,
      evidence: `Esperado "${tm.expectedType}", encontrado "${tm.actualType}".`,
      impact: 'Pode causar erros de conversão, perda de precisão ou ordenação inesperada.',
      probableCause: 'Definição Drizzle desatualizada ou alteração manual no banco.',
      recommendedFix: 'Alinhe src/db/schema.ts com o banco ou prepare migração cuidadosa com backup confirmado.',
      autoFixable: false,
    });
  }

  if (extraTables.length > 0) {
    issues.push({
      id: 'schema-extra-tables',
      severity: 'info',
      category: 'schema',
      title: `${extraTables.length} tabela(s) no banco não mapeadas em src/db/schema.ts`,
      evidence: extraTables.join(', '),
      impact: 'Sem impacto imediato se forem tabelas externas/legadas, mas pode indicar schema paralelo ou órfão.',
      probableCause: 'Tabelas criadas manualmente ou ainda não declaradas no ORM Drizzle.',
      recommendedFix: 'Confirme se as tabelas são usadas e mapeie-as em src/db/schema.ts ou documente a retenção.',
      autoFixable: false,
    });
  }

  return {
    missingTables,
    missingColumns,
    typeMismatches,
    extraTables,
    issues,
  };
}

export function buildConnectionSummary(env: Record<string, string | undefined>): {
  connectionMode: 'unix_socket' | 'tcp_host' | 'unconfigured';
  hostLabel: string;
  port: number;
  database: string;
  runtimeUser: string;
  sslMode: string;
  migrationCredentialsConfigured: boolean;
  migrationUser: string | null;
  gcpProject: string;
  gcpRegion: string;
  cloudSqlInstance: string;
  cloudRunService: string | null;
  cloudRunRevision: string | null;
  nodeEnv: string;
} {
  const sqlHost = env['SQL_HOST'] || '';
  const isSocket = sqlHost.startsWith('/');
  const connectionMode: 'unix_socket' | 'tcp_host' | 'unconfigured' = !sqlHost
    ? 'unconfigured'
    : isSocket
      ? 'unix_socket'
      : 'tcp_host';

  const hostLabel = !sqlHost
    ? 'não configurado'
    : isSocket
      ? 'Cloud SQL Auth Proxy (Unix Socket)'
      : sqlHost;

  const migrationUser = env['SQL_MIGRATION_USER'] || null;
  const migrationPassSet = Boolean(env['SQL_MIGRATION_PASSWORD']);

  return {
    connectionMode,
    hostLabel,
    port: Number(env['SQL_PORT'] || 5432),
    database: env['SQL_DB_NAME'] || 'não configurado',
    runtimeUser: env['SQL_USER'] || 'não configurado',
    sslMode: isSocket ? 'Unix socket local (proxy TLS gerenciado)' : env['SQL_SSL'] === 'true' ? 'TLS obrigatório' : 'desabilitado (rede privada/local)',
    migrationCredentialsConfigured: Boolean(migrationUser && migrationPassSet),
    migrationUser,
    gcpProject: env['GCP_PROJECT_ID'] || env['GOOGLE_CLOUD_PROJECT'] || 'absolute-presence-9v85f',
    gcpRegion: env['GCP_REGION'] || 'us-west2',
    cloudSqlInstance: env['CLOUD_SQL_INSTANCE'] || 'ai-studio-5386a404',
    cloudRunService: env['K_SERVICE'] || null,
    cloudRunRevision: env['K_REVISION'] || null,
    nodeEnv: env['NODE_ENV'] || 'development',
  };
}

export function csvEscapeCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  // Mitigate spreadsheet formula injection on exported CSV cells
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function buildDbAlerts(params: {
  connected: boolean;
  pendingMigrations: number;
  checksumMismatches: number;
  canCreateInPublic: boolean;
  migrationCredentialsConfigured: boolean;
  totalConnections: number;
  maxConnections: number;
  missingTablesCount: number;
  missingColumnsCount: number;
  hasRecentConnectionErrors: boolean;
}): DbAlert[] {
  const alerts: DbAlert[] = [];

  if (!params.connected) {
    alerts.push({
      id: 'alert-db-down',
      severity: 'critical',
      code: 'DATABASE_UNAVAILABLE',
      title: 'Banco de dados indisponível',
      message: 'Não foi possível estabelecer conexão ativa com o PostgreSQL.',
      source: 'connectivity',
    });
    return alerts;
  }

  if (params.checksumMismatches > 0) {
    alerts.push({
      id: 'alert-checksum-mismatch',
      severity: 'critical',
      code: 'MIGRATION_CHECKSUM_MISMATCH',
      title: 'Divergência de checksum em migração',
      message: `${params.checksumMismatches} migração(ões) aplicada(s) divergem do arquivo SQL no repositório.`,
      source: 'migrations',
    });
  }

  if (params.missingTablesCount > 0 || params.missingColumnsCount > 0) {
    alerts.push({
      id: 'alert-schema-drift',
      severity: 'high',
      code: 'SCHEMA_INTEGRITY_DRIFT',
      title: 'Divergência entre schema real e código',
      message: `Detectadas ${params.missingTablesCount} tabela(s) e ${params.missingColumnsCount} coluna(s) ausentes.`,
      source: 'schema',
    });
  }

  if (params.pendingMigrations > 0) {
    alerts.push({
      id: 'alert-pending-migrations',
      severity: 'medium',
      code: 'MIGRATIONS_PENDING',
      title: 'Migrações pendentes',
      message: `Existem ${params.pendingMigrations} migração(ões) versionada(s) aguardando aplicação.`,
      source: 'migrations',
    });
  }

  if (!params.migrationCredentialsConfigured && !params.canCreateInPublic) {
    alerts.push({
      id: 'alert-migration-creds',
      severity: 'info',
      code: 'LEAST_PRIVILEGE_ACTIVE',
      title: 'Identidade de runtime sem DDL (menor privilégio ativo)',
      message:
        'A aplicação opera sem permissão CREATE em public. Para aplicar novas migrações pela Central, configure SQL_MIGRATION_USER e SQL_MIGRATION_PASSWORD no Secret Manager/Cloud Run.',
      source: 'permissions',
    });
  }

  if (params.maxConnections > 0) {
    const ratio = params.totalConnections / params.maxConnections;
    if (ratio >= 0.8) {
      alerts.push({
        id: 'alert-pool-saturation',
        severity: ratio >= 0.92 ? 'critical' : 'high',
        code: 'CONNECTION_POOL_HIGH',
        title: 'Uso elevado de conexões PostgreSQL',
        message: `${params.totalConnections} de ${params.maxConnections} conexões (${Math.round(ratio * 100)}%) em uso na instância.`,
        source: 'monitoring',
      });
    }
  }

  if (params.hasRecentConnectionErrors) {
    alerts.push({
      id: 'alert-recent-errors',
      severity: 'medium',
      code: 'RECENT_DB_ERRORS',
      title: 'Erros recentes de banco registrados',
      message: 'Há ocorrências recentes de erro na trilha de auditoria do banco.',
      source: 'audit',
    });
  }

  return alerts;
}

export interface CloudSqlBackupRun {
  id: string;
  status: string;
  type: string;
  instance?: string;
  startTime: string | null;
  endTime: string | null;
  description?: string;
  location?: string;
}

export interface BackupVerificationResult {
  verified: boolean;
  verificationSource: 'cloudsql_api' | 'operator_declared';
  code:
    | 'API_VERIFIED'
    | 'BACKUP_NOT_FOUND'
    | 'BACKUP_NOT_SUCCESSFUL'
    | 'BACKUP_WRONG_INSTANCE'
    | 'BACKUP_STALE'
    | 'BACKUP_API_UNAVAILABLE';
  status: 'api_verified' | 'declared_unverified' | 'api_not_found' | 'api_failed';
  message: string;
  matchedBackup?: CloudSqlBackupRun;
}

export function verifyBackupReferenceAgainstList(params: {
  backupRef: string;
  expectedInstance: string;
  apiAvailable: boolean;
  liveBackups: CloudSqlBackupRun[];
  maxAgeDays?: number;
  nowMs?: number;
}): BackupVerificationResult {
  const ref = (params.backupRef || '').trim();
  if (!params.apiAvailable) {
    return {
      verified: false,
      verificationSource: 'operator_declared',
      code: 'BACKUP_API_UNAVAILABLE',
      status: 'declared_unverified',
      message:
        'A Cloud SQL Admin API não está acessível neste ambiente (falta roles/cloudsql.viewer / cloudsql.backupRuns.list). O backup foi registrado apenas como declarado pelo operador, NÃO verificado automaticamente.',
    };
  }

  const matched = params.liveBackups.find((b) => String(b.id) === ref);
  if (!matched) {
    return {
      verified: false,
      verificationSource: 'cloudsql_api',
      code: 'BACKUP_NOT_FOUND',
      status: 'api_not_found',
      message: `Backup "${ref}" não foi encontrado na listagem real da Cloud SQL Admin API para a instância ${params.expectedInstance}.`,
    };
  }

  if (matched.instance && matched.instance !== params.expectedInstance) {
    return {
      verified: false,
      verificationSource: 'cloudsql_api',
      code: 'BACKUP_WRONG_INSTANCE',
      status: 'api_failed',
      message: `O backup "${ref}" pertence à instância "${matched.instance}", não à instância alvo "${params.expectedInstance}".`,
      matchedBackup: matched,
    };
  }

  if (String(matched.status || '').toUpperCase() !== 'SUCCESSFUL') {
    return {
      verified: false,
      verificationSource: 'cloudsql_api',
      code: 'BACKUP_NOT_SUCCESSFUL',
      status: 'api_failed',
      message: `O backup "${ref}" existe no Cloud SQL, mas seu status é "${matched.status}" (exigido: SUCCESSFUL).`,
      matchedBackup: matched,
    };
  }

  const maxAgeDays = params.maxAgeDays ?? 7;
  const nowMs = params.nowMs ?? Date.now();
  const refTime = matched.endTime || matched.startTime;
  if (refTime) {
    const parsedMs = new Date(refTime).getTime();
    if (Number.isFinite(parsedMs) && nowMs - parsedMs > maxAgeDays * 24 * 60 * 60 * 1000) {
      return {
        verified: false,
        verificationSource: 'cloudsql_api',
        code: 'BACKUP_STALE',
        status: 'api_failed',
        message: `O backup "${ref}" é anterior a ${maxAgeDays} dia(s) (${refTime}). Gere um backup recente antes de executar migrações.`,
        matchedBackup: matched,
      };
    }
  }

  return {
    verified: true,
    verificationSource: 'cloudsql_api',
    code: 'API_VERIFIED',
    status: 'api_verified',
    message: `Backup "${ref}" verificado na Cloud SQL Admin API (${matched.type}, status SUCCESSFUL).`,
    matchedBackup: matched,
  };
}
