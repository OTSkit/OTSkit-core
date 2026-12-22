import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';

// The library compares classes with `instanceof` and reads `#private` fields of other
// instances, so a process must never hold two copies of it. The package therefore ships one
// build, and `import` and `require()` both resolve to that same file.

type Manifest = {
  main: string;
  module: string;
  types: string;
  sideEffects: unknown;
  files: string[];
  exports: Record<string, Record<string, unknown>>;
  scripts: Record<string, string>;
};

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as Manifest;
const entry = './dist/index.js';

describe('package entry points', () => {
  it('the package has one entry and it is the same file for import and require', () => {
    expect(manifest.exports).toEqual({ '.': { types: './dist/index.d.ts', default: entry } });
  });

  it('tools that still read "main" or "module" get that same file', () => {
    expect([manifest.main, manifest.module, manifest.types]).toEqual([entry, entry, './dist/index.d.ts']);
  });

  it('loading the package only defines its exports, and the manifest says so to bundlers', () => {
    expect(manifest.sideEffects).toBe(false);
  });

  it('the build writes a single format', () => {
    expect(manifest.scripts.build).toMatch(/--format esm(?![,\w])/);
  });

  it('no source file awaits while loading, so require() can load the build', () => {
    const src = new URL('../src/', import.meta.url);
    const awaiting = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((name) => name.endsWith('.ts'))
      .filter((name) => /^(?!\/\/)(?=\S).*\bawait\b/m.test(readFileSync(new URL(name, src), 'utf8')));
    expect(awaiting).toEqual([]);
  });
});

describe('what is published', () => {
  it('the manifest names every file one by one, so a stray file in dist cannot get in', () => {
    expect(manifest.files).toEqual(['dist/index.js', 'dist/index.d.ts', 'MIGRATION.md', 'SECURITY.md']);
  });

  it('packing stops when one of those files is missing: npm would publish without it', () => {
    expect(manifest.scripts.prepack).toBe('node scripts/pack-check.mjs');
  });
});

describe('the release commit', () => {
  it('carries the lockfile: npm writes the new version there too', () => {
    type Plugin = string | [string, { assets?: string[] }];
    const { plugins } = JSON.parse(readFileSync(new URL('../.releaserc.json', import.meta.url), 'utf8')) as {
      plugins: Plugin[];
    };
    const git = plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === '@semantic-release/git');
    expect(Array.isArray(git) ? git[1].assets : undefined).toEqual([
      'CHANGELOG.md',
      'package.json',
      'package-lock.json',
    ]);
  });
});
