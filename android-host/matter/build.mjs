import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

await build({
  absWorkingDir: fileURLToPath(new URL('.', import.meta.url)),
  entryPoints: ['tv.mjs'],
  outfile: 'dist/matter-tv.mjs',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node24',
  keepNames: true,
  minify: true,
  // Android runs Node, so the optional Bun SQLite implementation is never loaded.
  external: ['./platform/BunSqlite.js'],
  banner: {
    js: "import {createRequire as makeNodeRequire} from 'node:module'; const require = makeNodeRequire(import.meta.url);",
  },
});
