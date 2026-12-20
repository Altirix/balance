import { MAX_IMPORT_FILE_BYTES } from '@balance/schema';
import { beforeEach, describe, expect, it } from 'vitest';
import { ImportSession } from '../src/features/import';
import { loadState } from '../src/group/local';
import { resetAll } from './helpers';
import { fixtureFile, groupOnServer } from './import-support';

/*
 * ImportSession (features/import/session.ts): one visit of the import screen as a store. These
 * check what the screen cannot show on its own: the file step starts again for another file,
 * and a file over the limit is refused before it is read.
 */

beforeEach(resetAll);

async function openSession() {
  const w = await groupOnServer();
  const state = await loadState(w.groupId);
  const session = new ImportSession({
    groupId: w.groupId,
    memberId: w.ana,
    currency: 'GBP',
    state,
  });
  const stop = session.subscribe(() => undefined);
  return { session, stop };
}

describe('ImportSession', () => {
  it('reads a picked file and moves on to the members step', async () => {
    const { session, stop } = await openSession();

    await session.pickFile(fixtureFile('payments'));

    expect(session.snapshot().wizard.step).toBe('members');
    expect(session.snapshot().file).toMatchObject({ busy: false, problem: null });
    stop();
  });

  it('starts the file step again for another file', async () => {
    const { session, stop } = await openSession();
    await session.pickFile(fixtureFile('payments'));

    session.move({ type: 'reset' });

    expect(session.snapshot().wizard.step).toBe('file');
    expect(session.snapshot().file.picked).toBeNull();
    stop();
  });

  it('refuses a file over the size limit before it reads it', async () => {
    const { session, stop } = await openSession();
    const big = fixtureFile('payments');
    Object.defineProperty(big, 'size', { value: MAX_IMPORT_FILE_BYTES + 1 });

    await session.pickFile(big);

    expect(session.snapshot().file).toMatchObject({
      picked: null,
      problem: { kind: 'too-large' },
    });
    expect(session.snapshot().wizard.step).toBe('file');
    stop();
  });
});
