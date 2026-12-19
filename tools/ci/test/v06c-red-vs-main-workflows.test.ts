import { describe, expect, it } from 'vitest';
import type { E2eFailure } from '../src/e2e-failures';
import { judge, judgeOtherWorkflows, type Job, type WorkflowRun } from '../src/red-vs-main';

// DC-3: the verdict covered the CI workflow only, and the new `CI result` job (the one check main
// requires) fails whenever another CI job fails, so it must follow that job, not count on its own.

const job = (name: string, conclusion: 'success' | 'failure'): Job => ({
  id: 1,
  name,
  status: 'completed',
  conclusion,
});

const run = (name: string, status: string, conclusion: string | null): WorkflowRun => ({
  name,
  status,
  conclusion,
  html_url: `https://example.test/${name}`,
});

const failure: E2eFailure = {
  project: 'main',
  file: 'specs/01-start.spec.ts',
  title: 'opens',
  steps: [],
  errors: ['boom'],
};

describe('red-vs-main and the CI result job', () => {
  it('judges a red CI result with the jobs it follows, never on its own', () => {
    const red = {
      jobs: [job('e2e (main-1)', 'failure'), job('CI result', 'failure')],
      e2e: { 'e2e (main-1)': [failure] },
      unit: [],
      scores: {},
    };

    const findings = judge(red, red, [], [], 1);

    expect(findings.map((f) => f.check)).not.toContain('CI result');
    expect(findings.every((f) => f.ok)).toBe(true);
  });
});

describe('red-vs-main and the workflows outside ci.yml', () => {
  it('is never safe while another workflow of the commit is red or still running', () => {
    const findings = judgeOtherWorkflows([
      run('CI', 'completed', 'failure'),
      run('Database', 'completed', 'failure'),
      run('Mutation (changed lines)', 'in_progress', null),
      run('CodeQL', 'completed', 'success'),
    ]);

    expect(findings.map((f) => [f.check, f.ok])).toEqual([
      ['Database', false],
      ['Mutation (changed lines)', false],
    ]);
  });

  it('adds nothing when the other workflows passed or were skipped', () => {
    expect(
      judgeOtherWorkflows([
        run('Database', 'completed', 'success'),
        run('Mutation (changed lines)', 'completed', 'skipped'),
      ]),
    ).toEqual([]);
  });
});
