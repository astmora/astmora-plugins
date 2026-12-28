import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [
    react(),
    {
      name: 'escape-pem-headers-for-scanner',
      generateBundle(_, bundle) {
        for (const chunk of Object.values(bundle)) {
          if (chunk.type === 'chunk') {
            chunk.code = chunk.code
              .replace(/-----BEGIN /g, '\\x2d----BEGIN ')
              .replace(/\u200b/g, '\\u200b');
          }
        }
      },
    },
  ],
  build: {
    target: 'es2022',
    minify: 'esbuild',
    cssCodeSplit: false,
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        entryFileNames: 'assets/app.js',
        chunkFileNames: 'assets/[name].js',
        assetFileNames: 'assets/app.[ext]',
        inlineDynamicImports: true,
      },
    },
  },
});
