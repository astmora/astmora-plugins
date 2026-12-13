import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  server: {
    port: 3741,
    proxy: {
      "/api": "http://127.0.0.1:3740",
      "/.well-known": "http://127.0.0.1:3740",
      "/ws": {
        target: "ws://127.0.0.1:3740",
        ws: true,
      },
    },
  },
});
