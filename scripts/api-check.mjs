// The public surface of the package is `api/index.d.ts`: an approved copy of the declarations
// the build emits. This fails when the built `dist/index.d.ts` differs from it, so no change
// of the surface (a name, a signature, a doc comment a consumer sees) goes out unreviewed.
//
// After a change that is meant: `npm run build && npm run api:update`, review the diff of
// `api/index.d.ts`, decide what it means for the version (removing or changing = major)
// and commit it. Never update it in the same step that checks it.
import { readFileSync, writeFileSync } from 'node:fs';

const built = new URL('../dist/index.d.ts', import.meta.url);
const approved = new URL('../api/index.d.ts', import.meta.url);
const now = readFileSync(built, 'utf8');

if (process.argv.includes('--update')) {
  writeFileSync(approved, now);
  console.log('api/index.d.ts updated: review its diff before committing');
} else {
  const before = readFileSync(approved, 'utf8').split('\n');
  const after = now.split('\n');
  const at = after.findIndex((line, i) => line !== before[i]);
  if (at !== -1 || before.length !== after.length) {
    const line = at === -1 ? Math.min(before.length, after.length) : at;
    console.error(`The built declarations differ from api/index.d.ts at line ${line + 1}:`);
    console.error(`  approved: ${before[line] ?? '(end of file)'}`);
    console.error(`  built:    ${after[line] ?? '(end of file)'}`);
    console.error('If the change is meant, run `npm run api:update` and review the diff.');
    process.exit(1);
  }
  console.log('public API matches api/index.d.ts');
}
