import crypto from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import { Client as SshClient, utils as sshUtils } from 'ssh2';

function toPort(v, fallback = 22) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n <= 65535 ? n : fallback;
}

function shQuote(s) {
  return "'" + String(s || '').replace(/'/g, "'\\''") + "'";
}

function modeToPermString(mode, isDir, isLink) {
  const prefix = isLink ? 'l' : isDir ? 'd' : '-';
  const bits = [0o400, 0o200, 0o100, 0o040, 0o020, 0o010, 0o004, 0o002, 0o001];
  const chars = ['r', 'w', 'x', 'r', 'w', 'x', 'r', 'w', 'x'];
  return prefix + bits.map((b, i) => ((mode & b) ? chars[i] : '-')).join('');
}

export function createSshSubsystem({ resolveVaultCredential, upsertVaultCredential, dialSocks5, dialMeshNode }) {
  const ptySessions = new Map();
  const activeTunnels = new Map();

  async function resolveSshConfig(credId, override = null) {
    let cred = null;
    if (credId) cred = await resolveVaultCredential(credId);
    const pf = { ...(cred?.public_fields || {}) };
    const sec = { ...(cred?.secrets || {}) };

    const linkedId = override?.credentialId !== undefined ? String(override.credentialId || '') : String(pf.credential_id || '');
    let linkedSec = {};
    let linkedPf = {};
    if (linkedId && linkedId !== credId) {
      try {
        const lc = await resolveVaultCredential(linkedId);
        linkedPf = lc.public_fields || {};
        linkedSec = lc.secrets || {};
      } catch {}
    }

    const host = String(override?.host ?? pf.host ?? '').trim();
    const port = toPort(override?.port ?? pf.port, 22);
    const username = String(override?.username ?? pf.username ?? linkedPf.username ?? 'root').trim() || 'root';
    const authKind = String(
      override?.authKind ??
        (linkedId ? 'credential' : sec.private_key ? 'private_key' : sec.password ? 'password' : pf.auth_mode || 'password'),
    );
    const password = String(
      override?.password !== undefined
        ? override.password
        : authKind === 'credential'
          ? linkedSec.password || sec.password || ''
          : sec.password || linkedSec.password || '',
    );
    const privateKey = String(
      override?.privateKey !== undefined
        ? override.privateKey
        : authKind === 'credential'
          ? linkedSec.private_key || sec.private_key || ''
          : sec.private_key || linkedSec.private_key || '',
    );
    const passphrase = String(
      override?.passphrase !== undefined
        ? override.passphrase
        : authKind === 'credential'
          ? linkedSec.passphrase || sec.passphrase || ''
          : sec.passphrase || linkedSec.passphrase || '',
    );
    const defaultDir = String(override?.defaultDir ?? pf.default_dir ?? '').trim();
    const jumpHostAssetId = String(override?.jumpHostAssetId ?? pf.jump_host_id ?? pf.ssh_jump_id ?? '').trim();
    const proxyUrl = String(override?.proxyUrl ?? pf.proxy_url ?? '').trim();
    const meshNodeId = String(override?.meshNodeId ?? override?.mesh_node_id ?? pf.mesh_node_id ?? '').trim();

    return {
      id: credId || '',
      name: cred?.name || host || credId || 'ssh',
      host,
      port,
      username,
      authKind,
      password,
      privateKey,
      passphrase,
      linkedId,
      defaultDir,
      jumpHostAssetId,
      proxyUrl,
      meshNodeId,
      rawCred: cred,
    };
  }

  async function connectSshClient(cfg, opts = {}, depth = 0) {
    if (depth > 3) throw new Error('跳板机嵌套层数超过限制');
    if (!cfg.host) throw new Error('未配置 SSH 主机地址');
    if (!cfg.password && !cfg.privateKey) {
      throw new Error(`主机 '${cfg.name}' 尚未绑定认证凭据（点击右上角「配置/标签/代理」选择复用凭据或填写密码/私钥）`);
    }

    let jumpClient = null;
    let sock = null;
    let viaTunnel = false;

    if (cfg.meshNodeId && typeof dialMeshNode === 'function') {
      const t = await dialMeshNode(cfg.meshNodeId, cfg.host, cfg.port);
      if (t) {
        sock = t.stream;
        viaTunnel = true;
      }
    } else if (cfg.jumpHostAssetId && cfg.jumpHostAssetId !== cfg.id) {
      const jCfg = await resolveSshConfig(cfg.jumpHostAssetId);
      const jConn = await connectSshClient(jCfg, {}, depth + 1);
      jumpClient = jConn;
      viaTunnel = true;
      sock = await new Promise((resolve, reject) => {
        jConn.client.forwardOut('127.0.0.1', 0, cfg.host, cfg.port, (err, stream) => {
          if (err) {
            jConn.close();
            return reject(new Error(`跳板机转发到 ${cfg.host}:${cfg.port} 失败: ${err.message}`));
          }
          resolve(stream);
        });
      });
    } else if (cfg.proxyUrl) {
      const t = await dialSocks5(cfg.proxyUrl, cfg.host, cfg.port);
      sock = t.stream;
      viaTunnel = true;
    }

    return new Promise((resolve, reject) => {
      const client = new SshClient();
      let settled = false;
      let hostKeyType = '';
      let hostFingerprint = '';
      const cleanup = () => {
        try { client.end(); } catch {}
        try { sock?.destroy(); } catch {}
        try { jumpClient?.close(); } catch {}
      };
      client.on('error', (err) => {
        if (!settled) {
          settled = true;
          cleanup();
          reject(new Error(`SSH 连接 ${cfg.username}@${cfg.host}:${cfg.port} 失败: ${err.message}`));
        }
      });
      client.on('keyboard-interactive', (name, instructions, _lang, prompts, finish) => {
        if (opts.onKeyboardInteractive) {
          opts.onKeyboardInteractive(name, instructions, prompts, finish);
        } else if (cfg.password) {
          finish(prompts.map(() => cfg.password));
        } else {
          finish(prompts.map(() => ''));
        }
      });
      client.on('ready', () => {
        if (settled) return;
        settled = true;
        resolve({ client, viaTunnel, keyType: hostKeyType, fingerprint: hostFingerprint, close: cleanup });
      });

      const connectCfg = {
        username: cfg.username,
        readyTimeout: 15000,
        keepaliveInterval: 15000,
        tryKeyboard: true,
        hostVerifier: (key) => {
          if (Buffer.isBuffer(key)) {
            hostFingerprint = 'SHA256:' + crypto.createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
            try {
              const len = key.readUInt32BE(0);
              if (len > 0 && len < 64 && 4 + len <= key.length) {
                hostKeyType = key.subarray(4, 4 + len).toString('utf8');
              }
            } catch {}
          }
          return true;
        },
      };
      if (sock) connectCfg.sock = sock;
      else { connectCfg.host = cfg.host; connectCfg.port = cfg.port; }
      if (cfg.privateKey) {
        connectCfg.privateKey = cfg.privateKey;
        if (cfg.passphrase) connectCfg.passphrase = cfg.passphrase;
      }
      if (cfg.password) connectCfg.password = cfg.password;
      client.connect(connectCfg);
    });
  }

  function runExec(client, command, timeoutMs = 30000, maxBytes = 2 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
      const started = Date.now();
      client.exec(command, (err, stream) => {
        if (err) return reject(err);
        const outChunks = [];
        const errChunks = [];
        let outLen = 0;
        let errLen = 0;
        let truncated = false;
        let done = false;
        const timer = setTimeout(() => {
          if (!done) { done = true; try { stream.close(); } catch {} reject(new Error(`命令超时 (${Math.round(timeoutMs / 1000)}s)`)); }
        }, timeoutMs);
        stream.on('data', (c) => { if (outLen < maxBytes) { outChunks.push(c); outLen += c.length; } else truncated = true; });
        stream.stderr.on('data', (c) => { if (errLen < maxBytes) { errChunks.push(c); errLen += c.length; } else truncated = true; });
        stream.on('close', (code) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve({
            stdout: Buffer.concat(outChunks).toString('utf8'),
            stderr: Buffer.concat(errChunks).toString('utf8'),
            exitCode: typeof code === 'number' ? code : 0,
            truncated,
            elapsedMs: Date.now() - started,
          });
        });
      });
    });
  }

  async function withSsh(credId, fn, override = null) {
    const cfg = await resolveSshConfig(credId, override);
    const conn = await connectSshClient(cfg);
    try { return await fn(conn, cfg); } finally { conn.close(); }
  }

  function openSftp(client) {
    return new Promise((resolve, reject) => client.sftp((err, sftp) => (err ? reject(err) : resolve(sftp))));
  }

  function pushPtyFrame(sess, kind, data) {
    sess.frames.push({ kind, data });
    if (sess.frames.length > 400) sess.frames.splice(0, sess.frames.length - 400);
    while (sess.waiters.length > 0) sess.waiters.shift()();
  }

  async function openPtySession(params) {
    const credId = params.credential_id;
    const cols = Number(params.cols) || 120;
    const rows = Number(params.rows) || 32;
    const term = String(params.term || 'xterm-256color');
    const sid = `pty_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const cfg = await resolveSshConfig(credId);
    const sess = { id: sid, open: true, conn: null, stream: null, frames: [], waiters: [], pendingAuthFinish: null, lastTouch: Date.now() };
    ptySessions.set(sid, sess);
    pushPtyFrame(sess, 'json', JSON.stringify({ type: 'connecting', host: cfg.host, port: cfg.port, username: cfg.username, viaTunnel: Boolean(cfg.meshNodeId || cfg.jumpHostAssetId || cfg.proxyUrl) }));

    void (async () => {
      try {
        const conn = await connectSshClient(cfg, {
          onKeyboardInteractive: (name, instructions, prompts, finish) => {
            const allPwd = prompts.length === 1 && cfg.password && /password/i.test(prompts[0].prompt || '') && !/code|otp|token|verif/i.test(prompts[0].prompt || '');
            if (allPwd) { finish([cfg.password]); return; }
            sess.pendingAuthFinish = finish;
            pushPtyFrame(sess, 'json', JSON.stringify({ type: 'auth_challenge', name: name || '', instructions: instructions || '', prompts: prompts.map((p) => ({ prompt: p.prompt || '', echo: Boolean(p.echo) })) }));
          },
        });
        if (!sess.open) { conn.close(); return; }
        sess.conn = conn;
        conn.client.shell({ cols, rows, term }, (err, stream) => {
          if (err) {
            pushPtyFrame(sess, 'json', JSON.stringify({ type: 'error', message: `打开 PTY 失败: ${err.message}` }));
            sess.open = false;
            conn.close();
            return;
          }
          sess.stream = stream;
          pushPtyFrame(sess, 'json', JSON.stringify({ type: 'ready', host: cfg.host, port: cfg.port, username: cfg.username, fingerprint: conn.fingerprint, keyType: conn.keyType, viaTunnel: conn.viaTunnel }));
          if (cfg.defaultDir) stream.write(`cd ${shQuote(cfg.defaultDir)}\n`);
          stream.on('data', (c) => pushPtyFrame(sess, 'bin', Buffer.from(c).toString('base64')));
          stream.stderr?.on('data', (c) => pushPtyFrame(sess, 'bin', Buffer.from(c).toString('base64')));
          stream.on('close', (code) => {
            pushPtyFrame(sess, 'json', JSON.stringify({ type: 'exit', exitCode: typeof code === 'number' ? code : 0 }));
            sess.open = false;
            conn.close();
          });
        });
      } catch (err) {
        pushPtyFrame(sess, 'json', JSON.stringify({ type: 'error', message: err?.message || String(err) }));
        sess.open = false;
      }
    })();
    return { sessionId: sid };
  }

  setInterval(() => {
    const now = Date.now();
    for (const [sid, sess] of ptySessions.entries()) {
      if (now - sess.lastTouch > 120_000) {
        ptySessions.delete(sid);
        sess.open = false;
        try { sess.stream?.close(); } catch {}
        try { sess.conn?.close(); } catch {}
      }
    }
  }, 25_000).unref();

  async function buildSshConfigBlock(credId) {
    const cfg = await resolveSshConfig(credId);
    return {
      host: cfg.host,
      port: cfg.port,
      username: cfg.username,
      authKind: cfg.authKind,
      hasPassword: Boolean(cfg.password),
      hasPrivateKey: Boolean(cfg.privateKey),
      hasPassphrase: Boolean(cfg.passphrase),
      mfaPrimaryAuth: 'password',
      hasTotpSecret: false,
      credentialId: cfg.linkedId || null,
      defaultDir: cfg.defaultDir,
      jumpHostAssetId: cfg.jumpHostAssetId || null,
      proxyUrl: cfg.proxyUrl,
      configured: Boolean(cfg.host && (cfg.password || cfg.privateKey || cfg.linkedId)),
    };
  }

  async function saveSshPatch(cur, pf, secrets, removeSecrets, s) {
    if (s.host !== undefined) pf.host = String(s.host);
    if (s.port !== undefined) pf.port = String(s.port);
    if (s.username !== undefined) pf.username = String(s.username);
    if (s.authKind !== undefined) pf.auth_mode = String(s.authKind);
    if (s.defaultDir !== undefined) { if (s.defaultDir) pf.default_dir = String(s.defaultDir); else delete pf.default_dir; }
    if (s.credentialId !== undefined) { if (s.credentialId) pf.credential_id = String(s.credentialId); else delete pf.credential_id; }
    if (s.jumpHostAssetId !== undefined) { if (s.jumpHostAssetId) { pf.jump_host_id = String(s.jumpHostAssetId); pf.ssh_jump_id = String(s.jumpHostAssetId); } else { delete pf.jump_host_id; delete pf.ssh_jump_id; } }
    if (s.proxyUrl !== undefined) { if (s.proxyUrl) pf.proxy_url = String(s.proxyUrl); else delete pf.proxy_url; }
    if (s.clearPassword) removeSecrets.push('password'); else if (s.password) secrets.password = String(s.password);
    if (s.clearPrivateKey) removeSecrets.push('private_key'); else if (s.privateKey) secrets.private_key = String(s.privateKey);
    if (s.clearPassphrase) removeSecrets.push('passphrase'); else if (s.passphrase) secrets.passphrase = String(s.passphrase);
  }

  async function handleRpc(method, params, cid) {
    switch (method) {
      case 'ssh_test': {
        const started = Date.now();
        return withSsh(cid || undefined, async ({ client, viaTunnel, fingerprint }) => {
          const r = await runExec(client, 'uname -srm', 8000);
          return { ok: true, latencyMs: Date.now() - started, version: r.stdout.trim() || 'SSH', message: `SSH 连接成功 (${fingerprint || 'OK'})`, viaTunnel };
        }, params.ssh || null);
      }
      case 'ssh_pty_open': return openPtySession(params);
      case 'ssh_pty_write': {
        const sess = ptySessions.get(params.sessionId);
        if (!sess || !sess.stream) return { ok: false };
        sess.lastTouch = Date.now();
        if (params.base64) sess.stream.write(Buffer.from(String(params.base64), 'base64'));
        else if (params.data !== undefined) sess.stream.write(String(params.data));
        return { ok: true };
      }
      case 'ssh_pty_resize': {
        const sess = ptySessions.get(params.sessionId);
        if (sess?.stream) { sess.lastTouch = Date.now(); sess.stream.setWindow(Number(params.rows) || 32, Number(params.cols) || 120, 0, 0); }
        return { ok: true };
      }
      case 'ssh_pty_auth_response': {
        const sess = ptySessions.get(params.sessionId);
        if (sess?.pendingAuthFinish) { const fn = sess.pendingAuthFinish; sess.pendingAuthFinish = null; fn(Array.isArray(params.responses) ? params.responses.map(String) : []); }
        return { ok: true };
      }
      case 'ssh_pty_auth_cancel': {
        const sess = ptySessions.get(params.sessionId);
        if (sess?.pendingAuthFinish) { const fn = sess.pendingAuthFinish; sess.pendingAuthFinish = null; fn([]); }
        return { ok: true };
      }
      case 'ssh_pty_poll': {
        const sess = ptySessions.get(params.sessionId);
        if (!sess) return { open: false, frames: [] };
        sess.lastTouch = Date.now();
        const waitMs = Math.max(50, Math.min(Number(params.waitMs) || 3500, 10000));
        if (sess.frames.length === 0 && sess.open) {
          await new Promise((resolve) => {
            const timer = setTimeout(resolve, waitMs);
            sess.waiters.push(() => { clearTimeout(timer); setTimeout(resolve, 8); });
          });
        }
        const frames = sess.frames.splice(0, sess.frames.length);
        if (!sess.open && sess.frames.length === 0) ptySessions.delete(params.sessionId);
        return { open: sess.open, frames };
      }
      case 'ssh_pty_close': {
        const sess = ptySessions.get(params.sessionId);
        if (sess) {
          ptySessions.delete(params.sessionId);
          sess.open = false;
          while (sess.waiters.length > 0) sess.waiters.shift()();
          try { sess.stream?.close(); } catch {}
          try { sess.conn?.close(); } catch {}
        }
        return { ok: true };
      }
      case 'ssh_exec':
        return withSsh(cid, ({ client }) => runExec(client, String(params.command || ''), (Number(params.timeoutSecs) || 30) * 1000));
      case 'ssh_batch_exec': {
        const ids = Array.isArray(params.assetIds) ? params.assetIds.map(String) : [];
        const command = String(params.command || '');
        const timeoutMs = (Number(params.timeoutSecs) || 30) * 1000;
        return Promise.all(
          ids.map(async (id) => {
            const started = Date.now();
            try {
              const res = await withSsh(id, ({ client }, cfg) => runExec(client, command, timeoutMs).then((r) => ({ ...r, assetName: cfg.name })));
              return { assetId: id, assetName: res.assetName, ok: res.exitCode === 0, exitCode: res.exitCode, stdout: res.stdout, stderr: res.stderr, error: null, elapsedMs: res.elapsedMs };
            } catch (err) {
              return { assetId: id, assetName: id, ok: false, exitCode: -1, stdout: '', stderr: '', error: err?.message || String(err), elapsedMs: Date.now() - started };
            }
          }),
        );
      }
      case 'ssh_keygen': {
        const alg = params.algorithm === 'rsa4096' ? 'rsa' : 'ed25519';
        const kp = sshUtils.generateKeyPairSync(alg, { ...(alg === 'rsa' ? { bits: 4096 } : {}), comment: String(params.comment || 'astmora-ssh'), ...(params.passphrase ? { passphrase: String(params.passphrase) } : {}) });
        const fp = 'SHA256:' + crypto.createHash('sha256').update(kp.public).digest('base64').replace(/=+$/, '');
        return { algorithm: alg === 'rsa' ? 'rsa4096' : 'ed25519', privateKey: kp.private, publicKey: kp.public, fingerprint: fp };
      }
      case 'ssh_deploy_key': {
        const pubKey = String(params.publicKey || '').trim();
        if (!pubKey) throw new Error('缺少公钥内容');
        return withSsh(cid, async ({ client }) => {
          const cmd = `mkdir -p ~/.ssh && chmod 700 ~/.ssh && touch ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys && (grep -qxF ${shQuote(pubKey)} ~/.ssh/authorized_keys && echo ALREADY || (printf '%s\\n' ${shQuote(pubKey)} >> ~/.ssh/authorized_keys && echo ADDED))`;
          const r = await runExec(client, cmd, 15000);
          const already = r.stdout.includes('ALREADY');
          return { installed: true, alreadyPresent: already, publicKey: pubKey, fingerprint: '', message: already ? '公钥已存在' : '公钥已部署' };
        });
      }
      case 'ssh_metrics':
        return withSsh(cid, async ({ client }) => {
          const cmd = [
            "awk '/^cpu /{t=$2+$3+$4+$5+$6+$7+$8; print t, $5; exit}' /proc/stat",
            "echo '---'",
            "awk '/MemTotal:/{t=$2} /MemAvailable:/{a=$2} END{print t*1024, (t-a)*1024}' /proc/meminfo",
            "echo '---'",
            "awk 'NR>2 && $1 !~ /^lo:/ {rx+=$2; tx+=$10} END{print rx+0, tx+0}' /proc/net/dev",
            "echo '---'",
            "awk '{r+=$6*512; w+=$10*512} END{print r+0, w+0}' /proc/diskstats 2>/dev/null || echo '0 0'",
            "echo '---'",
            "awk '{print $1}' /proc/loadavg",
          ].join('; ');
          const r = await runExec(client, cmd, 8000);
          const parts = r.stdout.split('---').map((s) => s.trim());
          const [cpuT, cpuI] = (parts[0] || '0 0').split(/\s+/).map(Number);
          const [memT, memU] = (parts[1] || '0 0').split(/\s+/).map(Number);
          const [netRx, netTx] = (parts[2] || '0 0').split(/\s+/).map(Number);
          const [diskR, diskW] = (parts[3] || '0 0').split(/\s+/).map(Number);
          return { cpuTotal: cpuT || 0, cpuIdle: cpuI || 0, memTotalBytes: memT || 0, memUsedBytes: memU || 0, memPercent: memT > 0 ? Math.round((memU / memT) * 1000) / 10 : 0, netRxBytes: netRx || 0, netTxBytes: netTx || 0, diskReadBytes: diskR || 0, diskWriteBytes: diskW || 0, load1: Number((parts[4] || '0').split(/\s+/)[0]) || 0, timestampMs: Date.now() };
        });
      case 'ssh_telemetry':
        return withSsh(cid, async ({ client, keyType, fingerprint }) => {
          const script = [
            'hostname', "echo '===SEP==='",
            "grep -E '^(PRETTY_NAME)=' /etc/os-release 2>/dev/null | cut -d= -f2 | tr -d '\"' || uname -s", "echo '===SEP==='",
            'uname -r', "echo '===SEP==='", 'uname -m', "echo '===SEP==='",
            "awk '{print int($1)}' /proc/uptime 2>/dev/null || echo 0", "echo '===SEP==='",
            'nproc 2>/dev/null || echo 1', "echo '===SEP==='",
            'cat /proc/loadavg 2>/dev/null || echo "0 0 0"', "echo '===SEP==='",
            "awk '/MemTotal:/{mt=$2} /MemAvailable:/{ma=$2} /SwapTotal:/{st=$2} /SwapFree:/{sf=$2} END{print mt*1024, (mt-ma)*1024, st*1024, (st-sf)*1024}' /proc/meminfo", "echo '===SEP==='",
            "df -B1 -x tmpfs -x devtmpfs -x squashfs 2>/dev/null | tail -n +2", "echo '===SEP==='",
            "ps -eo pid,user,%cpu,%mem,comm --sort=-%cpu 2>/dev/null | head -n 16 | tail -n +2", "echo '===SEP==='",
            "ss -tuln 2>/dev/null | awk 'NR>1 && $1 ~ /tcp/ {print $5}' | head -n 30",
          ].join('; ');
          const r = await runExec(client, script, 12000);
          const p = r.stdout.split('===SEP===').map((s) => s.trim());
          const loads = (p[6] || '0 0 0').split(/\s+/).map(Number);
          const mem = (p[7] || '0 0 0 0').split(/\s+/).map(Number);
          const disks = (p[8] || '').split(/\r?\n/).filter((l) => l.trim()).map((l) => { const c = l.trim().split(/\s+/); return { filesystem: c[0] || '', totalBytes: Number(c[1]) || 0, usedBytes: Number(c[2]) || 0, availBytes: Number(c[3]) || 0, usePercent: Number(String(c[4] || '0').replace('%', '')) || 0, mountPoint: c[5] || '' }; });
          const topProcesses = (p[9] || '').split(/\r?\n/).filter((l) => l.trim()).map((l) => { const c = l.trim().split(/\s+/); return { pid: Number(c[0]) || 0, user: c[1] || '', cpuPercent: c[2] || '0', memPercent: c[3] || '0', command: c.slice(4).join(' ') }; });
          const listenPorts = [];
          const seen = new Set();
          for (const line of (p[10] || '').split(/\r?\n/)) { const m = /^(.*):(\d+)$/.exec(line.trim()); if (m && !seen.has(line.trim())) { seen.add(line.trim()); listenPorts.push({ localAddr: m[1], port: Number(m[2]) }); } }
          return { hostname: p[0] || '', osName: p[1] || 'Linux', kernel: p[2] || '', arch: p[3] || '', uptimeSeconds: Number(p[4]) || 0, cpuCores: Number(p[5]) || 1, load1: loads[0] || 0, load5: loads[1] || 0, load15: loads[2] || 0, memTotalBytes: mem[0] || 0, memUsedBytes: mem[1] || 0, swapTotalBytes: mem[2] || 0, swapUsedBytes: mem[3] || 0, disks, topProcesses, listenPorts, keyType: keyType || 'ssh', fingerprint: fingerprint || '', collectedAt: new Date().toISOString() };
        });
      case 'ssh_processes':
        return withSsh(cid, async ({ client }) => {
          const r = await runExec(client, 'ps -eo pid,ppid,user,%cpu,%mem,rss,stat,etime,args --sort=-%cpu | head -n 81 | tail -n +2', 10000);
          return r.stdout.split(/\r?\n/).filter((l) => l.trim()).map((line) => { const c = line.trim().split(/\s+/); return { pid: Number(c[0]) || 0, ppid: Number(c[1]) || 0, user: c[2] || '', cpuPercent: Number(c[3]) || 0, memPercent: Number(c[4]) || 0, rssKb: Number(c[5]) || 0, stat: c[6] || '', elapsed: c[7] || '', command: c.slice(8).join(' ') }; });
        });
      case 'ssh_kill_process': {
        const pid = Number(params.pid); const sig = String(params.signal || 'TERM').toUpperCase();
        if (!Number.isInteger(pid) || pid <= 1) throw new Error('无效 PID');
        if (!['TERM', 'KILL', 'HUP', 'INT'].includes(sig)) throw new Error('无效信号');
        return withSsh(cid, async ({ client }) => { const r = await runExec(client, `kill -${sig} ${pid}`, 8000); if (r.exitCode !== 0) throw new Error(r.stderr || 'kill 失败'); return { ok: true, message: `已发送 SIG${sig} 到 PID ${pid}` }; });
      }
      case 'ssh_services':
        return withSsh(cid, async ({ client }) => {
          const r = await runExec(client, 'command -v systemctl >/dev/null 2>&1 && systemctl list-units --type=service --all --no-pager --no-legend --plain | head -n 120 || echo "__NO_SYSTEMD__"', 10000);
          if (r.stdout.includes('__NO_SYSTEMD__')) return { available: false, message: '未安装 systemd', units: [] };
          return { available: true, units: r.stdout.split(/\r?\n/).filter((l) => l.trim()).map((line) => { const c = line.trim().split(/\s+/); return { unit: c[0] || '', load: c[1] || '', active: c[2] || '', sub: c[3] || '', description: c.slice(4).join(' ') }; }) };
        });
      case 'ssh_service_action': {
        const unit = String(params.unit || '').trim(); const action = String(params.action || '').trim();
        if (!/^[a-zA-Z0-9_.@-]+$/.test(unit)) throw new Error('无效 unit');
        if (!['start', 'stop', 'restart', 'reload', 'enable', 'disable'].includes(action)) throw new Error('无效操作');
        return withSsh(cid, async ({ client }) => { const r = await runExec(client, `systemctl ${action} ${shQuote(unit)}`, 15000); if (r.exitCode !== 0) throw new Error(r.stderr || '操作失败'); return { ok: true, message: `systemctl ${action} ${unit} 成功` }; });
      }
      case 'ssh_docker_containers':
        return withSsh(cid, async ({ client }) => {
          const r = await runExec(client, `command -v docker >/dev/null 2>&1 && docker ps -a --format '{{.ID}}\\t{{.Names}}\\t{{.Image}}\\t{{.State}}\\t{{.Status}}\\t{{.Ports}}\\t{{.RunningFor}}' || echo '__NO_DOCKER__'`, 10000);
          if (r.stdout.includes('__NO_DOCKER__')) return { available: false, message: '未安装 Docker', containers: [] };
          if (r.exitCode !== 0) return { available: false, message: r.stderr.trim() || 'Docker 不可用', containers: [] };
          return { available: true, containers: r.stdout.split(/\r?\n/).filter((l) => l.trim()).map((line) => { const c = line.split('\t'); return { id: c[0] || '', name: c[1] || '', image: c[2] || '', state: c[3] || '', status: c[4] || '', ports: c[5] || '', runningFor: c[6] || '' }; }) };
        });
      case 'ssh_docker_action': {
        const id = String(params.containerId || '').trim(); const action = String(params.action || '').trim();
        if (!/^[a-zA-Z0-9_.-]+$/.test(id)) throw new Error('无效容器 ID');
        if (!['start', 'stop', 'restart', 'pause', 'unpause', 'rm'].includes(action)) throw new Error('无效操作');
        return withSsh(cid, async ({ client }) => { const r = await runExec(client, `docker ${action} ${shQuote(id)}`, 20000); if (r.exitCode !== 0) throw new Error(r.stderr || '操作失败'); return { ok: true, message: `docker ${action} ${id} 成功` }; });
      }
      case 'ssh_list_tunnels':
        return Array.from(activeTunnels.values()).filter((t) => !cid || t.summary.assetId === cid).map((t) => t.summary);
      case 'ssh_create_tunnel': {
        const cfg = await resolveSshConfig(cid);
        const conn = await connectSshClient(cfg);
        const mode = String(params.mode || 'local');
        if (mode !== 'local') { conn.close(); throw new Error('暂仅支持 local 本地端口转发'); }
        const localHost = String(params.localHost || '127.0.0.1');
        const localPort = Number(params.localPort || 0);
        const remoteHost = String(params.remoteHost || '127.0.0.1');
        const remotePort = Number(params.remotePort || 0);
        const tid = `tun_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        const summary = { id: tid, assetId: cid, assetName: cfg.name, mode, localHost, localPort, remoteHost, remotePort, activeConnections: 0, bytesTransferred: 0, createdAt: new Date().toISOString() };
        const srv = net.createServer((localSock) => {
          summary.activeConnections += 1;
          conn.client.forwardOut(localHost, localSock.remotePort || 0, remoteHost, remotePort, (err, rs) => {
            if (err) { localSock.destroy(); summary.activeConnections = Math.max(0, summary.activeConnections - 1); return; }
            localSock.on('data', (c) => { summary.bytesTransferred += c.length; });
            rs.on('data', (c) => { summary.bytesTransferred += c.length; });
            localSock.pipe(rs).pipe(localSock);
            localSock.once('close', () => { rs.destroy(); summary.activeConnections = Math.max(0, summary.activeConnections - 1); });
            rs.once('close', () => localSock.destroy());
          });
        });
        await new Promise((resolve, reject) => { srv.once('error', reject); srv.listen(localPort, localHost, () => { const a = srv.address(); if (a && typeof a === 'object') summary.localPort = a.port; resolve(); }); });
        activeTunnels.set(tid, { summary, close: () => { try { srv.close(); } catch {} conn.close(); } });
        return summary;
      }
      case 'ssh_stop_tunnel': {
        const item = activeTunnels.get(params.tunnelId);
        if (item) { activeTunnels.delete(params.tunnelId); item.close(); }
        return { ok: true };
      }
      case 'sftp_list':
        return withSsh(cid, async ({ client }) => {
          const sftp = await openSftp(client);
          const reqPath = String(params.path || '.').trim() || '.';
          const cwd = await new Promise((res, rej) => sftp.realpath(reqPath, (e, a) => (e ? rej(e) : res(a))));
          const list = await new Promise((res, rej) => sftp.readdir(cwd, (e, items) => (e ? rej(e) : res(items || []))));
          const entries = list.map((item) => {
            const mode = Number(item.attrs?.mode || 0);
            const isDir = (mode & 0o170000) === 0o040000;
            const isLink = (mode & 0o170000) === 0o120000;
            return { name: item.filename, path: cwd === '/' ? `/${item.filename}` : `${cwd}/${item.filename}`, kind: isLink ? 'symlink' : isDir ? 'dir' : 'file', size: Number(item.attrs?.size || 0), permissions: modeToPermString(mode, isDir, isLink), mode: mode & 0o7777, modifiedAt: item.attrs?.mtime ? Number(item.attrs.mtime) : null, uid: item.attrs?.uid ?? null, gid: item.attrs?.gid ?? null };
          });
          entries.sort((a, b) => (a.kind === 'dir' && b.kind !== 'dir' ? -1 : a.kind !== 'dir' && b.kind === 'dir' ? 1 : a.name.localeCompare(b.name)));
          return { cwd, entries };
        });
      case 'sftp_read':
        return withSsh(cid, async ({ client }) => {
          const sftp = await openSftp(client);
          const fp = String(params.path || '');
          const st = await new Promise((res, rej) => sftp.stat(fp, (e, s) => (e ? rej(e) : res(s))));
          if (st.size > 2 * 1024 * 1024) throw new Error('文件超过 2MB 预览上限，请下载查看');
          const buf = await new Promise((res, rej) => { const ch = []; const rs = sftp.createReadStream(fp); rs.on('data', (c) => ch.push(c)); rs.on('error', rej); rs.on('end', () => res(Buffer.concat(ch))); });
          const text = buf.toString('utf8');
          const isBinary = buf.includes(0) || Buffer.compare(Buffer.from(text, 'utf8'), buf) !== 0;
          return { path: fp, size: buf.length, isBinary, content: isBinary ? null : text, modifiedAt: st.mtime ? Number(st.mtime) : null };
        });
      case 'sftp_write':
        return withSsh(cid, async ({ client }) => {
          const sftp = await openSftp(client);
          const fp = String(params.path || '');
          const buf = Buffer.from(String(params.content ?? ''), 'utf8');
          await new Promise((res, rej) => { const ws = sftp.createWriteStream(fp); ws.on('error', rej); ws.on('close', res); ws.end(buf); });
          return { path: fp, bytesWritten: buf.length };
        });
      case 'sftp_upload':
        return withSsh(cid, async ({ client }) => {
          const sftp = await openSftp(client);
          const fp = String(params.path || '');
          const buf = Buffer.from(String(params.base64 || ''), 'base64');
          await new Promise((res, rej) => { const ws = sftp.createWriteStream(fp); ws.on('error', rej); ws.on('close', res); ws.end(buf); });
          return { path: fp, bytesWritten: buf.length };
        });
      case 'sftp_download':
        return withSsh(cid, async ({ client }) => {
          const sftp = await openSftp(client);
          const fp = String(params.path || '');
          const st = await new Promise((res, rej) => sftp.stat(fp, (e, s) => (e ? rej(e) : res(s))));
          if (st.size > 12 * 1024 * 1024) throw new Error('单次下载上限 12MB');
          const buf = await new Promise((res, rej) => { const ch = []; const rs = sftp.createReadStream(fp); rs.on('data', (c) => ch.push(c)); rs.on('error', rej); rs.on('end', () => res(Buffer.concat(ch))); });
          return { base64: buf.toString('base64'), filename: path.posix.basename(fp) || 'download' };
        });
      case 'sftp_download_archive':
        return withSsh(cid, async ({ client }) => {
          const paths = Array.isArray(params.paths) ? params.paths.map(String).filter(Boolean) : [];
          if (!paths.length) throw new Error('未选择文件');
          const r = await runExec(client, `tar -czf - ${paths.map(shQuote).join(' ')} | base64 -w 0`, 30000, 16 * 1024 * 1024);
          if (r.exitCode !== 0) throw new Error(r.stderr || '打包失败');
          return { base64: r.stdout.trim(), filename: `archive-${Date.now()}.tar.gz` };
        });
      case 'sftp_mkdir':
        return withSsh(cid, async ({ client }) => { const sftp = await openSftp(client); await new Promise((res, rej) => sftp.mkdir(String(params.path || ''), (e) => (e ? rej(e) : res()))); return { ok: true }; });
      case 'sftp_rename':
        return withSsh(cid, async ({ client }) => { const sftp = await openSftp(client); await new Promise((res, rej) => sftp.rename(String(params.oldPath || ''), String(params.newPath || ''), (e) => (e ? rej(e) : res()))); return { ok: true }; });
      case 'sftp_chmod':
        return withSsh(cid, async ({ client }) => { const sftp = await openSftp(client); await new Promise((res, rej) => sftp.chmod(String(params.path || ''), parseInt(String(params.mode || '644'), 8), (e) => (e ? rej(e) : res()))); return { ok: true }; });
      case 'sftp_delete':
        return withSsh(cid, async ({ client }) => {
          const target = String(params.path || '');
          if (!target || target === '/') throw new Error('禁止删除根目录');
          if (params.isDir) { const r = await runExec(client, `rm -rf -- ${shQuote(target)}`, 15000); if (r.exitCode !== 0) throw new Error(r.stderr || '删除失败'); }
          else { const sftp = await openSftp(client); await new Promise((res, rej) => sftp.unlink(target, (e) => (e ? rej(e) : res()))); }
          return { ok: true };
        });
      case 'sftp_extract':
        return withSsh(cid, async ({ client }) => {
          const fp = String(params.path || '');
          const dest = String(params.destDir || path.posix.dirname(fp) || '.');
          let cmd;
          if (/\.(tar\.gz|tgz)$/i.test(fp)) cmd = `tar -xzf ${shQuote(fp)} -C ${shQuote(dest)}`;
          else if (/\.tar\.xz$/i.test(fp)) cmd = `tar -xJf ${shQuote(fp)} -C ${shQuote(dest)}`;
          else if (/\.tar$/i.test(fp)) cmd = `tar -xf ${shQuote(fp)} -C ${shQuote(dest)}`;
          else if (/\.zip$/i.test(fp)) cmd = `unzip -o ${shQuote(fp)} -d ${shQuote(dest)}`;
          else throw new Error('暂仅支持 .tar.gz / .tgz / .tar.xz / .tar / .zip');
          const r = await runExec(client, cmd, 30000);
          if (r.exitCode !== 0) throw new Error(r.stderr || '解压失败');
          return { ok: true, message: `已解压到 ${dest}` };
        });
      default:
        return undefined;
    }
  }

  function shutdown() {
    for (const sess of ptySessions.values()) {
      sess.open = false;
      try { sess.stream?.close(); } catch {}
      try { sess.conn?.close(); } catch {}
    }
    ptySessions.clear();
    for (const t of activeTunnels.values()) t.close();
    activeTunnels.clear();
  }

  return { handleRpc, buildSshConfigBlock, saveSshPatch, shutdown };
}
