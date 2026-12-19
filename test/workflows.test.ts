import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';

// The release job publishes to npm, so what the workflows run is part of the package's
// supply chain. These rules are read straight from the YAML text, without a parser:
// the workflows keep GitHub's usual two-space layout.

const dir = new URL('../.github/workflows/', import.meta.url);
const workflows = readdirSync(dir)
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => ({ name, text: readFileSync(new URL(name, dir), 'utf8') }));

/** The steps of every job, each as its own block of text. */
function stepsOfEachJob(text: string): string[][] {
  return text
    .split(/^ {4}steps:\n/m)
    .slice(1)
    .map((job) =>
      job
        .split(/^ {6}- /m)
        .slice(1)
        .map((step) => step.replace(/\n {0,4}\S[\s\S]*$/, '')),
    );
}

describe('GitHub workflows', () => {
  it('finds the workflows', () => {
    expect(workflows.map((w) => w.name).sort()).toEqual(['ci.yml', 'codeql.yml']);
  });

  describe.each(workflows)('$name', ({ text }) => {
    const jobs = stepsOfEachJob(text);

    it('references every action by full commit SHA with its version in a comment', () => {
      const uses = text.split('\n').filter((line) => /^\s*(- )?uses:/.test(line));
      expect(uses.length).toBeGreaterThan(0);
      for (const line of uses) {
        expect(line).toMatch(/uses: [\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
      }
    });

    it('grants no permissions at workflow level', () => {
      expect(text).toMatch(/^permissions: \{\}$/m);
    });

    it('starts every job by hardening the runner', () => {
      expect(jobs.length).toBeGreaterThan(0);
      for (const steps of jobs) {
        expect(steps[0]).toMatch(/uses: step-security\/harden-runner@/);
      }
    });

    it('never leaves the checkout token in the git config', () => {
      const checkouts = jobs.flat().filter((step) => step.includes('uses: actions/checkout@'));
      expect(checkouts.length).toBeGreaterThan(0);
      for (const step of checkouts) {
        expect(step).toMatch(/^ {10}persist-credentials: false$/m);
      }
    });
  });
});
