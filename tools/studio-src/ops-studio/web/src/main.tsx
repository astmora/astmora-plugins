import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { applyAstmoraTheme, type AstmoraThemeSnapshot } from './lib/astmoraTheme';
import { hydrateSafeStorage } from './lib/safeStorage';
import './index.css';

async function bootstrap() {
  const w = window as unknown as {
    astmora?: {
      theme?: AstmoraThemeSnapshot;
      events?: { on?: (ev: string, cb: (p: unknown) => void) => () => void };
    };
  };
  applyAstmoraTheme(w.astmora?.theme);
  w.astmora?.events?.on?.('theme:changed', (payload) => {
    applyAstmoraTheme(payload as AstmoraThemeSnapshot);
  });

  await hydrateSafeStorage();

  const rootEl = document.getElementById('root');
  if (rootEl) {
    createRoot(rootEl).render(
      <React.StrictMode>
        <App />
      </React.StrictMode>,
    );
  }
}

void bootstrap();
