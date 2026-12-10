// Bundles the functions source together with the workspace packages
// (@ro/shared-types, @ro/validation, zod) into lib/index.js so that the deployed
// package.json only references registry dependencies.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const external = Object.keys(pkg.dependencies);

await build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outfile: 'lib/index.js',
  sourcemap: true,
  external,
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  logLevel: 'info',
});

mkdirSync('lib', { recursive: true });
writeFileSync('lib/.build-info.json', JSON.stringify({ builtAt: new Date().toISOString() }));
