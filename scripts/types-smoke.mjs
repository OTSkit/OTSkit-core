// Compiles TypeScript consumers against the packed package, the files npm would publish.
// CI runs it after the build.
//
// The package ships one ESM build with one declaration file. An ES module consumer imports
// it; a CommonJS consumer loads the same file with require(), which TypeScript accepts under
// `module: node20` and `module: nodenext`. Each consumer holds a valid use and a wrong one
// marked `@ts-expect-error`: if the types resolved to `any`, the wrong use would compile and
// the marker itself would be the error.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');

const consumers = {
  // CommonJS by extension. `import x = require()` is the typed form; a bare `require()` is `any`.
  'cjs.cts': `
    import core = require('@otskit/core');
    export function stampOf(file: core.DetachedTimestampFile): core.Timestamp {
      return file.timestamp;
    }
    export const code: core.OtsErrorCode = 'OTS_BAD_MAGIC';
    // @ts-expect-error the message of a timestamp is bytes, not text
    new core.Timestamp('not bytes');
  `,
  // ES module by extension. The Timestamp crosses to the CommonJS file and back: both sides
  // must see the same class, which has #private fields.
  'esm.mts': `
    import { DetachedTimestampFile, OpSHA256, type Timestamp } from '@otskit/core';
    import { stampOf } from './cjs.cjs';
    const stamp: Timestamp = stampOf(DetachedTimestampFile.fromHash(new OpSHA256(), new Uint8Array(32)));
    export const length: number = stamp.msg.length;
    // @ts-expect-error the message is read-only
    stamp.msg = new Uint8Array(1);
  `,
  // CommonJS because the consumer's package.json has no "type".
  'plain.ts': `
    import { Timestamp } from '@otskit/core';
    export const stamp: Timestamp = new Timestamp(new Uint8Array(32));
    // @ts-expect-error the message of a timestamp is bytes, not text
    new Timestamp('not bytes');
  `,
};

const modes = [{ module: 'nodenext' }, { module: 'node20' }, { module: 'preserve', moduleResolution: 'bundler' }];

// Outside the repository, so nothing resolves through the working tree.
const dir = mkdtempSync(join(tmpdir(), 'otskit-core-types-'));
try {
  execFileSync('npm', ['pack', '--pack-destination', dir], { cwd: root, stdio: 'ignore' });
  const [filename] = readdirSync(dir);
  const installed = join(dir, 'node_modules', '@otskit', 'core');
  mkdirSync(installed, { recursive: true });
  execFileSync('tar', ['-xzf', join(dir, filename), '-C', installed, '--strip-components=1']);

  writeFileSync(join(dir, 'package.json'), '{}');
  for (const [name, source] of Object.entries(consumers)) writeFileSync(join(dir, name), source);

  for (const mode of modes) {
    const compilerOptions = {
      ...mode,
      noEmit: true,
      strict: true,
      skipLibCheck: false,
      target: 'es2022',
      lib: ['es2022'],
      types: [],
    };
    writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions, files: Object.keys(consumers) }));
    let diagnostics = '';
    try {
      execFileSync(process.execPath, [tsc, '-p', dir], { encoding: 'utf8' });
    } catch (error) {
      diagnostics = error.stdout;
    }
    assert.equal(diagnostics, '', `consumers compile against the packed package with ${JSON.stringify(mode)}`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log('types smoke ok');
