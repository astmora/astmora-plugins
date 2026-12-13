// Sandbox-safe persistent key-value storage (mirrors localStorage API without throwing
// SecurityError inside `<iframe sandbox="allow-scripts">` opaque origins).

type AstmoraStorageBridge = {
  get?: (key: string) => Promise<{ value?: unknown } | unknown>;
  set?: (key: string, value: unknown) => Promise<unknown>;
  delete?: (key: string) => Promise<unknown>;
};

const mem = new Map<string, string>();
let hydrated = false;
let saveTimer: number | null = null;
const STORAGE_BLOB_KEY = 'ops_studio_ui_prefs_v1';

function getBridge(): AstmoraStorageBridge | null {
  const w = window as unknown as { astmora?: { storage?: AstmoraStorageBridge } };
  return w?.astmora?.storage ?? null;
}

function scheduleFlush() {
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer);
  }
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    const bridge = getBridge();
    if (!bridge?.set) return;
    const snapshot: Record<string, string> = {};
    for (const [k, v] of mem.entries()) {
      if (v.length <= 65536) {
        snapshot[k] = v;
      }
    }
    void bridge.set(STORAGE_BLOB_KEY, snapshot).catch(() => {});
  }, 400);
}

export async function hydrateSafeStorage(): Promise<void> {
  if (hydrated) return;
  hydrated = true;
  const bridge = getBridge();
  if (!bridge?.get) return;
  try {
    const res = await bridge.get(STORAGE_BLOB_KEY);
    const raw =
      res && typeof res === 'object' && 'value' in res
        ? (res as { value?: unknown }).value
        : res;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof v === 'string' && !mem.has(k)) {
          mem.set(k, v);
        }
      }
    }
  } catch {
    // ignore storage errors
  }
}

export const safeStorage = {
  getItem(key: string): string | null {
    return mem.has(key) ? mem.get(key)! : null;
  },
  setItem(key: string, value: string): void {
    mem.set(key, String(value));
    scheduleFlush();
  },
  removeItem(key: string): void {
    mem.delete(key);
    scheduleFlush();
  },
  clear(): void {
    mem.clear();
    scheduleFlush();
  },
  key(index: number): string | null {
    return Array.from(mem.keys())[index] ?? null;
  },
  get length(): number {
    return mem.size;
  },
};

export async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
