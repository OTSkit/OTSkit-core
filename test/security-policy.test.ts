import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';

// Someone who finds a vulnerability must be able to reach a private channel from the
// repository and from the installed npm package. Only the links are checked here, so the
// wording of the policy can change freely.

const root = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');

const REPORT_FORM = 'https://github.com/OTSkit/OTSkit-core/security/advisories/new';
const FALLBACK_POLICY = 'https://github.com/OTSkit/.github/blob/main/SECURITY.md';

describe('security policy', () => {
  it('points to the private report form of this repository', () => {
    expect(read('SECURITY.md')).toContain(REPORT_FORM);
  });

  it('points to the organization policy for the fallback contact instead of copying an address', () => {
    const policy = read('SECURITY.md');
    expect(policy).toContain(FALLBACK_POLICY);
    expect(policy).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
  });

  it('states when a report is acknowledged and when it is disclosed, in days', () => {
    const policy = read('SECURITY.md');
    expect(policy).toMatch(/acknowledge[\s\S]*\b7 days\b/i);
    expect(policy).toMatch(/disclos[\s\S]*\b90 days\b/i);
  });

  it('is the only policy in the repository, so GitHub shows this one', () => {
    expect(existsSync(new URL('.github/SECURITY.md', root))).toBe(false);
    expect(existsSync(new URL('docs/SECURITY.md', root))).toBe(false);
  });

  it('travels in the npm package', () => {
    const { files } = JSON.parse(read('package.json')) as { files: string[] };
    expect(files).toContain('SECURITY.md');
  });

  it('is linked from the README with an absolute URL, which also works on npmjs.com', () => {
    expect(read('README.md')).toContain('https://github.com/OTSkit/OTSkit-core/blob/main/SECURITY.md');
  });
});
