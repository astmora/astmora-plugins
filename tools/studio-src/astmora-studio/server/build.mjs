import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const repoPluginsDir = path.resolve(rootDir, "../../../plugins/astmora-studio");
const scriptsOutDir = path.join(repoPluginsDir, "scripts");
const uiOutDir = path.join(repoPluginsDir, "ui");
const webDistDir = path.join(rootDir, "web/dist");

fs.mkdirSync(scriptsOutDir, { recursive: true });

// 1. Bundle pure-JS self-contained server.mjs (zero native deps, Node 22+ built-in node:sqlite)
const serverOut = path.join(scriptsOutDir, "server.mjs");
execFileSync(
  "bun",
  [
    "build",
    path.join(__dirname, "src/index.mjs"),
    "--target=node",
    "--format=esm",
    "--bundle",
    "--outfile",
    serverOut,
  ],
  { stdio: "inherit", cwd: __dirname }
);

function stripHiddenUnicode(text) {
  let out = "";
  let removed = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const isHidden =
      (code >= 0x200b && code <= 0x200f) ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069) ||
      code === 0xfeff ||
      code === 0x2060;
    if (isHidden) {
      removed++;
      // Replace inside JS string literals safely via unicode escape
      out += `\\u${code.toString(16).padStart(4, "0")}`;
    } else {
      out += text[i];
    }
  }
  return { out, removed };
}

function sanitizeJsFile(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  const { out, removed } = stripHiddenUnicode(raw);
  if (removed > 0) {
    fs.writeFileSync(filePath, out, "utf8");
    console.log(`Sanitized ${removed} invisible unicode char(s) in ${path.relative(repoPluginsDir, filePath)}`);
  }
}

sanitizeJsFile(serverOut);
fs.chmodSync(serverOut, 0o755);

// 2. Sync built web/dist -> plugins/astmora-studio/ui
if (fs.existsSync(webDistDir)) {
  fs.rmSync(uiOutDir, { recursive: true, force: true });
  fs.cpSync(webDistDir, uiOutDir, { recursive: true });
  // Sanitize any invisible unicode chars in minified UI assets for Zero-Trust static scan compliance
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(?:js|mjs|css|html|svg)$/i.test(entry.name)) sanitizeJsFile(full);
    }
  };
  walk(uiOutDir);
  console.log(`Copied web/dist -> ${uiOutDir}`);
} else {
  console.warn(`Warning: ${webDistDir} not found. Run web build first.`);
}

const sz = fs.statSync(serverOut).size;
console.log(`Built ${serverOut} (${(sz / 1024).toFixed(1)} KB)`);
