import { afterEach, describe, expect, it } from 'vitest';
import {
  originState,
  previousPath,
  readOrigin,
  recordEntry,
  resetTrail,
  upTarget,
} from '../src/features/navigation/up';

afterEach(resetTrail);

/** Builds a trail as if the member had pushed these screens one after the other. */
function visit(...paths: string[]): void {
  paths.forEach((path, i) => recordEntry(`k${i}`, path, i === 0 ? 'POP' : 'PUSH'));
}

describe('Back is "up": the destination of each screen', () => {
  const cases: {
    screen: string;
    trail: string[];
    origin: string | null;
    parent: string;
    to: string;
    pop: boolean;
  }[] = [
    // Add expense opened from the list: back pops to the list.
    {
      screen: 'add',
      trail: ['/expenses', '/group/add'],
      origin: '/expenses',
      parent: '/expenses',
      to: '/expenses',
      pop: true,
    },
    // Add expense opened from the group home: back pops to the home, not to the list.
    {
      screen: 'add',
      trail: ['/group', '/group/add'],
      origin: '/group',
      parent: '/expenses',
      to: '/group',
      pop: true,
    },
    // Scan opened from Add: back pops to Add.
    {
      screen: 'scan',
      trail: ['/expenses', '/group/add', '/group/scan'],
      origin: '/group/add',
      parent: '/group/add',
      to: '/group/add',
      pop: true,
    },
    // Scan opened by a typed address: no trail, back replaces it with Add.
    {
      screen: 'scan',
      trail: ['/group/scan'],
      origin: null,
      parent: '/group/add',
      to: '/group/add',
      pop: false,
    },
    // Expense detail from Activity: back pops to Activity.
    {
      screen: 'detail',
      trail: ['/activity', '/expenses/e1'],
      origin: '/activity',
      parent: '/expenses',
      to: '/activity',
      pop: true,
    },
    // Edit from detail: back pops to the detail.
    {
      screen: 'edit',
      trail: ['/expenses', '/expenses/e1', '/expenses/e1/edit'],
      origin: null,
      parent: '/expenses/e1',
      to: '/expenses/e1',
      pop: true,
    },
    // Settle up from home: back pops to home.
    {
      screen: 'settle',
      trail: ['/group', '/group/settle'],
      origin: null,
      parent: '/group',
      to: '/group',
      pop: true,
    },
    // Members after a reload: the trail is only this entry, back replaces it with More.
    {
      screen: 'members',
      trail: ['/more/members'],
      origin: null,
      parent: '/more',
      to: '/more',
      pop: false,
    },
    // Restore from the landing: back pops to the landing, not to Export (which needs a group).
    {
      screen: 'restore',
      trail: ['/', '/import'],
      origin: '/',
      parent: '/more/export',
      to: '/',
      pop: true,
    },
  ];

  it.each(cases)('$screen with trail $trail goes to $to', ({ trail, origin, parent, to, pop }) => {
    visit(...trail);
    const state = origin === null ? null : { from: origin, fromState: null };
    expect(upTarget(state, parent)).toEqual({ to, state: null, pop });
  });
});

describe('the trail', () => {
  it('moves with Back of the browser, and a push after it drops the forward entries', () => {
    visit('/expenses', '/group/add', '/group/scan');
    recordEntry('k1', '/group/add', 'POP');
    expect(previousPath()).toBe('/expenses');
    recordEntry('k9', '/more', 'PUSH');
    expect(previousPath()).toBe('/group/add');
  });

  it('a replace keeps the position: no A, B, A, B growth', () => {
    visit('/expenses', '/expenses/e1');
    recordEntry('k2', '/expenses', 'REPLACE');
    expect(previousPath()).toBe('/expenses');
  });

  it('an unknown entry on a pop starts a new trail', () => {
    visit('/expenses', '/group/add');
    recordEntry('other', '/group', 'POP');
    expect(previousPath()).toBeNull();
  });
});

describe('origin state', () => {
  it('carries the path, the query and the state of the opener', () => {
    const state = originState({ pathname: '/group', search: '?payments=all', state: { a: 1 } });
    expect(readOrigin(state)).toEqual({ from: '/group?payments=all', fromState: { a: 1 } });
  });

  it('ignores anything that is not an in-app path', () => {
    expect(readOrigin({ from: 'https://example.com/' })).toBeNull();
    expect(readOrigin({ from: '//example.com' })).toBeNull();
    expect(readOrigin(null)).toBeNull();
    expect(readOrigin({ restoreList: true })).toBeNull();
  });

  it('gives the opener its own state back when Back has to replace', () => {
    visit('/group/scan');
    const state = { from: '/group/add', fromState: { from: '/group', fromState: null } };
    expect(upTarget(state, '/group/add')).toEqual({
      to: '/group/add',
      state: { from: '/group', fromState: null },
      pop: false,
    });
  });
});
