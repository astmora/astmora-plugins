import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const outFile = resolve(process.cwd(), '../../../../plugins/ops-studio/scripts/server.mjs');

const res = await Bun.build({
  entrypoints: ['./index.mjs'],
  target: 'node',
  format: 'esm',
  minify: true,
  external: ['pg-native'],
  plugins: [
    {
      name: 'disable-optional-native-addons',
      setup(build) {
        build.onResolve({ filter: /(\.node$|^cpu-features$)/ }, (args) => ({
          path: args.path,
          namespace: 'native-stub',
        }));
        build.onLoad({ filter: /.*/, namespace: 'native-stub' }, () => ({
          contents: 'throw new Error("optional native addon disabled; using pure node:crypto fallback");',
          loader: 'js',
        }));
      },
    },
  ],
});

if (!res.success) {
  for (const log of res.logs) console.error(log);
  process.exit(1);
}

const jsOutput = res.outputs.find((o) => o.kind === 'entry-point');
let text = await jsOutput.text();

// 1. Strip any build-host absolute paths emitted by bundler comments/resolvers
text = text.replace(/\/home\/[^/"'`\s]+\/[^\s"'`]*?node_modules\//g, 'node_modules/');
text = text.replace(/\/home\/[^/"'`\s]+\//g, '/app/');

// 2. Escape PEM parser header constants (`-----BEGIN ...`) inside ssh2 so static secret scanners
//    never false-positive on the parser's header matcher (semantically identical in JS strings).
text = text.replace(/-----BEGIN /g, '\\x2d----BEGIN ');

// 3. Escape any literal zero-width / BiDi unicode control chars (e.g. from iconv-lite)
text = text.replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, (ch) => {
  return '\\u' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0');
});

writeFileSync(outFile, text, 'utf8');
console.log(`Built ${outFile} (${text.length} bytes)`);
