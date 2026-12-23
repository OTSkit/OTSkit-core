// Compiles and runs the examples of the documentation against the packed package, the files
// npm would publish. CI runs it after the build.
//
// Every ```ts block of README.md and MIGRATION.md is compiled exactly as written, as a module
// of its own: nothing is added, so an example that forgets an import or a variable fails.
// Each README example is then run next to `hello-world.txt` and its real proof, and what it
// prints must be the ```text block that follows it in the README. The examples that read the
// document must fail when the document is a different one, and take one of any length.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const tsc = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
const PROOF = 'test/fixtures/ots/opentimestamps-client/hello-world.txt.ots';
const hexOf = (bytes) => Buffer.from(bytes).toString('hex');
const LANGUAGES = new Set(['ts', 'text', 'bash']);

/** The fenced blocks of a Markdown text, in order. */
const fences = (markdown) =>
  [...markdown.matchAll(/^```(\w*)\n([\s\S]*?)^```/gm)].map(([, language, body]) => ({ language, body }));

// Outside the repository, so nothing resolves through the working tree.
const dir = mkdtempSync(join(tmpdir(), 'otskit-core-readme-'));
try {
  execFileSync('npm', ['pack', '--pack-destination', dir], { cwd: root, stdio: 'ignore' });
  const [filename] = readdirSync(dir);
  const installed = join(dir, 'node_modules', '@otskit', 'core');
  mkdirSync(installed, { recursive: true });
  execFileSync('tar', ['-xzf', join(dir, filename), '-C', installed, '--strip-components=1']);

  const examples = []; // { name, source, output } — output only for the README
  for (const doc of ['README.md', 'MIGRATION.md']) {
    const blocks = fences(readFileSync(join(installed, doc), 'utf8'));
    blocks.forEach(({ language, body }, i) => {
      assert.ok(LANGUAGES.has(language), `${doc}: block ${i + 1} is marked "${language}"; use ts, text or bash`);
      if (language !== 'ts') return;
      const example = { name: `${doc.replace('.md', '')}-${i + 1}`, source: body };
      if (doc === 'README.md') {
        assert.equal(blocks[i + 1]?.language, 'text', `README.md: example ${i + 1} is not followed by its output`);
        example.output = blocks[i + 1].body;
      }
      examples.push(example);
    });
  }
  const runnable = examples.filter((example) => example.output !== undefined);
  assert.ok(runnable.length > 0, 'README.md has examples');

  writeFileSync(join(dir, 'package.json'), '{}');
  for (const { name, source } of examples) writeFileSync(join(dir, `${name}.mts`), source);
  const compilerOptions = {
    module: 'nodenext',
    strict: true,
    target: 'es2022',
    lib: ['es2022'],
    types: ['node'],
    typeRoots: [join(root, 'node_modules', '@types')],
    skipLibCheck: true,
  };
  writeFileSync(
    join(dir, 'tsconfig.json'),
    JSON.stringify({ compilerOptions, files: examples.map(({ name }) => `${name}.mts`) }),
  );
  let diagnostics = '';
  try {
    execFileSync(process.execPath, [tsc, '-p', dir], { encoding: 'utf8' });
  } catch (error) {
    diagnostics = error.stdout;
  }
  assert.equal(diagnostics, '', 'the examples compile against the packed package exactly as written');

  const run = ({ name }) => spawnSync(process.execPath, [join(dir, `${name}.mjs`)], { cwd: dir, encoding: 'utf8' });

  copyFileSync(join(root, PROOF), join(dir, 'hello-world.txt.ots'));
  writeFileSync(join(dir, 'hello-world.txt'), 'Hello World!\n');
  for (const example of runnable) {
    const { status, stdout, stderr } = run(example);
    assert.equal(status, 0, `${example.name} runs: ${stderr}`);
    assert.equal(stdout, example.output, `${example.name} prints what the README says`);
  }

  const readers = runnable.filter(({ source }) => source.includes("readFileSync('hello-world.txt')"));
  assert.ok(readers.length > 0, 'an example checks the document against its proof');
  const refusesAnotherDocument = (why) => {
    for (const example of readers) {
      const { status, stderr } = run(example);
      assert.notEqual(status, 0, `${example.name} fails when the document is not the stamped one (${why})`);
      assert.match(stderr, /This proof is for another file/, `${example.name} says why it failed (${why})`);
    }
  };
  writeFileSync(join(dir, 'hello-world.txt'), 'Another document\n');
  refusesAnotherDocument('a short document');

  // A document longer than one operation may take (4096 bytes): the examples are about whole
  // files, so they must accept it when the proof is about it and refuse it when it is not.
  const { DetachedTimestampFile, OpSHA256, makePending } = await import(join(installed, 'dist', 'index.js'));
  const long = new Uint8Array(4097).fill(0x41);
  const proofOfLong = DetachedTimestampFile.fromBytes(new OpSHA256(), long);
  proofOfLong.timestamp.addAttestation(makePending('https://calendar.example'));
  writeFileSync(join(dir, 'hello-world.txt.ots'), proofOfLong.serializeToBytes());
  writeFileSync(join(dir, 'hello-world.txt'), long);
  for (const example of readers) {
    const { status, stderr } = run(example);
    assert.equal(status, 0, `${example.name} accepts a document of ${long.length} bytes: ${stderr}`);
  }
  writeFileSync(
    join(dir, 'hello-world.txt'),
    long.map(() => 0x42),
  );
  refusesAnotherDocument('a long document');

  // A proof that names a block which does not confirm it, one that does and, last in the tree, a
  // lower one with no header: the example must report the three, the lowest first.
  const { makeBitcoin, OpAppend } = await import(join(installed, 'dist', 'index.js'));
  const real = DetachedTimestampFile.deserialize(readFileSync(join(root, PROOF)));
  const wrong = real.timestamp.add(new OpAppend(new Uint8Array([1]))).add(new OpSHA256());
  wrong.addAttestation(makeBitcoin(358391));
  real.timestamp.add(new OpAppend(new Uint8Array([2]))).addAttestation(makeBitcoin(358390));
  writeFileSync(join(dir, 'hello-world.txt.ots'), real.serializeToBytes());
  writeFileSync(join(dir, 'hello-world.txt'), 'Hello World!\n');
  for (const example of readers) {
    const { status, stdout, stderr } = run(example);
    assert.equal(status, 0, `${example.name} goes on after an attestation that does not verify: ${stderr}`);
    const lines = stdout.trimEnd().split('\n');
    assert.equal(lines.length, 3, `${example.name} reports every attestation: ${stdout}`);
    assert.equal(lines[0], 'Bitcoin block 358390 was not checked: its header is missing');
    // The time of a block is what its miner declared, good to the day and not to the second.
    const attested = lines.filter((line) =>
      /^Bitcoin block 358391 attests existence as of \d{4}-\d{2}-\d{2} UTC$/.test(line),
    );
    assert.equal(attested.length, 1, `${example.name} dates the proof to the day: ${stdout}`);
  }

  // The migration guide's replacements for the tree walks, on a pending attestation that
  // sits below another one: the old walk stops at the first, the full one reaches both.
  const guide = examples.find(({ source }) => source.includes('export const withPending'));
  assert.ok(guide, 'MIGRATION.md shows how to reach every pending attestation');
  const { firstAttested, withPending } = await import(join(dir, `${guide.name}.mjs`));
  const nested = DetachedTimestampFile.fromBytes(new OpSHA256(), long).timestamp;
  nested.addAttestation(makePending('https://a.example'));
  const below = nested.add(new OpSHA256());
  below.addAttestation(makePending('https://b.example'));
  below.add(new OpSHA256()).addAttestation(makeBitcoin(1));
  assert.deepEqual(firstAttested(nested), [nested], 'firstAttested stops at the first attested node');
  assert.deepEqual(withPending(nested), [nested, below], 'withPending reaches the pending one below it');

  // The guide's replacement for addExisting, on the real proof (one path: it comes back as it
  // is) and on the tree above with a second Bitcoin attestation (one file for each).
  const cut = examples.find(({ source }) => source.includes('export const pruned'));
  assert.ok(cut, 'MIGRATION.md shows how to cut a proof down to one path');
  const { pruned } = await import(join(dir, `${cut.name}.mjs`));
  const untouched = readFileSync(join(root, PROOF));
  assert.deepEqual(
    pruned(DetachedTimestampFile.deserialize(untouched)).map(hexOf),
    [hexOf(untouched)],
    'a proof with one path is itself',
  );
  nested.add(new OpSHA256()).add(new OpSHA256()).add(new OpSHA256()).addAttestation(makeBitcoin(2));
  const heights = pruned(new DetachedTimestampFile(new OpSHA256(), nested)).map((bytes) =>
    DetachedTimestampFile.deserialize(bytes)
      .timestamp.allAttestations()
      .map(({ attestation }) => `${attestation.kind} ${attestation.height}`),
  );
  assert.deepEqual(heights, [['bitcoin 1'], ['bitcoin 2']], 'each pruned file keeps one Bitcoin attestation');
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log('readme smoke ok');
