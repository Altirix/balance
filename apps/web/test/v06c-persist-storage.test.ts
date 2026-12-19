import { afterEach, describe, expect, it, vi } from 'vitest';
import { BalanceDb } from '../src/db/schema';
import { saveGroup } from '../src/group/local';
import { TOKEN } from './helpers';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('persistent storage (WD-5, build plan R6)', () => {
  it('is asked for once the token of a group is stored, once per page', async () => {
    const storage = { persisted: vi.fn(async () => false), persist: vi.fn(async () => true) };
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator) as Navigator, { storage }));
    const db = new BalanceDb(`persist-${crypto.randomUUID()}`);
    const group = (groupId: string) => ({
      groupId,
      token: TOKEN,
      name: 'Flat',
      baseCurrency: 'EUR',
      events: [],
      cursorSeq: 0,
    });

    await saveGroup(group('g1'), db);
    await vi.waitFor(() => expect(storage.persist).toHaveBeenCalledTimes(1));
    await saveGroup(group('g2'), db);

    expect(storage.persist).toHaveBeenCalledTimes(1);
    db.close();
  });
});
