import { describe, expect, it } from 'vitest';
import {
  checkPlaceholders,
  envReader,
  hasProtocol,
  isLoopbackHost,
  isPlainUrl,
  readChoice,
  readInt,
  readSwitch,
  urlPassword,
} from '../src/env';

describe('env readers', () => {
  it('reads trimmed values and treats an empty value as unset', () => {
    const get = envReader({ A: '  x ', B: '   ' });
    expect(get('A')).toBe('x');
    expect(get('B')).toBeUndefined();
    expect(get('C')).toBeUndefined();
  });

  it('reads bounded integers and switches, and names the key in each problem', () => {
    const issues: string[] = [];
    const get = envReader({ N: '7', BAD: '-1', ON: 'TRUE', ODD: 'yes' });
    expect(readInt(get, issues, 'N', 1, 1, 10)).toBe(7);
    expect(readInt(get, issues, 'UNSET', 3, 1, 10)).toBe(3);
    expect(readInt(get, issues, 'BAD', 3, 1, 10)).toBeUndefined();
    expect(readSwitch(get, issues, 'ON', 'false')).toBe(true);
    expect(readSwitch(get, issues, 'UNSET', 'false')).toBe(false);
    readSwitch(get, issues, 'ODD', 'false');
    expect(issues).toEqual(['BAD must be an integer from 1 to 10', 'ODD must be true or false']);
  });

  it('lowercases a choice only when asked', () => {
    const issues: string[] = [];
    const get = envReader({ MODE: 'ON' });
    expect(readChoice(get, issues, 'MODE', ['on', 'off'], 'off')).toBe('on');
    expect(readChoice(get, issues, 'MODE', ['on', 'off'], 'off', false)).toBeUndefined();
    expect(issues).toEqual(['MODE must be one of: on, off']);
  });

  it('checks URLs without throwing on text that is no URL', () => {
    expect(hasProtocol('postgres://h/db', ['postgres:'])).toBe(true);
    expect(hasProtocol('not a url', ['postgres:'])).toBe(false);
    expect(isPlainUrl('https://h/v2', false)).toBe(true);
    expect(isPlainUrl('http://h/v2', false)).toBe(false);
    expect(isPlainUrl('http://h/v2', true)).toBe(true);
    expect(isPlainUrl('https://u:p@h/', false)).toBe(false);
    expect(isPlainUrl('https://h/?q=1', false)).toBe(false);
    expect(isPlainUrl('::', true)).toBe(false);
    expect(urlPassword('postgres://u:p%40ss@h/db')).toBe('p@ss');
    expect(urlPassword('postgres://u@h/db')).toBeNull();
    expect(urlPassword('::')).toBeNull();
    expect(isLoopbackHost('[::1]')).toBe(true);
    expect(isLoopbackHost('10.0.0.1')).toBe(false);
  });

  it('refuses placeholder passwords and names only the key', () => {
    const issues: string[] = [];
    checkPlaceholders(
      issues,
      [
        ['A', 'change-me-1'],
        ['B', null],
        ['C', undefined],
        ['D', 'real'],
      ],
      'WORKER_ENV',
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatch(/^A still holds a placeholder password/);
    expect(issues[0]).toMatch(/WORKER_ENV=development/);
    expect(issues[0]).not.toMatch(/change-me-1/);
  });
});
