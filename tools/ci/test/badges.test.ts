import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  badge,
  type BadgesConfig,
  coveragePercent,
  lighthousePercent,
  mutationPercent,
} from '../src/badges';

const config = JSON.parse(
  readFileSync(path.join(import.meta.dirname, '..', 'badges.config.json'), 'utf8'),
) as BadgesConfig;

describe('the README badges', () => {
  it('colours a percent by the highest step it reaches', () => {
    const coverage = config.badges.coverage!;
    expect(badge(coverage, 92.34)).toEqual({
      schemaVersion: 1,
      label: 'coverage',
      message: '92.3%',
      color: 'brightgreen',
    });
    expect(badge(coverage, 80).color).toBe('green');
    expect(badge(coverage, 12).color).toBe('red');
  });

  it('has a badge style for each badge the tool writes, with steps from high to low', () => {
    for (const name of [
      'coverage',
      'mutation',
      'lighthouse-performance',
      'lighthouse-accessibility',
    ]) {
      const steps = config.badges[name]!.colors.map(([min]) => min);
      expect(steps).toEqual([...steps].sort((a, b) => b - a));
      expect(steps.at(-1)).toBe(0);
    }
  });

  it('reads the line coverage of the total', () => {
    expect(coveragePercent({ total: { lines: { pct: 92.1 } } })).toBe(92.1);
    expect(() => coveragePercent({})).toThrow('total.lines.pct');
  });

  it('scores mutants over every shard, leaving out errors and ignored ones', () => {
    const report = (...statuses: string[]) => ({
      files: { 'a.ts': { mutants: statuses.map((status) => ({ status })) } },
    });
    const score = mutationPercent([
      report('Killed', 'Timeout', 'CompileError', 'Ignored'),
      report('Survived', 'NoCoverage', 'Killed', 'RuntimeError'),
    ] as Parameters<typeof mutationPercent>[0]);
    expect(score).toBe(60);
    expect(() => mutationPercent([])).toThrow('no mutants');
  });

  it('takes the lowest median Lighthouse score over the pages', () => {
    const run = (url: string, isRepresentativeRun: boolean, performance: number) => ({
      url,
      isRepresentativeRun,
      summary: { performance, accessibility: 1 },
    });
    const manifest = [run('/', true, 0.8), run('/', false, 0.2), run('/new', true, 0.9)];
    expect(lighthousePercent(manifest, 'performance')).toBeCloseTo(80);
    expect(lighthousePercent(manifest, 'accessibility')).toBe(100);
    expect(() => lighthousePercent(manifest, 'seo')).toThrow('no seo score');
  });
});
