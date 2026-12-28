// Dynamic Astmora Theme Engine — parses `--astmora-*` host variables (Light, Ivory, Dark, Custom)
// into RGB channel triplets so Tailwind `rgb(var(--...) / <alpha-value>)` matches Astmora 1:1.

export interface AstmoraThemeSnapshot {
  mode?: 'light' | 'dark' | string;
  theme?: string;
  vars?: Record<string, string>;
}

function parseColorToRgbTriplet(raw: string | undefined): [number, number, number] | null {
  if (!raw) return null;
  const s = raw.trim();
  // #RGB or #RRGGBB
  const hex3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(s);
  if (hex3) {
    return [
      parseInt(hex3[1] + hex3[1], 16),
      parseInt(hex3[2] + hex3[2], 16),
      parseInt(hex3[3] + hex3[3], 16),
    ];
  }
  const hex6 = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(s);
  if (hex6) {
    return [
      parseInt(hex6[1], 16),
      parseInt(hex6[2], 16),
      parseInt(hex6[3], 16),
    ];
  }
  // rgb(r, g, b) or rgb(r g b / a)
  const rgbm = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(s);
  if (rgbm) {
    return [
      Math.max(0, Math.min(255, Math.round(Number(rgbm[1])))),
      Math.max(0, Math.min(255, Math.round(Number(rgbm[2])))),
      Math.max(0, Math.min(255, Math.round(Number(rgbm[3])))),
    ];
  }
  // Fallback: let browser canvas/computedStyle resolve oklch/hsl/named color
  if (typeof document !== 'undefined') {
    try {
      const ctx = document.createElement('canvas').getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#000000';
        ctx.fillStyle = s;
        const resolved = ctx.fillStyle;
        if (resolved !== '#000000' || s === '#000' || s === '#000000' || s === 'black') {
          return parseColorToRgbTriplet(resolved);
        }
      }
    } catch {
      // ignore
    }
  }
  return null;
}

function fmt(rgb: [number, number, number]): string {
  return `${rgb[0]} ${rgb[1]} ${rgb[2]}`;
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function isDarkRgb(rgb: [number, number, number]): boolean {
  const lum = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
  return lum < 0.55;
}

function readVarFromSources(
  vars: Record<string, string>,
  name: string,
  fallback: [number, number, number],
): [number, number, number] {
  const fromObj = parseColorToRgbTriplet(vars[name]);
  if (fromObj) return fromObj;
  if (typeof document !== 'undefined') {
    const cs = window.getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    const fromCss = parseColorToRgbTriplet(cs);
    if (fromCss) return fromCss;
  }
  return fallback;
}

export function applyAstmoraTheme(snapshot?: AstmoraThemeSnapshot | null): boolean {
  const root = document.documentElement;
  const vars = snapshot?.vars ?? {};
  const hostBg =
    parseColorToRgbTriplet(vars['--astmora-bg']) ??
    (typeof document !== 'undefined'
      ? parseColorToRgbTriplet(window.getComputedStyle(root).getPropertyValue('--astmora-bg').trim())
      : null);
  const isDark =
    snapshot?.mode === 'dark'
      ? true
      : snapshot?.mode === 'light'
        ? false
        : hostBg !== null
          ? isDarkRgb(hostBg)
          : root.classList.contains('dark') ||
            (typeof window !== 'undefined' &&
              Boolean(window.matchMedia?.('(prefers-color-scheme: dark)')?.matches));
  const mode = isDark ? 'dark' : 'light';

  root.classList.toggle('dark', isDark);
  root.style.colorScheme = mode;
  if (snapshot?.theme) {
    root.dataset.theme = snapshot.theme;
  }

  // Fallback defaults match Astmora's exact Light (#f6f8fa + #16774e) and Dark (#111414 + #1e8755)
  const bg = hostBg ?? (isDark ? [17, 20, 20] : [246, 248, 250]);
  const fg = readVarFromSources(vars, '--astmora-fg', isDark ? [242, 245, 244] : [28, 33, 39]);
  const panel = readVarFromSources(vars, '--astmora-panel', isDark ? [12, 15, 15] : [238, 241, 245]);
  const card = readVarFromSources(vars, '--astmora-card', isDark ? [23, 27, 27] : [255, 255, 255]);
  const cardFg = readVarFromSources(vars, '--astmora-card-fg', fg);
  const muted = readVarFromSources(vars, '--astmora-muted', isDark ? [28, 34, 34] : [237, 240, 245]);
  const mutedFg = readVarFromSources(vars, '--astmora-muted-fg', isDark ? [150, 160, 158] : [82, 91, 102]);
  const accent = readVarFromSources(vars, '--astmora-accent', isDark ? [34, 41, 41] : [229, 234, 241]);
  const accentFg = readVarFromSources(vars, '--astmora-accent-fg', fg);
  const brand = readVarFromSources(vars, '--astmora-brand', isDark ? [30, 135, 85] : [22, 119, 78]);
  const border = readVarFromSources(vars, '--astmora-border', isDark ? [34, 42, 41] : [223, 228, 236]);
  const borderAccent = readVarFromSources(vars, '--astmora-border-accent', isDark ? [48, 58, 57] : [202, 210, 222]);
  const destructive = readVarFromSources(vars, '--astmora-destructive', isDark ? [217, 83, 79] : [192, 57, 43]);

  const primaryFg: [number, number, number] = isDarkRgb(brand) ? [255, 255, 255] : [17, 20, 20];
  const destructiveFg: [number, number, number] = isDarkRgb(destructive) ? [255, 255, 255] : [17, 20, 20];
  const chrome = mixRgb(panel, bg, isDark ? 0.25 : 0.25);
  const statusbar = mixRgb(panel, border, isDark ? 0.18 : 0.2);
  const popover = isDark ? mixRgb(card, [255, 255, 255], 0.04) : card;
  const secondary = mixRgb(muted, accent, 0.45);

  const tokens: Record<string, string> = {
    '--background': fmt(bg),
    '--foreground': fmt(fg),
    '--chrome': fmt(chrome),
    '--sidebar': fmt(panel),
    '--statusbar': fmt(statusbar),
    '--card': fmt(card),
    '--card-foreground': fmt(cardFg),
    '--popover': fmt(popover),
    '--popover-foreground': fmt(cardFg),
    '--primary': fmt(brand),
    '--primary-foreground': fmt(primaryFg),
    '--secondary': fmt(secondary),
    '--secondary-foreground': fmt(accentFg),
    '--muted': fmt(muted),
    '--muted-foreground': fmt(mutedFg),
    '--accent': fmt(accent),
    '--accent-foreground': fmt(accentFg),
    '--destructive': fmt(destructive),
    '--destructive-foreground': fmt(destructiveFg),
    '--border': fmt(border),
    '--input': fmt(borderAccent),
    '--ring': fmt(brand),
  };

  for (const [k, v] of Object.entries(tokens)) {
    root.style.setProperty(k, v);
  }
  const radius = vars['--astmora-radius'];
  if (radius) {
    root.style.setProperty('--radius', radius);
  }

  return isDark;
}
