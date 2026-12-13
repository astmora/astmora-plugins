import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { createRequire } from 'node:module';
import mysql from 'mysql2/promise';
import pg from 'pg';
import Redis from 'ioredis';
import { Client as SshClient } from 'ssh2';
import { createSshSubsystem } from './ssh-handlers.mjs';

const { Client: PgClient } = pg;

const argPortIdx = process.argv.indexOf('--port');
const cliPort = argPortIdx >= 0 ? Number(process.argv[argPortIdx + 1]) : 0;
const PORT = cliPort || Number(process.env.ASTMORA_PLUGIN_PORT || process.env.PORT || 0);
const API_BASE = (process.env.ASTMORA_PLUGIN_API_BASE || 'http://127.0.0.1:8000/api/plugins/ops-studio').replace(/\/+$/, '');
const HOST_TOKEN = (process.env.ASTMORA_PLUGIN_HOST_TOKEN || '').trim();

const WRITE_SQL_RE =
  /^\s*(?:\/\*[\s\S]*?\*\/\s*|--[^\n]*\n\s*)*(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE|RENAME|LOCK|CALL|LOAD|MERGE|VACUUM|ATTACH|DETACH)\b/i;

const WRITE_REDIS_CMDS = new Set([
  'SET', 'SETEX', 'PSETEX', 'SETNX', 'MSET', 'MSETNX', 'GETSET', 'GETDEL', 'DEL', 'UNLINK',
  'EXPIRE', 'PEXPIRE', 'EXPIREAT', 'PEXPIREAT', 'PERSIST', 'RENAME', 'RENAMENX', 'COPY', 'MOVE',
  'INCR', 'INCRBY', 'INCRBYFLOAT', 'DECR', 'DECRBY', 'APPEND', 'SETRANGE', 'SETBIT', 'BITOP',
  'HSET', 'HSETNX', 'HMSET', 'HDEL', 'HINCRBY', 'HINCRBYFLOAT',
  'LPUSH', 'RPUSH', 'LPUSHX', 'RPUSHX', 'LPOP', 'RPOP', 'LSET', 'LREM', 'LTRIM', 'LINSERT', 'LMOVE', 'BLPOP', 'BRPOP',
  'SADD', 'SREM', 'SPOP', 'SMOVE', 'SUNIONSTORE', 'SINTERSTORE', 'SDIFFSTORE',
  'ZADD', 'ZREM', 'ZINCRBY', 'ZPOPMIN', 'ZPOPMAX', 'ZREMRANGEBYRANK', 'ZREMRANGEBYSCORE', 'ZREMRANGEBYLEX',
  'XADD', 'XDEL', 'XTRIM', 'XGROUP', 'XACK', 'XCLAIM',
  'PUBLISH', 'FLUSHDB', 'FLUSHALL', 'SWAPDB', 'RESTORE', 'MIGRATE', 'EVAL', 'EVALSHA', 'FCALL', 'CONFIG', 'SCRIPT', 'SHUTDOWN', 'SLAVEOF', 'REPLICAOF', 'SAVE', 'BGSAVE', 'BGREWRITEAOF',
]);

// ─────────────────────────── Helpers ───────────────────────────

function toBool(v, fallback = false) {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (s === 'true' || s === '1' || s === 'yes') return true;
    if (s === 'false' || s === '0' || s === 'no') return false;
  }
  return fallback;
}

function toPort(v, fallback) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n <= 65535 ? n : fallback;
}

function defaultPortFor(driver) {
  if (driver === 'postgres') return 5432;
  if (driver === 'redis') return 6379;
  if (driver === 'elasticsearch') return 9200;
  return 3306;
}

function detectDriver(cred, fallback = 'mysql') {
  const pf = cred?.public_fields || {};
  const raw = String(pf.driver || cred?.system || fallback).toLowerCase();
  if (raw === 'redis' || raw.includes('redis')) return 'redis';
  if (raw === 'postgres' || raw === 'postgresql' || raw === 'pg') return 'postgres';
  if (raw === 'sqlite' || raw === 'sqlite3') return 'sqlite';
  if (raw === 'elasticsearch' || raw === 'es' || raw === 'opensearch') return 'elasticsearch';
  return 'mysql';
}

function serializeCell(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'bigint') return v.toString();
  if (Buffer.isBuffer(v)) {
    const utf8 = v.toString('utf8');
    if (v.length <= 256 && /^[\x09\x0a\x0d\x20-\x7e\u00a0-\uffff]*$/.test(utf8)) return utf8;
    return `0x${v.toString('hex')}`;
  }
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') {
    try {
      return JSON.stringify(v);
    } catch {
      return String(v);
    }
  }
  return v;
}

function quoteIdent(driver, name) {
  const s = String(name || '');
  if (driver === 'mysql') return '`' + s.replace(/`/g, '``') + '`';
  return '"' + s.replace(/"/g, '""') + '"';
}

// ─────────────────────────── Astmora Vault Client ───────────────────────────

async function resolveVaultCredential(credId) {
  const id = String(credId || '').trim();
  if (!id) throw new Error('缺少 credential_id');
  const headers = { Accept: 'application/json', 'Content-Type': 'application/json' };
  if (HOST_TOKEN) headers['X-Astmora-Plugin-Host-Token'] = HOST_TOKEN;
  const resp = await fetch(`${API_BASE}/runtime/credentials/${encodeURIComponent(id)}/resolve`, {
    method: 'POST',
    headers,
    body: '{}',
  });
  const body = await resp.json().catch(() => ({}));
  if (!resp.ok || body?.ok === false) {
    throw new Error(body?.error || `解析 Astmora 凭证 '${id}' 失败 (HTTP ${resp.status})`);
  }
  return body.credential || body;
}

async function listVaultCredentials(kind) {
  const qs = kind ? `?kind=${encodeURIComponent(kind)}` : '';
  const resp = await fetch(`${API_BASE}/credentials${qs}`, { headers: { Accept: 'application/json' } });
  const body = await resp.json().catch(() => ({}));
  if (!resp.ok || body?.ok === false) {
    throw new Error(body?.error || `列出 Astmora 凭证失败 (HTTP ${resp.status})`);
  }
  return Array.isArray(body.credentials) ? body.credentials : [];
}

async function upsertVaultCredential(payload) {
  const resp = await fetch(`${API_BASE}/credentials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = await resp.json().catch(() => ({}));
  if (!resp.ok || body?.ok === false) {
    throw new Error(body?.error || `写入 Astmora 凭证失败 (HTTP ${resp.status})`);
  }
  return body.credential || body;
}

async function resolveConnectionConfig(credId, override = null) {
  let cred = null;
  if (credId) {
    cred = await resolveVaultCredential(credId);
  }
  const pf = { ...(cred?.public_fields || {}) };
  const sec = { ...(cred?.secrets || {}) };
  const driver = override?.driver || detectDriver(cred, 'mysql');

  // If linked reusable credential is referenced, merge username/password
  const linkedCredId = override?.credentialId || pf.credential_id || '';
  if (linkedCredId && linkedCredId !== credId) {
    try {
      const linked = await resolveVaultCredential(linkedCredId);
      const lpf = linked?.public_fields || {};
      const lsec = linked?.secrets || {};
      if (!pf.username && lpf.username) pf.username = lpf.username;
      if (!sec.password && lsec.password) sec.password = lsec.password;
    } catch {
      // ignore missing linked cred
    }
  }

  let host = String(override?.host ?? pf.host ?? '').trim();
  let port = toPort(override?.port ?? pf.port, 0);
  let username = String(override?.username ?? pf.username ?? pf.user ?? sec.username ?? '').trim();
  let password = String(
    override?.password !== undefined ? override.password : sec.password ?? sec.token ?? sec.auth_token ?? '',
  );
  let database = String(override?.database ?? pf.database ?? pf.db ?? '').trim();
  let dbIndex = Number.isInteger(Number(override?.db_index ?? pf.db_index))
    ? Number(override?.db_index ?? pf.db_index)
    : 0;
  let filePath = String(override?.file_path ?? pf.file_path ?? pf.path ?? '').trim();
  let endpoint = String(override?.endpoint ?? pf.endpoint ?? cred?.base_url ?? '').trim();
  let tlsEnabled = override?.tls !== undefined ? Boolean(override.tls) : toBool(pf.tls, false);
  let tlsSkipVerify =
    override?.tls_skip_verify !== undefined
      ? Boolean(override.tls_skip_verify)
      : toBool(pf.tls_skip_verify, false);
  let readOnly = override?.read_only !== undefined ? Boolean(override.read_only) : toBool(pf.read_only, false);
  const proxyUrl = String(override?.proxy_url ?? pf.proxy_url ?? '').trim();
  const sshJumpId = String(override?.ssh_jump_id ?? pf.ssh_jump_id ?? '').trim();
  const meshNodeId = String(override?.mesh_node_id ?? pf.mesh_node_id ?? '').trim();
  const keySeparator = String(pf.key_separator || ':');
  const markColor = pf.mark_color || null;
  const authType = String(pf.auth_type || (username || password ? 'basic' : 'none'));
  const apiKey = String(sec.api_key || '');
  const bearerToken = String(sec.bearer_token || '');
  const defaultIndex = String(pf.default_index || '');
  const timeoutSecs = Number(pf.timeout_secs) || 30;

  const dsn = String(sec.dsn || '').trim();
  if (dsn && driver !== 'sqlite' && driver !== 'elasticsearch') {
    try {
      const u = new URL(dsn);
      if (!host && u.hostname) host = u.hostname;
      if (!port && u.port) port = toPort(u.port, 0);
      if (!username && u.username) username = decodeURIComponent(u.username);
      if (!password && u.password) password = decodeURIComponent(u.password);
      const p = u.pathname.replace(/^\/+/, '');
      if (driver === 'redis') {
        if (!pf.db_index && p && /^\d+$/.test(p)) dbIndex = Number(p);
        if (u.protocol === 'rediss:') tlsEnabled = true;
      } else if (!database && p) {
        database = decodeURIComponent(p);
      }
    } catch {
      // ignore invalid DSN
    }
  }
  if (!host && driver !== 'sqlite' && driver !== 'elasticsearch') host = '127.0.0.1';
  if (!port && driver !== 'sqlite') port = defaultPortFor(driver);

  return {
    id: credId || '',
    name: cred?.name || credId || 'preview',
    driver,
    host,
    port,
    username,
    password,
    database,
    dbIndex,
    filePath,
    endpoint,
    tls: tlsEnabled,
    tlsSkipVerify,
    readOnly,
    proxyUrl,
    sshJumpId,
    meshNodeId,
    keySeparator,
    markColor,
    authType,
    apiKey,
    bearerToken,
    defaultIndex,
    timeoutSecs,
    linkedCredId,
    rawCred: cred,
  };
}

// ─────────────────────────── Tunnel / Proxy Transport ───────────────────────────

function dialSocks5(proxyUrl, dstHost, dstPort, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(proxyUrl.includes('://') ? proxyUrl : `socks5://${proxyUrl}`);
    } catch {
      return reject(new Error(`无效的 SOCKS5 代理地址: ${proxyUrl}`));
    }
    const pHost = parsed.hostname || '127.0.0.1';
    const pPort = Number(parsed.port) || 1080;
    const pUser = parsed.username ? decodeURIComponent(parsed.username) : '';
    const pPass = parsed.password ? decodeURIComponent(parsed.password) : '';

    const sock = net.connect({ host: pHost, port: pPort });
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        sock.destroy();
        reject(new Error(`SOCKS5 代理连接超时 (${pHost}:${pPort})`));
      }
    }, timeoutMs);

    const fail = (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        sock.destroy();
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    };

    sock.once('error', fail);
    let stage = 0;
    let buf = Buffer.alloc(0);

    const sendConnect = () => {
      const hostBuf = Buffer.from(dstHost, 'utf8');
      const portBuf = Buffer.alloc(2);
      portBuf.writeUInt16BE(dstPort, 0);
      if (net.isIPv4(dstHost)) {
        const ip = Buffer.from(dstHost.split('.').map(Number));
        sock.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x01]), ip, portBuf]));
      } else {
        sock.write(
          Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]), hostBuf, portBuf]),
        );
      }
      stage = 2;
    };

    sock.once('connect', () => {
      const methods = pUser ? [0x00, 0x02] : [0x00];
      sock.write(Buffer.from([0x05, methods.length, ...methods]));
      stage = 0;
    });

    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (stage === 0) {
        if (buf.length < 2) return;
        const ver = buf[0];
        const method = buf[1];
        buf = buf.subarray(2);
        if (ver !== 0x05 || method === 0xff) return fail(new Error('SOCKS5 握手被代理拒绝'));
        if (method === 0x02) {
          const ub = Buffer.from(pUser, 'utf8');
          const pb = Buffer.from(pPass, 'utf8');
          sock.write(Buffer.concat([Buffer.from([0x01, ub.length]), ub, Buffer.from([pb.length]), pb]));
          stage = 1;
        } else {
          sendConnect();
        }
      } else if (stage === 1) {
        if (buf.length < 2) return;
        const status = buf[1];
        buf = buf.subarray(2);
        if (status !== 0x00) return fail(new Error('SOCKS5 代理鉴权失败'));
        sendConnect();
      } else if (stage === 2) {
        if (buf.length < 4) return;
        const rep = buf[1];
        const atyp = buf[3];
        if (rep !== 0x00) return fail(new Error(`SOCKS5 目标连接失败 (code=${rep})`));
        let need = 4;
        if (atyp === 0x01) need += 4 + 2;
        else if (atyp === 0x04) need += 16 + 2;
        else if (atyp === 0x03) {
          if (buf.length < 5) return;
          need += 1 + buf[4] + 2;
        } else return fail(new Error(`SOCKS5 未知地址类型 ${atyp}`));
        if (buf.length < need) return;
        const extra = buf.subarray(need);
        sock.removeListener('data', onData);
        sock.removeListener('error', fail);
        clearTimeout(timer);
        settled = true;
        if (extra.length > 0) sock.unshift(extra);
        resolve({ stream: sock, cleanup: () => sock.destroy(), viaTunnel: true });
      }
    };
    sock.on('data', onData);
  });
}

async function dialSshJump(sshCredId, dstHost, dstPort, timeoutMs = 15000) {
  const sshCred = await resolveVaultCredential(sshCredId);
  const spf = sshCred.public_fields || {};
  const ssec = sshCred.secrets || {};
  const sshHost = String(spf.host || '').trim();
  const sshPort = toPort(spf.port, 22);
  const sshUser = String(spf.username || spf.user || 'root').trim();
  if (!sshHost) throw new Error(`SSH 跳板机 '${sshCredId}' 未配置主机地址`);

  return new Promise((resolve, reject) => {
    const client = new SshClient();
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        client.end();
        reject(new Error(`SSH 跳板机连接超时 (${sshHost}:${sshPort})`));
      }
    }, timeoutMs);

    client.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`SSH 跳板机连接失败: ${err.message}`));
      }
    });

    client.on('ready', () => {
      client.forwardOut('127.0.0.1', 0, dstHost, dstPort, (err, stream) => {
        if (settled) {
          stream?.end();
          client.end();
          return;
        }
        settled = true;
        clearTimeout(timer);
        if (err) {
          client.end();
          return reject(new Error(`SSH 端口转发到 ${dstHost}:${dstPort} 失败: ${err.message}`));
        }
        stream.on('close', () => client.end());
        resolve({
          stream,
          cleanup: () => {
            try { stream.destroy(); } catch {}
            try { client.end(); } catch {}
          },
          viaTunnel: true,
        });
      });
    });

    const connectOpts = {
      host: sshHost,
      port: sshPort,
      username: sshUser,
      readyTimeout: timeoutMs,
    };
    if (ssec.private_key) {
      connectOpts.privateKey = ssec.private_key;
      if (ssec.passphrase) connectOpts.passphrase = ssec.passphrase;
    } else if (ssec.password) {
      connectOpts.password = ssec.password;
    }
    client.connect(connectOpts);
  });
}

async function dialMeshNode(meshNodeId, dstHost, dstPort, timeoutMs = 12000) {
  const headers = { Accept: 'application/json', 'Content-Type': 'application/json' };
  if (HOST_TOKEN) headers['X-Astmora-Plugin-Host-Token'] = HOST_TOKEN;
  const resp = await fetch(`${API_BASE}/runtime/mesh/forward`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ node_id: meshNodeId, host: dstHost, port: Number(dstPort) }),
  });
  const body = await resp.json().catch(() => ({}));
  if (!resp.ok || body?.ok === false) {
    throw new Error(body?.error || `经由 Mesh 节点 '${meshNodeId}' 建立隧道失败 (HTTP ${resp.status})`);
  }
  if (body.direct) {
    return null;
  }
  const localHost = String(body.local_host || '127.0.0.1');
  const localPort = Number(body.local_port);
  if (!localPort) throw new Error('Mesh 隧道未返回有效本地端口');
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: localHost, port: localPort });
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        sock.destroy();
        reject(new Error(`连接本地 Mesh 转发端口超时 (${localHost}:${localPort})`));
      }
    }, timeoutMs);
    sock.once('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
    sock.once('connect', () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ stream: sock, cleanup: () => sock.destroy(), viaTunnel: true });
      }
    });
  });
}

async function openTunnelIfNeeded(cfg, dstHost, dstPort) {
  if (cfg.meshNodeId) {
    return dialMeshNode(cfg.meshNodeId, dstHost, dstPort);
  }
  if (cfg.sshJumpId) {
    return dialSshJump(cfg.sshJumpId, dstHost, dstPort);
  }
  if (cfg.proxyUrl) {
    return dialSocks5(cfg.proxyUrl, dstHost, dstPort);
  }
  return null;
}

// ─────────────────────────── SQL Drivers ───────────────────────────

let sqliteSyncModule = null;
function getNodeSqlite() {
  if (!sqliteSyncModule) {
    const req = createRequire(import.meta.url);
    sqliteSyncModule = req('node:sqlite');
  }
  return sqliteSyncModule;
}

async function withMysql(cfg, databaseOverride, fn) {
  const tunnel = await openTunnelIfNeeded(cfg, cfg.host, cfg.port);
  const opts = {
    host: cfg.host,
    port: cfg.port,
    user: cfg.username || 'root',
    password: cfg.password || undefined,
    database: databaseOverride || cfg.database || undefined,
    connectTimeout: 10000,
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    multipleStatements: false,
  };
  if (cfg.tls) opts.ssl = { rejectUnauthorized: !cfg.tlsSkipVerify };
  if (tunnel) opts.stream = tunnel.stream;
  const conn = await mysql.createConnection(opts);
  try {
    return await fn(conn, Boolean(tunnel));
  } finally {
    await conn.end().catch(() => {});
    tunnel?.cleanup();
  }
}

async function withPostgres(cfg, databaseOverride, fn) {
  const tunnel = await openTunnelIfNeeded(cfg, cfg.host, cfg.port);
  const opts = {
    host: cfg.host,
    port: cfg.port,
    user: cfg.username || 'postgres',
    password: cfg.password || undefined,
    database: databaseOverride || cfg.database || 'postgres',
    connectionTimeoutMillis: 10000,
    query_timeout: 25000,
  };
  if (cfg.tls) opts.ssl = { rejectUnauthorized: !cfg.tlsSkipVerify };
  if (tunnel) opts.stream = tunnel.stream;
  const client = new PgClient(opts);
  await client.connect();
  try {
    return await fn(client, Boolean(tunnel));
  } finally {
    await client.end().catch(() => {});
    tunnel?.cleanup();
  }
}

function withSqlite(cfg, fn) {
  if (!cfg.filePath) throw new Error('SQLite 未配置文件路径');
  const { DatabaseSync } = getNodeSqlite();
  const db = new DatabaseSync(cfg.filePath, { readOnly: cfg.readOnly });
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

async function handleDbDatabases(cfg) {
  if (cfg.driver === 'sqlite') return ['main'];
  if (cfg.driver === 'mysql') {
    return withMysql(cfg, undefined, async (conn) => {
      const [rows] = await conn.query('SHOW DATABASES');
      return rows.map((r) => String(Object.values(r)[0]));
    });
  }
  if (cfg.driver === 'postgres') {
    return withPostgres(cfg, undefined, async (client) => {
      const res = await client.query(
        'SELECT datname FROM pg_database WHERE datistemplate = false ORDER BY datname',
      );
      return res.rows.map((r) => String(r.datname));
    });
  }
  throw new Error(`不支持的 SQL 驱动: ${cfg.driver}`);
}

async function handleDbSchema(cfg, databaseOverride) {
  if (cfg.driver === 'sqlite') {
    return withSqlite(cfg, (db) => {
      const tblRows = db
        .prepare("SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .all();
      const tables = tblRows.map((t) => {
        const cols = db.prepare(`PRAGMA table_info(${quoteIdent('sqlite', t.name)})`).all();
        let count = 0;
        try {
          const c = db.prepare(`SELECT COUNT(*) AS cnt FROM ${quoteIdent('sqlite', t.name)}`).get();
          count = Number(c?.cnt || 0);
        } catch {}
        return {
          name: String(t.name),
          engine: String(t.type || 'table'),
          rowEstimate: count,
          comment: '',
          columns: cols.map((c) => ({
            name: String(c.name),
            columnType: String(c.type || 'TEXT'),
            nullable: Number(c.notnull) === 0,
            isPrimaryKey: Number(c.pk) > 0,
            defaultValue: c.dflt_value === null ? null : String(c.dflt_value),
            extra: '',
            comment: '',
          })),
        };
      });
      return { database: 'main', tables };
    });
  }

  if (cfg.driver === 'mysql') {
    const dbName = databaseOverride || cfg.database;
    return withMysql(cfg, dbName || undefined, async (conn) => {
      let activeDb = dbName;
      if (!activeDb) {
        const [r] = await conn.query('SELECT DATABASE() AS db');
        activeDb = r?.[0]?.db || '';
      }
      if (!activeDb) {
        const [dbs] = await conn.query('SHOW DATABASES');
        const names = dbs.map((d) => String(Object.values(d)[0]));
        activeDb = names.find((n) => !['information_schema', 'mysql', 'performance_schema', 'sys'].includes(n)) || names[0] || '';
      }
      if (!activeDb) return { database: '', tables: [] };

      const [tRows] = await conn.query(
        `SELECT TABLE_NAME AS name, ENGINE AS engine, TABLE_ROWS AS rowEstimate, TABLE_COMMENT AS comment
         FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = ?
         ORDER BY TABLE_NAME`,
        [activeDb],
      );
      const [cRows] = await conn.query(
        `SELECT TABLE_NAME AS tableName, COLUMN_NAME AS name, COLUMN_TYPE AS columnType,
                IS_NULLABLE AS isNullable, COLUMN_KEY AS columnKey, COLUMN_DEFAULT AS defaultValue,
                EXTRA AS extra, COLUMN_COMMENT AS comment
         FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = ?
         ORDER BY TABLE_NAME, ORDINAL_POSITION`,
        [activeDb],
      );
      const colsByTable = new Map();
      for (const c of cRows) {
        const arr = colsByTable.get(c.tableName) || [];
        arr.push({
          name: String(c.name),
          columnType: String(c.columnType || ''),
          nullable: String(c.isNullable || '').toUpperCase() === 'YES',
          isPrimaryKey: String(c.columnKey || '').toUpperCase() === 'PRI',
          defaultValue: c.defaultValue === null || c.defaultValue === undefined ? null : String(c.defaultValue),
          extra: String(c.extra || ''),
          comment: String(c.comment || ''),
        });
        colsByTable.set(c.tableName, arr);
      }
      return {
        database: activeDb,
        tables: tRows.map((t) => ({
          name: String(t.name),
          engine: String(t.engine || 'InnoDB'),
          rowEstimate: Number(t.rowEstimate || 0),
          comment: String(t.comment || ''),
          columns: colsByTable.get(t.name) || [],
        })),
      };
    });
  }

  if (cfg.driver === 'postgres') {
    const dbName = databaseOverride || cfg.database || 'postgres';
    return withPostgres(cfg, dbName, async (client) => {
      const tRes = await client.query(
        `SELECT c.relname AS name, COALESCE(s.n_live_tup, 0) AS row_estimate,
                COALESCE(obj_description(c.oid, 'pg_class'), '') AS comment
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
         WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m')
         ORDER BY c.relname`,
      );
      const cRes = await client.query(
        `SELECT table_name, column_name, data_type, udt_name, is_nullable, column_default
         FROM information_schema.columns
         WHERE table_schema = 'public'
         ORDER BY table_name, ordinal_position`,
      );
      const pkRes = await client.query(
        `SELECT tc.table_name, kcu.column_name
         FROM information_schema.table_constraints tc
         JOIN information_schema.key_column_usage kcu
           ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
         WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = 'public'`,
      );
      const pkSet = new Set(pkRes.rows.map((r) => `${r.table_name}.${r.column_name}`));
      const colsByTable = new Map();
      for (const c of cRes.rows) {
        const arr = colsByTable.get(c.table_name) || [];
        arr.push({
          name: String(c.column_name),
          columnType: String(c.udt_name || c.data_type || ''),
          nullable: String(c.is_nullable).toUpperCase() === 'YES',
          isPrimaryKey: pkSet.has(`${c.table_name}.${c.column_name}`),
          defaultValue: c.column_default === null ? null : String(c.column_default),
          extra: '',
          comment: '',
        });
        colsByTable.set(c.table_name, arr);
      }
      return {
        database: dbName,
        tables: tRes.rows.map((t) => ({
          name: String(t.name),
          engine: 'PostgreSQL',
          rowEstimate: Number(t.row_estimate || 0),
          comment: String(t.comment || ''),
          columns: colsByTable.get(t.name) || [],
        })),
      };
    });
  }
  throw new Error(`不支持的 SQL 驱动: ${cfg.driver}`);
}

async function handleDbDdl(cfg, database, table) {
  if (!table) throw new Error('缺少 table 参数');
  if (cfg.driver === 'sqlite') {
    return withSqlite(cfg, (db) => {
      const row = db.prepare('SELECT sql FROM sqlite_master WHERE name = ?').get(table);
      const cols = db.prepare(`PRAGMA table_info(${quoteIdent('sqlite', table)})`).all();
      const idxList = db.prepare(`PRAGMA index_list(${quoteIdent('sqlite', table)})`).all();
      const indexes = [];
      for (const idx of idxList) {
        const info = db.prepare(`PRAGMA index_info(${quoteIdent('sqlite', idx.name)})`).all();
        for (const ii of info) {
          indexes.push({
            keyName: String(idx.name),
            nonUnique: Number(idx.unique) ? 0 : 1,
            columnName: String(ii.name || ''),
            indexType: 'BTREE',
          });
        }
      }
      return {
        database: 'main',
        table,
        createSql: String(row?.sql || ''),
        columns: cols.map((c) => ({
          name: String(c.name),
          columnType: String(c.type || 'TEXT'),
          nullable: Number(c.notnull) === 0,
          isPrimaryKey: Number(c.pk) > 0,
          defaultValue: c.dflt_value === null ? null : String(c.dflt_value),
          extra: '',
          comment: '',
        })),
        indexes,
      };
    });
  }

  if (cfg.driver === 'mysql') {
    const dbName = database || cfg.database;
    return withMysql(cfg, dbName || undefined, async (conn) => {
      const qual = dbName ? `${quoteIdent('mysql', dbName)}.${quoteIdent('mysql', table)}` : quoteIdent('mysql', table);
      const [createRows] = await conn.query(`SHOW CREATE TABLE ${qual}`);
      const createSql = String(createRows?.[0]?.['Create Table'] || createRows?.[0]?.['Create View'] || '');
      const [colRows] = await conn.query(`SHOW FULL COLUMNS FROM ${qual}`);
      const [idxRows] = await conn.query(`SHOW INDEX FROM ${qual}`).catch(() => [[]]);
      return {
        database: dbName || '',
        table,
        createSql,
        columns: colRows.map((c) => ({
          name: String(c.Field),
          columnType: String(c.Type || ''),
          nullable: String(c.Null || '').toUpperCase() === 'YES',
          isPrimaryKey: String(c.Key || '').toUpperCase() === 'PRI',
          defaultValue: c.Default === null || c.Default === undefined ? null : String(c.Default),
          extra: String(c.Extra || ''),
          comment: String(c.Comment || ''),
        })),
        indexes: idxRows.map((i) => ({
          keyName: String(i.Key_name || ''),
          nonUnique: Number(i.Non_unique || 0),
          columnName: String(i.Column_name || ''),
          indexType: String(i.Index_type || 'BTREE'),
        })),
      };
    });
  }

  if (cfg.driver === 'postgres') {
    const dbName = database || cfg.database || 'postgres';
    return withPostgres(cfg, dbName, async (client) => {
      const cRes = await client.query(
        `SELECT column_name, data_type, udt_name, is_nullable, column_default
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1
         ORDER BY ordinal_position`,
        [table],
      );
      const pkRes = await client.query(
        `SELECT kcu.column_name
         FROM information_schema.table_constraints tc
         JOIN information_schema.key_column_usage kcu ON tc.constraint_name = kcu.constraint_name
         WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = 'public' AND tc.table_name = $1`,
        [table],
      );
      const pkSet = new Set(pkRes.rows.map((r) => r.column_name));
      const idxRes = await client.query(
        `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = $1`,
        [table],
      );
      const columns = cRes.rows.map((c) => ({
        name: String(c.column_name),
        columnType: String(c.udt_name || c.data_type || ''),
        nullable: String(c.is_nullable).toUpperCase() === 'YES',
        isPrimaryKey: pkSet.has(c.column_name),
        defaultValue: c.column_default === null ? null : String(c.column_default),
        extra: '',
        comment: '',
      }));
      const colLines = columns.map(
        (c) =>
          `  ${quoteIdent('postgres', c.name)} ${c.columnType}${c.nullable ? '' : ' NOT NULL'}${c.defaultValue !== null ? ` DEFAULT ${c.defaultValue}` : ''}`,
      );
      if (pkSet.size > 0) {
        colLines.push(`  PRIMARY KEY (${Array.from(pkSet).map((k) => quoteIdent('postgres', k)).join(', ')})`);
      }
      const createSql = `CREATE TABLE ${quoteIdent('postgres', table)} (\n${colLines.join(',\n')}\n);`;
      return {
        database: dbName,
        table,
        createSql,
        columns,
        indexes: idxRes.rows.map((i) => ({
          keyName: String(i.indexname),
          nonUnique: String(i.indexdef || '').includes('UNIQUE') ? 0 : 1,
          columnName: String(i.indexdef || ''),
          indexType: 'BTREE',
        })),
      };
    });
  }
  throw new Error(`不支持的 SQL 驱动: ${cfg.driver}`);
}

async function handleDbQuery(cfg, sql, databaseOverride, maxRows = 500) {
  const cleanSql = String(sql || '').trim();
  if (!cleanSql) throw new Error('SQL 语句不能为空');
  if (cfg.readOnly && WRITE_SQL_RE.test(cleanSql)) {
    throw new Error('该连接已开启只读保护，已拦截写入/DDL 语句');
  }
  const limit = Math.max(1, Math.min(Number(maxRows) || 500, 5000));
  const started = Date.now();

  if (cfg.driver === 'sqlite') {
    return withSqlite(cfg, (db) => {
      const stmt = db.prepare(cleanSql);
      if (stmt.reader) {
        const all = stmt.all();
        const truncated = all.length > limit;
        const sliced = truncated ? all.slice(0, limit) : all;
        const colNames = sliced.length > 0 ? Object.keys(sliced[0]) : [];
        return {
          database: 'main',
          columns: colNames.map((n) => ({ name: n, typeName: '' })),
          rows: sliced.map((r) => colNames.map((n) => serializeCell(r[n]))),
          truncated,
          rowsAffected: 0,
          lastInsertId: 0,
          elapsedMs: Date.now() - started,
        };
      }
      const info = stmt.run();
      return {
        database: 'main',
        columns: [],
        rows: [],
        truncated: false,
        rowsAffected: Number(info.changes || 0),
        lastInsertId: Number(info.lastInsertRowid || 0),
        elapsedMs: Date.now() - started,
      };
    });
  }

  if (cfg.driver === 'mysql') {
    const dbName = databaseOverride || cfg.database || undefined;
    return withMysql(cfg, dbName, async (conn) => {
      const [rows, fields] = await conn.query({ sql: cleanSql, rowsAsArray: true });
      if (Array.isArray(rows)) {
        const truncated = rows.length > limit;
        const sliced = truncated ? rows.slice(0, limit) : rows;
        const columns = Array.isArray(fields)
          ? fields.map((f) => ({ name: String(f.name || ''), typeName: String(f.columnType ?? '') }))
          : [];
        return {
          database: dbName || null,
          columns,
          rows: sliced.map((r) => (Array.isArray(r) ? r.map(serializeCell) : [serializeCell(r)])),
          truncated,
          rowsAffected: 0,
          lastInsertId: 0,
          elapsedMs: Date.now() - started,
        };
      }
      return {
        database: dbName || null,
        columns: [],
        rows: [],
        truncated: false,
        rowsAffected: Number(rows?.affectedRows || 0),
        lastInsertId: Number(rows?.insertId || 0),
        elapsedMs: Date.now() - started,
      };
    });
  }

  if (cfg.driver === 'postgres') {
    const dbName = databaseOverride || cfg.database || 'postgres';
    return withPostgres(cfg, dbName, async (client) => {
      const res = await client.query({ text: cleanSql, rowMode: 'array' });
      const rawRows = Array.isArray(res.rows) ? res.rows : [];
      const truncated = rawRows.length > limit;
      const sliced = truncated ? rawRows.slice(0, limit) : rawRows;
      const columns = Array.isArray(res.fields)
        ? res.fields.map((f) => ({ name: String(f.name || ''), typeName: String(f.dataTypeID || '') }))
        : [];
      return {
        database: dbName,
        columns,
        rows: sliced.map((r) => r.map(serializeCell)),
        truncated,
        rowsAffected: Number(res.rowCount || 0),
        lastInsertId: 0,
        elapsedMs: Date.now() - started,
      };
    });
  }
  throw new Error(`不支持的 SQL 驱动: ${cfg.driver}`);
}

async function handleDbCommitRows(cfg, database, table, edits) {
  if (cfg.readOnly) throw new Error('该连接已开启只读保护，禁止提交行修改');
  if (!table || !Array.isArray(edits) || edits.length === 0) {
    return { rowsAffected: 0, driver: cfg.driver };
  }

  if (cfg.driver === 'mysql') {
    return withMysql(cfg, database || cfg.database || undefined, async (conn) => {
      await conn.beginTransaction();
      let affected = 0;
      try {
        const qual = database
          ? `${quoteIdent('mysql', database)}.${quoteIdent('mysql', table)}`
          : quoteIdent('mysql', table);
        for (const edit of edits) {
          const chEntries = Object.entries(edit.changes || {});
          const pkEntries = Object.entries(edit.primaryKeys || {});
          if (chEntries.length === 0 || pkEntries.length === 0) continue;
          const setClause = chEntries.map(([k]) => `${quoteIdent('mysql', k)} = ?`).join(', ');
          const whereClause = pkEntries
            .map(([k, v]) => (v === null ? `${quoteIdent('mysql', k)} IS NULL` : `${quoteIdent('mysql', k)} = ?`))
            .join(' AND ');
          const values = [
            ...chEntries.map(([, v]) => v),
            ...pkEntries.filter(([, v]) => v !== null).map(([, v]) => v),
          ];
          const [res] = await conn.query(`UPDATE ${qual} SET ${setClause} WHERE ${whereClause} LIMIT 1`, values);
          affected += Number(res?.affectedRows || 0);
        }
        await conn.commit();
        return { rowsAffected: affected, driver: 'mysql' };
      } catch (err) {
        await conn.rollback().catch(() => {});
        throw err;
      }
    });
  }

  if (cfg.driver === 'postgres') {
    return withPostgres(cfg, database || cfg.database || 'postgres', async (client) => {
      await client.query('BEGIN');
      let affected = 0;
      try {
        for (const edit of edits) {
          const chEntries = Object.entries(edit.changes || {});
          const pkEntries = Object.entries(edit.primaryKeys || {});
          if (chEntries.length === 0 || pkEntries.length === 0) continue;
          const values = [];
          const setParts = chEntries.map(([k, v]) => {
            values.push(v);
            return `${quoteIdent('postgres', k)} = $${values.length}`;
          });
          const whereParts = pkEntries.map(([k, v]) => {
            if (v === null) return `${quoteIdent('postgres', k)} IS NULL`;
            values.push(v);
            return `${quoteIdent('postgres', k)} = $${values.length}`;
          });
          const res = await client.query(
            `UPDATE ${quoteIdent('postgres', table)} SET ${setParts.join(', ')} WHERE ${whereParts.join(' AND ')}`,
            values,
          );
          affected += Number(res.rowCount || 0);
        }
        await client.query('COMMIT');
        return { rowsAffected: affected, driver: 'postgres' };
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      }
    });
  }

  if (cfg.driver === 'sqlite') {
    return withSqlite(cfg, (db) => {
      let affected = 0;
      db.exec('BEGIN');
      try {
        for (const edit of edits) {
          const chEntries = Object.entries(edit.changes || {});
          const pkEntries = Object.entries(edit.primaryKeys || {});
          if (chEntries.length === 0 || pkEntries.length === 0) continue;
          const setClause = chEntries.map(([k]) => `${quoteIdent('sqlite', k)} = ?`).join(', ');
          const whereClause = pkEntries
            .map(([k, v]) => (v === null ? `${quoteIdent('sqlite', k)} IS NULL` : `${quoteIdent('sqlite', k)} = ?`))
            .join(' AND ');
          const values = [
            ...chEntries.map(([, v]) => v),
            ...pkEntries.filter(([, v]) => v !== null).map(([, v]) => v),
          ];
          const info = db.prepare(`UPDATE ${quoteIdent('sqlite', table)} SET ${setClause} WHERE ${whereClause}`).run(...values);
          affected += Number(info.changes || 0);
        }
        db.exec('COMMIT');
        return { rowsAffected: affected, driver: 'sqlite' };
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    });
  }
  throw new Error(`不支持的 SQL 驱动: ${cfg.driver}`);
}

async function handleSchemaDiff(params) {
  const srcCfg = await resolveConnectionConfig(params.sourceAssetId);
  const dstCfg = await resolveConnectionConfig(params.targetAssetId);
  const srcSchema = await handleDbSchema(srcCfg, params.sourceDatabase);
  const dstSchema = await handleDbSchema(dstCfg, params.targetDatabase);
  const dstTables = new Map(dstSchema.tables.map((t) => [t.name, t]));
  const diffs = [];
  const migLines = [];
  const q = (n) => quoteIdent(srcCfg.driver, n);

  for (const st of srcSchema.tables) {
    const dt = dstTables.get(st.name);
    if (!dt) {
      let ddl = '';
      try {
        const d = await handleDbDdl(srcCfg, srcSchema.database, st.name);
        ddl = d.createSql ? `${d.createSql};` : '';
      } catch {}
      diffs.push({
        table: st.name,
        column: '*',
        sourceDef: `TABLE (${st.columns.length} cols)`,
        targetDef: '(缺失)',
        status: 'missing_in_target',
        syncDdl: ddl || `-- Missing table ${st.name}`,
      });
      if (ddl) migLines.push(ddl);
      continue;
    }
    const dstCols = new Map(dt.columns.map((c) => [c.name, c]));
    for (const sc of st.columns) {
      const sDef = `${sc.columnType}${sc.nullable ? ' NULL' : ' NOT NULL'}`;
      const dc = dstCols.get(sc.name);
      if (!dc) {
        const syncDdl = `ALTER TABLE ${q(st.name)} ADD COLUMN ${q(sc.name)} ${sc.columnType}${sc.nullable ? '' : ' NOT NULL'};`;
        diffs.push({
          table: st.name,
          column: sc.name,
          sourceDef: sDef,
          targetDef: '(缺失)',
          status: 'missing_in_target',
          syncDdl,
        });
        migLines.push(syncDdl);
      } else {
        const dDef = `${dc.columnType}${dc.nullable ? ' NULL' : ' NOT NULL'}`;
        if (sDef.toLowerCase() !== dDef.toLowerCase()) {
          const syncDdl =
            srcCfg.driver === 'mysql'
              ? `ALTER TABLE ${q(st.name)} MODIFY COLUMN ${q(sc.name)} ${sc.columnType}${sc.nullable ? ' NULL' : ' NOT NULL'};`
              : `ALTER TABLE ${q(st.name)} ALTER COLUMN ${q(sc.name)} TYPE ${sc.columnType};`;
          diffs.push({
            table: st.name,
            column: sc.name,
            sourceDef: sDef,
            targetDef: dDef,
            status: 'type_mismatch',
            syncDdl,
          });
          migLines.push(syncDdl);
        }
      }
    }
  }
  return {
    sourceDatabase: srcSchema.database,
    targetDatabase: dstSchema.database,
    diffs,
    migrationSql: migLines.join('\n\n'),
  };
}

// ─────────────────────────── Redis Driver ───────────────────────────

async function createRedisClient(cfg, dbOverride) {
  const dbNum = dbOverride !== undefined && dbOverride !== null ? Number(dbOverride) : cfg.dbIndex;
  const tunnel = await openTunnelIfNeeded(cfg, cfg.host, cfg.port);
  const opts = {
    host: cfg.host,
    port: cfg.port,
    db: Number.isInteger(dbNum) && dbNum >= 0 ? dbNum : 0,
    username: cfg.username || undefined,
    password: cfg.password || undefined,
    connectTimeout: 8000,
    maxRetriesPerRequest: 1,
    lazyConnect: true,
    retryStrategy: () => null,
  };
  if (cfg.tls) opts.tls = { rejectUnauthorized: !cfg.tlsSkipVerify };
  if (tunnel) {
    // ioredis v5 Connector.connect() returns a Promise<NetStream>
    opts.Connector = class TunnelConnector {
      constructor() {
        this.connecting = false;
      }
      check() {
        return true;
      }
      connect() {
        this.connecting = false;
        if (cfg.tls) {
          const tlsSock = tls.connect({
            socket: tunnel.stream,
            servername: cfg.host,
            rejectUnauthorized: !cfg.tlsSkipVerify,
          });
          return Promise.resolve(tlsSock);
        }
        return Promise.resolve(tunnel.stream);
      }
      disconnect() {
        tunnel.cleanup();
      }
    };
  }
  const client = new Redis(opts);
  client.on('error', () => {});
  await client.connect();
  return {
    client,
    viaTunnel: Boolean(tunnel),
    close: async () => {
      try { await client.quit(); } catch { client.disconnect(); }
      tunnel?.cleanup();
    },
  };
}

async function withRedis(cfg, dbOverride, fn) {
  const handle = await createRedisClient(cfg, dbOverride);
  try {
    return await fn(handle.client, handle.viaTunnel);
  } finally {
    await handle.close();
  }
}

function parseRedisInfo(raw) {
  const sections = {};
  const flat = {};
  let current = 'Server';
  for (const line of String(raw || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('#')) {
      current = trimmed.replace(/^#+\s*/, '') || 'Other';
      if (!sections[current]) sections[current] = {};
      continue;
    }
    const idx = trimmed.indexOf(':');
    if (idx > 0) {
      const k = trimmed.slice(0, idx).trim();
      const v = trimmed.slice(idx + 1).trim();
      if (!sections[current]) sections[current] = {};
      sections[current][k] = v;
      flat[k] = v;
    }
  }
  const keyspace = {};
  const keyspaceDetail = {};
  for (const [k, v] of Object.entries(sections.Keyspace || {})) {
    const mKeys = /keys=(\d+)/.exec(v);
    const mExp = /expires=(\d+)/.exec(v);
    const mAvg = /avg_ttl=(\d+)/.exec(v);
    const keys = mKeys ? Number(mKeys[1]) : 0;
    keyspace[k] = keys;
    keyspaceDetail[k] = {
      keys,
      expires: mExp ? Number(mExp[1]) : 0,
      avgTtl: mAvg ? Number(mAvg[1]) : 0,
    };
  }
  return { sections, flat, keyspace, keyspaceDetail };
}

async function handleRedisInfo(cfg, dbOverride) {
  const dbNum = dbOverride !== undefined && dbOverride !== null ? Number(dbOverride) : cfg.dbIndex;
  return withRedis(cfg, dbNum, async (r) => {
    const raw = await r.info();
    const { sections, flat, keyspace, keyspaceDetail } = parseRedisInfo(raw);
    let dbsize = 0;
    try { dbsize = Number(await r.dbsize()); } catch {}
    let databases = 16;
    try {
      const cfgRes = await r.config('GET', 'databases');
      if (Array.isArray(cfgRes) && cfgRes.length >= 2) databases = Number(cfgRes[1]) || 16;
    } catch {}
    return {
      version: flat.redis_version || 'unknown',
      role: flat.role || 'master',
      usedMemoryHuman: flat.used_memory_human || '0B',
      connectedClients: Number(flat.connected_clients || 0),
      uptimeInSeconds: Number(flat.uptime_in_seconds || 0),
      dbsize,
      db: dbNum,
      keyspace,
      databases,
      usedMemory: Number(flat.used_memory || 0),
      usedMemoryPeakHuman: flat.used_memory_peak_human || '',
      instantaneousOpsPerSec: Number(flat.instantaneous_ops_per_sec || 0),
      instantaneousInputKbps: Number(flat.instantaneous_input_kbps || 0),
      instantaneousOutputKbps: Number(flat.instantaneous_output_kbps || 0),
      keyspaceHits: Number(flat.keyspace_hits || 0),
      keyspaceMisses: Number(flat.keyspace_misses || 0),
      blockedClients: Number(flat.blocked_clients || 0),
      totalCommandsProcessed: Number(flat.total_commands_processed || 0),
      os: flat.os || '',
      redisMode: flat.redis_mode || 'standalone',
      tcpPort: Number(flat.tcp_port || cfg.port),
      keyspaceDetail,
      sections,
    };
  });
}

async function handleRedisScan(cfg, params) {
  const dbNum = params.db !== undefined ? Number(params.db) : cfg.dbIndex;
  const pattern = String(params.pattern || '*').trim() || '*';
  const keyTypeFilter = String(params.keyType || '').trim().toLowerCase();
  const exact = Boolean(params.exact);
  const wantMeta = params.meta !== false;
  const count = Math.max(10, Math.min(Number(params.count) || 200, 1000));

  return withRedis(cfg, dbNum, async (r) => {
    if (exact && !pattern.includes('*') && !pattern.includes('?')) {
      const exists = await r.exists(pattern);
      if (!exists) return { nextCursor: '0', keys: [], done: true, scannedRounds: 1 };
      const [kt, ttl] = await Promise.all([r.type(pattern), r.ttl(pattern)]);
      if (keyTypeFilter && kt !== keyTypeFilter) return { nextCursor: '0', keys: [], done: true, scannedRounds: 1 };
      return { nextCursor: '0', keys: [{ key: pattern, keyType: kt, ttl: Number(ttl) }], done: true, scannedRounds: 1 };
    }

    let cursor = String(params.cursor ?? '0');
    const collected = [];
    let rounds = 0;
    const maxRounds = 12;

    while (collected.length < count && rounds < maxRounds) {
      rounds += 1;
      const args = [cursor, 'MATCH', pattern, 'COUNT', String(Math.min(count, 500))];
      if (keyTypeFilter && keyTypeFilter !== 'all') {
        args.push('TYPE', keyTypeFilter);
      }
      let res;
      try {
        res = await r.call('SCAN', ...args);
      } catch {
        // Fallback if Redis server < 6.0 doesn't support TYPE option on SCAN
        res = await r.call('SCAN', cursor, 'MATCH', pattern, 'COUNT', String(Math.min(count, 500)));
      }
      cursor = String(res[0]);
      const batch = Array.isArray(res[1]) ? res[1].map(String) : [];
      for (const k of batch) collected.push(k);
      if (cursor === '0') break;
    }

    const uniqueKeys = Array.from(new Set(collected));
    if (!wantMeta || uniqueKeys.length === 0) {
      return {
        nextCursor: cursor,
        keys: uniqueKeys.map((k) => ({ key: k, keyType: keyTypeFilter || 'string', ttl: -1 })),
        done: cursor === '0',
        scannedRounds: rounds,
      };
    }

    const pipe = r.pipeline();
    for (const k of uniqueKeys) {
      pipe.type(k);
      pipe.ttl(k);
    }
    const metaRes = await pipe.exec();
    const items = [];
    for (let i = 0; i < uniqueKeys.length; i++) {
      const kt = String(metaRes?.[i * 2]?.[1] || 'none');
      const ttl = Number(metaRes?.[i * 2 + 1]?.[1] ?? -1);
      if (keyTypeFilter && keyTypeFilter !== 'all' && kt !== keyTypeFilter) continue;
      items.push({ key: uniqueKeys[i], keyType: kt, ttl });
    }
    return { nextCursor: cursor, keys: items, done: cursor === '0', scannedRounds: rounds };
  });
}

async function readKeyDetailOnClient(r, key, opts = {}) {
  const kt = String(await r.type(key));
  if (kt === 'none') {
    return { key, exists: false, keyType: 'none', ttl: -2, value: null };
  }
  const ttl = Number(await r.ttl(key));
  let memoryBytes = null;
  let encoding = null;
  try { memoryBytes = Number(await r.call('MEMORY', 'USAGE', key)); } catch {}
  try { encoding = String(await r.call('OBJECT', 'ENCODING', key)); } catch {}

  const count = Math.max(10, Math.min(Number(opts.count) || 200, 2000));
  const cursor = Number(opts.cursor) || 0;
  const match = opts.matchPattern ? String(opts.matchPattern) : '*';

  if (kt === 'string') {
    const buf = await r.getBuffer(key);
    const rawBuf = buf || Buffer.alloc(0);
    const text = rawBuf.toString('utf8');
    // Detect non-UTF8 / binary bytes
    const isBinary = Buffer.compare(Buffer.from(text, 'utf8'), rawBuf) !== 0 || /[\x00-\x08\x0e-\x1f]/.test(text);
    let detectedFormat = 'text';
    let formattedValue = null;
    if (!isBinary) {
      const trimmed = text.trim();
      if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
        try {
          formattedValue = JSON.stringify(JSON.parse(trimmed), null, 2);
          detectedFormat = 'json';
        } catch {}
      }
    }
    return {
      key,
      exists: true,
      keyType: 'string',
      ttl,
      length: rawBuf.length,
      value: isBinary ? rawBuf.toString('base64') : text,
      memoryBytes,
      encoding,
      isBinary,
      rawBase64: rawBuf.toString('base64'),
      detectedDecode: 'none',
      detectedFormat,
      formattedValue,
    };
  }

  if (kt === 'hash') {
    const length = Number(await r.hlen(key));
    const [nextCur, flat] = await r.hscan(key, String(cursor), 'MATCH', match, 'COUNT', count);
    const rows = [];
    for (let i = 0; i < flat.length; i += 2) {
      rows.push({ field: String(flat[i]), value: String(flat[i + 1] ?? '') });
    }
    return {
      key,
      exists: true,
      keyType: 'hash',
      ttl,
      length,
      value: rows,
      memoryBytes,
      encoding,
      nextCursor: String(nextCur),
      hasMore: String(nextCur) !== '0',
    };
  }

  if (kt === 'list') {
    const length = Number(await r.llen(key));
    const start = cursor;
    const stop = start + count - 1;
    const items = await r.lrange(key, start, stop);
    const rows = items.map((val, idx) => ({ index: start + idx, value: String(val) }));
    const nextStart = start + items.length;
    return {
      key,
      exists: true,
      keyType: 'list',
      ttl,
      length,
      value: rows,
      memoryBytes,
      encoding,
      nextCursor: nextStart < length ? String(nextStart) : '0',
      hasMore: nextStart < length,
    };
  }

  if (kt === 'set') {
    const length = Number(await r.scard(key));
    const [nextCur, members] = await r.sscan(key, String(cursor), 'MATCH', match, 'COUNT', count);
    return {
      key,
      exists: true,
      keyType: 'set',
      ttl,
      length,
      value: members.map(String),
      memoryBytes,
      encoding,
      nextCursor: String(nextCur),
      hasMore: String(nextCur) !== '0',
    };
  }

  if (kt === 'zset') {
    const length = Number(await r.zcard(key));
    const [nextCur, flat] = await r.zscan(key, String(cursor), 'MATCH', match, 'COUNT', count);
    const rows = [];
    for (let i = 0; i < flat.length; i += 2) {
      const scoreText = String(flat[i + 1] ?? '0');
      rows.push({ member: String(flat[i]), score: Number(scoreText), scoreText });
    }
    return {
      key,
      exists: true,
      keyType: 'zset',
      ttl,
      length,
      value: rows,
      memoryBytes,
      encoding,
      nextCursor: String(nextCur),
      hasMore: String(nextCur) !== '0',
    };
  }

  if (kt === 'stream') {
    const length = Number(await r.xlen(key));
    const startId = opts.streamCursor ? `(${opts.streamCursor}` : '-';
    const rawEntries = await r.xrange(key, startId, '+', 'COUNT', count);
    const entries = rawEntries.map(([id, flatFields]) => {
      const fields = [];
      for (let i = 0; i < flatFields.length; i += 2) {
        fields.push({ field: String(flatFields[i]), value: String(flatFields[i + 1] ?? '') });
      }
      return { id: String(id), fields };
    });
    const lastId = entries.length > 0 ? entries[entries.length - 1].id : null;
    return {
      key,
      exists: true,
      keyType: 'stream',
      ttl,
      length,
      value: entries,
      memoryBytes,
      encoding,
      nextCursor: entries.length >= count ? lastId : null,
      hasMore: entries.length >= count,
    };
  }

  return { key, exists: true, keyType: kt, ttl, value: null, memoryBytes, encoding };
}

async function handleRedisSetKey(cfg, params) {
  if (cfg.readOnly) throw new Error('该 Redis 连接已开启只读保护');
  const dbNum = params.db !== undefined ? Number(params.db) : cfg.dbIndex;
  const key = String(params.key || '');
  const kt = String(params.keyType || 'string').toLowerCase();
  const op = String(params.op || '').toLowerCase();
  if (!key) throw new Error('缺少 key');

  return withRedis(cfg, dbNum, async (r) => {
    let prevTtl = -1;
    if (params.preserveTtl) {
      prevTtl = Number(await r.ttl(key));
    }

    if (kt === 'string' || kt === 'json') {
      let valToWrite = params.value;
      if (params.inputEncoding === 'base64') {
        valToWrite = Buffer.from(String(params.value || ''), 'base64');
      } else if (params.inputEncoding === 'hex') {
        valToWrite = Buffer.from(String(params.value || '').replace(/\s+/g, ''), 'hex');
      } else {
        valToWrite = typeof params.value === 'string' ? params.value : JSON.stringify(params.value ?? '');
      }
      const ttl = params.ttl !== undefined && params.ttl !== null ? Number(params.ttl) : prevTtl;
      if (ttl > 0) await r.set(key, valToWrite, 'EX', ttl);
      else await r.set(key, valToWrite);
    } else if (kt === 'hash') {
      if (op === 'hdel' || op === 'del') {
        await r.hdel(key, String(params.field || ''));
      } else if (op === 'rename' && params.oldField && params.field && params.oldField !== params.field) {
        await r.hset(key, String(params.field), String(params.value ?? ''));
        await r.hdel(key, String(params.oldField));
      } else if (params.field !== undefined) {
        await r.hset(key, String(params.field), String(params.value ?? ''));
      } else if (params.value && typeof params.value === 'object') {
        const entries = Array.isArray(params.value)
          ? params.value.map((x) => [String(x.field), String(x.value ?? '')])
          : Object.entries(params.value).map(([k, v]) => [k, String(v ?? '')]);
        for (const [f, v] of entries) await r.hset(key, f, v);
      }
    } else if (kt === 'list') {
      if (op === 'lpush') await r.lpush(key, String(params.value ?? ''));
      else if (op === 'rpush' || !op) {
        if (Array.isArray(params.value)) {
          for (const item of params.value) await r.rpush(key, String(item));
        } else {
          await r.rpush(key, String(params.value ?? ''));
        }
      } else if (op === 'lset' && params.index !== undefined) {
        await r.lset(key, Number(params.index), String(params.value ?? ''));
      } else if (op === 'lrem') {
        await r.lrem(key, 1, String(params.value ?? ''));
      } else if (op === 'lpop') await r.lpop(key);
      else if (op === 'rpop') await r.rpop(key);
    } else if (kt === 'set') {
      if (op === 'srem' || op === 'del') {
        await r.srem(key, String(params.value ?? ''));
      } else if (Array.isArray(params.value)) {
        if (params.value.length > 0) await r.sadd(key, ...params.value.map(String));
      } else {
        await r.sadd(key, String(params.value ?? ''));
      }
    } else if (kt === 'zset') {
      if (op === 'zrem' || op === 'del') {
        await r.zrem(key, String(params.field || params.value || ''));
      } else if (Array.isArray(params.value)) {
        for (const item of params.value) {
          await r.zadd(key, Number(item.score || 0), String(item.member ?? ''));
        }
      } else {
        const member = String(params.field ?? params.value ?? '');
        const score = Number(params.score ?? 0);
        if (params.oldField && params.oldField !== member) {
          await r.zrem(key, String(params.oldField));
        }
        await r.zadd(key, score, member);
      }
    } else if (kt === 'stream') {
      if (op === 'xdel' || op === 'del') {
        await r.xdel(key, String(params.field || params.value || ''));
      } else {
        const entryId = String(params.field || '*');
        const pairs = [];
        if (Array.isArray(params.value)) {
          for (const f of params.value) {
            if (f && f.field) pairs.push(String(f.field), String(f.value ?? ''));
          }
        } else if (params.value && typeof params.value === 'object') {
          for (const [k, v] of Object.entries(params.value)) pairs.push(k, String(v ?? ''));
        }
        if (pairs.length === 0) throw new Error('Stream 消息至少需要一个字段');
        await r.xadd(key, entryId, ...pairs);
      }
    }

    if (kt !== 'string' && kt !== 'json' && params.ttl !== undefined && Number(params.ttl) > 0) {
      await r.expire(key, Number(params.ttl));
    }
    return readKeyDetailOnClient(r, key);
  });
}

function tokenizeRedisCli(input) {
  const tokens = [];
  let cur = '';
  let quote = null;
  let escape = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (escape) { cur += ch; escape = false; continue; }
    if (ch === '\\' && quote) { escape = true; continue; }
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (/\s/.test(ch)) {
      if (cur.length > 0) { tokens.push(cur); cur = ''; }
      continue;
    }
    cur += ch;
  }
  if (cur.length > 0) tokens.push(cur);
  return tokens;
}

function formatRedisReply(val, indent = '') {
  if (val === null || val === undefined) return '(nil)';
  if (Array.isArray(val)) {
    if (val.length === 0) return '(empty array)';
    return val.map((item, i) => `${indent}${i + 1}) ${formatRedisReply(item, indent + '   ')}`).join('\n');
  }
  if (typeof val === 'number') return `(integer) ${val}`;
  return String(val);
}

// Pub/Sub Long-Poll Session Manager
const pubsubSessions = new Map();

async function openPubSubSession(cfg, params) {
  const sid = `ps_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const handle = await createRedisClient(cfg, params.db);
  const sess = {
    id: sid,
    handle,
    open: true,
    error: null,
    queue: [],
    waiters: [],
    lastTouch: Date.now(),
  };
  const pushMsg = (channel, payload, pattern = null) => {
    sess.queue.push({ channel: String(channel), pattern: pattern ? String(pattern) : null, payload: String(payload), timestamp: Date.now() });
    if (sess.queue.length > 500) sess.queue.splice(0, sess.queue.length - 500);
    while (sess.waiters.length > 0) {
      const w = sess.waiters.shift();
      w();
    }
  };
  handle.client.on('message', (ch, msg) => pushMsg(ch, msg, null));
  handle.client.on('pmessage', (pat, ch, msg) => pushMsg(ch, msg, pat));
  handle.client.on('end', () => {
    sess.open = false;
    while (sess.waiters.length > 0) sess.waiters.shift()();
  });
  handle.client.on('error', (err) => {
    sess.error = err.message;
  });

  const chs = Array.isArray(params.channels) ? params.channels.filter(Boolean) : [];
  const pats = Array.isArray(params.patterns) ? params.patterns.filter(Boolean) : [];
  if (chs.length > 0) await handle.client.subscribe(...chs);
  if (pats.length > 0) await handle.client.psubscribe(...pats);
  pubsubSessions.set(sid, sess);
  return { sessionId: sid };
}

setInterval(() => {
  const now = Date.now();
  for (const [sid, sess] of pubsubSessions.entries()) {
    if (now - sess.lastTouch > 60_000) {
      pubsubSessions.delete(sid);
      void sess.handle.close().catch(() => {});
    }
  }
}, 20_000).unref();

// ─────────────────────────── Elasticsearch Driver ───────────────────────────

async function esRequest(cfg, method, rawPath, bodyStr = undefined, timeoutMs = undefined) {
  const ep = cfg.endpoint || `http://${cfg.host}:${cfg.port}`;
  const baseUrl = new URL(ep.includes('://') ? ep : `http://${ep}`);
  const cleanPath = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  const targetUrl = new URL(cleanPath, baseUrl);
  const isHttps = targetUrl.protocol === 'https:';
  const dstHost = targetUrl.hostname;
  const dstPort = Number(targetUrl.port) || (isHttps ? 443 : 80);

  if (cfg.readOnly && !['GET', 'HEAD'].includes(method.toUpperCase())) {
    const isSearchPost =
      method.toUpperCase() === 'POST' &&
      (/\/_search(\?|$)/.test(cleanPath) || /\/_count(\?|$)/.test(cleanPath) || /\/_analyze(\?|$)/.test(cleanPath));
    if (!isSearchPost) {
      throw new Error('该 Elasticsearch 连接已开启只读保护');
    }
  }

  const tunnel = await openTunnelIfNeeded(cfg, dstHost, dstPort);
  const headers = { Accept: 'application/json' };
  if (bodyStr !== undefined && bodyStr !== '') {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = String(Buffer.byteLength(bodyStr, 'utf8'));
  }
  if (cfg.authType === 'api_key' && cfg.apiKey) {
    headers.Authorization = `ApiKey ${cfg.apiKey}`;
  } else if (cfg.authType === 'bearer' && cfg.bearerToken) {
    headers.Authorization = `Bearer ${cfg.bearerToken}`;
  } else if (cfg.username || cfg.password) {
    headers.Authorization = `Basic ${Buffer.from(`${cfg.username}:${cfg.password}`).toString('base64')}`;
  }

  const started = Date.now();
  const reqTimeout = timeoutMs || (cfg.timeoutSecs || 30) * 1000;

  return new Promise((resolve, reject) => {
    const reqOpts = {
      protocol: targetUrl.protocol,
      hostname: dstHost,
      port: dstPort,
      path: targetUrl.pathname + targetUrl.search,
      method: method.toUpperCase(),
      headers,
      timeout: reqTimeout,
      rejectUnauthorized: !cfg.tlsSkipVerify,
    };
    if (tunnel) {
      reqOpts.createConnection = () =>
        isHttps
          ? tls.connect({ socket: tunnel.stream, servername: dstHost, rejectUnauthorized: !cfg.tlsSkipVerify })
          : tunnel.stream;
    }
    const mod = isHttps ? https : http;
    const req = mod.request(reqOpts, (res) => {
      const chunks = [];
      let total = 0;
      const MAX = 8 * 1024 * 1024;
      let truncated = false;
      res.on('data', (c) => {
        if (total < MAX) {
          chunks.push(c);
          total += c.length;
        } else {
          truncated = true;
        }
      });
      res.on('end', () => {
        tunnel?.cleanup();
        const bodyText = Buffer.concat(chunks).toString('utf8');
        let bodyJson;
        try { bodyJson = bodyText ? JSON.parse(bodyText) : undefined; } catch {}
        const respHeaders = {};
        for (const [k, v] of Object.entries(res.headers)) {
          respHeaders[k] = Array.isArray(v) ? v.join(', ') : String(v ?? '');
        }
        resolve({
          method: method.toUpperCase(),
          path: cleanPath,
          url: targetUrl.toString(),
          statusCode: res.statusCode || 0,
          headers: respHeaders,
          bodyText,
          bodyJson,
          truncated,
          elapsedMs: Date.now() - started,
          viaTunnel: Boolean(tunnel),
        });
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error(`Elasticsearch 请求超时 (${reqTimeout}ms)`));
    });
    req.on('error', (err) => {
      tunnel?.cleanup();
      reject(err);
    });
    if (bodyStr !== undefined && bodyStr !== '') req.write(bodyStr);
    req.end();
  });
}

async function esJsonChecked(cfg, method, path, bodyObj = undefined) {
  const bodyStr = bodyObj !== undefined ? JSON.stringify(bodyObj) : undefined;
  const r = await esRequest(cfg, method, path, bodyStr);
  if (r.statusCode >= 400) {
    const reason =
      r.bodyJson?.error?.reason ||
      (typeof r.bodyJson?.error === 'string' ? r.bodyJson.error : null) ||
      r.bodyText.slice(0, 300) ||
      `HTTP ${r.statusCode}`;
    throw new Error(`ES HTTP ${r.statusCode}: ${reason}`);
  }
  return r;
}

// ─────────────────────────── Config Adapter (Vault <-> AssetOpsConfigView) ───────────────────────────

function buildConfigView(cfg) {
  return {
    assetId: cfg.id,
    ssh: {
      host: cfg.host,
      port: 22,
      username: '',
      authKind: 'password',
      hasPassword: false,
      hasPrivateKey: false,
      hasPassphrase: false,
      mfaPrimaryAuth: 'password',
      hasTotpSecret: false,
      defaultDir: '',
      configured: false,
    },
    mysql: {
      host: cfg.host,
      port: cfg.port || 3306,
      username: cfg.username,
      hasPassword: Boolean(cfg.password),
      credentialId: cfg.linkedCredId || null,
      database: cfg.database,
      tls: cfg.tls,
      readOnly: cfg.readOnly,
      proxyUrl: cfg.proxyUrl,
      sshJumpId: cfg.sshJumpId,
      configured: cfg.driver === 'mysql',
    },
    postgres: {
      host: cfg.host,
      port: cfg.port || 5432,
      username: cfg.username,
      hasPassword: Boolean(cfg.password),
      credentialId: cfg.linkedCredId || null,
      database: cfg.database || 'postgres',
      tls: cfg.tls,
      readOnly: cfg.readOnly,
      proxyUrl: cfg.proxyUrl,
      sshJumpId: cfg.sshJumpId,
      configured: cfg.driver === 'postgres',
    },
    sqlite: {
      path: cfg.filePath,
      sshAssetId: null,
      isRemote: false,
      readOnly: cfg.readOnly,
      configured: cfg.driver === 'sqlite',
    },
    redis: {
      host: cfg.host,
      port: cfg.port || 6379,
      username: cfg.username,
      hasPassword: Boolean(cfg.password),
      credentialId: cfg.linkedCredId || null,
      database: cfg.dbIndex,
      tls: cfg.tls,
      tlsSkipVerify: cfg.tlsSkipVerify,
      keySeparator: cfg.keySeparator,
      readOnly: cfg.readOnly,
      markColor: cfg.markColor,
      proxyUrl: cfg.proxyUrl,
      sshJumpId: cfg.sshJumpId,
      configured: cfg.driver === 'redis',
    },
    elasticsearch: {
      endpoint: cfg.endpoint,
      authType: cfg.authType,
      username: cfg.username,
      hasPassword: Boolean(cfg.password),
      hasApiKey: Boolean(cfg.apiKey),
      hasBearerToken: Boolean(cfg.bearerToken),
      credentialId: cfg.linkedCredId || null,
      defaultIndex: cfg.defaultIndex,
      tlsSkipVerify: cfg.tlsSkipVerify,
      readOnly: cfg.readOnly,
      markColor: cfg.markColor,
      timeoutSecs: cfg.timeoutSecs,
      proxyUrl: cfg.proxyUrl,
      sshJumpId: cfg.sshJumpId,
      configured: cfg.driver === 'elasticsearch',
    },
  };
}

async function handleConfigSave(credId, patch) {
  const cur = await resolveVaultCredential(credId);
  const pf = { ...(cur.public_fields || {}) };
  const secrets = {};
  const removeSecrets = [];
  let baseUrl = cur.base_url || '';

  const applySql = (p, drv) => {
    pf.driver = drv;
    if (p.host !== undefined) pf.host = String(p.host);
    if (p.port !== undefined) pf.port = String(p.port);
    if (p.username !== undefined) pf.username = String(p.username);
    if (p.database !== undefined) pf.database = String(p.database);
    if (p.tls !== undefined) pf.tls = String(Boolean(p.tls));
    if (p.readOnly !== undefined) pf.read_only = String(Boolean(p.readOnly));
    if (p.credentialId !== undefined) {
      if (p.credentialId) pf.credential_id = String(p.credentialId);
      else delete pf.credential_id;
    }
    if (p.proxyUrl !== undefined) {
      if (p.proxyUrl) pf.proxy_url = String(p.proxyUrl);
      else delete pf.proxy_url;
    }
    if (p.sshJumpId !== undefined) {
      if (p.sshJumpId) pf.ssh_jump_id = String(p.sshJumpId);
      else delete pf.ssh_jump_id;
    }
    if (p.clearPassword) removeSecrets.push('password', 'dsn');
    else if (p.password) secrets.password = String(p.password);
  };

  if (patch.mysql) applySql(patch.mysql, 'mysql');
  if (patch.postgres) applySql(patch.postgres, 'postgres');
  if (patch.sqlite) {
    pf.driver = 'sqlite';
    if (patch.sqlite.path !== undefined) pf.file_path = String(patch.sqlite.path);
    if (patch.sqlite.readOnly !== undefined) pf.read_only = String(Boolean(patch.sqlite.readOnly));
  }
  if (patch.redis) {
    const r = patch.redis;
    pf.driver = 'redis';
    if (r.host !== undefined) pf.host = String(r.host);
    if (r.port !== undefined) pf.port = String(r.port);
    if (r.username !== undefined) pf.username = String(r.username);
    if (r.database !== undefined) pf.db_index = String(r.database);
    if (r.tls !== undefined) pf.tls = String(Boolean(r.tls));
    if (r.tlsSkipVerify !== undefined) pf.tls_skip_verify = String(Boolean(r.tlsSkipVerify));
    if (r.keySeparator !== undefined) pf.key_separator = String(r.keySeparator || ':');
    if (r.readOnly !== undefined) pf.read_only = String(Boolean(r.readOnly));
    if (r.markColor !== undefined) pf.mark_color = String(r.markColor || '');
    if (r.credentialId !== undefined) {
      if (r.credentialId) pf.credential_id = String(r.credentialId);
      else delete pf.credential_id;
    }
    if (r.clearPassword) removeSecrets.push('password', 'dsn');
    else if (r.password) secrets.password = String(r.password);
  }
  if (patch.elasticsearch) {
    const e = patch.elasticsearch;
    pf.driver = 'elasticsearch';
    if (e.endpoint !== undefined) {
      pf.endpoint = String(e.endpoint);
      baseUrl = String(e.endpoint);
    }
    if (e.authType !== undefined) pf.auth_type = String(e.authType);
    if (e.username !== undefined) pf.username = String(e.username);
    if (e.defaultIndex !== undefined) pf.default_index = String(e.defaultIndex);
    if (e.tlsSkipVerify !== undefined) pf.tls_skip_verify = String(Boolean(e.tlsSkipVerify));
    if (e.readOnly !== undefined) pf.read_only = String(Boolean(e.readOnly));
    if (e.markColor !== undefined) pf.mark_color = String(e.markColor || '');
    if (e.timeoutSecs !== undefined) pf.timeout_secs = String(e.timeoutSecs);
    if (e.clearPassword) removeSecrets.push('password');
    else if (e.password) secrets.password = String(e.password);
    if (e.clearApiKey) removeSecrets.push('api_key');
    else if (e.apiKey) secrets.api_key = String(e.apiKey);
    if (e.clearBearerToken) removeSecrets.push('bearer_token');
    else if (e.bearerToken) secrets.bearer_token = String(e.bearerToken);
  }

  await upsertVaultCredential({
    id: cur.id,
    name: cur.name,
    kind: cur.kind,
    system: pf.driver || cur.system,
    base_url: baseUrl || undefined,
    tags: cur.tags,
    description: cur.description,
    public_fields: pf,
    ...(Object.keys(secrets).length ? { secrets } : {}),
    ...(removeSecrets.length ? { remove_secret_fields: removeSecrets } : {}),
    merge_secrets: true,
  });

  const updated = await resolveConnectionConfig(credId);
  return buildConfigView(updated);
}

const sshSub = createSshSubsystem({
  resolveVaultCredential,
  upsertVaultCredential,
  dialSocks5,
  dialMeshNode,
});

// ─────────────────────────── Unified RPC Dispatcher ───────────────────────────

async function dispatchRpc(method, params = {}) {
  const cid = params.credential_id || params.assetId || params.connection_id || '';

  if (method.startsWith('ssh_') || method.startsWith('sftp_')) {
    const sshRes = await sshSub.handleRpc(method, params, cid);
    if (sshRes !== undefined) return sshRes;
  }

  switch (method) {
    case 'health':
      return { ok: true, drivers: ['ssh', 'mysql', 'postgres', 'sqlite', 'redis', 'elasticsearch'] };

    case 'config_get': {
      const cfg = await resolveConnectionConfig(cid);
      const view = buildConfigView(cfg);
      if (cfg.rawCred?.kind === 'ssh_key') {
        view.ssh = await sshSub.buildSshConfigBlock(cid);
      }
      return view;
    }
    case 'config_save': {
      if (params.patch?.ssh) {
        const cur = await resolveVaultCredential(cid);
        const pf = { ...(cur.public_fields || {}) };
        const secrets = {};
        const removeSecrets = [];
        await sshSub.saveSshPatch(cur, pf, secrets, removeSecrets, params.patch.ssh);
        await upsertVaultCredential({
          id: cur.id,
          name: cur.name,
          kind: 'ssh_key',
          system: cur.system || 'linux-ssh',
          tags: cur.tags,
          description: cur.description,
          public_fields: pf,
          ...(Object.keys(secrets).length ? { secrets } : {}),
          ...(removeSecrets.length ? { remove_secret_fields: removeSecrets } : {}),
          merge_secrets: true,
        });
        const cfg = await resolveConnectionConfig(cid);
        const view = buildConfigView(cfg);
        view.ssh = await sshSub.buildSshConfigBlock(cid);
        return view;
      }
      return handleConfigSave(cid, params.patch || {});
    }

    case 'test_connection':
    case 'db_test_connection': {
      if (params.kind === 'ssh' || params.ssh) {
        return sshSub.handleRpc('ssh_test', params, cid);
      }
      const ov = params.override || null;
      const patchOv =
        params.mysql || params.postgres || params.sqlite || params.redis || params.elasticsearch || null;
      const mergedOv = ov || (patchOv ? { ...patchOv, driver: params.kind } : null);
      if (mergedOv) {
        if (params.proxy_url !== undefined) mergedOv.proxy_url = params.proxy_url;
        if (params.ssh_jump_id !== undefined) mergedOv.ssh_jump_id = params.ssh_jump_id;
        if (params.mesh_node_id !== undefined) mergedOv.mesh_node_id = params.mesh_node_id;
        if (mergedOv.path && !mergedOv.file_path) mergedOv.file_path = mergedOv.path;
      }
      const cfg = await resolveConnectionConfig(cid || undefined, mergedOv);
      const started = Date.now();
      if (cfg.driver === 'sqlite') {
        return withSqlite(cfg, (db) => {
          const row = db.prepare('SELECT sqlite_version() AS v').get();
          return {
            ok: true,
            latencyMs: Date.now() - started,
            version: `SQLite ${row?.v || ''}`,
            message: 'SQLite 连接成功',
            viaTunnel: false,
          };
        });
      }
      if (cfg.driver === 'mysql') {
        return withMysql(cfg, cfg.database || undefined, async (conn, viaTunnel) => {
          const [rows] = await conn.query('SELECT VERSION() AS v');
          const version = String(rows?.[0]?.v || 'MySQL');
          return { ok: true, latencyMs: Date.now() - started, version, message: 'MySQL 连接成功', viaTunnel };
        });
      }
      if (cfg.driver === 'postgres') {
        return withPostgres(cfg, cfg.database || undefined, async (client, viaTunnel) => {
          const res = await client.query('SELECT version() AS v');
          const version = String(res.rows?.[0]?.v || 'PostgreSQL').split(' ').slice(0, 2).join(' ');
          return { ok: true, latencyMs: Date.now() - started, version, message: 'PostgreSQL 连接成功', viaTunnel };
        });
      }
      if (cfg.driver === 'redis') {
        return withRedis(cfg, cfg.dbIndex, async (r, viaTunnel) => {
          const pong = await r.ping();
          const info = await r.info('server').catch(() => '');
          const m = /redis_version:([^\r\n]+)/.exec(info);
          return {
            ok: true,
            latencyMs: Date.now() - started,
            version: m ? `Redis ${m[1].trim()}` : 'Redis',
            message: `Redis 响应 ${pong}`,
            viaTunnel,
          };
        });
      }
      if (cfg.driver === 'elasticsearch') {
        const res = await esJsonChecked(cfg, 'GET', '/');
        const v = res.bodyJson?.version?.number || '';
        return {
          ok: true,
          latencyMs: Date.now() - started,
          version: v ? `ES ${v}` : 'Elasticsearch',
          message: `集群 ${res.bodyJson?.cluster_name || ''} 连接成功`,
          viaTunnel: res.viaTunnel,
        };
      }
      throw new Error(`未知驱动: ${cfg.driver}`);
    }

    // ── SQL ──
    case 'db_databases':
      return handleDbDatabases(await resolveConnectionConfig(cid));
    case 'db_schema':
      return handleDbSchema(await resolveConnectionConfig(cid), params.database);
    case 'db_list_tables': {
      const cfg = await resolveConnectionConfig(cid);
      const [databases, schema] = await Promise.all([
        handleDbDatabases(cfg).catch(() => [cfg.database || 'main']),
        handleDbSchema(cfg, params.database),
      ]);
      return { driver: cfg.driver, database: schema.database, databases, tables: schema.tables };
    }
    case 'db_ddl':
      return handleDbDdl(await resolveConnectionConfig(cid), params.database, params.table);
    case 'db_query':
      return handleDbQuery(
        await resolveConnectionConfig(cid),
        params.sql,
        params.database,
        params.maxRows ?? params.limit,
      );
    case 'db_commit_rows':
      return handleDbCommitRows(
        await resolveConnectionConfig(cid),
        params.database,
        params.table,
        params.edits,
      );
    case 'db_schema_diff':
      return handleSchemaDiff(params);
    case 'db_refresh':
      return { ok: true, assetId: cid };

    // ── Redis ──
    case 'redis_info':
      return handleRedisInfo(await resolveConnectionConfig(cid), params.db);
    case 'redis_scan':
      return handleRedisScan(await resolveConnectionConfig(cid), params);
    case 'redis_get_key':
    case 'redis_get': {
      const cfg = await resolveConnectionConfig(cid);
      return withRedis(cfg, params.db, (r) => readKeyDetailOnClient(r, String(params.key || ''), params));
    }
    case 'redis_set_key':
    case 'redis_set':
      return handleRedisSetKey(await resolveConnectionConfig(cid), params);
    case 'redis_update_ttl': {
      const cfg = await resolveConnectionConfig(cid);
      if (cfg.readOnly) throw new Error('该 Redis 连接已开启只读保护');
      return withRedis(cfg, params.db, async (r) => {
        const ttl = Number(params.ttl);
        if (ttl < 0) await r.persist(params.key);
        else await r.expire(params.key, ttl);
        return { ok: true, ttl: Number(await r.ttl(params.key)) };
      });
    }
    case 'redis_rename_key': {
      const cfg = await resolveConnectionConfig(cid);
      if (cfg.readOnly) throw new Error('该 Redis 连接已开启只读保护');
      return withRedis(cfg, params.db, async (r) => {
        if (params.overwrite) await r.rename(params.key, params.newKey);
        else {
          const ok = await r.renamenx(params.key, params.newKey);
          if (!ok) throw new Error(`目标键 '${params.newKey}' 已存在`);
        }
        return { ok: true, newKey: String(params.newKey) };
      });
    }
    case 'redis_delete_key':
    case 'redis_delete': {
      const cfg = await resolveConnectionConfig(cid);
      if (cfg.readOnly) throw new Error('该 Redis 连接已开启只读保护');
      return withRedis(cfg, params.db, async (r) => {
        const removed = params.async !== false ? await r.unlink(params.key) : await r.del(params.key);
        return { ok: true, removed: Number(removed) };
      });
    }
    case 'redis_batch_delete': {
      const cfg = await resolveConnectionConfig(cid);
      if (cfg.readOnly) throw new Error('该 Redis 连接已开启只读保护');
      return withRedis(cfg, params.db, async (r) => {
        let keys = Array.isArray(params.keys) ? params.keys.map(String) : [];
        let truncated = false;
        if (keys.length === 0 && params.pattern) {
          let cursor = '0';
          do {
            const [nc, batch] = await r.scan(cursor, 'MATCH', String(params.pattern), 'COUNT', 500);
            cursor = String(nc);
            for (const k of batch) {
              keys.push(String(k));
              if (keys.length >= 2000) { truncated = true; break; }
            }
          } while (cursor !== '0' && !truncated);
        }
        let removed = 0;
        for (let i = 0; i < keys.length; i += 200) {
          const slice = keys.slice(i, i + 200);
          removed += Number(params.async !== false ? await r.unlink(...slice) : await r.del(...slice));
        }
        return { matched: keys.length, removed, truncated };
      });
    }
    case 'redis_batch_ttl': {
      const cfg = await resolveConnectionConfig(cid);
      if (cfg.readOnly) throw new Error('该 Redis 连接已开启只读保护');
      return withRedis(cfg, params.db, async (r) => {
        const keys = Array.isArray(params.keys) ? params.keys.map(String) : [];
        const ttl = Number(params.ttl);
        const pipe = r.pipeline();
        for (const k of keys) {
          if (ttl < 0) pipe.persist(k);
          else pipe.expire(k, ttl);
        }
        await pipe.exec();
        return { ok: true, updated: keys.length, ttl };
      });
    }
    case 'redis_export_keys': {
      const cfg = await resolveConnectionConfig(cid);
      const keys = Array.isArray(params.keys) ? params.keys.map(String).slice(0, 500) : [];
      return withRedis(cfg, params.db, async (r) => {
        const out = [];
        for (const k of keys) {
          const d = await readKeyDetailOnClient(r, k, { count: 2000 });
          if (d.exists) {
            out.push({
              key: d.key,
              keyType: d.keyType,
              ttl: d.ttl,
              value: d.value,
              isBinary: Boolean(d.isBinary),
              rawBase64: d.rawBase64 || null,
            });
          }
        }
        return out;
      });
    }
    case 'redis_import_keys': {
      const cfg = await resolveConnectionConfig(cid);
      if (cfg.readOnly) throw new Error('该 Redis 连接已开启只读保护');
      const entries = Array.isArray(params.entries) ? params.entries : [];
      let imported = 0;
      let skipped = 0;
      let failed = 0;
      const errors = [];
      await withRedis(cfg, params.db, async (r) => {
        for (const e of entries) {
          try {
            if (params.conflict === 'skip' && (await r.exists(e.key))) {
              skipped += 1;
              continue;
            }
            const ttl =
              params.ttlMode === 'persist'
                ? -1
                : params.ttlMode === 'custom'
                  ? Number(params.customTtl || -1)
                  : Number(e.ttl ?? -1);
            await handleRedisSetKey(cfg, {
              db: params.db,
              key: e.key,
              keyType: e.keyType,
              ttl,
              value: e.isBinary && e.rawBase64 ? e.rawBase64 : e.value,
              inputEncoding: e.isBinary ? 'base64' : undefined,
            });
            imported += 1;
          } catch (err) {
            failed += 1;
            errors.push(`${e.key}: ${err.message}`);
          }
        }
      });
      return { imported, skipped, failed, errors };
    }
    case 'redis_slowlog': {
      const cfg = await resolveConnectionConfig(cid);
      const count = Math.max(1, Math.min(Number(params.count) || 50, 200));
      return withRedis(cfg, params.db, async (r) => {
        const raw = await r.call('SLOWLOG', 'GET', String(count));
        return (Array.isArray(raw) ? raw : []).map((row) => {
          const cmdArr = Array.isArray(row[3]) ? row[3].map(String) : [];
          return {
            id: Number(row[0] || 0),
            timestamp: Number(row[1] || 0),
            durationUs: Number(row[2] || 0),
            command: cmdArr[0] || '',
            args: cmdArr.slice(1),
            clientAddr: String(row[4] || ''),
            clientName: String(row[5] || ''),
          };
        });
      });
    }
    case 'redis_clients': {
      const cfg = await resolveConnectionConfig(cid);
      return withRedis(cfg, params.db, async (r) => {
        const raw = String(await r.call('CLIENT', 'LIST'));
        return raw
          .split(/\r?\n/)
          .filter((l) => l.trim())
          .map((line) => {
            const obj = {};
            for (const part of line.split(/\s+/)) {
              const eq = part.indexOf('=');
              if (eq > 0) obj[part.slice(0, eq)] = part.slice(eq + 1);
            }
            return {
              id: obj.id || '',
              addr: obj.addr || '',
              name: obj.name || '',
              db: obj.db || '0',
              age: obj.age || '0',
              idle: obj.idle || '0',
              flags: obj.flags || '',
              cmd: obj.cmd || '',
              sub: obj.sub || '0',
              psub: obj.psub || '0',
              qbuf: obj.qbuf || '0',
              obl: obj.obl || '0',
              oll: obj.oll || '0',
            };
          });
      });
    }
    case 'redis_publish': {
      const cfg = await resolveConnectionConfig(cid);
      if (cfg.readOnly) throw new Error('该 Redis 连接已开启只读保护');
      return withRedis(cfg, params.db, async (r) => {
        const receivers = Number(await r.publish(String(params.channel || ''), String(params.message ?? '')));
        return { ok: true, receivers };
      });
    }
    case 'redis_exec': {
      const cfg = await resolveConnectionConfig(cid);
      const tokens = tokenizeRedisCli(String(params.command || ''));
      if (tokens.length === 0) throw new Error('命令不能为空');
      const cmd = tokens[0].toUpperCase();
      if (cfg.readOnly && WRITE_REDIS_CMDS.has(cmd)) {
        throw new Error(`该 Redis 连接已开启只读保护，已拦截写入命令 ${cmd}`);
      }
      return withRedis(cfg, params.db, async (r) => {
        const res = await r.call(cmd, ...tokens.slice(1));
        return { command: String(params.command || ''), text: formatRedisReply(res), json: res };
      });
    }
    case 'redis_pubsub_open':
      return openPubSubSession(await resolveConnectionConfig(cid), params);
    case 'redis_pubsub_cmd': {
      const sess = pubsubSessions.get(params.sessionId);
      if (!sess) throw new Error('Pub/Sub 会话已关闭');
      sess.lastTouch = Date.now();
      const chs = Array.isArray(params.channels) ? params.channels.filter(Boolean) : [];
      if (chs.length > 0) {
        if (params.action === 'subscribe') await sess.handle.client.subscribe(...chs);
        else if (params.action === 'unsubscribe') await sess.handle.client.unsubscribe(...chs);
        else if (params.action === 'psubscribe') await sess.handle.client.psubscribe(...chs);
        else if (params.action === 'punsubscribe') await sess.handle.client.punsubscribe(...chs);
      }
      return { ok: true };
    }
    case 'redis_pubsub_poll': {
      const sess = pubsubSessions.get(params.sessionId);
      if (!sess) return { open: false, messages: [] };
      sess.lastTouch = Date.now();
      const waitMs = Math.max(100, Math.min(Number(params.waitMs) || 2500, 10000));
      if (sess.queue.length === 0 && sess.open) {
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, waitMs);
          sess.waiters.push(() => {
            clearTimeout(timer);
            resolve();
          });
        });
      }
      const messages = sess.queue.splice(0, sess.queue.length);
      const err = sess.error;
      sess.error = null;
      return { open: sess.open, messages, ...(err ? { error: err } : {}) };
    }
    case 'redis_pubsub_close': {
      const sess = pubsubSessions.get(params.sessionId);
      if (sess) {
        pubsubSessions.delete(params.sessionId);
        await sess.handle.close().catch(() => {});
      }
      return { ok: true };
    }

    // ── Elasticsearch ──
    case 'es_overview': {
      const cfg = await resolveConnectionConfig(cid);
      const [rootRes, healthRes, statsRes] = await Promise.all([
        esJsonChecked(cfg, 'GET', '/'),
        esJsonChecked(cfg, 'GET', '/_cluster/health').catch(() => ({ bodyJson: {} })),
        esJsonChecked(cfg, 'GET', '/_cluster/stats').catch(() => ({ bodyJson: null })),
      ]);
      const root = rootRes.bodyJson || {};
      const h = healthRes.bodyJson || {};
      const st = statsRes.bodyJson || null;
      return {
        clusterName: String(h.cluster_name || root.cluster_name || ''),
        clusterUuid: String(root.cluster_uuid || ''),
        nodeName: String(root.name || ''),
        version: String(root.version?.number || ''),
        distribution: String(root.version?.distribution || 'elasticsearch'),
        tagline: String(root.tagline || ''),
        status: String(h.status || 'unknown'),
        timedOut: Boolean(h.timed_out),
        numberOfNodes: Number(h.number_of_nodes || st?.nodes?.count?.total || 0),
        numberOfDataNodes: Number(h.number_of_data_nodes || st?.nodes?.count?.data || 0),
        activePrimaryShards: Number(h.active_primary_shards || 0),
        activeShards: Number(h.active_shards || 0),
        relocatingShards: Number(h.relocating_shards || 0),
        initializingShards: Number(h.initializing_shards || 0),
        unassignedShards: Number(h.unassigned_shards || 0),
        indicesCount: Number(st?.indices?.count || 0),
        docsCount: Number(st?.indices?.docs?.count || 0),
        storeSizeBytes: Number(st?.indices?.store?.size_in_bytes || 0),
        clusterStats: st,
        viaTunnel: rootRes.viaTunnel,
      };
    }
    case 'es_nodes': {
      const cfg = await resolveConnectionConfig(cid);
      const [catRes, statsRes] = await Promise.all([
        esJsonChecked(cfg, 'GET', '/_cat/nodes?format=json&h=id,name,ip,node.role,master,heap.percent,ram.percent,cpu,load_1m,disk.used_percent,uptime,version').catch(() => ({ bodyJson: [] })),
        esJsonChecked(cfg, 'GET', '/_nodes/stats/jvm,os,fs').catch(() => ({ bodyJson: { nodes: {} } })),
      ]);
      const statsMap = statsRes.bodyJson?.nodes || {};
      const catRows = Array.isArray(catRes.bodyJson) ? catRes.bodyJson : [];
      return catRows.map((n) => {
        const ns = Object.values(statsMap).find((x) => x?.name === n.name) || {};
        return {
          id: String(n.id || n.name || ''),
          name: String(n.name || ''),
          ip: String(n.ip || ''),
          roles: String(n['node.role'] || ''),
          isMaster: String(n.master || '') === '*',
          heapPercent: n['heap.percent'] !== undefined ? Number(n['heap.percent']) : null,
          heapCurrentBytes: ns?.jvm?.mem?.heap_used_in_bytes ?? null,
          heapMaxBytes: ns?.jvm?.mem?.heap_max_in_bytes ?? null,
          ramPercent: n['ram.percent'] !== undefined ? Number(n['ram.percent']) : null,
          ramCurrentBytes: ns?.os?.mem?.used_in_bytes ?? null,
          ramMaxBytes: ns?.os?.mem?.total_in_bytes ?? null,
          cpuPercent: n.cpu !== undefined ? Number(n.cpu) : null,
          load1m: n.load_1m !== undefined ? Number(n.load_1m) : null,
          diskUsedPercent: n['disk.used_percent'] !== undefined ? Number(n['disk.used_percent']) : null,
          diskUsedBytes: null,
          diskTotalBytes: ns?.fs?.total?.total_in_bytes ?? null,
          diskAvailBytes: ns?.fs?.total?.available_in_bytes ?? null,
          uptime: String(n.uptime || ''),
          version: String(n.version || ''),
        };
      });
    }
    case 'es_list_indices': {
      const cfg = await resolveConnectionConfig(cid);
      const [idxRes, aliasRes] = await Promise.all([
        esJsonChecked(cfg, 'GET', '/_cat/indices?format=json&bytes=b&h=index,uuid,health,status,pri,rep,docs.count,docs.deleted,store.size,pri.store.size,creation.date'),
        esJsonChecked(cfg, 'GET', '/_aliases').catch(() => ({ bodyJson: {} })),
      ]);
      const aliasesMap = aliasRes.bodyJson || {};
      const rows = Array.isArray(idxRes.bodyJson) ? idxRes.bodyJson : [];
      return rows.map((r) => {
        const name = String(r.index || '');
        const alObj = aliasesMap[name]?.aliases || {};
        return {
          index: name,
          uuid: String(r.uuid || ''),
          health: String(r.health || 'unknown'),
          status: String(r.status || 'open'),
          pri: Number(r.pri || 0),
          rep: Number(r.rep || 0),
          docsCount: Number(r['docs.count'] || 0),
          docsDeleted: Number(r['docs.deleted'] || 0),
          storeSizeBytes: Number(r['store.size'] || 0),
          priStoreSizeBytes: Number(r['pri.store.size'] || 0),
          aliases: Object.keys(alObj),
          creationDate: r['creation.date'] ? String(r['creation.date']) : null,
          isSystem: name.startsWith('.'),
        };
      });
    }
    case 'es_get_index_detail': {
      const cfg = await resolveConnectionConfig(cid);
      const idx = encodeURIComponent(String(params.index || ''));
      const [metaRes, statsRes] = await Promise.all([
        esJsonChecked(cfg, 'GET', `/${idx}`),
        esJsonChecked(cfg, 'GET', `/${idx}/_stats`).catch(() => ({ bodyJson: null })),
      ]);
      const entry = metaRes.bodyJson?.[params.index] || Object.values(metaRes.bodyJson || {})[0] || {};
      return {
        index: String(params.index || ''),
        mappings: entry.mappings || {},
        settings: entry.settings || {},
        aliases: entry.aliases || {},
        stats: statsRes.bodyJson || null,
      };
    }
    case 'es_create_index': {
      const cfg = await resolveConnectionConfig(cid);
      const body = params.body || {
        ...(params.settings ? { settings: params.settings } : {}),
        ...(params.mappings ? { mappings: params.mappings } : {}),
        ...(params.aliases ? { aliases: params.aliases } : {}),
      };
      const res = await esJsonChecked(cfg, 'PUT', `/${encodeURIComponent(params.index)}`, body);
      return res.bodyJson || { acknowledged: true };
    }
    case 'es_delete_index': {
      const cfg = await resolveConnectionConfig(cid);
      const res = await esJsonChecked(cfg, 'DELETE', `/${encodeURIComponent(params.index)}`);
      return res.bodyJson || { acknowledged: true };
    }
    case 'es_index_action': {
      const cfg = await resolveConnectionConfig(cid);
      const idx = encodeURIComponent(params.index);
      const res = await esJsonChecked(cfg, 'POST', `/${idx}/_${params.action}`);
      return res.bodyJson || { ok: true };
    }
    case 'es_update_settings': {
      const cfg = await resolveConnectionConfig(cid);
      const res = await esJsonChecked(cfg, 'PUT', `/${encodeURIComponent(params.index)}/_settings`, params.body || {});
      return res.bodyJson || { acknowledged: true };
    }
    case 'es_update_mapping': {
      const cfg = await resolveConnectionConfig(cid);
      const res = await esJsonChecked(cfg, 'PUT', `/${encodeURIComponent(params.index)}/_mapping`, params.body || {});
      return res.bodyJson || { acknowledged: true };
    }
    case 'es_manage_aliases': {
      const cfg = await resolveConnectionConfig(cid);
      const res = await esJsonChecked(cfg, 'POST', '/_aliases', { actions: params.actions || [] });
      return res.bodyJson || { acknowledged: true };
    }
    case 'es_list_shards': {
      const cfg = await resolveConnectionConfig(cid);
      const target = params.index ? `/_cat/shards/${encodeURIComponent(params.index)}` : '/_cat/shards';
      const res = await esJsonChecked(cfg, 'GET', `${target}?format=json&bytes=b&h=index,shard,prirep,state,docs,store,ip,node,unassigned.reason`);
      return (Array.isArray(res.bodyJson) ? res.bodyJson : []).map((s) => ({
        index: String(s.index || ''),
        shard: String(s.shard || ''),
        prirep: String(s.prirep || ''),
        state: String(s.state || ''),
        docs: s.docs !== null && s.docs !== undefined ? Number(s.docs) : null,
        storeBytes: s.store !== null && s.store !== undefined ? Number(s.store) : null,
        ip: s.ip || null,
        node: s.node || null,
        unassignedReason: s['unassigned.reason'] || null,
      }));
    }
    case 'es_search': {
      const cfg = await resolveConnectionConfig(cid);
      const idxPart = params.index ? `/${encodeURIComponent(params.index)}` : '';
      const qs = new URLSearchParams();
      if (params.explain) qs.set('explain', 'true');
      const body = { ...(params.body || { query: { match_all: {} } }) };
      if (params.profile) body.profile = true;
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      const res = await esJsonChecked(cfg, 'POST', `${idxPart}/_search${suffix}`, body);
      const j = res.bodyJson || {};
      const totalObj = j.hits?.total;
      const total = typeof totalObj === 'number' ? totalObj : Number(totalObj?.value || 0);
      const totalRelation = typeof totalObj === 'object' && totalObj?.relation ? String(totalObj.relation) : 'eq';
      return {
        tookMs: Number(j.took || res.elapsedMs),
        timedOut: Boolean(j.timed_out),
        total,
        totalRelation,
        maxScore: j.hits?.max_score ?? null,
        hits: (Array.isArray(j.hits?.hits) ? j.hits.hits : []).map((h) => ({
          _index: String(h._index || ''),
          _id: String(h._id || ''),
          _score: h._score ?? null,
          _source: h._source || {},
          _explanation: h._explanation ?? null,
          sort: h.sort ?? null,
        })),
        aggregations: j.aggregations ?? null,
        profile: j.profile ?? null,
        raw: j,
      };
    }
    case 'es_get_doc': {
      const cfg = await resolveConnectionConfig(cid);
      const res = await esJsonChecked(cfg, 'GET', `/${encodeURIComponent(params.index)}/_doc/${encodeURIComponent(params.id)}`);
      return res.bodyJson || {};
    }
    case 'es_index_doc': {
      const cfg = await resolveConnectionConfig(cid);
      const refresh = params.refresh ? `?refresh=${encodeURIComponent(params.refresh)}` : '?refresh=true';
      const path = params.id
        ? `/${encodeURIComponent(params.index)}/_doc/${encodeURIComponent(params.id)}${refresh}`
        : `/${encodeURIComponent(params.index)}/_doc${refresh}`;
      const res = await esJsonChecked(cfg, params.id ? 'PUT' : 'POST', path, params.source || {});
      return res.bodyJson || {};
    }
    case 'es_update_doc': {
      const cfg = await resolveConnectionConfig(cid);
      const refresh = params.refresh ? `?refresh=${encodeURIComponent(params.refresh)}` : '?refresh=true';
      const res = await esJsonChecked(
        cfg,
        'POST',
        `/${encodeURIComponent(params.index)}/_update/${encodeURIComponent(params.id)}${refresh}`,
        params.body || {},
      );
      return res.bodyJson || {};
    }
    case 'es_delete_doc': {
      const cfg = await resolveConnectionConfig(cid);
      const refresh = params.refresh ? `?refresh=${encodeURIComponent(params.refresh)}` : '?refresh=true';
      const res = await esJsonChecked(
        cfg,
        'DELETE',
        `/${encodeURIComponent(params.index)}/_doc/${encodeURIComponent(params.id)}${refresh}`,
      );
      return res.bodyJson || {};
    }
    case 'es_analyze': {
      const cfg = await resolveConnectionConfig(cid);
      const idxPart = params.index ? `/${encodeURIComponent(params.index)}` : '';
      const body = { text: params.text };
      if (params.analyzer) body.analyzer = params.analyzer;
      if (params.field) body.field = params.field;
      const res = await esJsonChecked(cfg, 'POST', `${idxPart}/_analyze`, body);
      return (res.bodyJson?.tokens || []).map((t) => ({
        token: String(t.token || ''),
        startOffset: Number(t.start_offset || 0),
        endOffset: Number(t.end_offset || 0),
        type: String(t.type || ''),
        position: Number(t.position || 0),
      }));
    }
    case 'es_cat': {
      const cfg = await resolveConnectionConfig(cid);
      const q = params.query ? `&${String(params.query).replace(/^\?/, '')}` : '';
      const res = await esJsonChecked(cfg, 'GET', `/_cat/${encodeURIComponent(params.endpoint)}?format=json${q}`);
      return res.bodyJson ?? res.bodyText;
    }
    case 'es_raw_request': {
      const cfg = await resolveConnectionConfig(cid);
      return esRequest(
        cfg,
        String(params.method || 'GET'),
        String(params.path || '/'),
        params.body,
        params.timeoutSecs ? Number(params.timeoutSecs) * 1000 : undefined,
      );
    }

    default:
      throw new Error(`未知方法: ${method}`);
  }
}

// ─────────────────────────── MCP JSON-RPC Server ───────────────────────────

const MCP_TOOLS = [
  {
    name: 'ops_list_assets',
    description: '列出 Astmora 凭证库中已配置的 SSH、MySQL、PostgreSQL、SQLite、Redis 与 Elasticsearch 资产及分组/标签（零明文凭据）',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'ssh_exec',
    description: '在指定 SSH 主机上执行巡检命令（仅用于只读排查或经用户明确确认的运维操作）',
    inputSchema: {
      type: 'object',
      properties: {
        credential_id: { type: 'string' },
        command: { type: 'string' },
        timeoutSecs: { type: 'integer' },
      },
      required: ['credential_id', 'command'],
    },
  },
  {
    name: 'sftp_list',
    description: '通过 SFTP 列出指定 SSH 主机上的目录文件',
    inputSchema: {
      type: 'object',
      properties: { credential_id: { type: 'string' }, path: { type: 'string' } },
      required: ['credential_id'],
    },
  },
  {
    name: 'sftp_read',
    description: '通过 SFTP 读取指定 SSH 主机上的文本文件内容',
    inputSchema: {
      type: 'object',
      properties: { credential_id: { type: 'string' }, path: { type: 'string' } },
      required: ['credential_id', 'path'],
    },
  },
  {
    name: 'db_list_tables',
    description: '查看指定 SQL 数据库的库列表和表结构概览',
    inputSchema: {
      type: 'object',
      properties: { credential_id: { type: 'string' }, database: { type: 'string' } },
      required: ['credential_id'],
    },
  },
  {
    name: 'db_query',
    description: '对 MySQL / PostgreSQL / SQLite 执行 SQL 查询（遵循只读保护）',
    inputSchema: {
      type: 'object',
      properties: {
        credential_id: { type: 'string' },
        sql: { type: 'string' },
        database: { type: 'string' },
        limit: { type: 'integer' },
      },
      required: ['credential_id', 'sql'],
    },
  },
  {
    name: 'redis_scan',
    description: '按模式扫描 Redis 键列表（含类型与 TTL）',
    inputSchema: {
      type: 'object',
      properties: {
        credential_id: { type: 'string' },
        pattern: { type: 'string' },
        db: { type: 'integer' },
        count: { type: 'integer' },
      },
      required: ['credential_id'],
    },
  },
  {
    name: 'redis_exec',
    description: '在指定 Redis 连接上执行命令（遵循只读保护）',
    inputSchema: {
      type: 'object',
      properties: {
        credential_id: { type: 'string' },
        command: { type: 'string' },
        db: { type: 'integer' },
      },
      required: ['credential_id', 'command'],
    },
  },
  {
    name: 'es_search',
    description: '对 Elasticsearch 执行检索查询',
    inputSchema: {
      type: 'object',
      properties: {
        credential_id: { type: 'string' },
        index: { type: 'string' },
        body: { type: 'object' },
      },
      required: ['credential_id'],
    },
  },
];

async function handleMcp(msg) {
  const id = msg.id ?? null;
  if (msg.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'ops-studio', version: '1.0.0' },
      },
    };
  }
  if (msg.method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
  }
  if (msg.method === 'tools/call') {
    const name = msg.params?.name;
    const args = msg.params?.arguments || {};
    try {
      let data;
      if (name === 'ops_list_assets' || name === 'db_list_connections') {
        const [dbs, basics, sshs] = await Promise.all([
          listVaultCredentials('database').catch(() => []),
          listVaultCredentials('basic_auth').catch(() => []),
          listVaultCredentials('ssh_key').catch(() => []),
        ]);
        const es = basics.filter((c) => (c.system || '').toLowerCase() === 'elasticsearch');
        const sshHosts = sshs.filter((c) => c.system !== 'ssh-vault' && Boolean(c.public_fields?.host));
        data = [...dbs, ...es, ...sshHosts].map((c) => ({
          id: c.id,
          name: c.name,
          driver: c.kind === 'ssh_key' ? 'ssh' : detectDriver(c),
          public_fields: c.public_fields || {},
          tags: c.tags || [],
        }));
      } else {
        data = await dispatchRpc(name, args);
      }
      return {
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] },
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true },
      };
    }
  }
  return { jsonrpc: '2.0', id, result: {} };
}

// ─────────────────────────── HTTP Server ───────────────────────────

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > 16 * 1024 * 1024) {
        req.destroy();
        reject(new Error('请求体超过 16MB 限制'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(new Error(`JSON 解析失败: ${e.message}`));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  if (req.method === 'GET' && url.pathname === '/health') {
    return sendJson(res, 200, { ok: true, service: 'ops-studio', version: '1.0.0' });
  }
  if (req.method === 'POST' && url.pathname === '/rpc') {
    try {
      const body = await readJsonBody(req);
      const result = await dispatchRpc(String(body.method || ''), body.params || {});
      return sendJson(res, 200, { ok: true, result });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err?.message || String(err) });
    }
  }
  if (req.method === 'POST' && url.pathname === '/mcp') {
    try {
      const body = await readJsonBody(req);
      const reply = await handleMcp(body);
      return sendJson(res, 200, reply);
    } catch (err) {
      return sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32603, message: err.message } });
    }
  }
  sendJson(res, 404, { ok: false, error: 'Not Found' });
});

server.listen(PORT, '127.0.0.1', () => {
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : PORT;
  console.log(`[ops-studio] v1.0 listening on http://127.0.0.1:${actualPort}`);
});

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    sshSub.shutdown();
    for (const sess of pubsubSessions.values()) {
      void sess.handle.close().catch(() => {});
    }
    pubsubSessions.clear();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  });
}
