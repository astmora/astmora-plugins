// Unified Astmora Ops & Data Studio Bridge Adapter (SSH · SFTP · MySQL · PostgreSQL · SQLite · Redis · Elasticsearch)

export type SshAuthKind = 'password' | 'private_key' | 'mfa' | 'credential' | 'none';
export type MfaPrimaryAuth = 'password' | 'private_key' | 'keyboard_interactive';

export type CredentialScope =
  | 'ssh'
  | 'mysql'
  | 'postgres'
  | 'redis'
  | 'rdp'
  | 's3'
  | 'elasticsearch';

export interface AstmoraVaultCredential {
  id: string;
  name: string;
  kind: string;
  system?: string;
  base_url?: string;
  allowed_hosts?: string[];
  description?: string;
  tags?: string[];
  public_fields?: Record<string, string>;
  field_keys?: string[];
  enabled?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface MeshNodeView {
  node_id: string;
  name: string;
  os: string;
  arch: string;
  online: boolean;
  allow_jump_lan: boolean;
  advertise_exit: boolean;
  is_self: boolean;
}

export interface AstmoraBridgeApi {
  version?: number;
  theme?: { mode?: 'light' | 'dark'; theme?: string; vars?: Record<string, string> };
  rpc: {
    call: <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>;
  };
  credentials: {
    list: (filter?: { kind?: string; tag?: string; q?: string }) => Promise<AstmoraVaultCredential[]>;
    upsert: (payload: Record<string, unknown>) => Promise<AstmoraVaultCredential>;
    delete: (id: string) => Promise<boolean>;
  };
  mesh?: {
    listNodes: () => Promise<MeshNodeView[]>;
  };
  storage?: {
    get: (key: string) => Promise<unknown>;
    set: (key: string, value: unknown) => Promise<unknown>;
    delete: (key: string) => Promise<unknown>;
  };
  chat?: {
    insertContext: (text: string) => Promise<unknown>;
    send: (text: string) => Promise<unknown>;
  };
  statusBar?: {
    set: (item: Record<string, unknown>) => Promise<unknown>;
    clear: (id?: string) => Promise<unknown>;
  };
  ui?: {
    toast: (message: string, tone?: 'info' | 'success' | 'warning' | 'error') => Promise<unknown>;
    setPageContext: (ctx: { subtitle?: string; details?: Record<string, string> }) => Promise<unknown>;
    navigate?: (route: string) => Promise<unknown>;
  };
  events?: {
    on: (event: string, cb: (payload: unknown) => void) => () => void;
  };
}

export function getAstmora(): AstmoraBridgeApi {
  const w = window as unknown as { astmora?: AstmoraBridgeApi };
  if (!w.astmora) throw new Error('Astmora 插件桥接未就绪');
  return w.astmora;
}

export interface OpsCredentialView {
  id: string;
  name: string;
  authKind: 'password' | 'private_key' | 'mfa' | string;
  username: string;
  domain: string;
  scopes: CredentialScope[];
  mfaPrimaryAuth: MfaPrimaryAuth | string;
  hasPassword: boolean;
  hasPrivateKey: boolean;
  hasPassphrase: boolean;
  hasTotpSecret: boolean;
  note: string;
  createdAt: number;
  updatedAt: number;
}

export interface SaveOpsCredentialInput {
  name?: string;
  authKind?: 'password' | 'private_key' | 'mfa';
  username?: string;
  domain?: string;
  scopes?: CredentialScope[];
  mfaPrimaryAuth?: MfaPrimaryAuth;
  password?: string;
  clearPassword?: boolean;
  privateKey?: string;
  clearPrivateKey?: boolean;
  passphrase?: string;
  clearPassphrase?: boolean;
  totpSecret?: string;
  clearTotpSecret?: boolean;
  note?: string;
}

export interface TotpPreviewResult {
  code: string;
  remainingSeconds: number;
  period: number;
  digits: number;
}

export interface SshAssetConfigView {
  host: string;
  port: number;
  username: string;
  authKind: SshAuthKind | string;
  hasPassword: boolean;
  hasPrivateKey: boolean;
  hasPassphrase: boolean;
  mfaPrimaryAuth: MfaPrimaryAuth | string;
  hasTotpSecret: boolean;
  credentialId?: string | null;
  defaultDir: string;
  jumpHostAssetId?: string | null;
  proxyUrl?: string;
  configured: boolean;
}

export interface MysqlAssetConfigView {
  host: string;
  port: number;
  username: string;
  hasPassword: boolean;
  credentialId?: string | null;
  database: string;
  tls: boolean;
  readOnly?: boolean;
  proxyUrl?: string;
  sshJumpId?: string;
  configured: boolean;
}

export type PostgresAssetConfigView = MysqlAssetConfigView;

export interface SqliteAssetConfigView {
  path: string;
  sshAssetId?: string | null;
  isRemote: boolean;
  readOnly: boolean;
  configured: boolean;
}

export interface RedisAssetConfigView {
  host: string;
  port: number;
  username: string;
  hasPassword: boolean;
  credentialId?: string | null;
  database: number;
  tls: boolean;
  tlsSkipVerify?: boolean;
  keySeparator?: string;
  readOnly?: boolean;
  markColor?: string | null;
  proxyUrl?: string;
  sshJumpId?: string;
  configured: boolean;
}

export interface ElasticsearchAssetConfigView {
  endpoint: string;
  authType: 'none' | 'basic' | 'api_key' | 'bearer' | string;
  username: string;
  hasPassword: boolean;
  hasApiKey: boolean;
  hasBearerToken: boolean;
  credentialId?: string | null;
  defaultIndex: string;
  tlsSkipVerify: boolean;
  readOnly: boolean;
  markColor?: string | null;
  timeoutSecs: number;
  proxyUrl?: string;
  sshJumpId?: string;
  configured: boolean;
}

export interface AssetOpsConfigView {
  assetId: string;
  ssh: SshAssetConfigView;
  mysql: MysqlAssetConfigView;
  postgres?: PostgresAssetConfigView;
  sqlite?: SqliteAssetConfigView;
  redis?: RedisAssetConfigView;
  elasticsearch?: ElasticsearchAssetConfigView;
}

export interface RevealedOpsCredential {
  id: string;
  name: string;
  username: string;
  domain: string;
  password?: string;
  passphrase?: string;
  privateKey?: string;
  totpSecret?: string;
}

export interface RevealedAssetConfigSecrets {
  assetId: string;
  sshPassword?: string;
  sshPassphrase?: string;
  sshPrivateKey?: string;
  sshTotpSecret?: string;
  mysqlPassword?: string;
  postgresPassword?: string;
  redisPassword?: string;
  esPassword?: string;
  esApiKey?: string;
  esBearerToken?: string;
}

export interface SshConfigPatch {
  host?: string;
  port?: number;
  username?: string;
  authKind?: string;
  password?: string;
  clearPassword?: boolean;
  privateKey?: string;
  clearPrivateKey?: boolean;
  passphrase?: string;
  clearPassphrase?: boolean;
  mfaPrimaryAuth?: string;
  totpSecret?: string;
  clearTotpSecret?: boolean;
  credentialId?: string;
  oneTimeCode?: string;
  defaultDir?: string;
  jumpHostAssetId?: string;
  proxyUrl?: string;
}

export interface MysqlConfigPatch {
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  clearPassword?: boolean;
  credentialId?: string;
  database?: string;
  tls?: boolean;
  readOnly?: boolean;
  proxyUrl?: string;
  sshJumpId?: string;
}

export type PostgresConfigPatch = MysqlConfigPatch;

export interface SqliteConfigPatch {
  path?: string;
  sshAssetId?: string;
  readOnly?: boolean;
}

export interface RedisConfigPatch {
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  clearPassword?: boolean;
  credentialId?: string;
  database?: number;
  tls?: boolean;
  tlsSkipVerify?: boolean;
  keySeparator?: string;
  readOnly?: boolean;
  markColor?: string;
  proxyUrl?: string;
  sshJumpId?: string;
}

export interface ElasticsearchConfigPatch {
  endpoint?: string;
  authType?: 'none' | 'basic' | 'api_key' | 'bearer' | string;
  username?: string;
  password?: string;
  clearPassword?: boolean;
  apiKey?: string;
  clearApiKey?: boolean;
  bearerToken?: string;
  clearBearerToken?: boolean;
  credentialId?: string;
  defaultIndex?: string;
  tlsSkipVerify?: boolean;
  readOnly?: boolean;
  markColor?: string;
  timeoutSecs?: number;
  proxyUrl?: string;
  sshJumpId?: string;
}

export interface UpdateOpsConfigInput {
  ssh?: SshConfigPatch;
  mysql?: MysqlConfigPatch;
  postgres?: PostgresConfigPatch;
  sqlite?: SqliteConfigPatch;
  redis?: RedisConfigPatch;
  elasticsearch?: ElasticsearchConfigPatch;
}

export interface DriverCapabilities {
  supportsSql: boolean;
  supportsMultiDatabase: boolean;
  supportsSchemaInspect: boolean;
  supportsDdlInspect: boolean;
  supportsRowCommit: boolean;
  supportsRemoteRefresh: boolean;
  supportsSshDelegation: boolean;
  supportsPty: boolean;
  supportsSftp: boolean;
  supportsTunnel: boolean;
  supportsCredentialRef: boolean;
}

export interface DriverFieldDescriptor {
  name: string;
  label: string;
  fieldType: string;
  required: boolean;
  placeholder: string;
  defaultValue?: string | null;
}

export interface DriverDescriptor {
  id: 'ssh' | 'mysql' | 'postgres' | 'sqlite' | 'redis' | 'docker' | 's3' | 'elasticsearch' | string;
  label: string;
  category: string;
  description: string;
  defaultPort?: number | null;
  sqlDialect?: string | null;
  quoteIdentifier?: string | null;
  capabilities: DriverCapabilities;
  fields: DriverFieldDescriptor[];
  helpExamples: string[];
}

export interface DriverTestResult {
  ok: boolean;
  latencyMs: number;
  version?: string | null;
  message: string;
  viaTunnel: boolean;
}

// ── SQL Types ──
export interface MysqlColumnInfo {
  name: string;
  columnType: string;
  nullable: boolean;
  isPrimaryKey: boolean;
  defaultValue: string | null;
  extra: string;
  comment: string;
}
export interface MysqlTableInfo {
  name: string;
  engine: string;
  rowEstimate: number;
  comment: string;
  columns: MysqlColumnInfo[];
}
export interface MysqlSchemaOverview {
  database: string;
  tables: MysqlTableInfo[];
}
export interface MysqlIndexInfo {
  keyName: string;
  nonUnique: number;
  columnName: string;
  indexType: string;
}
export interface MysqlTableDdl {
  database: string;
  table: string;
  createSql: string;
  columns: MysqlColumnInfo[];
  indexes: MysqlIndexInfo[];
}
export interface MysqlResultColumn {
  name: string;
  typeName: string;
}
export interface MysqlQueryResult {
  database: string | null;
  columns: MysqlResultColumn[];
  rows: unknown[][];
  truncated: boolean;
  rowsAffected: number;
  lastInsertId: number;
  elapsedMs: number;
}
export interface MysqlRowEdit {
  primaryKeys: Record<string, unknown>;
  changes: Record<string, unknown>;
}
export interface MysqlSchemaDiffItem {
  table: string;
  column: string;
  sourceDef: string;
  targetDef: string;
  status: string;
  syncDdl: string;
}
export interface MysqlSchemaDiffResult {
  sourceDatabase: string;
  targetDatabase: string;
  diffs: MysqlSchemaDiffItem[];
  migrationSql: string;
}

// ── Redis Types ──
export interface RedisDbKeyspaceInfo {
  keys: number;
  expires: number;
  avgTtl: number;
}
export interface RedisServerInfo {
  version: string;
  role: string;
  usedMemoryHuman: string;
  connectedClients: number;
  uptimeInSeconds: number;
  dbsize: number;
  db: number;
  keyspace: Record<string, number>;
  databases?: number;
  usedMemory?: number;
  usedMemoryPeakHuman?: string;
  instantaneousOpsPerSec?: number;
  instantaneousInputKbps?: number;
  instantaneousOutputKbps?: number;
  keyspaceHits?: number;
  keyspaceMisses?: number;
  blockedClients?: number;
  totalCommandsProcessed?: number;
  os?: string;
  redisMode?: string;
  tcpPort?: number;
  keyspaceDetail?: Record<string, RedisDbKeyspaceInfo>;
  sections?: Record<string, Record<string, string>>;
}
export interface RedisKeySummary {
  key: string;
  keyType: string;
  ttl: number;
}
export interface RedisScanPage {
  nextCursor: string;
  keys: RedisKeySummary[];
  done?: boolean;
  scannedRounds?: number;
}
export interface RedisListItem {
  index: number;
  value: string;
}
export interface RedisStreamField {
  field: string;
  value: string;
}
export interface RedisStreamEntry {
  id: string;
  fields: RedisStreamField[];
}
export interface RedisKeyDetail {
  key: string;
  exists: boolean;
  keyType: string;
  ttl: number;
  length?: number | null;
  value: unknown;
  memoryBytes?: number | null;
  encoding?: string | null;
  nextCursor?: string | null;
  hasMore?: boolean;
  isBinary?: boolean;
  rawBase64?: string | null;
  detectedDecode?: string | null;
  detectedFormat?: string | null;
  formattedValue?: string | null;
}
export interface RedisCliResult {
  command: string;
  text: string;
  json: unknown;
}
export interface RedisSetKeyInput {
  db?: number;
  key: string;
  keyType: string;
  ttl?: number;
  value: unknown;
  field?: string;
  oldField?: string;
  score?: number;
  op?: string;
  encode?: string;
  inputEncoding?: string;
  preserveTtl?: boolean;
  index?: number;
}
export interface RedisSlowLogEntry {
  id: number;
  timestamp: number;
  durationUs: number;
  command: string;
  args: string[];
  clientAddr: string;
  clientName: string;
}
export interface RedisClientEntry {
  id: string;
  addr: string;
  name: string;
  db: string;
  age: string;
  idle: string;
  flags: string;
  cmd: string;
  sub: string;
  psub: string;
  qbuf: string;
  obl: string;
  oll: string;
}
export interface RedisBatchDeleteResult {
  matched: number;
  removed: number;
  truncated: boolean;
}
export interface RedisExportEntry {
  key: string;
  keyType: string;
  ttl: number;
  value: unknown;
  isBinary: boolean;
  rawBase64?: string | null;
}
export interface RedisImportResult {
  imported: number;
  skipped: number;
  failed: number;
  errors: string[];
}

// ── Elasticsearch Types ──
export interface EsClusterOverview {
  clusterName: string;
  clusterUuid: string;
  nodeName: string;
  version: string;
  distribution: string;
  tagline: string;
  status: string;
  timedOut: boolean;
  numberOfNodes: number;
  numberOfDataNodes: number;
  activePrimaryShards: number;
  activeShards: number;
  relocatingShards: number;
  initializingShards: number;
  unassignedShards: number;
  indicesCount: number;
  docsCount: number;
  storeSizeBytes: number;
  clusterStats?: Record<string, unknown> | null;
  viaTunnel: boolean;
}
export interface EsNodeSummary {
  id: string;
  name: string;
  ip: string;
  roles: string;
  isMaster: boolean;
  heapPercent?: number | null;
  heapCurrentBytes?: number | null;
  heapMaxBytes?: number | null;
  ramPercent?: number | null;
  ramCurrentBytes?: number | null;
  ramMaxBytes?: number | null;
  cpuPercent?: number | null;
  load1m?: number | null;
  diskUsedPercent?: number | null;
  diskUsedBytes?: number | null;
  diskTotalBytes?: number | null;
  diskAvailBytes?: number | null;
  uptime: string;
  version: string;
}
export interface EsIndexSummary {
  index: string;
  uuid: string;
  health: string;
  status: string;
  pri: number;
  rep: number;
  docsCount: number;
  docsDeleted: number;
  storeSizeBytes: number;
  priStoreSizeBytes: number;
  aliases: string[];
  creationDate?: string | null;
  isSystem: boolean;
}
export interface EsIndexDetail {
  index: string;
  mappings: Record<string, unknown>;
  settings: Record<string, unknown>;
  aliases: Record<string, unknown>;
  stats?: Record<string, unknown> | null;
}
export interface EsShardSummary {
  index: string;
  shard: string;
  prirep: string;
  state: string;
  docs?: number | null;
  storeBytes?: number | null;
  ip?: string | null;
  node?: string | null;
  unassignedReason?: string | null;
}
export interface EsDocHit {
  _index: string;
  _id: string;
  _score?: number | null;
  _source: Record<string, unknown>;
  _explanation?: Record<string, unknown> | null;
  sort?: unknown[] | null;
}
export interface EsSearchResult {
  tookMs: number;
  timedOut: boolean;
  total: number;
  totalRelation: string;
  maxScore?: number | null;
  hits: EsDocHit[];
  aggregations?: Record<string, unknown> | null;
  profile?: Record<string, unknown> | null;
  raw: Record<string, unknown>;
}
export interface EsAnalyzeToken {
  token: string;
  startOffset: number;
  endOffset: number;
  type: string;
  position: number;
}
export interface EsRawResponse {
  method: string;
  path: string;
  url: string;
  statusCode: number;
  headers: Record<string, string>;
  bodyText: string;
  bodyJson?: unknown;
  truncated: boolean;
  elapsedMs: number;
  viaTunnel: boolean;
}

// ── SSH & SFTP Types ──
export interface SshExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  truncated: boolean;
  elapsedMs: number;
}
export interface SshTunnelSummary {
  id: string;
  assetId: string;
  assetName: string;
  mode: 'local' | 'remote' | 'socks5' | string;
  localHost: string;
  localPort: number;
  remoteHost: string;
  remotePort: number;
  activeConnections: number;
  bytesTransferred: number;
  createdAt: string;
}
export interface OpsSnippet {
  id: string;
  name: string;
  category: string;
  command: string;
  description: string;
  createdAt: number;
  updatedAt: number;
}
export interface GeneratedSshKeypair {
  algorithm: string;
  privateKey: string;
  publicKey: string;
  fingerprint: string;
}
export interface DeployKeyResult {
  installed: boolean;
  alreadyPresent: boolean;
  publicKey: string;
  fingerprint: string;
  message: string;
}
export interface BatchExecHostResult {
  assetId: string;
  assetName: string;
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  error?: string | null;
  elapsedMs: number;
}
export interface UnifiedBatchItemInput {
  asset: string;
  type?: string;
  database?: string;
  command: string;
  timeoutSecs?: number;
}
export interface UnifiedExecResponse {
  ok: boolean;
  status: string;
  assetId: string;
  assetName: string;
  driver: string;
  durationMs: number;
  exitCode?: number | null;
  stdout?: string | null;
  stderr?: string | null;
  queryResult?: { columns: Array<{ name: string }>; rows: unknown[][]; rowsAffected?: number } | null;
  data?: unknown;
  error?: string | null;
}
export interface UnifiedBatchResponse {
  ok: boolean;
  total: number;
  succeeded: number;
  blocked: number;
  failed: number;
  results: UnifiedExecResponse[];
}
export interface SshLiveMetrics {
  cpuTotal: number;
  cpuIdle: number;
  memTotalBytes: number;
  memUsedBytes: number;
  memPercent: number;
  netRxBytes: number;
  netTxBytes: number;
  diskReadBytes: number;
  diskWriteBytes: number;
  load1: number;
  timestampMs: number;
}
export interface SshProcessDetail {
  pid: number;
  ppid: number;
  user: string;
  cpuPercent: number;
  memPercent: number;
  rssKb: number;
  stat: string;
  elapsed: string;
  command: string;
}
export interface SshSystemdUnit {
  unit: string;
  load: string;
  active: string;
  sub: string;
  description: string;
}
export interface SshSystemdListResult {
  available: boolean;
  message?: string | null;
  units: SshSystemdUnit[];
}
export interface SshDockerContainer {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  ports: string;
  runningFor: string;
}
export interface SshDockerListResult {
  available: boolean;
  message?: string | null;
  containers: SshDockerContainer[];
}
export interface SshDiskUsage {
  filesystem: string;
  totalBytes: number;
  usedBytes: number;
  availBytes: number;
  usePercent: number;
  mountPoint: string;
}
export interface SshProcessInfo {
  pid: number;
  user: string;
  cpuPercent: string;
  memPercent: string;
  command: string;
}
export interface SshListenPort {
  localAddr: string;
  port: number;
}
export interface SshHostTelemetry {
  hostname: string;
  osName: string;
  kernel: string;
  arch: string;
  uptimeSeconds: number;
  cpuCores: number;
  load1: number;
  load5: number;
  load15: number;
  memTotalBytes: number;
  memUsedBytes: number;
  swapTotalBytes: number;
  swapUsedBytes: number;
  disks: SshDiskUsage[];
  topProcesses: SshProcessInfo[];
  listenPorts: SshListenPort[];
  keyType: string;
  fingerprint: string;
  collectedAt: string;
}
export interface SftpEntry {
  name: string;
  path: string;
  kind: 'dir' | 'file' | 'symlink' | 'other' | string;
  size: number;
  permissions: string;
  mode: number;
  modifiedAt: number | null;
  uid: number | null;
  gid: number | null;
}
export interface SftpDirListing {
  cwd: string;
  entries: SftpEntry[];
}
export interface SftpFileContent {
  path: string;
  size: number;
  isBinary: boolean;
  content: string | null;
  modifiedAt: number | null;
}
export interface SftpUploadOptions {
  onProgress?: (pct: number) => void;
  onBytes?: (loaded: number, total: number) => void;
  signal?: AbortSignal;
}

export interface OpsAssetRef {
  id: string;
  kind: 'ssh' | 'mysql' | 'postgres' | 'sqlite' | 'redis' | 'elasticsearch' | string;
  name: string;
  alias: string;
  host_node_id?: string;
  is_primary_node: boolean;
  online: boolean;
  virtual_ip?: string;
  target_host?: string;
  target_port?: number;
  groups?: string[];
  tags?: string[];
  readOnly?: boolean;
  credential?: AstmoraVaultCredential;
}

export class OpsApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function formatOpsError(err: unknown): string {
  if (err instanceof OpsApiError) return err.message;
  if (err instanceof Error) return err.message;
  return String(err);
}

async function rpc<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  try {
    return await getAstmora().rpc.call<T>(method, params);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new OpsApiError(400, 'RPC_ERROR', msg);
  }
}

const configListeners = new Set<() => void>();
export function onStudioConfigChanged(fn: () => void): () => void {
  configListeners.add(fn);
  return () => {
    configListeners.delete(fn);
  };
}
function notifyConfigChanged() {
  for (const fn of configListeners) {
    try { fn(); } catch {}
  }
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export interface RpcPtySocket {
  readyState: number;
  binaryType: string;
  onmessage: ((ev: { data: ArrayBuffer | string }) => void) | null;
  onerror: ((ev?: unknown) => void) | null;
  onclose: ((ev?: unknown) => void) | null;
  onopen: ((ev?: unknown) => void) | null;
  send: (data: string | Uint8Array | ArrayBuffer) => void;
  close: () => void;
}

export function createRpcPtySocket(
  assetId: string,
  cols: number,
  rows: number,
  term = 'xterm-256color',
): RpcPtySocket {
  let closed = false;
  let sessionId: string | null = null;
  const pendingOutbound: Array<string | Uint8Array | ArrayBuffer> = [];

  const sock: RpcPtySocket = {
    readyState: WebSocket.CONNECTING,
    binaryType: 'arraybuffer',
    onmessage: null,
    onerror: null,
    onclose: null,
    onopen: null,
    send(data) {
      if (closed) return;
      if (!sessionId) {
        pendingOutbound.push(data);
        return;
      }
      void flushItem(sessionId, data);
    },
    close() {
      if (closed) return;
      closed = true;
      sock.readyState = WebSocket.CLOSED;
      const sid = sessionId;
      sessionId = null;
      if (sid) void rpc('ssh_pty_close', { sessionId: sid }).catch(() => {});
      sock.onclose?.({});
    },
  };

  const flushItem = async (sid: string, data: string | Uint8Array | ArrayBuffer) => {
    try {
      if (typeof data === 'string') {
        try {
          const parsed = JSON.parse(data) as {
            type?: string;
            data?: string;
            cols?: number;
            rows?: number;
            responses?: string[];
          };
          if (parsed.type === 'input') {
            if (typeof parsed.data === 'string' && parsed.data.length > 0) {
              await rpc('ssh_pty_write', { sessionId: sid, data: parsed.data });
            }
            return;
          }
          if (parsed.type === 'resize' && parsed.cols && parsed.rows) {
            await rpc('ssh_pty_resize', { sessionId: sid, cols: parsed.cols, rows: parsed.rows });
            return;
          }
          if (parsed.type === 'ping') return;
          if (parsed.type === 'close') { sock.close(); return; }
          if (parsed.type === 'auth_response') {
            await rpc('ssh_pty_auth_response', { sessionId: sid, responses: parsed.responses || [] });
            return;
          }
          if (parsed.type === 'auth_cancel') {
            await rpc('ssh_pty_auth_cancel', { sessionId: sid });
            return;
          }
        } catch {}
        await rpc('ssh_pty_write', { sessionId: sid, data });
      } else {
        const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
        await rpc('ssh_pty_write', { sessionId: sid, base64: bytesToBase64(u8) });
      }
    } catch {}
  };

  void (async () => {
    try {
      const opened = await rpc<{ sessionId: string }>('ssh_pty_open', {
        credential_id: assetId,
        cols: cols || 120,
        rows: rows || 32,
        term,
      });
      if (closed) {
        void rpc('ssh_pty_close', { sessionId: opened.sessionId }).catch(() => {});
        return;
      }
      sessionId = opened.sessionId;
      sock.readyState = WebSocket.OPEN;
      sock.onopen?.({});

      while (pendingOutbound.length > 0 && !closed) {
        await flushItem(sessionId, pendingOutbound.shift()!);
      }

      while (!closed && sessionId) {
        const page = await rpc<{ open: boolean; frames: Array<{ kind: 'bin' | 'json'; data: string }> }>(
          'ssh_pty_poll',
          { sessionId, waitMs: 3500 },
        );
        if (closed) break;
        if (Array.isArray(page.frames)) {
          for (const fr of page.frames) {
            if (closed) break;
            if (fr.kind === 'bin') sock.onmessage?.({ data: base64ToArrayBuffer(fr.data) });
            else sock.onmessage?.({ data: fr.data });
          }
        }
        if (!page.open) {
          closed = true;
          sock.readyState = WebSocket.CLOSED;
          sock.onclose?.({});
          break;
        }
      }
    } catch (err) {
      if (!closed) {
        sock.onmessage?.({ data: JSON.stringify({ type: 'error', message: formatOpsError(err) }) });
        closed = true;
        sock.readyState = WebSocket.CLOSED;
        sock.onclose?.({});
      }
    }
  })();

  return sock;
}

export function buildSshPtyWsUrl(_accessKey: string, assetId: string, cols: number, rows: number): string {
  return `rpc-pty://${encodeURIComponent(assetId)}?cols=${cols}&rows=${rows}`;
}
export function buildRedisPubSubWsUrl(): string { return ''; }
export function buildSftpDownloadUrl(): string { return '#'; }

const STATIC_DRIVERS: DriverDescriptor[] = [
  {
    id: 'mysql',
    label: 'MySQL',
    category: 'sql',
    description: 'MySQL / MariaDB 关系型数据库',
    defaultPort: 3306,
    sqlDialect: 'mysql',
    quoteIdentifier: '`',
    capabilities: { supportsSql: true, supportsMultiDatabase: true, supportsSchemaInspect: true, supportsDdlInspect: true, supportsRowCommit: true, supportsRemoteRefresh: false, supportsSshDelegation: false, supportsPty: false, supportsSftp: false, supportsTunnel: true, supportsCredentialRef: true },
    fields: [],
    helpExamples: [],
  },
  {
    id: 'postgres',
    label: 'PostgreSQL',
    category: 'sql',
    description: 'PostgreSQL 关系型数据库',
    defaultPort: 5432,
    sqlDialect: 'postgres',
    quoteIdentifier: '"',
    capabilities: { supportsSql: true, supportsMultiDatabase: true, supportsSchemaInspect: true, supportsDdlInspect: true, supportsRowCommit: true, supportsRemoteRefresh: false, supportsSshDelegation: false, supportsPty: false, supportsSftp: false, supportsTunnel: true, supportsCredentialRef: true },
    fields: [],
    helpExamples: [],
  },
  {
    id: 'sqlite',
    label: 'SQLite',
    category: 'sql',
    description: '本地 SQLite 数据库文件',
    defaultPort: null,
    sqlDialect: 'sqlite',
    quoteIdentifier: '"',
    capabilities: { supportsSql: true, supportsMultiDatabase: false, supportsSchemaInspect: true, supportsDdlInspect: true, supportsRowCommit: true, supportsRemoteRefresh: false, supportsSshDelegation: false, supportsPty: false, supportsSftp: false, supportsTunnel: false, supportsCredentialRef: false },
    fields: [],
    helpExamples: [],
  },
  {
    id: 'redis',
    label: 'Redis',
    category: 'kv',
    description: 'Redis 内存键值数据库',
    defaultPort: 6379,
    capabilities: { supportsSql: false, supportsMultiDatabase: true, supportsSchemaInspect: false, supportsDdlInspect: false, supportsRowCommit: false, supportsRemoteRefresh: false, supportsSshDelegation: false, supportsPty: false, supportsSftp: false, supportsTunnel: true, supportsCredentialRef: true },
    fields: [],
    helpExamples: [],
  },
  {
    id: 'elasticsearch',
    label: 'Elasticsearch',
    category: 'search',
    description: 'Elasticsearch / OpenSearch 检索引擎',
    defaultPort: 9200,
    capabilities: { supportsSql: false, supportsMultiDatabase: false, supportsSchemaInspect: false, supportsDdlInspect: false, supportsRowCommit: false, supportsRemoteRefresh: false, supportsSshDelegation: false, supportsPty: false, supportsSftp: false, supportsTunnel: true, supportsCredentialRef: true },
    fields: [],
    helpExamples: [],
  },
  {
    id: 'ssh',
    label: 'SSH',
    category: 'shell',
    description: 'SSH 交互终端与 SFTP 文件管理',
    defaultPort: 22,
    capabilities: { supportsSql: false, supportsMultiDatabase: false, supportsSchemaInspect: false, supportsDdlInspect: false, supportsRowCommit: false, supportsRemoteRefresh: false, supportsSshDelegation: true, supportsPty: true, supportsSftp: true, supportsTunnel: true, supportsCredentialRef: true },
    fields: [],
    helpExamples: [],
  },
];

export const opsApi = {
  getConfig: (_accessKey: string, assetId: string) =>
    rpc<AssetOpsConfigView>('config_get', { credential_id: assetId }),

  saveConfig: async (_accessKey: string, assetId: string, patch: UpdateOpsConfigInput) => {
    const res = await rpc<AssetOpsConfigView>('config_save', { credential_id: assetId, patch });
    notifyConfigChanged();
    return res;
  },

  listDrivers: async (_accessKey: string): Promise<DriverDescriptor[]> => STATIC_DRIVERS,

  testConnection: (_accessKey: string, assetId: string, payload: Record<string, unknown>) =>
    rpc<DriverTestResult>('test_connection', { credential_id: assetId, ...payload }),

  testPreviewConnection: (_accessKey: string, payload: Record<string, unknown>) =>
    rpc<DriverTestResult>('test_connection', payload),

  listCredentials: async (_accessKey: string): Promise<OpsCredentialView[]> => {
    try {
      const list = await getAstmora().credentials.list({ kind: 'ssh_key' });
      return list
        .filter((c) => c.system === 'ssh-vault' || (c.tags ?? []).includes('vault-reusable'))
        .map((c) => {
          const pf = c.public_fields ?? {};
          const keys = c.field_keys ?? [];
          const scopes = (pf.scopes || 'ssh,mysql,postgres,redis,elasticsearch')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean) as CredentialScope[];
          return {
            id: c.id,
            name: c.name,
            authKind: pf.auth_kind || (keys.includes('private_key') ? 'private_key' : 'password'),
            username: pf.username || '',
            domain: pf.domain || '',
            scopes,
            mfaPrimaryAuth: 'password',
            hasPassword: keys.includes('password'),
            hasPrivateKey: keys.includes('private_key'),
            hasPassphrase: keys.includes('passphrase'),
            hasTotpSecret: false,
            note: c.description || '',
            createdAt: 0,
            updatedAt: 0,
          };
        });
    } catch {
      return [];
    }
  },

  createCredential: async (_accessKey: string, input: SaveOpsCredentialInput): Promise<OpsCredentialView> => {
    const cleanName = (input.name || input.username || 'cred').trim();
    const slug = 'ssh-vault-' + cleanName.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    const id = slug.length > 10 ? slug : `ssh-vault-${Date.now().toString(36)}`;
    const scopes = input.scopes && input.scopes.length ? input.scopes : (['ssh', 'mysql', 'postgres', 'redis', 'elasticsearch'] as CredentialScope[]);
    const secrets: Record<string, string> = {};
    if (input.password) secrets.password = input.password;
    if (input.privateKey) secrets.private_key = input.privateKey;
    if (input.passphrase) secrets.passphrase = input.passphrase;
    await getAstmora().credentials.upsert({
      id,
      name: `复用凭据: ${cleanName}`,
      kind: 'ssh_key',
      system: 'ssh-vault',
      description: input.note || `工作台复用凭据 (${cleanName})`,
      tags: ['vault-reusable', ...scopes],
      public_fields: {
        auth_kind: input.authKind || (input.privateKey ? 'private_key' : 'password'),
        username: input.username || '',
        ...(input.domain ? { domain: input.domain } : {}),
        scopes: scopes.join(','),
      },
      ...(Object.keys(secrets).length ? { secrets } : {}),
      merge_secrets: true,
    });
    notifyConfigChanged();
    return {
      id,
      name: cleanName,
      authKind: input.authKind || 'password',
      username: input.username || '',
      domain: input.domain || '',
      scopes,
      mfaPrimaryAuth: 'password',
      hasPassword: Boolean(input.password),
      hasPrivateKey: Boolean(input.privateKey),
      hasPassphrase: Boolean(input.passphrase),
      hasTotpSecret: false,
      note: input.note || '',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
  },

  updateCredential: async (_accessKey: string, credId: string, input: SaveOpsCredentialInput): Promise<OpsCredentialView> => {
    const cleanName = (input.name || credId).trim();
    const scopes = input.scopes && input.scopes.length ? input.scopes : (['ssh'] as CredentialScope[]);
    const secrets: Record<string, string> = {};
    if (input.password) secrets.password = input.password;
    if (input.privateKey) secrets.private_key = input.privateKey;
    if (input.passphrase) secrets.passphrase = input.passphrase;
    await getAstmora().credentials.upsert({
      id: credId,
      name: cleanName,
      kind: 'ssh_key',
      system: 'ssh-vault',
      description: input.note || `复用凭据 (${cleanName})`,
      tags: ['vault-reusable', ...scopes],
      public_fields: {
        auth_kind: input.authKind || (input.privateKey ? 'private_key' : 'password'),
        username: input.username || '',
        ...(input.domain ? { domain: input.domain } : {}),
        scopes: scopes.join(','),
      },
      ...(Object.keys(secrets).length ? { secrets } : {}),
      merge_secrets: true,
    });
    notifyConfigChanged();
    return {
      id: credId,
      name: cleanName,
      authKind: input.authKind || 'password',
      username: input.username || '',
      domain: input.domain || '',
      scopes,
      mfaPrimaryAuth: 'password',
      hasPassword: Boolean(input.password),
      hasPrivateKey: Boolean(input.privateKey),
      hasPassphrase: Boolean(input.passphrase),
      hasTotpSecret: false,
      note: input.note || '',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
  },

  deleteCredential: async (_accessKey: string, credId: string): Promise<{ ok: boolean; id: string }> => {
    await getAstmora().credentials.delete(credId);
    notifyConfigChanged();
    return { ok: true, id: credId };
  },

  revealAssetConfigSecrets: async (_accessKey: string, assetId: string): Promise<RevealedAssetConfigSecrets> => ({ assetId }),
  revealCredential: async (_accessKey: string, credId: string): Promise<RevealedOpsCredential> => ({ id: credId, name: credId, username: '', domain: '' }),
  previewTotp: async (_accessKey: string, _input: Record<string, unknown>): Promise<TotpPreviewResult> => ({ code: '------', remainingSeconds: 30, period: 30, digits: 6 }),

  // ── Snippets ──
  listSnippets: async (_accessKey: string): Promise<OpsSnippet[]> => {
    try {
      const res = await getAstmora().storage?.get('ops_snippets_v1');
      const val = res && typeof res === 'object' && 'value' in res ? (res as { value?: unknown }).value : res;
      return Array.isArray(val) ? (val as OpsSnippet[]) : [];
    } catch { return []; }
  },
  createSnippet: async (_accessKey: string, input: { name: string; category?: string; command: string; description?: string }): Promise<OpsSnippet> => {
    const list = await opsApi.listSnippets('');
    const item: OpsSnippet = { id: `snip_${Date.now().toString(36)}`, name: input.name, category: input.category || '常用', command: input.command, description: input.description || '', createdAt: Math.floor(Date.now() / 1000), updatedAt: Math.floor(Date.now() / 1000) };
    await getAstmora().storage?.set('ops_snippets_v1', [item, ...list]);
    return item;
  },
  updateSnippet: async (_accessKey: string, snippetId: string, input: { name?: string; category?: string; command?: string; description?: string }): Promise<OpsSnippet> => {
    const list = await opsApi.listSnippets('');
    let updated: OpsSnippet | null = null;
    const next = list.map((s) => { if (s.id !== snippetId) return s; updated = { ...s, ...input, updatedAt: Math.floor(Date.now() / 1000) }; return updated; });
    await getAstmora().storage?.set('ops_snippets_v1', next);
    if (!updated) throw new OpsApiError(404, 'NOT_FOUND', '命令片段不存在');
    return updated;
  },
  deleteSnippet: async (_accessKey: string, snippetId: string): Promise<{ ok: boolean; id: string }> => {
    const list = await opsApi.listSnippets('');
    await getAstmora().storage?.set('ops_snippets_v1', list.filter((s) => s.id !== snippetId));
    return { ok: true, id: snippetId };
  },

  // ── SQL ──
  dbDatabases: (_accessKey: string, assetId: string, driver?: string) => rpc<string[]>('db_databases', { credential_id: assetId, driver }),
  dbSchema: (_accessKey: string, assetId: string, database?: string, driver?: string) => rpc<MysqlSchemaOverview>('db_schema', { credential_id: assetId, database, driver }),
  dbDdl: (_accessKey: string, assetId: string, table: string, database?: string, driver?: string) => rpc<MysqlTableDdl>('db_ddl', { credential_id: assetId, table, database, driver }),
  dbQuery: (_accessKey: string, assetId: string, input: { database?: string; sql: string; maxRows?: number; driver?: string }) => rpc<MysqlQueryResult>('db_query', { credential_id: assetId, ...input }),
  dbCommitRows: (_accessKey: string, assetId: string, input: { database: string; table: string; edits: MysqlRowEdit[]; driver?: string }) => rpc<{ rowsAffected: number; driver: string }>('db_commit_rows', { credential_id: assetId, ...input }),
  dbRefresh: (_accessKey: string, assetId: string) => rpc<{ ok: boolean; assetId: string }>('db_refresh', { credential_id: assetId }),
  mysqlDatabases: (_accessKey: string, assetId: string) => rpc<string[]>('db_databases', { credential_id: assetId, driver: 'mysql' }),
  mysqlSchema: (_accessKey: string, assetId: string, database: string) => rpc<MysqlSchemaOverview>('db_schema', { credential_id: assetId, database, driver: 'mysql' }),
  mysqlDdl: (_accessKey: string, assetId: string, database: string, table: string) => rpc<MysqlTableDdl>('db_ddl', { credential_id: assetId, database, table, driver: 'mysql' }),
  mysqlQuery: (_accessKey: string, assetId: string, input: { database?: string; sql: string; maxRows?: number }) => rpc<MysqlQueryResult>('db_query', { credential_id: assetId, ...input }),
  mysqlCommitRows: (_accessKey: string, assetId: string, input: { database: string; table: string; edits: MysqlRowEdit[] }) => rpc<{ rowsAffected: number }>('db_commit_rows', { credential_id: assetId, ...input }),
  mysqlSchemaDiff: (_accessKey: string, input: { sourceAssetId: string; sourceDatabase: string; targetAssetId: string; targetDatabase: string }) => rpc<MysqlSchemaDiffResult>('db_schema_diff', input),

  // ── Redis ──
  redisInfo: (_accessKey: string, assetId: string, db?: number) => rpc<RedisServerInfo>('redis_info', { credential_id: assetId, db }),
  redisScan: (_accessKey: string, assetId: string, opts?: Record<string, unknown>) => rpc<RedisScanPage>('redis_scan', { credential_id: assetId, ...(opts ?? {}) }),
  redisGetKey: (_accessKey: string, assetId: string, key: string, db?: number, opts?: Record<string, unknown>) => rpc<RedisKeyDetail>('redis_get_key', { credential_id: assetId, key, db, ...(opts ?? {}) }),
  redisSetKey: (_accessKey: string, assetId: string, input: RedisSetKeyInput) => rpc<RedisKeyDetail>('redis_set_key', { credential_id: assetId, ...input }),
  redisUpdateTtl: (_accessKey: string, assetId: string, input: { db?: number; key: string; ttl: number }) => rpc<{ ok: boolean; ttl: number }>('redis_update_ttl', { credential_id: assetId, ...input }),
  redisRenameKey: (_accessKey: string, assetId: string, input: { db?: number; key: string; newKey: string; overwrite?: boolean }) => rpc<{ ok: boolean; newKey: string }>('redis_rename_key', { credential_id: assetId, ...input }),
  redisDeleteKey: (_accessKey: string, assetId: string, key: string, db?: number, asyncUnlink = true) => rpc<{ ok: boolean; removed: number }>('redis_delete_key', { credential_id: assetId, key, db, async: asyncUnlink }),
  redisBatchDelete: (_accessKey: string, assetId: string, input: { db?: number; keys?: string[]; pattern?: string; async?: boolean }) => rpc<RedisBatchDeleteResult>('redis_batch_delete', { credential_id: assetId, ...input }),
  redisBatchTtl: (_accessKey: string, assetId: string, input: { db?: number; keys: string[]; ttl: number }) => rpc<{ ok: boolean; updated: number; ttl: number }>('redis_batch_ttl', { credential_id: assetId, ...input }),
  redisExportKeys: (_accessKey: string, assetId: string, input: { db?: number; keys: string[] }) => rpc<RedisExportEntry[]>('redis_export_keys', { credential_id: assetId, ...input }),
  redisImportKeys: (_accessKey: string, assetId: string, input: Record<string, unknown>) => rpc<RedisImportResult>('redis_import_keys', { credential_id: assetId, ...input }),
  redisSlowLog: (_accessKey: string, assetId: string, opts?: { db?: number; count?: number }) => rpc<RedisSlowLogEntry[]>('redis_slowlog', { credential_id: assetId, ...(opts ?? {}) }),
  redisClients: (_accessKey: string, assetId: string, db?: number) => rpc<RedisClientEntry[]>('redis_clients', { credential_id: assetId, db }),
  redisPublish: (_accessKey: string, assetId: string, input: { db?: number; channel: string; message: string }) => rpc<{ ok: boolean; receivers: number }>('redis_publish', { credential_id: assetId, ...input }),
  redisExec: (_accessKey: string, assetId: string, command: string, db?: number) => rpc<RedisCliResult>('redis_exec', { credential_id: assetId, command, db }),
  redisPubSubOpen: (_accessKey: string, assetId: string, input: { db?: number; channels?: string[]; patterns?: string[] }) => rpc<{ sessionId: string }>('redis_pubsub_open', { credential_id: assetId, ...input }),
  redisPubSubCmd: (_accessKey: string, sessionId: string, input: { action: 'subscribe' | 'unsubscribe' | 'psubscribe' | 'punsubscribe'; channels: string[] }) => rpc<{ ok: boolean }>('redis_pubsub_cmd', { sessionId, ...input }),
  redisPubSubPoll: (_accessKey: string, sessionId: string, waitMs = 2500) => rpc<{ open: boolean; messages: Array<{ channel: string; pattern?: string | null; payload: string; timestamp: number }>; error?: string }>('redis_pubsub_poll', { sessionId, waitMs }),
  redisPubSubClose: (_accessKey: string, sessionId: string) => rpc<{ ok: boolean }>('redis_pubsub_close', { sessionId }),

  // ── Elasticsearch ──
  esOverview: (_accessKey: string, assetId: string) => rpc<EsClusterOverview>('es_overview', { credential_id: assetId }),
  esNodes: (_accessKey: string, assetId: string) => rpc<EsNodeSummary[]>('es_nodes', { credential_id: assetId }),
  esListIndices: (_accessKey: string, assetId: string) => rpc<EsIndexSummary[]>('es_list_indices', { credential_id: assetId }),
  esGetIndexDetail: (_accessKey: string, assetId: string, index: string) => rpc<EsIndexDetail>('es_get_index_detail', { credential_id: assetId, index }),
  esCreateIndex: (_accessKey: string, assetId: string, input: Record<string, unknown>) => rpc<Record<string, unknown>>('es_create_index', { credential_id: assetId, ...input }),
  esDeleteIndex: (_accessKey: string, assetId: string, index: string) => rpc<Record<string, unknown>>('es_delete_index', { credential_id: assetId, index }),
  esIndexAction: (_accessKey: string, assetId: string, index: string, action: string) => rpc<Record<string, unknown>>('es_index_action', { credential_id: assetId, index, action }),
  esUpdateSettings: (_accessKey: string, assetId: string, index: string, body: Record<string, unknown>) => rpc<Record<string, unknown>>('es_update_settings', { credential_id: assetId, index, body }),
  esUpdateMapping: (_accessKey: string, assetId: string, index: string, body: Record<string, unknown>) => rpc<Record<string, unknown>>('es_update_mapping', { credential_id: assetId, index, body }),
  esManageAliases: (_accessKey: string, assetId: string, body: { actions: Record<string, unknown>[] }) => rpc<Record<string, unknown>>('es_manage_aliases', { credential_id: assetId, ...body }),
  esListShards: (_accessKey: string, assetId: string, index?: string) => rpc<EsShardSummary[]>('es_list_shards', { credential_id: assetId, index }),
  esSearch: (_accessKey: string, assetId: string, input: Record<string, unknown>) => rpc<EsSearchResult>('es_search', { credential_id: assetId, ...input }),
  esGetDoc: (_accessKey: string, assetId: string, index: string, id: string) => rpc<Record<string, unknown>>('es_get_doc', { credential_id: assetId, index, id }),
  esIndexDoc: (_accessKey: string, assetId: string, input: Record<string, unknown>) => rpc<Record<string, unknown>>('es_index_doc', { credential_id: assetId, ...input }),
  esUpdateDoc: (_accessKey: string, assetId: string, input: Record<string, unknown>) => rpc<Record<string, unknown>>('es_update_doc', { credential_id: assetId, ...input }),
  esDeleteDoc: (_accessKey: string, assetId: string, index: string, id: string, refresh?: string) => rpc<Record<string, unknown>>('es_delete_doc', { credential_id: assetId, index, id, refresh }),
  esAnalyze: (_accessKey: string, assetId: string, input: Record<string, unknown>) => rpc<EsAnalyzeToken[]>('es_analyze', { credential_id: assetId, ...input }),
  esCat: (_accessKey: string, assetId: string, endpoint: string, query?: string) => rpc<unknown>('es_cat', { credential_id: assetId, endpoint, query }),
  esRawRequest: (_accessKey: string, assetId: string, input: Record<string, unknown>) => rpc<EsRawResponse>('es_raw_request', { credential_id: assetId, ...input }),

  // ── SSH / SFTP / Tunnels / Batch ──
  sshKeygen: (_accessKey: string, input: { algorithm?: 'ed25519' | 'rsa4096'; comment?: string; passphrase?: string }) => rpc<GeneratedSshKeypair>('ssh_keygen', input as Record<string, unknown>),
  sshDeployKey: (_accessKey: string, assetId: string, input: Record<string, unknown>) => rpc<DeployKeyResult>('ssh_deploy_key', { credential_id: assetId, ...input }),
  sshExec: (_accessKey: string, assetId: string, command: string, timeoutSecs = 30) => rpc<SshExecResult>('ssh_exec', { credential_id: assetId, command, timeoutSecs }),
  sshBatchExec: (_accessKey: string, input: { assetIds: string[]; command: string; timeoutSecs?: number }) => rpc<BatchExecHostResult[]>('ssh_batch_exec', input as Record<string, unknown>),
  unifiedBatch: async (_accessKey: string, input: { items: UnifiedBatchItemInput[]; ai?: boolean; source?: string }): Promise<UnifiedBatchResponse> => {
    const results: UnifiedExecResponse[] = await Promise.all(
      input.items.map(async (item) => {
        const started = Date.now();
        try {
          if (item.type === 'mysql' || item.type === 'postgres' || item.type === 'sqlite') {
            const qr = await rpc<MysqlQueryResult>('db_query', { credential_id: item.asset, database: item.database, sql: item.command });
            return { ok: true, status: 'executed', assetId: item.asset, assetName: item.asset, driver: item.type, durationMs: qr.elapsedMs, queryResult: qr };
          }
          if (item.type === 'redis') {
            const rr = await rpc<RedisCliResult>('redis_exec', { credential_id: item.asset, command: item.command });
            return { ok: true, status: 'executed', assetId: item.asset, assetName: item.asset, driver: 'redis', durationMs: Date.now() - started, stdout: rr.text, data: rr.json };
          }
          const sr = await rpc<SshExecResult>('ssh_exec', { credential_id: item.asset, command: item.command, timeoutSecs: item.timeoutSecs });
          return { ok: sr.exitCode === 0, status: sr.exitCode === 0 ? 'executed' : 'error', assetId: item.asset, assetName: item.asset, driver: 'ssh', durationMs: sr.elapsedMs, exitCode: sr.exitCode, stdout: sr.stdout, stderr: sr.stderr };
        } catch (err) {
          return { ok: false, status: 'error', assetId: item.asset, assetName: item.asset, driver: item.type || 'ssh', durationMs: Date.now() - started, error: formatOpsError(err) };
        }
      }),
    );
    const succeeded = results.filter((r) => r.ok).length;
    return { ok: succeeded === results.length, total: results.length, succeeded, blocked: 0, failed: results.length - succeeded, results };
  },
  sshTelemetry: (_accessKey: string, assetId: string) => rpc<SshHostTelemetry>('ssh_telemetry', { credential_id: assetId }),
  sshMetrics: (_accessKey: string, assetId: string) => rpc<SshLiveMetrics>('ssh_metrics', { credential_id: assetId }),
  sshProcesses: (_accessKey: string, assetId: string) => rpc<SshProcessDetail[]>('ssh_processes', { credential_id: assetId }),
  sshKillProcess: (_accessKey: string, assetId: string, pid: number, signal = 'TERM') => rpc<{ ok: boolean; message: string }>('ssh_kill_process', { credential_id: assetId, pid, signal }),
  sshServices: (_accessKey: string, assetId: string) => rpc<SshSystemdListResult>('ssh_services', { credential_id: assetId }),
  sshServiceAction: (_accessKey: string, assetId: string, unit: string, action: string) => rpc<{ ok: boolean; message: string }>('ssh_service_action', { credential_id: assetId, unit, action }),
  sshDockerContainers: (_accessKey: string, assetId: string) => rpc<SshDockerListResult>('ssh_docker_containers', { credential_id: assetId }),
  sshDockerAction: (_accessKey: string, assetId: string, containerId: string, action: string) => rpc<{ ok: boolean; message: string }>('ssh_docker_action', { credential_id: assetId, containerId, action }),
  sshListTunnels: (_accessKey: string, assetId: string) => rpc<SshTunnelSummary[]>('ssh_list_tunnels', { credential_id: assetId }),
  sshCreateTunnel: (_accessKey: string, assetId: string, input: Record<string, unknown>) => rpc<SshTunnelSummary>('ssh_create_tunnel', { credential_id: assetId, ...input }),
  sshStopTunnel: (_accessKey: string, assetId: string, tunnelId: string) => rpc<void>('ssh_stop_tunnel', { credential_id: assetId, tunnelId }),
  sftpList: (_accessKey: string, assetId: string, path?: string) => rpc<SftpDirListing>('sftp_list', { credential_id: assetId, path }),
  sftpRead: (_accessKey: string, assetId: string, path: string) => rpc<SftpFileContent>('sftp_read', { credential_id: assetId, path }),
  sftpWrite: (_accessKey: string, assetId: string, path: string, content: string) => rpc<{ path: string; bytesWritten: number }>('sftp_write', { credential_id: assetId, path, content }),
  sftpUpload: async (_accessKey: string, assetId: string, path: string, file: File, onProgressOrOpts?: ((pct: number) => void) | SftpUploadOptions): Promise<{ path: string; bytesWritten: number }> => {
    const opts: SftpUploadOptions = typeof onProgressOrOpts === 'function' ? { onProgress: onProgressOrOpts } : (onProgressOrOpts ?? {});
    const buf = new Uint8Array(await file.arrayBuffer());
    opts.onProgress?.(40);
    const res = await rpc<{ path: string; bytesWritten: number }>('sftp_upload', { credential_id: assetId, path, base64: bytesToBase64(buf) });
    opts.onBytes?.(file.size, file.size);
    opts.onProgress?.(100);
    return res;
  },
  sftpDownloadFile: async (_accessKey: string, assetId: string, remotePath: string) => {
    const res = await rpc<{ base64: string; filename: string }>('sftp_download', { credential_id: assetId, path: remotePath });
    const blob = new Blob([base64ToArrayBuffer(res.base64)]);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = res.filename || remotePath.split('/').pop() || 'download';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return a.download;
  },
  sftpDownloadArchive: async (_accessKey: string, assetId: string, paths: string[]) => {
    const res = await rpc<{ base64: string; filename: string }>('sftp_download_archive', { credential_id: assetId, paths });
    const blob = new Blob([base64ToArrayBuffer(res.base64)], { type: 'application/gzip' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = res.filename || 'archive.tar.gz';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return a.download;
  },
  sftpMkdir: (_accessKey: string, assetId: string, path: string) => rpc<void>('sftp_mkdir', { credential_id: assetId, path }),
  sftpRename: (_accessKey: string, assetId: string, oldPath: string, newPath: string) => rpc<void>('sftp_rename', { credential_id: assetId, oldPath, newPath }),
  sftpChmod: (_accessKey: string, assetId: string, path: string, mode: string) => rpc<void>('sftp_chmod', { credential_id: assetId, path, mode }),
  sftpDelete: (_accessKey: string, assetId: string, path: string, isDir: boolean) => rpc<void>('sftp_delete', { credential_id: assetId, path, isDir }),
  sftpExtract: (_accessKey: string, assetId: string, path: string, destDir?: string) => rpc<{ ok: boolean; message: string }>('sftp_extract', { credential_id: assetId, path, destDir }),
};
