import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';

// The README is the page npm shows for the package and it only changes on a publish. These
// tests read it as text against the approved API (`api/index.d.ts`), so a name that leaves
// the API cannot stay in the documentation. `scripts/readme-smoke.mjs` compiles and runs the
// examples; what no test can check is that the prose tells the truth.

const root = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');

const api = read('api/index.d.ts');
const exported = (keyword: string): string[] =>
  new RegExp(`^${keyword} \\{([^}]*)\\}`, 'm')
    .exec(api)![1]!
    .split(',')
    .map((name) => name.trim());
const word = (name: string) => new RegExp(`\\b${name}\\b`);

/** Inline code spans, without the fenced blocks (the smoke script compiles those). */
const codeSpans = (markdown: string): string[] =>
  [...markdown.replace(/^```[\s\S]*?^```/gm, '').matchAll(/`([^`\n]+)`/g)].map((match) => match[1]!);

// Names of the platform and of the tools, which a code span may mention.
const NOT_OURS = new Set([
  ...['Uint8Array', 'ArrayBuffer', 'Buffer', 'Error', 'TypeError', 'RangeError', 'Node', 'TypeScript', 'CommonJS'],
  ...['NODE_OPTIONS', 'Jest', 'MIGRATION', 'SECURITY', 'README', 'LICENSE', 'CHANGELOG'],
]);

describe('README', () => {
  const readme = read('README.md');

  it('names every value and every type the package exports', () => {
    const missing = [...exported('export'), ...exported('export type')].filter((name) => !word(name).test(readme));
    expect(missing).toEqual([]);
  });

  it('names no class, type, function or member that the approved API does not have', () => {
    const names = new Set([...exported('export'), ...exported('export type')]);
    const unknown = new Set<string>();
    for (const span of codeSpans(readme)) {
      // PascalCase is a class or a type: it must be exported, not merely declared.
      for (const name of span.match(/\b[A-Z][A-Za-z0-9]*[a-z][A-Za-z0-9]*\b/g) ?? []) {
        if (!NOT_OURS.has(name) && !names.has(name)) unknown.add(name);
      }
      const members = [
        ...[...span.matchAll(/\b([a-z][A-Za-z0-9]*)\(/g)].map((match) => match[1]!), // name( : functions and methods
        ...[...span.matchAll(/(?:^|[^\w/])\.([a-z][A-Za-z0-9]*)\b/g)].map((match) => match[1]!), // .member
      ];
      for (const name of members) if (!NOT_OURS.has(name) && !word(name).test(api)) unknown.add(name);
    }
    expect([...unknown]).toEqual([]);
  });

  it('lists every error code, and no code that does not exist', () => {
    const codes = [...new Set(api.match(/'OTS_[A-Z_]+'/g))].map((code) => code.slice(1, -1));
    expect(codes.filter((code) => !readme.includes(`\`${code}\``))).toEqual([]);
    for (const doc of [readme, read('MIGRATION.md')]) {
      expect([...new Set(doc.match(/\bOTS_[A-Z_]+\b/g))].filter((code) => !codes.includes(code))).toEqual([]);
    }
  });

  it('links only to files that exist, with absolute URLs for what npmjs.com must reach', () => {
    const REPO = 'https://github.com/OTSkit/OTSkit-core/blob/main/';
    for (const doc of [readme, read('MIGRATION.md')]) {
      const targets = [...doc.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)].map((match) => match[1]!);
      const local = targets
        .filter((target) => !/^(https?|mailto):/.test(target))
        .concat(targets.filter((target) => target.startsWith(REPO)).map((target) => target.slice(REPO.length)));
      expect(local.filter((path) => !existsSync(new URL(path, root)))).toEqual([]);
    }
    expect(readme).toContain(`${REPO}MIGRATION.md`);
    expect(readme).toContain(`${REPO}api/index.d.ts`);
  });

  it('ships the migration guide in the npm package', () => {
    const { files } = JSON.parse(read('package.json')) as { files: string[] };
    expect(files).toContain('MIGRATION.md');
  });
});
