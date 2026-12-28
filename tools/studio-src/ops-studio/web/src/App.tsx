import * as React from 'react';
import {
  CheckCircle2,
  Copy,
  Database,
  Edit3,
  ExternalLink,
  Files,
  FolderInput,
  KeyRound,
  LayoutGrid,
  Loader2,
  Lock,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  PlugZap,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  Tag,
  Terminal,
  Trash2,
  Unlock,
  X,
  XCircle,
} from 'lucide-react';
import { AssetContextMenu, type ContextMenuEntry } from './components/desktop/AssetContextMenu';
import { ElasticsearchWorkbench } from './components/ElasticsearchWorkbench';
import { MysqlWorkbench } from './components/MysqlWorkbench';
import { RedisWorkbench } from './components/RedisWorkbench';
import { SshClusterWorkbench } from './components/SshClusterWorkbench';
import { SshWorkbench } from './components/SshWorkbench';
import { Badge } from './components/ui/badge';
import { Button } from './components/ui/button';
import { Dialog } from './components/ui/dialog';
import { Input, Label, Select } from './components/ui/input';
import { applyAstmoraTheme, type AstmoraThemeSnapshot } from './lib/astmoraTheme';
import type { AssetGroupSummary } from './lib/groupsApi';
import {
  formatOpsError,
  getAstmora,
  onStudioConfigChanged,
  opsApi,
  type AstmoraVaultCredential,
  type MeshNodeView,
  type OpsAssetRef,
  type OpsCredentialView,
} from './lib/opsApi';
import { copyTextSafe, safeStorage } from './lib/safeStorage';
import { getTagColorStyle, parseTagInput } from './lib/tagsHelper';
import { cn } from './lib/utils';

type EngineFilter = 'all' | 'ssh' | 'sql' | 'redis' | 'elasticsearch';
type DriverKind = 'ssh' | 'mysql' | 'postgres' | 'sqlite' | 'redis' | 'elasticsearch';

const META_TAGS = new Set([
  'moralink',
  'mysql',
  'postgres',
  'postgresql',
  'sqlite',
  'redis',
  'elasticsearch',
  'database',
  'ssh',
  'linux-ssh',
  'vault-reusable',
  'rdp',
]);

// Known group names vs environment/business tags
const KNOWN_TAG_LIKE = new Set([
  'prod',
  'staging',
  'dev',
  'readonly',
  'test',
  'test1',
  'test2',
  'test3',
  'test4',
  'test5',
  'xmy',
  'xmi-test1',
  'nabe',
  'aliyun',
  'relay',
  'service',
]);

function detectKind(c: AstmoraVaultCredential): DriverKind {
  if (c.kind === 'ssh_key') return 'ssh';
  const pf = c.public_fields ?? {};
  const raw = String(pf.driver || c.system || '').toLowerCase();
  if (raw === 'redis' || raw.includes('redis')) return 'redis';
  if (raw === 'postgres' || raw === 'postgresql' || raw === 'pg') return 'postgres';
  if (raw === 'sqlite' || raw === 'sqlite3') return 'sqlite';
  if (raw === 'elasticsearch' || raw === 'es' || raw === 'opensearch') return 'elasticsearch';
  return 'mysql';
}

function splitGroupsAndTags(c: AstmoraVaultCredential): { groups: string[]; displayTags: string[] } {
  const pfGroup = (c.public_fields?.group || '').trim();
  const rawTags = (c.tags ?? []).map((t) => t.trim()).filter(Boolean);
  const groups: string[] = [];
  const displayTags: string[] = [];

  if (pfGroup) groups.push(pfGroup);

  for (const t of rawTags) {
    const low = t.toLowerCase();
    if (META_TAGS.has(low) || low.startsWith('plugin:')) continue;
    // Chinese/non-ASCII labels (e.g. 镜玩, 纳贝医生) or explicitly stored group act as Group; others act as colored Tags
    const isCjkGroup = /[\u4e00-\u9fff]/.test(t) && !KNOWN_TAG_LIKE.has(low);
    if (isCjkGroup) {
      if (!groups.includes(t)) groups.push(t);
    } else if (t !== pfGroup) {
      if (!displayTags.includes(t)) displayTags.push(t);
    }
  }
  return { groups, displayTags };
}

function credToAsset(c: AstmoraVaultCredential): OpsAssetRef {
  const kind = detectKind(c);
  const pf = c.public_fields ?? {};
  const { groups, displayTags } = splitGroupsAndTags(c);
  let host = pf.host || '';
  let port = Number(pf.port) || 0;
  if (kind === 'elasticsearch') {
    const ep = pf.endpoint || c.base_url || '';
    host = ep;
    try {
      const u = new URL(ep);
      port = Number(u.port) || (u.protocol === 'https:' ? 443 : 9200);
    } catch {
      port = 9200;
    }
  } else if (kind === 'sqlite') {
    host = pf.file_path || pf.path || '';
    port = 0;
  } else if (!port) {
    port = kind === 'ssh' ? 22 : kind === 'postgres' ? 5432 : kind === 'redis' ? 6379 : 3306;
  }
  return {
    id: c.id,
    kind,
    name: c.name || c.id,
    alias: pf.alias || '',
    is_primary_node: false,
    online: c.enabled !== false,
    target_host: host,
    target_port: port || undefined,
    groups,
    tags: displayTags,
    readOnly: String(pf.read_only || '') === 'true',
    credential: c,
  };
}

function engineBadgeMeta(kind: string): { label: string; badgeCls: string; dotCls: string } {
  switch (kind) {
    case 'ssh':
      return {
        label: 'SSH',
        badgeCls: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
        dotCls: 'bg-emerald-500',
      };
    case 'mysql':
      return {
        label: 'MySQL',
        badgeCls: 'bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/25',
        dotCls: 'bg-sky-500',
      };
    case 'postgres':
      return {
        label: 'PG',
        badgeCls: 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/25',
        dotCls: 'bg-indigo-500',
      };
    case 'sqlite':
      return {
        label: 'SQLite',
        badgeCls: 'bg-teal-500/12 text-teal-700 dark:text-teal-300 border-teal-500/25',
        dotCls: 'bg-teal-500',
      };
    case 'redis':
      return {
        label: 'Redis',
        badgeCls: 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/25',
        dotCls: 'bg-rose-500',
      };
    case 'elasticsearch':
      return {
        label: 'ES',
        badgeCls: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25',
        dotCls: 'bg-amber-500',
      };
    default:
      return {
        label: kind.toUpperCase(),
        badgeCls: 'bg-muted text-muted-foreground border-border',
        dotCls: 'bg-muted-foreground',
      };
  }
}

const SIDEBAR_WIDTH_STORAGE_KEY = 'astmora_ops_sidebar_width';
const DEFAULT_SIDEBAR_WIDTH = 268;
const MIN_SIDEBAR_WIDTH = 200;
const MAX_SIDEBAR_WIDTH = 680;
const MIN_WORKSPACE_WIDTH = 240;

function clampSidebarWidth(width: number, containerWidth?: number): number {
  if (!Number.isFinite(width)) return DEFAULT_SIDEBAR_WIDTH;
  const dynamicMax =
    containerWidth && containerWidth > 0
      ? Math.max(
          MIN_SIDEBAR_WIDTH,
          Math.min(MAX_SIDEBAR_WIDTH, Math.floor(containerWidth - MIN_WORKSPACE_WIDTH)),
        )
      : MAX_SIDEBAR_WIDTH;
  return Math.max(MIN_SIDEBAR_WIDTH, Math.min(dynamicMax, Math.round(width)));
}

function loadInitialSidebarWidth(): number {
  try {
    const raw = safeStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
    if (!raw) return DEFAULT_SIDEBAR_WIDTH;
    return clampSidebarWidth(Number.parseInt(raw, 10));
  } catch {
    return DEFAULT_SIDEBAR_WIDTH;
  }
}

export function App() {
  const [dark, setDark] = React.useState<boolean>(() => {
    const w = window as unknown as { astmora?: { theme?: AstmoraThemeSnapshot } };
    return applyAstmoraTheme(w.astmora?.theme);
  });

  React.useEffect(() => {
    const w = window as unknown as {
      astmora?: { events?: { on?: (ev: string, cb: (p: unknown) => void) => () => void } };
    };
    return (
      w.astmora?.events?.on?.('theme:changed', (payload) => {
        setDark(applyAstmoraTheme(payload as AstmoraThemeSnapshot));
      }) ?? undefined
    );
  }, []);

  const [assets, setAssets] = React.useState<OpsAssetRef[]>([]);
  const [vaultCreds, setVaultCreds] = React.useState<OpsCredentialView[]>([]);
  const [meshNodes, setMeshNodes] = React.useState<MeshNodeView[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [sidebarOpen, setSidebarOpen] = React.useState(true);
  const [sidebarWidth, setSidebarWidth] = React.useState<number>(loadInitialSidebarWidth);
  const [sidebarResizing, setSidebarResizing] = React.useState(false);
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const sidebarRef = React.useRef<HTMLElement | null>(null);
  const sidebarWidthRef = React.useRef(sidebarWidth);
  sidebarWidthRef.current = sidebarWidth;
  const resizeCleanupRef = React.useRef<(() => void) | null>(null);

  React.useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
    };
  }, []);

  const persistSidebarWidth = React.useCallback((width: number) => {
    try {
      safeStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(width));
    } catch {
      // ignore storage errors
    }
  }, []);

  const startSidebarResize = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      resizeCleanupRef.current?.();

      const handleEl = e.currentTarget;
      const pointerId = e.pointerId;
      const startX = e.clientX;
      const renderedWidth = sidebarRef.current?.getBoundingClientRect().width;
      const startW = renderedWidth && renderedWidth > 0 ? renderedWidth : sidebarWidthRef.current;

      try {
        handleEl.setPointerCapture?.(pointerId);
      } catch {
        // ignore capture errors on synthetic events
      }

      setSidebarResizing(true);
      const prevCursor = document.body.style.cursor;
      const prevUserSelect = document.body.style.userSelect;
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      let cleaned = false;
      const finishResize = (shouldPersist: boolean) => {
        if (cleaned) return;
        cleaned = true;
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerEnd);
        window.removeEventListener('pointercancel', onPointerEnd);
        window.removeEventListener('blur', onPointerEnd);
        try {
          if (handleEl.hasPointerCapture?.(pointerId)) {
            handleEl.releasePointerCapture(pointerId);
          }
        } catch {
          // ignore release errors
        }
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevUserSelect;
        setSidebarResizing(false);
        resizeCleanupRef.current = null;
        if (shouldPersist) {
          persistSidebarWidth(sidebarWidthRef.current);
        }
      };

      const onPointerMove = (moveEv: PointerEvent) => {
        const next = clampSidebarWidth(
          startW + (moveEv.clientX - startX),
          rootRef.current?.clientWidth,
        );
        sidebarWidthRef.current = next;
        setSidebarWidth(next);
      };

      const onPointerEnd = () => finishResize(true);

      resizeCleanupRef.current = () => finishResize(false);
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerEnd);
      window.addEventListener('pointercancel', onPointerEnd);
      window.addEventListener('blur', onPointerEnd);
    },
    [persistSidebarWidth],
  );

  const resetSidebarWidth = React.useCallback(() => {
    const next = clampSidebarWidth(DEFAULT_SIDEBAR_WIDTH, rootRef.current?.clientWidth);
    sidebarWidthRef.current = next;
    setSidebarWidth(next);
    persistSidebarWidth(next);
  }, [persistSidebarWidth]);

  const handleSidebarResizeKeyDown = React.useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const step = e.shiftKey ? 48 : 16;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const next = clampSidebarWidth(sidebarWidthRef.current - step, rootRef.current?.clientWidth);
        sidebarWidthRef.current = next;
        setSidebarWidth(next);
        persistSidebarWidth(next);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        const next = clampSidebarWidth(sidebarWidthRef.current + step, rootRef.current?.clientWidth);
        sidebarWidthRef.current = next;
        setSidebarWidth(next);
        persistSidebarWidth(next);
      } else if (e.key === 'Home') {
        e.preventDefault();
        resetSidebarWidth();
      }
    },
    [persistSidebarWidth, resetSidebarWidth],
  );

  const [searchQuery, setSearchQuery] = React.useState('');
  const [engineFilter, setEngineFilter] = React.useState<EngineFilter>('all');
  const [activeGroup, setActiveGroup] = React.useState<string>('all');
  const [activeTag, setActiveTag] = React.useState<string>('all');
  const [clusterOpen, setClusterOpen] = React.useState(false);

  // Unified right-click context menu state
  const [ctxMenu, setCtxMenu] = React.useState<
    | { kind: 'asset'; x: number; y: number; asset: OpsAssetRef }
    | { kind: 'tab'; x: number; y: number; asset: OpsAssetRef }
    | { kind: 'workspace'; x: number; y: number }
    | { kind: 'group'; x: number; y: number; group: string }
    | { kind: 'tag'; x: number; y: number; tag: string }
    | null
  >(null);

  // Suppress default WebKit browser context menu on workspace chrome (preserve native menu in text inputs / selections)
  React.useEffect(() => {
    const onGlobalCtx = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable ||
          Boolean(target.closest('.xterm')))
      ) {
        return;
      }
      const sel = window.getSelection?.()?.toString().trim();
      if (sel) return;
      e.preventDefault();
    };
    window.addEventListener('contextmenu', onGlobalCtx);
    return () => window.removeEventListener('contextmenu', onGlobalCtx);
  }, []);

  const [openTabIds, setOpenTabIds] = React.useState<string[]>(() => {
    try {
      const raw = safeStorage.getItem('astmora_ops_open_tabs');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.filter((x) => typeof x === 'string');
      }
    } catch {}
    return [];
  });
  const [activeTabId, setActiveTabId] = React.useState<string>(
    () => safeStorage.getItem('astmora_ops_active_tab') || '',
  );

  // Create / Edit Modal state
  const [modalOpen, setModalOpen] = React.useState(false);
  const [editingAsset, setEditingAsset] = React.useState<OpsAssetRef | null>(null);
  const [fDriver, setFDriver] = React.useState<DriverKind>('mysql');
  const [fId, setFId] = React.useState('');
  const [fName, setFName] = React.useState('');
  const [fGroup, setFGroup] = React.useState('');
  const [fTags, setFTags] = React.useState<string[]>([]);
  const [fTagInput, setFTagInput] = React.useState('');
  const [fHost, setFHost] = React.useState('127.0.0.1');
  const [fPort, setFPort] = React.useState('3306');
  const [fDatabase, setFDatabase] = React.useState('');
  const [fDbIndex, setFDbIndex] = React.useState('0');
  const [fFilePath, setFFilePath] = React.useState('');
  const [fEndpoint, setFEndpoint] = React.useState('http://127.0.0.1:9200');
  const [fUser, setFUser] = React.useState('root');
  const [fAuthKind, setFAuthKind] = React.useState<'credential' | 'password' | 'private_key'>('password');
  const [fCredId, setFCredId] = React.useState('');
  const [fPass, setFPass] = React.useState('');
  const [fPrivKey, setFPrivKey] = React.useState('');
  const [fPassphrase, setFPassphrase] = React.useState('');
  const [fTls, setFTls] = React.useState(false);
  const [fTlsSkipVerify, setFTlsSkipVerify] = React.useState(false);
  const [fReadOnly, setFReadOnly] = React.useState(false);
  const [fTunnelMode, setFTunnelMode] = React.useState<'direct' | 'mesh' | 'socks5' | 'ssh'>('direct');
  const [fMeshNodeId, setFMeshNodeId] = React.useState('');
  const [fProxyUrl, setFProxyUrl] = React.useState('socks5://127.0.0.1:10808');
  const [fSshJumpId, setFSshJumpId] = React.useState('');
  const [modalError, setModalError] = React.useState('');
  const [modalTestResult, setModalTestResult] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [modalTesting, setModalTesting] = React.useState(false);
  const [modalSaving, setModalSaving] = React.useState(false);

  const notify = React.useCallback((text: string, tone?: 'default' | 'error') => {
    void getAstmora()
      .ui?.toast?.(text, tone === 'error' ? 'error' : 'info')
      .catch(() => {});
  }, []);

  const loadAll = React.useCallback(async () => {
    setLoading(true);
    try {
      const api = getAstmora();
      const [dbList, basicList, sshList, reusable, nodes] = await Promise.all([
        api.credentials.list({ kind: 'database' }).catch(() => [] as AstmoraVaultCredential[]),
        api.credentials.list({ kind: 'basic_auth' }).catch(() => [] as AstmoraVaultCredential[]),
        api.credentials.list({ kind: 'ssh_key' }).catch(() => [] as AstmoraVaultCredential[]),
        opsApi.listCredentials('').catch(() => [] as OpsCredentialView[]),
        api.mesh?.listNodes?.().catch(() => [] as MeshNodeView[]) ?? Promise.resolve([] as MeshNodeView[]),
      ]);
      setMeshNodes(Array.isArray(nodes) ? nodes : []);

      const esList = basicList.filter((c) => {
        const sys = (c.system || '').toLowerCase();
        const drv = (c.public_fields?.driver || '').toLowerCase();
        return sys === 'elasticsearch' || drv === 'elasticsearch' || sys === 'opensearch';
      });
      const sshHostCreds = sshList.filter(
        (c) =>
          c.system !== 'ssh-vault' &&
          !(c.tags ?? []).includes('vault-reusable') &&
          Boolean(c.public_fields?.host),
      );

      // Sort: Databases & Redis & ES first or alphabetical within kind
      const kindRank: Record<string, number> = { mysql: 1, postgres: 2, sqlite: 3, redis: 4, elasticsearch: 5, ssh: 6 };
      const merged = [...dbList, ...esList, ...sshHostCreds]
        .map(credToAsset)
        .sort((a, b) => {
          const ra = kindRank[a.kind] ?? 9;
          const rb = kindRank[b.kind] ?? 9;
          if (ra !== rb) return ra - rb;
          return a.name.localeCompare(b.name, 'zh-CN');
        });

      setAssets(merged);
      setVaultCreds(reusable);

      const validIds = new Set(merged.map((a) => a.id));
      setOpenTabIds((prev) => prev.filter((id) => validIds.has(id)));
    } catch (err) {
      notify(`加载资产列表失败: ${formatOpsError(err)}`, 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  React.useEffect(() => {
    void loadAll();
    return onStudioConfigChanged(() => {
      void loadAll();
    });
  }, [loadAll]);

  React.useEffect(() => {
    safeStorage.setItem('astmora_ops_open_tabs', JSON.stringify(openTabIds));
  }, [openTabIds]);
  React.useEffect(() => {
    safeStorage.setItem('astmora_ops_active_tab', activeTabId);
  }, [activeTabId]);

  const assetMap = React.useMemo(() => {
    const m = new Map<string, OpsAssetRef>();
    for (const a of assets) m.set(a.id, a);
    return m;
  }, [assets]);

  const sshAssets = React.useMemo(() => assets.filter((a) => a.kind === 'ssh'), [assets]);
  const sqlAssets = React.useMemo(
    () => assets.filter((a) => ['mysql', 'postgres', 'sqlite'].includes(a.kind)),
    [assets],
  );

  const counts = React.useMemo(() => {
    let ssh = 0;
    let sql = 0;
    let redis = 0;
    let es = 0;
    for (const a of assets) {
      if (a.kind === 'ssh') ssh += 1;
      else if (a.kind === 'redis') redis += 1;
      else if (a.kind === 'elasticsearch') es += 1;
      else sql += 1;
    }
    return { all: assets.length, ssh, sql, redis, elasticsearch: es };
  }, [assets]);

  const allGroups = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const a of assets) {
      for (const g of a.groups ?? []) {
        map.set(g, (map.get(g) ?? 0) + 1);
      }
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'));
  }, [assets]);

  const allTags = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const a of assets) {
      // Scope tag counts to current engine/group filter so tags stay relevant!
      if (engineFilter === 'ssh' && a.kind !== 'ssh') continue;
      if (engineFilter === 'sql' && !['mysql', 'postgres', 'sqlite'].includes(a.kind)) continue;
      if (engineFilter === 'redis' && a.kind !== 'redis') continue;
      if (engineFilter === 'elasticsearch' && a.kind !== 'elasticsearch') continue;
      if (activeGroup !== 'all' && !(a.groups ?? []).includes(activeGroup)) continue;
      for (const t of a.tags ?? []) {
        map.set(t, (map.get(t) ?? 0) + 1);
      }
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [activeGroup, assets, engineFilter]);

  const groupSummaries = React.useMemo<AssetGroupSummary[]>(
    () =>
      allGroups.map(([g]) => ({
        id: g,
        name: g,
        asset_ids: assets.filter((a) => (a.groups ?? []).includes(g)).map((a) => a.id),
      })),
    [allGroups, assets],
  );

  const filteredAssets = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return assets.filter((a) => {
      if (engineFilter === 'ssh' && a.kind !== 'ssh') return false;
      if (engineFilter === 'sql' && !['mysql', 'postgres', 'sqlite'].includes(a.kind)) return false;
      if (engineFilter === 'redis' && a.kind !== 'redis') return false;
      if (engineFilter === 'elasticsearch' && a.kind !== 'elasticsearch') return false;
      if (activeGroup !== 'all' && !(a.groups ?? []).includes(activeGroup)) return false;
      if (activeTag !== 'all' && !(a.tags ?? []).includes(activeTag)) return false;
      if (!q) return true;
      const hay = [
        a.name,
        a.alias,
        a.id,
        a.kind,
        a.target_host || '',
        a.credential?.public_fields?.database || '',
        a.credential?.public_fields?.username || '',
        ...(a.tags ?? []),
        ...(a.groups ?? []),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [activeGroup, activeTag, assets, engineFilter, searchQuery]);

  const openAssetTab = React.useCallback((id: string) => {
    setClusterOpen(false);
    setOpenTabIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setActiveTabId(id);
  }, []);

  const closeAssetTab = React.useCallback(
    (id: string, e?: React.MouseEvent) => {
      e?.stopPropagation();
      setOpenTabIds((prev) => {
        const next = prev.filter((x) => x !== id);
        if (activeTabId === id) setActiveTabId(next[next.length - 1] || '');
        return next;
      });
    },
    [activeTabId],
  );

  React.useEffect(() => {
    const cur = !clusterOpen && activeTabId ? assetMap.get(activeTabId) : null;
    const api = getAstmora();
    if (clusterOpen) {
      void api.ui?.setPageContext?.({ subtitle: `集群批量运维 (${sshAssets.length} SSH / ${assets.length} 总资产)` });
      return;
    }
    if (!cur) {
      void api.ui?.setPageContext?.({ subtitle: `运维与数据工作台 (${assets.length} 个资产)` });
      return;
    }
    const pf = cur.credential?.public_fields ?? {};
    void api.ui?.setPageContext?.({
      subtitle: `${cur.name} (${cur.kind.toUpperCase()})`,
      details: {
        凭证ID: cur.id,
        类型: cur.kind,
        地址: cur.target_host ? `${cur.target_host}${cur.target_port ? ':' + cur.target_port : ''}` : '-',
        标签: (cur.tags ?? []).join(', ') || '-',
        通道: pf.ssh_jump_id || pf.jump_host_id ? `SSH跳板` : pf.proxy_url || '直连',
      },
    });
  }, [activeTabId, assetMap, assets.length, clusterOpen, sshAssets.length]);

  const openCreateModal = (existing?: OpsAssetRef) => {
    setEditingAsset(existing ?? null);
    setModalError('');
    setModalTestResult(null);
    setFTagInput('');
    if (existing?.credential) {
      const c = existing.credential;
      const pf = c.public_fields ?? {};
      const keys = c.field_keys ?? [];
      const drv = detectKind(c);
      setFDriver(drv);
      setFId(c.id);
      setFName(c.name || c.id);
      setFGroup((existing.groups ?? [])[0] || '');
      setFTags(existing.tags ?? []);
      setFHost(pf.host || '127.0.0.1');
      setFPort(
        pf.port ||
          (drv === 'ssh' ? '22' : drv === 'postgres' ? '5432' : drv === 'redis' ? '6379' : drv === 'elasticsearch' ? '9200' : '3306'),
      );
      setFDatabase(pf.database || '');
      setFDbIndex(pf.db_index || '0');
      setFFilePath(pf.file_path || pf.path || '');
      setFEndpoint(pf.endpoint || c.base_url || 'http://127.0.0.1:9200');
      setFUser(pf.username || '');
      if (pf.credential_id) {
        setFAuthKind('credential');
        setFCredId(pf.credential_id);
      } else if (keys.includes('private_key')) {
        setFAuthKind('private_key');
        setFCredId('');
      } else {
        setFAuthKind(drv === 'ssh' && !keys.includes('password') && vaultCreds.length > 0 ? 'credential' : 'password');
        setFCredId('');
      }
      setFPass('');
      setFPrivKey('');
      setFPassphrase('');
      setFTls(String(pf.tls || '') === 'true');
      setFTlsSkipVerify(String(pf.tls_skip_verify || '') === 'true');
      setFReadOnly(String(pf.read_only || '') === 'true');
      const jumpId = pf.ssh_jump_id || pf.jump_host_id || '';
      if (pf.mesh_node_id) {
        setFTunnelMode('mesh');
        setFMeshNodeId(pf.mesh_node_id);
        setFSshJumpId('');
        setFProxyUrl(pf.proxy_url || 'socks5://127.0.0.1:10808');
      } else if (jumpId) {
        setFTunnelMode('ssh');
        setFMeshNodeId('');
        setFSshJumpId(jumpId);
        setFProxyUrl(pf.proxy_url || 'socks5://127.0.0.1:10808');
      } else if (pf.proxy_url) {
        setFTunnelMode('socks5');
        setFMeshNodeId('');
        setFProxyUrl(pf.proxy_url);
        setFSshJumpId('');
      } else {
        setFTunnelMode('direct');
        setFMeshNodeId('');
        setFProxyUrl('socks5://127.0.0.1:10808');
        setFSshJumpId('');
      }
    } else {
      const defDrv: DriverKind =
        engineFilter === 'ssh' ? 'ssh' : engineFilter === 'redis' ? 'redis' : engineFilter === 'elasticsearch' ? 'elasticsearch' : 'mysql';
      setFDriver(defDrv);
      setFId('');
      setFName('');
      setFGroup(activeGroup !== 'all' ? activeGroup : '');
      setFTags(activeTag !== 'all' ? [activeTag] : []);
      setFHost(defDrv === 'ssh' ? '' : '127.0.0.1');
      setFPort(defDrv === 'ssh' ? '22' : defDrv === 'redis' ? '6379' : defDrv === 'elasticsearch' ? '9200' : '3306');
      setFDatabase('');
      setFDbIndex('0');
      setFFilePath('');
      setFEndpoint('http://127.0.0.1:9200');
      setFUser(defDrv === 'redis' ? '' : 'root');
      setFAuthKind(defDrv === 'ssh' && vaultCreds.length > 0 ? 'credential' : 'password');
      setFCredId('');
      setFPass('');
      setFPrivKey('');
      setFPassphrase('');
      setFTls(false);
      setFTlsSkipVerify(false);
      setFReadOnly(false);
      setFTunnelMode('direct');
      setFMeshNodeId('');
      setFProxyUrl('socks5://127.0.0.1:10808');
      setFSshJumpId('');
    }
    setModalOpen(true);
  };

  const handleDriverChange = (next: DriverKind) => {
    setFDriver(next);
    if (!editingAsset) {
      if (next === 'ssh') { setFPort('22'); setFUser('root'); setFAuthKind(vaultCreds.length > 0 ? 'credential' : 'password'); }
      else if (next === 'mysql') { setFPort('3306'); setFUser('root'); setFAuthKind('password'); }
      else if (next === 'postgres') { setFPort('5432'); setFUser('postgres'); setFAuthKind('password'); }
      else if (next === 'redis') { setFPort('6379'); setFUser(''); setFAuthKind('password'); }
      else if (next === 'elasticsearch') { setFPort('9200'); setFUser('elastic'); setFAuthKind('password'); }
    }
  };

  const addTagsFromInput = (raw: string) => {
    const parsed = parseTagInput(raw);
    if (parsed.length === 0) return;
    setFTags((prev) => Array.from(new Set([...prev, ...parsed])));
    setFTagInput('');
  };

  const handleSaveModal = async () => {
    setModalError('');
    const finalTags = Array.from(
      new Set([
        ...fTags,
        ...parseTagInput(fTagInput),
        fDriver,
        fGroup.trim(),
        fReadOnly ? 'readonly' : '',
      ].filter(Boolean)),
    );

    const rawId = fId.trim();
    const rawName = fName.trim();
    const autoBase = rawId || rawName || `${fDriver}-${fHost.trim() || 'local'}`;
    const slug = autoBase.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 44);
    const id = rawId || (slug && /^[a-z0-9]/.test(slug) ? `${fDriver}-${slug}`.slice(0, 56) : `${fDriver}-${Date.now().toString(36)}`);
    const name = rawName || fHost.trim() || id;

    const tunnelFields: Record<string, string> = {};
    if (fTunnelMode === 'mesh' && fMeshNodeId.trim()) {
      tunnelFields.mesh_node_id = fMeshNodeId.trim();
      const matchedNode = meshNodes.find((n) => n.node_id === fMeshNodeId.trim());
      if (matchedNode?.name) tunnelFields.mesh_node_name = matchedNode.name;
    }
    if (fTunnelMode === 'socks5' && fProxyUrl.trim()) tunnelFields.proxy_url = fProxyUrl.trim();
    if (fTunnelMode === 'ssh' && fSshJumpId.trim()) {
      tunnelFields.ssh_jump_id = fSshJumpId.trim();
      tunnelFields.jump_host_id = fSshJumpId.trim();
    }

    let payload: Record<string, unknown>;
    if (fDriver === 'ssh') {
      const host = fHost.trim();
      if (!host) { setModalError('请填写 SSH 主机 IP 或域名'); return; }
      const pf: Record<string, string> = {
        ...(editingAsset?.credential?.public_fields ?? {}),
        host,
        port: fPort.trim() || '22',
        username: fUser.trim(),
        auth_mode: fAuthKind,
        ...tunnelFields,
      };
      if (fGroup.trim()) pf.group = fGroup.trim(); else delete pf.group;
      if (fAuthKind === 'credential' && fCredId) pf.credential_id = fCredId; else delete pf.credential_id;
      if (fTunnelMode !== 'mesh') { delete pf.mesh_node_id; delete pf.mesh_node_name; }
      if (fTunnelMode !== 'socks5') delete pf.proxy_url;
      if (fTunnelMode !== 'ssh') { delete pf.ssh_jump_id; delete pf.jump_host_id; }
      const secrets: Record<string, string> = {};
      if (fAuthKind === 'password' && fPass) secrets.password = fPass;
      if (fAuthKind === 'private_key') {
        if (fPrivKey.trim()) secrets.private_key = fPrivKey.trim();
        if (fPassphrase) secrets.passphrase = fPassphrase;
      }
      payload = {
        id,
        name,
        kind: 'ssh_key',
        system: 'linux-ssh',
        description: `SSH 主机 (${fUser.trim() ? fUser.trim() + '@' : ''}${host}:${pf.port})`,
        tags: finalTags,
        public_fields: pf,
        ...(Object.keys(secrets).length ? { secrets } : {}),
        merge_secrets: true,
      };
    } else if (fDriver === 'elasticsearch') {
      const ep = fEndpoint.trim();
      if (!ep) { setModalError('请填写 Elasticsearch Endpoint URL'); return; }
      let allowedHosts: string[] = [];
      try { const u = new URL(ep); if (u.hostname) allowedHosts = [u.hostname]; } catch { setModalError('Endpoint URL 格式不正确'); return; }
      const secrets: Record<string, string> = {};
      if (fPass) secrets.password = fPass;
      payload = {
        id,
        name,
        kind: 'basic_auth',
        system: 'elasticsearch',
        base_url: ep,
        allowed_hosts: allowedHosts,
        description: `Elasticsearch 连接 (${ep})`,
        tags: finalTags,
        public_fields: {
          driver: 'elasticsearch',
          endpoint: ep,
          username: fUser.trim(),
          tls_skip_verify: String(fTlsSkipVerify),
          read_only: String(fReadOnly),
          ...(fGroup.trim() ? { group: fGroup.trim() } : {}),
          ...tunnelFields,
        },
        ...(Object.keys(secrets).length ? { secrets } : {}),
        merge_secrets: true,
      };
    } else {
      const pf: Record<string, string> = {
        driver: fDriver,
        read_only: String(fReadOnly),
        ...(fGroup.trim() ? { group: fGroup.trim() } : {}),
        ...tunnelFields,
      };
      const secrets: Record<string, string> = {};
      if (fDriver === 'sqlite') {
        if (!fFilePath.trim()) { setModalError('请填写 SQLite 文件路径'); return; }
        pf.file_path = fFilePath.trim();
      } else {
        pf.host = fHost.trim() || '127.0.0.1';
        pf.port = fPort.trim() || (fDriver === 'postgres' ? '5432' : fDriver === 'redis' ? '6379' : '3306');
        pf.username = fUser.trim();
        pf.tls = String(fTls);
        if (fDriver === 'redis') { pf.db_index = fDbIndex.trim() || '0'; pf.tls_skip_verify = String(fTlsSkipVerify); }
        else pf.database = fDatabase.trim();
        if (fPass) secrets.password = fPass;
      }
      payload = {
        id,
        name,
        kind: 'database',
        system: fDriver,
        description: `${fDriver.toUpperCase()} 连接 (${pf.host || pf.file_path || ''})`,
        tags: finalTags,
        public_fields: pf,
        ...(Object.keys(secrets).length ? { secrets } : {}),
        merge_secrets: true,
      };
    }

    setModalSaving(true);
    try {
      await getAstmora().credentials.upsert(payload);
      setModalOpen(false);
      notify(`已加密保存「${name}」到 Astmora 凭证库`);
      await loadAll();
      openAssetTab(id);
    } catch (err) {
      setModalError(`保存失败: ${formatOpsError(err)}`);
    } finally {
      setModalSaving(false);
    }
  };

  const handleTestModal = async () => {
    setModalTesting(true);
    setModalTestResult(null);
    setModalError('');
    try {
      const res = await opsApi.testPreviewConnection('', {
        credential_id: editingAsset?.id,
        kind: fDriver,
        mesh_node_id: fTunnelMode === 'mesh' ? fMeshNodeId.trim() : '',
        proxy_url: fTunnelMode === 'socks5' ? fProxyUrl.trim() : '',
        ssh_jump_id: fTunnelMode === 'ssh' ? fSshJumpId.trim() : '',
        ...(fDriver === 'ssh'
          ? {
              ssh: {
                host: fHost.trim(),
                port: Number(fPort) || 22,
                username: fUser.trim(),
                authKind: fAuthKind,
                credentialId: fAuthKind === 'credential' ? fCredId : '',
                password: fAuthKind === 'password' ? fPass : undefined,
                privateKey: fAuthKind === 'private_key' ? fPrivKey : undefined,
                passphrase: fAuthKind === 'private_key' ? fPassphrase : undefined,
                meshNodeId: fTunnelMode === 'mesh' ? fMeshNodeId.trim() : '',
                jumpHostAssetId: fTunnelMode === 'ssh' ? fSshJumpId : '',
                proxyUrl: fTunnelMode === 'socks5' ? fProxyUrl.trim() : '',
              },
            }
          : {
              override: {
                driver: fDriver,
                host: fHost.trim(),
                port: Number(fPort) || undefined,
                username: fUser.trim(),
                password: fPass || undefined,
                database: fDatabase.trim(),
                db_index: Number(fDbIndex) || 0,
                file_path: fFilePath.trim(),
                endpoint: fEndpoint.trim(),
                tls: fTls,
                tls_skip_verify: fTlsSkipVerify,
              },
            }),
      });
      setModalTestResult({
        ok: res.ok,
        text: `${res.message || '连接成功'} (${res.latencyMs}ms${res.version ? ` · ${res.version}` : ''}${res.viaTunnel ? ' · 隧道' : ''})`,
      });
    } catch (err) {
      setModalTestResult({ ok: false, text: formatOpsError(err) });
    } finally {
      setModalTesting(false);
    }
  };

  const handleQuickSwitchMeshNode = async (asset: OpsAssetRef, nextNodeId: string) => {
    const c = asset.credential;
    if (!c) return;
    const pf: Record<string, string> = { ...(c.public_fields ?? {}) };
    if (nextNodeId) {
      pf.mesh_node_id = nextNodeId;
      const found = meshNodes.find((n) => n.node_id === nextNodeId);
      if (found?.name) pf.mesh_node_name = found.name;
      delete pf.proxy_url;
      delete pf.ssh_jump_id;
      delete pf.jump_host_id;
    } else {
      delete pf.mesh_node_id;
      delete pf.mesh_node_name;
    }
    try {
      await getAstmora().credentials.upsert({
        id: c.id,
        name: c.name,
        kind: c.kind,
        system: c.system,
        base_url: c.base_url || undefined,
        allowed_hosts: c.allowed_hosts,
        description: c.description,
        tags: c.tags,
        public_fields: pf,
        merge_secrets: true,
      });
      const label = nextNodeId ? meshNodes.find((n) => n.node_id === nextNodeId)?.name || nextNodeId : '本机直连';
      notify(`「${asset.name}」访问网络节点已切换为：${label}`);
      await loadAll();
    } catch (err) {
      notify(`切换网络节点失败: ${formatOpsError(err)}`, 'error');
    }
  };

  const handleQuickTestAsset = async (asset: OpsAssetRef) => {
    notify(`正在测试「${asset.name}」连通性…`);
    try {
      const res = await opsApi.testConnection('', asset.id, { kind: asset.kind });
      notify(
        `「${asset.name}」连通成功：${res.latencyMs}ms${res.version ? ` · ${res.version}` : ''}${res.viaTunnel ? ' · 隧道' : ''}`,
      );
    } catch (err) {
      notify(`「${asset.name}」连接失败：${formatOpsError(err)}`, 'error');
    }
  };

  const handleQuickToggleTag = async (asset: OpsAssetRef, tag: string) => {
    const c = asset.credential;
    if (!c) return;
    const clean = tag.trim();
    if (!clean) return;
    const curTags = [...(c.tags ?? [])];
    const has = curTags.includes(clean);
    const nextTags = has ? curTags.filter((t) => t !== clean) : [...curTags, clean];
    try {
      await getAstmora().credentials.upsert({
        id: c.id,
        name: c.name,
        kind: c.kind,
        system: c.system,
        base_url: c.base_url || undefined,
        allowed_hosts: c.allowed_hosts,
        description: c.description,
        tags: nextTags,
        public_fields: c.public_fields ?? {},
        merge_secrets: true,
      });
      notify(has ? `已从「${asset.name}」移除标签 #${clean}` : `已为「${asset.name}」添加标签 #${clean}`);
      await loadAll();
    } catch (err) {
      notify(`更新标签失败: ${formatOpsError(err)}`, 'error');
    }
  };

  const handleQuickSetGroup = async (asset: OpsAssetRef, nextGroup: string) => {
    const c = asset.credential;
    if (!c) return;
    const pf: Record<string, string> = { ...(c.public_fields ?? {}) };
    const oldGroups = new Set(asset.groups ?? []);
    const cleanGroup = nextGroup.trim();
    if (cleanGroup) pf.group = cleanGroup;
    else delete pf.group;
    const keptTags = (c.tags ?? []).filter((t) => !oldGroups.has(t));
    const nextTags = cleanGroup ? Array.from(new Set([...keptTags, cleanGroup])) : keptTags;
    try {
      await getAstmora().credentials.upsert({
        id: c.id,
        name: c.name,
        kind: c.kind,
        system: c.system,
        base_url: c.base_url || undefined,
        allowed_hosts: c.allowed_hosts,
        description: c.description,
        tags: nextTags,
        public_fields: pf,
        merge_secrets: true,
      });
      notify(cleanGroup ? `已将「${asset.name}」移至分组「${cleanGroup}」` : `已将「${asset.name}」移出分组`);
      await loadAll();
    } catch (err) {
      notify(`更新分组失败: ${formatOpsError(err)}`, 'error');
    }
  };

  const handleQuickBindSshCred = async (asset: OpsAssetRef, vaultCred: OpsCredentialView | null) => {
    const c = asset.credential;
    if (!c) return;
    const pf: Record<string, string> = { ...(c.public_fields ?? {}) };
    if (vaultCred) {
      pf.credential_id = vaultCred.id;
      pf.auth_mode = 'credential';
      if (!pf.username && vaultCred.username) pf.username = vaultCred.username;
    } else {
      delete pf.credential_id;
    }
    try {
      await getAstmora().credentials.upsert({
        id: c.id,
        name: c.name,
        kind: c.kind,
        system: c.system,
        description: c.description,
        tags: c.tags,
        public_fields: pf,
        merge_secrets: true,
      });
      notify(
        vaultCred
          ? `已将「${asset.name}」绑定到复用凭据「${vaultCred.name}」`
          : `已解除「${asset.name}」的复用凭据绑定`,
      );
      await loadAll();
    } catch (err) {
      notify(`绑定凭据失败: ${formatOpsError(err)}`, 'error');
    }
  };

  const handleQuickToggleReadOnly = async (asset: OpsAssetRef) => {
    const c = asset.credential;
    if (!c || asset.kind === 'ssh') return;
    const nextRo = !asset.readOnly;
    const pf: Record<string, string> = { ...(c.public_fields ?? {}), read_only: String(nextRo) };
    const tags = nextRo
      ? Array.from(new Set([...(c.tags ?? []), 'readonly']))
      : (c.tags ?? []).filter((t) => t.toLowerCase() !== 'readonly');
    try {
      await getAstmora().credentials.upsert({
        id: c.id,
        name: c.name,
        kind: c.kind,
        system: c.system,
        base_url: c.base_url || undefined,
        allowed_hosts: c.allowed_hosts,
        description: c.description,
        tags,
        public_fields: pf,
        merge_secrets: true,
      });
      notify(nextRo ? `已开启「${asset.name}」只读保护` : `已关闭「${asset.name}」只读保护`);
      await loadAll();
    } catch (err) {
      notify(`切换只读状态失败: ${formatOpsError(err)}`, 'error');
    }
  };

  const handleCloneAsset = (asset: OpsAssetRef) => {
    openCreateModal(asset);
    setEditingAsset(null);
    setFId('');
    setFName(`${asset.name}-copy`);
  };

  const handleCopyText = async (label: string, text: string) => {
    const ok = await copyTextSafe(text);
    notify(ok ? `已复制${label}` : `复制${label}失败`, ok ? 'default' : 'error');
  };

  const buildMeshNodeSubmenu = (asset: OpsAssetRef): ContextMenuEntry[] => {
    const curMeshId = asset.credential?.public_fields?.mesh_node_id || '';
    const items: ContextMenuEntry[] = [
      {
        type: 'item',
        id: 'mesh-direct',
        label: '本机直连（不走 Mesh 转发）',
        checked: !curMeshId,
        onSelect: () => void handleQuickSwitchMeshNode(asset, ''),
      },
      { type: 'separator' },
    ];
    for (const n of meshNodes) {
      items.push({
        type: 'item',
        id: `mesh-${n.node_id}`,
        label: `${n.name}${n.is_self ? ' (本机)' : ''}`,
        hint: `${n.os} · ${n.online ? '在线' : '离线'}`,
        dotClass: n.online ? 'bg-emerald-500' : 'bg-muted-foreground/40',
        checked: curMeshId === n.node_id,
        onSelect: () => void handleQuickSwitchMeshNode(asset, n.node_id),
      });
    }
    return items;
  };

  const buildAssetMenuEntries = (asset: OpsAssetRef, isTabMenu: boolean): ContextMenuEntry[] => {
    const pf = asset.credential?.public_fields ?? {};
    const endpointStr =
      asset.kind === 'sqlite'
        ? pf.file_path || ''
        : asset.kind === 'elasticsearch'
          ? pf.endpoint || ''
          : `${asset.target_host || ''}${asset.target_port ? ':' + asset.target_port : ''}`;

    const groupSubItems: ContextMenuEntry[] = [
      {
        type: 'item',
        id: 'grp-none',
        label: '未分组',
        checked: (asset.groups ?? []).length === 0,
        onSelect: () => void handleQuickSetGroup(asset, ''),
      },
      ...allGroups.map(([g]) => ({
        type: 'item' as const,
        id: `grp-${g}`,
        label: g,
        checked: (asset.groups ?? []).includes(g),
        onSelect: () => void handleQuickSetGroup(asset, g),
      })),
      { type: 'separator' },
      {
        type: 'item',
        id: 'grp-new',
        label: '新建分组并移入…',
        icon: <Plus className="h-3.5 w-3.5" />,
        onSelect: () => {
          const val = window.prompt(`输入新分组名称（将「${asset.name}」移入）：`);
          if (val && val.trim()) void handleQuickSetGroup(asset, val.trim());
        },
      },
    ];

    const tagSubItems: ContextMenuEntry[] = [
      ...allTags.map(([t]) => {
        const st = getTagColorStyle(t);
        return {
          type: 'item' as const,
          id: `tag-${t}`,
          label: t,
          dotClass: st.dot,
          checked: (asset.tags ?? []).includes(t),
          onSelect: () => void handleQuickToggleTag(asset, t),
        };
      }),
      ...(allTags.length > 0 ? [{ type: 'separator' as const }] : []),
      {
        type: 'item',
        id: 'tag-new',
        label: '新建标签并打标…',
        icon: <Plus className="h-3.5 w-3.5" />,
        onSelect: () => {
          const val = window.prompt(`为「${asset.name}」添加标签（如 prod、test1、readonly）：`);
          if (val && val.trim()) {
            const first = parseTagInput(val)[0];
            if (first) void handleQuickToggleTag(asset, first);
          }
        },
      },
    ];

    const copySubItems: ContextMenuEntry[] = [
      {
        type: 'item',
        id: 'copy-name',
        label: '复制资产名称',
        hint: asset.name,
        onSelect: () => void handleCopyText('资产名称', asset.name),
      },
      ...(endpointStr
        ? [
            {
              type: 'item' as const,
              id: 'copy-endpoint',
              label: '复制连接地址',
              hint: endpointStr.slice(0, 28),
              onSelect: () => void handleCopyText('连接地址', endpointStr),
            },
          ]
        : []),
      {
        type: 'item',
        id: 'copy-id',
        label: '复制凭证 ID',
        hint: asset.id,
        onSelect: () => void handleCopyText('凭证 ID', asset.id),
      },
      ...(asset.kind === 'ssh' && asset.target_host
        ? [
            {
              type: 'item' as const,
              id: 'copy-ssh-cmd',
              label: '复制 SSH 登录命令',
              onSelect: () =>
                void handleCopyText(
                  'SSH 命令',
                  `ssh ${pf.username ? `${pf.username}@` : ''}${asset.target_host}${asset.target_port && asset.target_port !== 22 ? ` -p ${asset.target_port}` : ''}`,
                ),
            },
          ]
        : []),
    ];

    const entries: ContextMenuEntry[] = [
      { type: 'header', label: asset.name, subtitle: `${asset.kind.toUpperCase()} · ${endpointStr || asset.id}` },
    ];

    if (!isTabMenu) {
      entries.push({
        type: 'item',
        id: 'open-tab',
        label: openTabIds.includes(asset.id) ? '切换到已打开标签页' : '打开工作台标签页',
        icon: <ExternalLink className="h-3.5 w-3.5" />,
        onSelect: () => openAssetTab(asset.id),
      });
    }

    entries.push({
      type: 'item',
      id: 'test-conn',
      label: '测试连通性',
      icon: <PlugZap className="h-3.5 w-3.5" />,
      onSelect: () => void handleQuickTestAsset(asset),
    });

    entries.push({ type: 'separator' });

    if (asset.kind !== 'sqlite' && meshNodes.length > 0) {
      entries.push({
        type: 'submenu',
        id: 'mesh-node',
        label: '切换访问网络节点',
        icon: <Network className="h-3.5 w-3.5" />,
        hint: pf.mesh_node_name || (pf.mesh_node_id ? 'Mesh' : '直连'),
        items: buildMeshNodeSubmenu(asset),
      });
    }

    if (asset.kind === 'ssh' && vaultCreds.length > 0) {
      const curCid = pf.credential_id || '';
      entries.push({
        type: 'submenu',
        id: 'bind-cred',
        label: '快速绑定复用凭据',
        icon: <KeyRound className="h-3.5 w-3.5" />,
        items: [
          {
            type: 'item',
            id: 'cred-unbind',
            label: '不绑定（使用独立密码/私钥）',
            checked: !curCid,
            onSelect: () => void handleQuickBindSshCred(asset, null),
          },
          { type: 'separator' },
          ...vaultCreds.map((vc) => ({
            type: 'item' as const,
            id: `cred-${vc.id}`,
            label: vc.name.replace(/^MoraLink 复用凭据:\s*/, ''),
            hint: `${vc.username || '-'} · ${vc.authKind === 'private_key' ? '私钥' : '密码'}`,
            checked: curCid === vc.id,
            onSelect: () => void handleQuickBindSshCred(asset, vc),
          })),
        ],
      });
    }

    entries.push(
      {
        type: 'submenu',
        id: 'move-group',
        label: '移动到分组',
        icon: <FolderInput className="h-3.5 w-3.5" />,
        hint: (asset.groups ?? [])[0] || '未分组',
        items: groupSubItems,
      },
      {
        type: 'submenu',
        id: 'edit-tags',
        label: '打标签',
        icon: <Tag className="h-3.5 w-3.5" />,
        hint: (asset.tags ?? []).length > 0 ? `${asset.tags!.length}` : undefined,
        items: tagSubItems,
      },
      { type: 'separator' },
    );

    if (asset.kind !== 'ssh') {
      entries.push({
        type: 'item',
        id: 'toggle-ro',
        label: asset.readOnly ? '关闭只读保护' : '开启只读保护',
        icon: asset.readOnly ? <Unlock className="h-3.5 w-3.5" /> : <ShieldCheck className="h-3.5 w-3.5" />,
        onSelect: () => void handleQuickToggleReadOnly(asset),
      });
    }

    entries.push(
      {
        type: 'item',
        id: 'edit-full',
        label: '编辑完整配置…',
        icon: <Edit3 className="h-3.5 w-3.5" />,
        onSelect: () => openCreateModal(asset),
      },
      {
        type: 'item',
        id: 'clone-asset',
        label: '克隆连接…',
        icon: <Files className="h-3.5 w-3.5" />,
        onSelect: () => handleCloneAsset(asset),
      },
      {
        type: 'submenu',
        id: 'copy-info',
        label: '复制信息',
        icon: <Copy className="h-3.5 w-3.5" />,
        items: copySubItems,
      },
      {
        type: 'item',
        id: 'ask-ai',
        label: '发送上下文给 AI 助手',
        icon: <Sparkles className="h-3.5 w-3.5 text-primary" />,
        onSelect: () => {
          const text = `我正在 Astmora 运维工作台操作 ${asset.kind.toUpperCase()} 资产「${asset.name}」(凭证 ID: ${asset.id}，地址: ${endpointStr || '-'})，请帮我分析或协助排查。`;
          void getAstmora().chat?.insertContext?.(text);
          notify(`已将「${asset.name}」上下文插入对话输入框`);
        },
      },
    );

    if (isTabMenu) {
      const idx = openTabIds.indexOf(asset.id);
      entries.push(
        { type: 'separator' },
        {
          type: 'item',
          id: 'tab-close',
          label: '关闭当前标签',
          icon: <X className="h-3.5 w-3.5" />,
          onSelect: () => closeAssetTab(asset.id),
        },
        {
          type: 'item',
          id: 'tab-close-others',
          label: '关闭其他标签',
          disabled: openTabIds.length <= 1,
          onSelect: () => {
            setOpenTabIds([asset.id]);
            setActiveTabId(asset.id);
          },
        },
        {
          type: 'item',
          id: 'tab-close-right',
          label: '关闭右侧标签',
          disabled: idx < 0 || idx >= openTabIds.length - 1,
          onSelect: () => {
            const kept = openTabIds.slice(0, idx + 1);
            setOpenTabIds(kept);
            if (!kept.includes(activeTabId)) setActiveTabId(asset.id);
          },
        },
        {
          type: 'item',
          id: 'tab-close-all',
          label: '关闭全部标签',
          onSelect: () => {
            setOpenTabIds([]);
            setActiveTabId('');
          },
        },
      );
    } else {
      entries.push(
        { type: 'separator' },
        {
          type: 'item',
          id: 'delete-asset',
          label: '从凭证库删除',
          icon: <Trash2 className="h-3.5 w-3.5" />,
          danger: true,
          onSelect: () => void handleDeleteAsset(asset),
        },
      );
    }

    return entries;
  };

  const contextMenuEntries = React.useMemo<ContextMenuEntry[]>(() => {
    if (!ctxMenu) return [];
    if (ctxMenu.kind === 'asset') return buildAssetMenuEntries(ctxMenu.asset, false);
    if (ctxMenu.kind === 'tab') return buildAssetMenuEntries(ctxMenu.asset, true);
    if (ctxMenu.kind === 'group') {
      return [
        { type: 'header', label: `分组 · ${ctxMenu.group}` },
        {
          type: 'item',
          id: 'grp-filter',
          label: activeGroup === ctxMenu.group ? '显示全部分组' : '仅筛选此分组',
          onSelect: () => setActiveGroup(activeGroup === ctxMenu.group ? 'all' : ctxMenu.group),
        },
        {
          type: 'item',
          id: 'grp-create-into',
          label: `新建资产到「${ctxMenu.group}」…`,
          icon: <Plus className="h-3.5 w-3.5" />,
          onSelect: () => {
            openCreateModal();
            setFGroup(ctxMenu.group);
          },
        },
      ];
    }
    if (ctxMenu.kind === 'tag') {
      return [
        { type: 'header', label: `标签 · #${ctxMenu.tag}` },
        {
          type: 'item',
          id: 'tag-filter',
          label: activeTag === ctxMenu.tag ? '清除标签筛选' : '仅筛选此标签',
          onSelect: () => setActiveTag(activeTag === ctxMenu.tag ? 'all' : ctxMenu.tag),
        },
        {
          type: 'item',
          id: 'tag-create-into',
          label: `新建带 #${ctxMenu.tag} 标签的资产…`,
          icon: <Plus className="h-3.5 w-3.5" />,
          onSelect: () => {
            openCreateModal();
            setFTags([ctxMenu.tag]);
          },
        },
      ];
    }
    return [
      { type: 'header', label: '运维与数据工作台' },
      {
        type: 'item',
        id: 'ws-new-ssh',
        label: '新建 SSH 服务器…',
        icon: <Terminal className="h-3.5 w-3.5" />,
        onSelect: () => {
          openCreateModal();
          handleDriverChange('ssh');
        },
      },
      {
        type: 'item',
        id: 'ws-new-db',
        label: '新建数据库连接 (SQL / Redis / ES)…',
        icon: <Database className="h-3.5 w-3.5" />,
        onSelect: () => {
          openCreateModal();
          handleDriverChange('mysql');
        },
      },
      {
        type: 'item',
        id: 'ws-cluster',
        label: '打开集群批量运维',
        icon: <LayoutGrid className="h-3.5 w-3.5" />,
        onSelect: () => setClusterOpen(true),
      },
      { type: 'separator' },
      {
        type: 'item',
        id: 'ws-refresh',
        label: '刷新凭证库与 Mesh 节点',
        icon: <RefreshCw className="h-3.5 w-3.5" />,
        onSelect: () => void loadAll(),
      },
      {
        type: 'item',
        id: 'ws-reset-filters',
        label: '清除所有筛选条件',
        disabled: activeGroup === 'all' && activeTag === 'all' && engineFilter === 'all' && !searchQuery,
        onSelect: () => {
          setActiveGroup('all');
          setActiveTag('all');
          setEngineFilter('all');
          setSearchQuery('');
        },
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctxMenu, assets, meshNodes, vaultCreds, openTabIds, activeTabId, activeGroup, activeTag, engineFilter, searchQuery]);

  const handleDeleteAsset = async (a: OpsAssetRef, e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (!window.confirm(`确认从 Astmora 凭证库删除「${a.name}」吗？`)) return;
    try {
      await getAstmora().credentials.delete(a.id);
      closeAssetTab(a.id);
      notify(`已删除「${a.name}」`);
      await loadAll();
    } catch (err) {
      notify(`删除失败: ${formatOpsError(err)}`, 'error');
    }
  };

  const handleAskAi = () => {
    const cur = activeTabId ? assetMap.get(activeTabId) : null;
    if (!cur) return;
    const pf = cur.credential?.public_fields ?? {};
    const text = `我正在 Astmora 运维工作台操作 ${cur.kind.toUpperCase()} 资产「${cur.name}」(凭证 ID: ${cur.id}，地址: ${cur.target_host || pf.endpoint || '-'}${cur.target_port ? ':' + cur.target_port : ''}${pf.database ? '/' + pf.database : ''})，请帮我分析或协助执行排查。`;
    void getAstmora().chat?.insertContext?.(text);
    notify('已将当前资产上下文插入对话输入框');
  };

  const sshAuthIndicator = (a: OpsAssetRef): 'key' | 'pwd' | 'linked' | 'none' => {
    const pf = a.credential?.public_fields ?? {};
    const keys = a.credential?.field_keys ?? [];
    if (pf.credential_id) return 'linked';
    if (keys.includes('private_key')) return 'key';
    if (keys.includes('password')) return 'pwd';
    return 'none';
  };

  return (
    <div ref={rootRef} className="flex h-full w-full overflow-hidden bg-background text-foreground">
      {/* Left Collapsible & Resizable Unified Ops Sidebar */}
      {sidebarOpen && (
        <>
          <aside
            ref={sidebarRef}
            style={{
              width: sidebarWidth,
              maxWidth: `max(${MIN_SIDEBAR_WIDTH}px, calc(100% - ${MIN_WORKSPACE_WIDTH}px))`,
            }}
            className="flex shrink-0 flex-col border-r border-border bg-sidebar"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-1.5 border-b border-border px-3 py-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <Server className="h-4 w-4 shrink-0 text-primary" />
                <span className="truncate text-[13px] font-semibold">运维与数据工作台</span>
                <Badge variant="secondary" className="h-4 shrink-0 px-1.5 text-[10px]">
                  {assets.length}
                </Badge>
              </div>
              <div className="flex shrink-0 items-center gap-1">
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                title="集群批量运维"
                onClick={() => setClusterOpen((v) => !v)}
              >
                <LayoutGrid className={cn('h-3.5 w-3.5', clusterOpen && 'text-primary')} />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                title="刷新 Astmora 凭证库"
                onClick={() => void loadAll()}
              >
                <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
              </Button>
              <Button
                id="newConnBtn"
                variant="default"
                size="sm"
                className="h-6 px-2 text-[11px] gap-1"
                onClick={() => openCreateModal()}
              >
                <Plus className="h-3 w-3" />
                新建
              </Button>
            </div>
          </div>

          {/* Search + Engine + Group + Colored Tag Filters */}
          <div className="space-y-2 border-b border-border p-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索名称、IP、库名、标签..."
                className="h-7 pl-7 pr-6 text-[11.5px]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            {/* 5-Way Engine Filter: 全部 / SSH / SQL / Redis / ES */}
            <div className="grid grid-cols-5 gap-0.5 rounded-md bg-muted/70 p-0.5 text-[10.5px]">
              {(
                [
                  ['all', '全部', counts.all],
                  ['ssh', 'SSH', counts.ssh],
                  ['sql', 'SQL', counts.sql],
                  ['redis', 'Redis', counts.redis],
                  ['elasticsearch', 'ES', counts.elasticsearch],
                ] as const
              ).map(([k, lbl, cnt]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    setEngineFilter(k);
                    setActiveTag('all');
                  }}
                  className={cn(
                    'rounded px-1 py-0.5 font-medium transition-colors truncate',
                    engineFilter === k
                      ? 'bg-card text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                  title={`${lbl} (${cnt})`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {/* Group Chips */}
            {allGroups.length > 0 && (
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => setActiveGroup('all')}
                  className={cn(
                    'rounded-full border px-2 py-0.5 text-[10.5px] transition-colors',
                    activeGroup === 'all'
                      ? 'border-primary/45 bg-primary/15 text-primary font-medium'
                      : 'border-border bg-card/60 text-muted-foreground hover:text-foreground',
                  )}
                >
                  全部分组
                </button>
                {allGroups.map(([g, cnt]) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setActiveGroup(activeGroup === g ? 'all' : g)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setCtxMenu({ kind: 'group', x: e.clientX, y: e.clientY, group: g });
                    }}
                    className={cn(
                      'rounded-full border px-2 py-0.5 text-[10.5px] transition-colors',
                      activeGroup === g
                        ? 'border-primary/45 bg-primary/15 text-primary font-medium'
                        : 'border-border bg-card/60 text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {g}
                    <span className="ml-1 opacity-65">{cnt}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Colored Tag Chips Filter Bar */}
            {allTags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                <Tag className="h-3 w-3 shrink-0 text-muted-foreground/70" />
                {activeTag !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setActiveTag('all')}
                    className="rounded-full border border-border bg-card px-1.5 py-0 text-[10px] text-muted-foreground hover:text-foreground"
                  >
                    清除
                  </button>
                )}
                {allTags.map(([t, cnt]) => {
                  const st = getTagColorStyle(t);
                  const active = activeTag === t;
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setActiveTag(active ? 'all' : t)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setCtxMenu({ kind: 'tag', x: e.clientX, y: e.clientY, tag: t });
                      }}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full border px-1.5 py-0 text-[10px] leading-4 transition-colors',
                        active ? st.activeBadge + ' font-medium' : st.badge,
                      )}
                    >
                      <span className={cn('h-1.5 w-1.5 rounded-full', st.dot)} />
                      <span>{t}</span>
                      <span className="opacity-70">{cnt}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Asset List */}
          <div
            className="flex-1 overflow-y-auto p-1.5 space-y-1"
            onContextMenu={(e) => {
              if (e.defaultPrevented) return;
              e.preventDefault();
              setCtxMenu({ kind: 'workspace', x: e.clientX, y: e.clientY });
            }}
          >
            {loading && assets.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                加载 Astmora 凭证库...
              </div>
            ) : filteredAssets.length === 0 ? (
              <div className="px-3 py-8 text-center text-xs text-muted-foreground space-y-2">
                <p>暂无匹配的资产</p>
                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => openCreateModal()}>
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  新建连接
                </Button>
              </div>
            ) : (
              filteredAssets.map((a) => {
                const meta = engineBadgeMeta(a.kind);
                const isActive = !clusterOpen && activeTabId === a.id;
                const isOpen = openTabIds.includes(a.id);
                const pf = a.credential?.public_fields ?? {};
                const hasTunnel = Boolean(pf.mesh_node_id || pf.proxy_url || pf.ssh_jump_id || pf.jump_host_id);
                const meshLabel = pf.mesh_node_id
                  ? pf.mesh_node_name || meshNodes.find((n) => n.node_id === pf.mesh_node_id)?.name || 'Mesh'
                  : '';
                const sshAuth = a.kind === 'ssh' ? sshAuthIndicator(a) : null;
                const subline =
                  a.kind === 'sqlite'
                    ? pf.file_path || ''
                    : a.kind === 'elasticsearch'
                      ? (pf.endpoint || '').replace(/^https?:\/\//, '')
                      : a.kind === 'ssh'
                        ? `${pf.username ? pf.username + '@' : ''}${a.target_host}:${a.target_port || 22}`
                        : `${a.target_host || '127.0.0.1'}:${a.target_port || ''}${pf.database ? '/' + pf.database : ''}`;
                return (
                  <div
                    key={a.id}
                    data-asset-card={a.id}
                    onClick={() => openAssetTab(a.id)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setCtxMenu({ kind: 'asset', x: e.clientX, y: e.clientY, asset: a });
                    }}
                    className={cn(
                      'group relative flex cursor-pointer flex-col gap-1 rounded-md border px-2.5 py-1.5 transition-colors',
                      isActive
                        ? 'border-primary/50 bg-card shadow-sm'
                        : 'border-transparent hover:border-border hover:bg-card/70',
                    )}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className={cn('h-2 w-2 shrink-0 rounded-full', meta.dotCls, !isOpen && 'opacity-65')} />
                        <span className="truncate text-[12px] font-medium">{a.name}</span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {a.readOnly && (
                          <span title="只读保护">
                            <Lock className="h-3 w-3 text-amber-500" />
                          </span>
                        )}
                        {sshAuth === 'key' && (
                          <span title="SSH 私钥">
                            <KeyRound className="h-3 w-3 text-emerald-500" />
                          </span>
                        )}
                        {sshAuth === 'linked' && (
                          <span title="已绑定复用凭据">
                            <KeyRound className="h-3 w-3 text-primary" />
                          </span>
                        )}
                        {hasTunnel && (
                          <span title="隧道/代理通道">
                            <Network className="h-3 w-3 text-primary" />
                          </span>
                        )}
                        <span
                          className={cn(
                            'rounded border px-1 py-0 text-[9.5px] font-semibold leading-4',
                            meta.badgeCls,
                          )}
                        >
                          {meta.label}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate font-mono text-[10.5px] text-muted-foreground" title={subline}>
                        {subline || a.id}
                      </span>
                      <div className="hidden items-center gap-0.5 group-hover:flex shrink-0">
                        <button
                          type="button"
                          title="编辑配置 / 标签 / 代理"
                          onClick={(e) => {
                            e.stopPropagation();
                            openCreateModal(a);
                          }}
                          className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                        >
                          <Edit3 className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          title="删除"
                          onClick={(e) => void handleDeleteAsset(a, e)}
                          className="rounded p-0.5 text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    {/* Group + Mesh Node + Colored Tag Chips */}
                    {((a.groups ?? []).length > 0 || (a.tags ?? []).length > 0 || meshLabel) && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {meshLabel && (
                          <span className="inline-flex items-center gap-0.5 rounded-full border border-primary/35 bg-primary/10 px-1.5 py-0 text-[9.5px] leading-4 text-primary font-medium">
                            <Network className="h-2.5 w-2.5" />
                            经 {meshLabel}
                          </span>
                        )}
                        {(a.groups ?? []).slice(0, 1).map((g) => (
                          <span
                            key={`g-${g}`}
                            className="rounded bg-muted px-1.5 py-0 text-[9.5px] leading-4 text-muted-foreground"
                          >
                            {g}
                          </span>
                        ))}
                        {(a.tags ?? []).slice(0, 3).map((t) => {
                          const st = getTagColorStyle(t);
                          return (
                            <span
                              key={`t-${t}`}
                              className={cn(
                                'inline-flex items-center gap-1 rounded-full border px-1.5 py-0 text-[9.5px] leading-4',
                                st.badge,
                              )}
                            >
                              <span className={cn('h-1 w-1 rounded-full', st.dot)} />
                              {t}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

            <div className="flex items-center justify-between border-t border-border bg-statusbar px-3 py-1.5 text-[10.5px] text-muted-foreground">
              <span className="truncate">
                数据 {counts.sql + counts.redis + counts.elasticsearch} · SSH {counts.ssh} · 复用凭据 {vaultCreds.length}
              </span>
            </div>
          </aside>

          {/* Draggable Sidebar Width Resize Handle */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="调整资产侧栏宽度"
            aria-valuemin={MIN_SIDEBAR_WIDTH}
            aria-valuemax={MAX_SIDEBAR_WIDTH}
            aria-valuenow={sidebarWidth}
            tabIndex={0}
            title="拖拽调节侧栏宽度（双击恢复默认）"
            onPointerDown={startSidebarResize}
            onDoubleClick={resetSidebarWidth}
            onKeyDown={handleSidebarResizeKeyDown}
            className="group relative z-20 -ml-[2px] -mr-[5px] w-[7px] shrink-0 cursor-col-resize select-none touch-none outline-none"
          >
            <div
              className={cn(
                'pointer-events-none absolute inset-y-0 left-[1px] w-[2px] transition-colors',
                sidebarResizing
                  ? 'bg-primary/80'
                  : 'bg-transparent group-hover:bg-primary/50 group-focus-visible:bg-primary/65',
              )}
            />
          </div>
        </>
      )}

      {/* Main Multi-Tab Workspace */}
      <div className="flex flex-1 min-w-0 flex-col overflow-hidden">
        {/* Top Multi-Tab Bar */}
        <div className="flex h-9 shrink-0 items-center justify-between border-b border-border bg-chrome px-1.5 gap-1">
          <div className="flex flex-1 min-w-0 items-center gap-1 overflow-x-auto">
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 shrink-0"
              title={sidebarOpen ? '收起资产侧栏' : '展开资产侧栏'}
              onClick={() => setSidebarOpen((v) => !v)}
            >
              {sidebarOpen ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
            </Button>

            <button
              type="button"
              onClick={() => setClusterOpen((v) => !v)}
              className={cn(
                'flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2 text-xs transition-colors',
                clusterOpen
                  ? 'border-border bg-background text-foreground font-medium shadow-sm'
                  : 'border-transparent text-muted-foreground hover:bg-background/50 hover:text-foreground',
              )}
            >
              <LayoutGrid className="h-3.5 w-3.5 text-primary" />
              集群批量
            </button>

            {openTabIds.map((id) => {
              const a = assetMap.get(id);
              if (!a) return null;
              const meta = engineBadgeMeta(a.kind);
              const active = !clusterOpen && activeTabId === id;
              return (
                <div
                  key={id}
                  onClick={() => {
                    setClusterOpen(false);
                    setActiveTabId(id);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setCtxMenu({ kind: 'tab', x: e.clientX, y: e.clientY, asset: a });
                  }}
                  className={cn(
                    'group flex h-7 max-w-[210px] shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors',
                    active
                      ? 'border-border bg-background text-foreground font-medium shadow-sm'
                      : 'border-transparent text-muted-foreground hover:bg-background/50 hover:text-foreground',
                  )}
                >
                  <span className={cn('h-2 w-2 shrink-0 rounded-full', meta.dotCls)} />
                  <span className="truncate">{a.name}</span>
                  {a.readOnly && <Lock className="h-3 w-3 shrink-0 text-amber-500" />}
                  <button
                    type="button"
                    onClick={(e) => closeAssetTab(id, e)}
                    className="ml-0.5 rounded p-0.5 opacity-60 hover:bg-accent hover:opacity-100"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="flex items-center gap-1 shrink-0 pl-1">
            {!clusterOpen && activeTabId && assetMap.get(activeTabId) && (() => {
              const activeAsset = assetMap.get(activeTabId)!;
              const curMeshId = activeAsset.credential?.public_fields?.mesh_node_id || '';
              return (
                <>
                  {activeAsset.kind !== 'sqlite' && meshNodes.length > 0 && (
                    <div
                      className="flex items-center gap-1 rounded-md border border-border bg-background/80 pl-2 pr-0.5 h-7 focus-within:border-primary/70"
                      title="选择通过哪个 Astmora Mesh 设备的网络访问此目标（如 PKU110、办公机、家服务器）"
                    >
                      <Network className={cn('h-3.5 w-3.5 shrink-0', curMeshId ? 'text-primary' : 'text-muted-foreground')} />
                      <Select
                        value={curMeshId}
                        onChange={(e) => void handleQuickSwitchMeshNode(activeAsset, e.target.value)}
                        className="h-6 w-auto max-w-[165px] border-0 bg-transparent px-1 text-[11.5px] font-medium text-foreground shadow-none ring-0 dark:border-0 dark:bg-transparent hover:border-0 hover:bg-transparent dark:hover:border-0 dark:hover:bg-transparent focus-visible:border-0 focus-visible:ring-0 cursor-pointer"
                      >
                        <option value="">
                          <span className="flex items-center gap-2 min-w-0">
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-sky-400/80" />
                            <span className="truncate">本机直连</span>
                          </span>
                        </option>
                        {meshNodes.map((n) => (
                          <option key={n.node_id} value={n.node_id}>
                            <span className="flex items-center gap-2 min-w-0">
                              <span
                                className={cn(
                                  'h-1.5 w-1.5 shrink-0 rounded-full',
                                  n.online
                                    ? 'bg-emerald-500 shadow-[0_0_0_2px_rgba(16,185,129,0.2)]'
                                    : 'border border-muted-foreground/60 bg-transparent',
                                )}
                              />
                              <span className={cn('truncate', !n.online && 'text-muted-foreground')}>
                                {n.name}
                                {n.is_self ? ' (本机)' : ''}
                              </span>
                            </span>
                          </option>
                        ))}
                      </Select>
                    </div>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-[11.5px] gap-1"
                    onClick={() => openCreateModal(activeAsset)}
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    配置
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-[11.5px] gap-1 text-primary"
                    onClick={handleAskAi}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    发给 AI
                  </Button>
                </>
              );
            })()}
          </div>
        </div>

        {/* Workspace Content */}
        <div className="relative flex-1 min-h-0 overflow-hidden">
          {clusterOpen && (
            <div className="h-full w-full overflow-hidden">
              <SshClusterWorkbench
                sshAssets={sshAssets}
                allAssets={assets}
                groups={groupSummaries}
                accessKey="astmora-bridge"
                onNotify={notify}
              />
            </div>
          )}

          {!clusterOpen && openTabIds.length === 0 && (
            <div
              className="flex h-full flex-col overflow-y-auto p-6"
              onContextMenu={(e) => {
                if (e.defaultPrevented) return;
                e.preventDefault();
                setCtxMenu({ kind: 'workspace', x: e.clientX, y: e.clientY });
              }}
            >
              <div className="mx-auto w-full max-w-5xl space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold">
                      运维与数据一体化工作台 · SSH / MySQL / PG / SQLite / Redis / ES
                    </h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      所有 SSH 主机、数据库、Redis、ES 凭据均由 Astmora 凭证库加密托管，支持同屏多标签、分组与彩色标签筛选、SOCKS5/跳板机穿透与集群批量执行。
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => setClusterOpen(true)}>
                      <LayoutGrid className="mr-1.5 h-3.5 w-3.5" />
                      集群批量执行
                    </Button>
                    <Button id="emptyNewBtn" size="sm" onClick={() => openCreateModal()}>
                      <Plus className="mr-1.5 h-3.5 w-3.5" />
                      新建连接 / 主机
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredAssets.slice(0, 36).map((a) => {
                    const meta = engineBadgeMeta(a.kind);
                    const pf = a.credential?.public_fields ?? {};
                    return (
                      <div
                        key={a.id}
                        onClick={() => openAssetTab(a.id)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setCtxMenu({ kind: 'asset', x: e.clientX, y: e.clientY, asset: a });
                        }}
                        className="group cursor-pointer rounded-lg border border-border bg-card p-3.5 transition-all hover:border-primary/50 hover:shadow-sm"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            {a.kind === 'ssh' ? (
                              <Terminal className="h-3.5 w-3.5 shrink-0 text-primary" />
                            ) : (
                              <Database className="h-3.5 w-3.5 shrink-0 text-primary" />
                            )}
                            <span className="truncate text-sm font-medium">{a.name}</span>
                          </div>
                          <span
                            className={cn(
                              'rounded border px-1.5 py-0.5 text-[10px] font-semibold',
                              meta.badgeCls,
                            )}
                          >
                            {meta.label}
                          </span>
                        </div>
                        <div className="mt-1.5 truncate font-mono text-[11px] text-muted-foreground">
                          {a.kind === 'sqlite'
                            ? pf.file_path || '-'
                            : a.kind === 'elasticsearch'
                              ? pf.endpoint || '-'
                              : a.kind === 'ssh'
                                ? `${pf.username ? pf.username + '@' : ''}${a.target_host}:${a.target_port || 22}`
                                : `${a.target_host || '127.0.0.1'}:${a.target_port || ''}${pf.database ? '/' + pf.database : ''}`}
                        </div>
                        <div className="mt-2.5 flex items-center justify-between gap-1">
                          <div className="flex flex-wrap gap-1">
                            {(a.groups ?? []).map((g) => (
                              <span key={g} className="rounded bg-muted px-1.5 py-0 text-[10px] text-muted-foreground">
                                {g}
                              </span>
                            ))}
                            {(a.tags ?? []).slice(0, 3).map((t) => {
                              const st = getTagColorStyle(t);
                              return (
                                <span
                                  key={t}
                                  className={cn(
                                    'inline-flex items-center gap-1 rounded-full border px-1.5 py-0 text-[10px]',
                                    st.badge,
                                  )}
                                >
                                  <span className={cn('h-1.5 w-1.5 rounded-full', st.dot)} />
                                  {t}
                                </span>
                              );
                            })}
                          </div>
                          <span className="shrink-0 text-[11px] text-primary opacity-0 transition-opacity group-hover:opacity-100">
                            打开 →
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {openTabIds.map((id) => {
            const a = assetMap.get(id);
            if (!a) return null;
            const visible = !clusterOpen && activeTabId === id;
            const netKey = `${id}:${a.credential?.public_fields?.mesh_node_id || 'direct'}`;
            return (
              <div key={netKey} className={cn('h-full w-full overflow-hidden', !visible && 'hidden')}>
                {a.kind === 'ssh' ? (
                  <SshWorkbench
                    asset={a}
                    allSshAssets={sshAssets}
                    accessKey="astmora-bridge"
                    dark={dark}
                    active={visible}
                    onNotify={notify}
                    onBackToOverview={() => closeAssetTab(id)}
                    onOpenCluster={() => setClusterOpen(true)}
                  />
                ) : a.kind === 'redis' ? (
                  <RedisWorkbench
                    asset={a}
                    accessKey="astmora-bridge"
                    onNotify={notify}
                    onBackToOverview={() => closeAssetTab(id)}
                  />
                ) : a.kind === 'elasticsearch' ? (
                  <ElasticsearchWorkbench
                    asset={a}
                    accessKey="astmora-bridge"
                    onNotify={notify}
                    onBackToOverview={() => closeAssetTab(id)}
                  />
                ) : (
                  <MysqlWorkbench
                    asset={a}
                    allMysqlAssets={sqlAssets}
                    accessKey="astmora-bridge"
                    onNotify={notify}
                    onBackToOverview={() => closeAssetTab(id)}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Unified Create / Edit Connection Dialog (SSH + SQL + Redis + ES + Tags + Tunnel) */}
      <Dialog
        open={modalOpen}
        onOpenChange={setModalOpen}
        title={editingAsset ? `编辑配置 · ${editingAsset.name}` : '新建 SSH / 数据连接（加密存入 Astmora 凭证库）'}
        className="max-w-lg"
      >
        <div id="connModal" className={cn('space-y-3', modalOpen && 'open')}>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label>连接类型</Label>
              <Select
                id="fDriver"
                value={fDriver}
                disabled={Boolean(editingAsset)}
                onChange={(e) => handleDriverChange(e.target.value as DriverKind)}
              >
                <option value="ssh">SSH 服务器（终端 + SFTP）</option>
                <option value="mysql">MySQL / MariaDB</option>
                <option value="postgres">PostgreSQL</option>
                <option value="sqlite">SQLite (本地文件)</option>
                <option value="redis">Redis</option>
                <option value="elasticsearch">Elasticsearch / OpenSearch</option>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>分组（如：镜玩、纳贝医生）</Label>
              <Input value={fGroup} onChange={(e) => setFGroup(e.target.value)} placeholder="可选" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label>显示名称</Label>
              <Input id="fName" value={fName} onChange={(e) => setFName(e.target.value)} placeholder="如：生产主库 / web-01" />
            </div>
            <div className="space-y-1">
              <Label>凭证 ID（留空自动生成）</Label>
              <Input
                id="fId"
                value={fId}
                disabled={Boolean(editingAsset)}
                onChange={(e) => setFId(e.target.value)}
                placeholder="自动生成"
                className="font-mono"
              />
            </div>
          </div>

          {/* Interactive Colored Tags Chips Editor */}
          <div className="space-y-1.5">
            <Label className="flex items-center gap-1">
              <Tag className="h-3 w-3" /> 标签（回车或逗号添加，如 prod、test1、readonly）
            </Label>
            <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1.5">
              {fTags.map((t) => {
                const st = getTagColorStyle(t);
                return (
                  <span
                    key={t}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]',
                      st.badge,
                    )}
                  >
                    <span className={cn('h-1.5 w-1.5 rounded-full', st.dot)} />
                    {t}
                    <button
                      type="button"
                      onClick={() => setFTags((prev) => prev.filter((x) => x !== t))}
                      className="ml-0.5 opacity-70 hover:opacity-100"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                );
              })}
              <input
                value={fTagInput}
                onChange={(e) => setFTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ',') {
                    e.preventDefault();
                    addTagsFromInput(fTagInput);
                  }
                }}
                onBlur={() => addTagsFromInput(fTagInput)}
                placeholder="输入标签后按回车..."
                className="min-w-[110px] flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
              />
            </div>
            {allTags.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {allTags
                  .filter(([t]) => !fTags.includes(t))
                  .slice(0, 8)
                  .map(([t]) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setFTags((prev) => (prev.includes(t) ? prev : [...prev, t]))}
                      className="rounded-full border border-dashed border-border px-1.5 py-0 text-[10px] text-muted-foreground hover:border-primary hover:text-primary"
                    >
                      + {t}
                    </button>
                  ))}
              </div>
            )}
          </div>

          {fDriver === 'sqlite' ? (
            <div className="space-y-1">
              <Label>SQLite 文件路径（服务端路径）</Label>
              <Input id="fFilePath" value={fFilePath} onChange={(e) => setFFilePath(e.target.value)} placeholder="/path/to/app.db" className="font-mono" />
            </div>
          ) : fDriver === 'elasticsearch' ? (
            <>
              <div className="space-y-1">
                <Label>Endpoint URL</Label>
                <Input value={fEndpoint} onChange={(e) => setFEndpoint(e.target.value)} placeholder="http://127.0.0.1:9200" className="font-mono" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>用户名</Label>
                  <Input value={fUser} onChange={(e) => setFUser(e.target.value)} placeholder="elastic" />
                </div>
                <div className="space-y-1">
                  <Label>密码</Label>
                  <Input type="password" value={fPass} onChange={(e) => setFPass(e.target.value)} placeholder={editingAsset ? '已加密，留空不变' : '可选'} />
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2 space-y-1">
                  <Label>主机地址</Label>
                  <Input id="fHost" value={fHost} onChange={(e) => setFHost(e.target.value)} placeholder="127.0.0.1" className="font-mono" />
                </div>
                <div className="space-y-1">
                  <Label>端口</Label>
                  <Input id="fPort" value={fPort} onChange={(e) => setFPort(e.target.value)} className="font-mono" />
                </div>
              </div>

              {fDriver === 'ssh' ? (
                <div className="space-y-2 rounded-md border border-border bg-muted/30 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex-1 space-y-1">
                      <Label>SSH 用户名</Label>
                      <Input value={fUser} onChange={(e) => setFUser(e.target.value)} placeholder="root" className="h-7 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label>认证方式</Label>
                      <div className="flex gap-1 text-[11px]">
                        {([['credential', '复用凭据'], ['password', '密码'], ['private_key', '私钥']] as const).map(([k, lbl]) => (
                          <button
                            key={k}
                            type="button"
                            onClick={() => setFAuthKind(k)}
                            className={cn(
                              'rounded border px-2 py-1 transition-colors',
                              fAuthKind === k ? 'border-primary bg-primary/15 text-primary font-medium' : 'border-border bg-background text-muted-foreground',
                            )}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                  {fAuthKind === 'credential' && (
                    <Select value={fCredId} onChange={(e) => setFCredId(e.target.value)} className="h-8 text-xs">
                      <option value="">-- 选择已迁移的复用凭据 (ssh-vault-*) --</option>
                      {vaultCreds.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.username || '-'} · {c.authKind === 'private_key' ? '私钥' : '密码'})
                        </option>
                      ))}
                    </Select>
                  )}
                  {fAuthKind === 'password' && (
                    <Input type="password" value={fPass} onChange={(e) => setFPass(e.target.value)} placeholder={editingAsset ? '已加密，留空不变' : '输入 SSH 密码'} />
                  )}
                  {fAuthKind === 'private_key' && (
                    <div className="space-y-1.5">
                      <textarea
                        rows={3}
                        value={fPrivKey}
                        onChange={(e) => setFPrivKey(e.target.value)}
                        placeholder="粘贴 OpenSSH / PEM 私钥（留空不变）"
                        className="w-full rounded-md border border-input bg-background px-2 py-1 font-mono text-xs"
                      />
                      <Input type="password" value={fPassphrase} onChange={(e) => setFPassphrase(e.target.value)} placeholder="私钥口令（可选）" className="h-7 text-xs" />
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label>用户名</Label>
                      <Input id="fUser" value={fUser} onChange={(e) => setFUser(e.target.value)} placeholder={fDriver === 'redis' ? '可选' : 'root'} />
                    </div>
                    <div className="space-y-1">
                      <Label>密码（加密存储）</Label>
                      <Input id="fPass" type="password" value={fPass} onChange={(e) => setFPass(e.target.value)} placeholder={editingAsset ? '已加密，留空不变' : '输入密码'} />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label>{fDriver === 'redis' ? '默认 DB 编号 (0-15)' : '默认数据库名（可选）'}</Label>
                    {fDriver === 'redis' ? (
                      <Input id="fDbIndex" value={fDbIndex} onChange={(e) => setFDbIndex(e.target.value)} className="font-mono" />
                    ) : (
                      <Input id="fDatabase" value={fDatabase} onChange={(e) => setFDatabase(e.target.value)} placeholder="如：drnabe" />
                    )}
                  </div>
                </>
              )}
            </>
          )}

          {/* Network Tunnel / Access Node */}
          {fDriver !== 'sqlite' && (
            <div className="rounded-md border border-border bg-muted/30 p-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="flex items-center gap-1.5 text-xs font-medium">
                  <Network className="h-3.5 w-3.5 text-primary" />
                  访问网络节点 / 通道
                </span>
                <div className="flex gap-1 text-[11px]">
                  {(
                    [
                      ['direct', '直连'],
                      ['mesh', 'Mesh 节点'],
                      ['ssh', 'SSH 跳板'],
                      ['socks5', 'SOCKS5'],
                    ] as const
                  ).map(([m, lbl]) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setFTunnelMode(m)}
                      className={cn(
                        'rounded px-2 py-0.5 border transition-colors',
                        fTunnelMode === m
                          ? 'border-primary bg-primary/15 text-primary font-medium'
                          : 'border-border bg-background text-muted-foreground',
                      )}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
              {fTunnelMode === 'mesh' && (
                <div className="space-y-1">
                  <Select
                    value={fMeshNodeId}
                    onChange={(e) => setFMeshNodeId(e.target.value)}
                    className="h-8 text-xs"
                  >
                    <option value="">-- 选择 Astmora Mesh 访问节点（如 PKU110 / 办公机 / 服务器） --</option>
                    {meshNodes.map((n) => (
                      <option key={n.node_id} value={n.node_id}>
                        <span className="flex items-center gap-2 min-w-0">
                          <span
                            className={cn(
                              'h-1.5 w-1.5 shrink-0 rounded-full',
                              n.online
                                ? 'bg-emerald-500 shadow-[0_0_0_2px_rgba(16,185,129,0.2)]'
                                : 'border border-muted-foreground/60 bg-transparent',
                            )}
                          />
                          <span className={cn('truncate', !n.online && 'text-muted-foreground')}>
                            {n.name} ({n.os}
                            {n.is_self ? ' · 本机' : ''} · {n.online ? '在线' : '离线'})
                          </span>
                        </span>
                      </option>
                    ))}
                  </Select>
                  <p className="text-[10.5px] text-muted-foreground">
                    通过所选 Astmora 组网节点的网络出口/内网直达目标（自动建立端到端加密 QUIC 隧道，支持穿透白名单与局域网）
                  </p>
                </div>
              )}
              {fTunnelMode === 'socks5' && (
                <Input value={fProxyUrl} onChange={(e) => setFProxyUrl(e.target.value)} placeholder="socks5://127.0.0.1:10808" className="h-7 font-mono text-xs" />
              )}
              {fTunnelMode === 'ssh' && (
                <Select value={fSshJumpId} onChange={(e) => setFSshJumpId(e.target.value)} className="h-7 text-xs">
                  <option value="">-- 选择 SSH 跳板主机 --</option>
                  {sshAssets
                    .filter((h) => h.id !== editingAsset?.id)
                    .map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.name} ({h.target_host}:{h.target_port})
                      </option>
                    ))}
                </Select>
              )}
            </div>
          )}

          {/* Flags */}
          {fDriver !== 'ssh' && (
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="flex cursor-pointer items-center gap-1.5">
                <input id="fReadOnly" type="checkbox" checked={fReadOnly} onChange={(e) => setFReadOnly(e.target.checked)} />
                <span>只读保护</span>
              </label>
              {fDriver !== 'sqlite' && fDriver !== 'elasticsearch' && (
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input id="fTls" type="checkbox" checked={fTls} onChange={(e) => setFTls(e.target.checked)} />
                  <span>启用 TLS</span>
                </label>
              )}
              {(fDriver === 'redis' || fDriver === 'elasticsearch') && (
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input type="checkbox" checked={fTlsSkipVerify} onChange={(e) => setFTlsSkipVerify(e.target.checked)} />
                  <span>跳过证书校验</span>
                </label>
              )}
            </div>
          )}

          {modalError && (
            <div id="modalErr" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {modalError}
            </div>
          )}
          {modalTestResult && (
            <div
              className={cn(
                'flex items-center gap-2 rounded-md border px-3 py-2 text-xs',
                modalTestResult.ok
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                  : 'border-destructive/30 bg-destructive/10 text-destructive',
              )}
            >
              {modalTestResult.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <XCircle className="h-4 w-4 shrink-0" />}
              <span className="break-all">{modalTestResult.text}</span>
            </div>
          )}

          <div className="flex items-center justify-between border-t border-border pt-2">
            <Button variant="outline" size="sm" disabled={modalTesting} onClick={() => void handleTestModal()}>
              {modalTesting ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <PlugZap className="mr-1.5 h-3.5 w-3.5" />}
              测试连接
            </Button>
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" onClick={() => setModalOpen(false)}>取消</Button>
              <Button id="saveConnBtn" size="sm" disabled={modalSaving} onClick={() => void handleSaveModal()}>
                {modalSaving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                保存到 Astmora 凭证库
              </Button>
            </div>
          </div>
        </div>
      </Dialog>

      <AssetContextMenu
        open={Boolean(ctxMenu)}
        x={ctxMenu?.x ?? 0}
        y={ctxMenu?.y ?? 0}
        entries={contextMenuEntries}
        compact
        onClose={() => setCtxMenu(null)}
      />
    </div>
  );
}
