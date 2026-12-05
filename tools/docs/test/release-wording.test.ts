import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checkReleaseWording,
  findBannedWording,
  findMissingStatements,
  type ReleaseWordingConfig,
} from '../src/release-wording';

const root = resolve(import.meta.dirname, '../../..');
const config = (
  JSON.parse(readFileSync(resolve(root, 'tools/docs/docs-lint.config.json'), 'utf8')) as {
    releaseWording: ReleaseWordingConfig;
  }
).releaseWording;

const ids = (md: string): string[] => findBannedWording(md, config.banned).map((i) => i.id);

describe('release wording: banned claims', () => {
  it('flags an end-to-end encryption claim, but not its honest denial', () => {
    expect(ids('Your data is end-to-end encrypted.')).toEqual(['e2e-encryption-claim']);
    expect(ids('There is no end-to-end encryption in v1.')).toEqual([]);
    expect(ids('| O4 | End-to-end encryption | Closed |')).toEqual([]);
    expect(ids('We do not encrypt group data end to end yet.')).toEqual([]);
  });

  it('flags anonymity, absolute security, compliance, and operator-blind claims', () => {
    expect(ids('Use is anonymous.')).toEqual(['anonymity-claim']);
    expect(ids('The server is 100% secure.')).toEqual(['absolute-security-claim']);
    expect(ids('Military-grade protection.')).toEqual(['absolute-security-claim']);
    expect(ids('Balance is GDPR compliant.')).toEqual(['compliance-claim']);
    expect(ids('We never see your data.')).toEqual(['operator-blind-claim']);
    expect(ids('The use is not anonymous.')).toEqual([]);
  });

  it('checks tables and headings, and skips fenced code', () => {
    expect(ids('| Promise | Fully secure |')).toEqual(['absolute-security-claim']);
    expect(ids('# Anonymous groups')).toEqual(['anonymity-claim']);
    expect(ids('```\nunhackable\n```')).toEqual([]);
  });

  it('reports the 1-based line', () => {
    const issues = findBannedWording('fine\nunhackable', config.banned);
    expect(issues).toMatchObject([{ kind: 'banned-wording', line: 2 }]);
  });
});

describe('release wording: required statements', () => {
  it('reports each statement that the privacy file lost', () => {
    const issues = findMissingStatements('We do not ask for your email.', 'docs/07-privacy.md', config.required);
    expect(issues.map((i) => i.id).sort()).toEqual([
      'statement-export-delete',
      'statement-no-ads',
      'statement-no-e2e',
      'statement-operator-reads',
    ]);
  });

  it('asks nothing of other files', () => {
    expect(findMissingStatements('x', 'docs/01-features.md', config.required)).toEqual([]);
  });
});

describe('release wording: the shipped docs', () => {
  it('has no banned wording and keeps the privacy statement', () => {
    const files = ['README.md', 'docs/00-decisions.md', 'docs/01-features.md', 'docs/02-architecture.md', 'docs/07-privacy.md', 'docs/09-application-architecture.md'];
    for (const file of files) {
      const text = readFileSync(resolve(root, file), 'utf8');
      expect(checkReleaseWording(text, file, config), file).toEqual([]);
    }
  });
});
