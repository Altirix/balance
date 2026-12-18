import { emptyState } from '@balance/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveReviewDraft } from '../src/features/scan/draft-slot';
import { loadReviewDraft, loadScanForm } from '../src/features/scan/draft-store';
import { emptyReview } from '../src/features/scan/review';
import type { ScanLimits } from '../src/features/scan/run';
import { ScanSession, type ScanEnv } from '../src/features/scan/session';
import { addPhotos, emptyPhotoList } from '../src/features/scan/stitch/photos';
import { scanServer, serverAnswers, useScanClock } from './scan-edges';
import { restaurantDraft } from './scan-support';

// The edges: the scan server and the image pipeline.
vi.mock('../src/api/scan', () => import('./scan-edges').then((m) => m.scanApi));
vi.mock('../src/features/attachments/image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/features/attachments/image')>()),
  prepareImage: (await import('./scan-edges')).fakePrepare,
}));

const GROUP = 'g-session';
const limits: ScanLimits = {
  enabled: true,
  max_image_bytes: 2_097_152,
  max_image_side: 4096,
  scans_per_group_per_day: 20,
  provider: 'anthropic',
  max_photos: 3,
};

function envOf(over: Partial<ScanEnv> = {}): ScanEnv {
  return {
    ctx: {
      groupId: GROUP,
      memberId: 'm1',
      state: emptyState(GROUP),
      currency: 'EUR',
      timeZone: 'UTC',
    },
    auth: { token: 't', grant: null },
    limits: null,
    serverMax: 1,
    online: true,
    ...over,
  };
}

const photo = (name: string) => new File(['x'], name, { type: 'image/jpeg' });

beforeEach(() => {
  scanServer.reset();
  useScanClock();
});
afterEach(() => {
  vi.useRealTimers();
  sessionStorage.clear();
});

describe('scan session', () => {
  it('starts at the capture, or at the review of a draft kept in the tab', () => {
    expect(new ScanSession(envOf()).get().phase).toEqual({ kind: 'capture' });
    const draft = emptyReview({ date: '2026-01-02', payerId: 'm1', currency: 'EUR' });
    saveReviewDraft(GROUP, draft);
    const session = new ScanSession(envOf());
    expect(session.get().phase).toEqual({ kind: 'review' });
    expect(session.get().review).toEqual(loadReviewDraft(GROUP));
  });

  it('keeps the draft as it is edited, and drops it on start over', () => {
    const session = new ScanSession(envOf());
    const seen = vi.fn();
    session.subscribe(seen);
    session.byHand();
    session.edit((r) => ({ ...r, title: 'Lunch' }));
    expect(loadReviewDraft(GROUP)?.title).toBe('Lunch');
    expect(seen).toHaveBeenCalled();
    session.startOver();
    expect(loadReviewDraft(GROUP)).toBeNull();
    expect(session.get()).toMatchObject({ phase: { kind: 'capture' }, review: null });
  });

  it('fails a server read with no server reader: offline or unavailable', () => {
    const session = new ScanSession(envOf({ online: false }));
    session.send(addPhotos(emptyPhotoList, [photo('a.jpg')], 3).list);
    expect(session.get().phase).toEqual({
      kind: 'failed',
      failure: { kind: 'offline' },
      path: 'server',
    });
    // With a review on screen the reason shows above the photos instead.
    session.byHand();
    session.send(emptyPhotoList);
    expect(session.get().phase.kind).toBe('review');
    expect(session.get().notice).toMatch(/\S/);
  });

  it('reads photos on the server and goes back to the review as it was on a cancel', async () => {
    const session = new ScanSession(envOf({ limits, serverMax: 3 }));
    scanServer.reads(restaurantDraft());
    session.pick([photo('a.jpg'), photo('b.jpg')], { mode: 'server', both: false });
    expect(session.get().phase).toMatchObject({ kind: 'working', path: 'server', photos: 2 });
    await serverAnswers();
    await vi.waitFor(() => expect(session.get().phase.kind).toBe('review'));
    const read = session.get().review;
    expect(read).toMatchObject({ scanned: true, serverPhotos: 2 });

    scanServer.holds();
    session.send(addPhotos(session.get().list, [photo('c.jpg')], 3).list);
    expect(session.get().phase.kind).toBe('working');
    session.cancel();
    expect(session.get()).toMatchObject({ phase: { kind: 'review' }, review: read });
    expect(session.get().list.photos).toHaveLength(2);
  });

  it('keeps the photos of the draft when the screen closes and opens again in the page', async () => {
    const session = new ScanSession(envOf({ limits, serverMax: 3 }));
    scanServer.reads(restaurantDraft());
    session.pick([photo('a.jpg'), photo('b.jpg')], { mode: 'server', both: false });
    await serverAnswers();
    await vi.waitFor(() => expect(session.get().phase.kind).toBe('review'));
    session.dispose();

    const back = new ScanSession(envOf({ limits, serverMax: 3 }));
    expect(back.get().list.photos.map((p) => p.file.name)).toEqual(['a.jpg', 'b.jpg']);
    expect(back.get().restored).toBe(false);

    // Starting over ends the scan: its photos go with the draft.
    back.startOver();
    back.dispose();
    expect(new ScanSession(envOf()).get().list.photos).toHaveLength(0);
  });

  it('says no to the consent step by going back to the review', () => {
    const session = new ScanSession(envOf());
    session.byHand();
    session.consent(false);
    expect(session.get().phase.kind).toBe('review');
  });

  it('holds the expense draft of the reading, keeps its edits and rebuilds it on a new reading', () => {
    const session = new ScanSession(envOf());
    expect(session.get().form).toBeNull();
    session.byHand();
    expect(session.get().form?.draft.split.method).toBe('item');
    expect(session.get().edited).toBe(false);
    session.editDraft((d) => ({ ...d, title: 'Market' }));
    // Only an edit of the lines or charges counts: those are what a new reading replaces.
    expect(session.get().edited).toBe(false);
    session.editDraft((d) => ({
      ...d,
      split: { ...d.split, items: { ...d.split.items, tip: '1' } },
    }));
    expect(session.get().edited).toBe(true);
    expect(loadScanForm(GROUP)?.draft.title).toBe('Market');
    expect(new ScanSession(envOf()).get().form?.draft.title).toBe('Market');
    const keep = { keepPicture: false, keepWhole: true, keepOriginals: false };
    session.editForm((form) => ({ ...form, keep }));
    // A new reading replaces the lines and keeps what the member set in the form.
    session.edit((r) => ({ ...r, title: 'Lunch', payerId: 'm2' }));
    expect(session.get().form?.draft).toMatchObject({ title: 'Market', payerId: 'm2' });
    expect(session.get().form?.draft.split.items.tip).toBe('');
    expect(session.get().edited).toBe(false);
    // The keep switches live on the form: a new reading leaves them as set, and so does a reload.
    expect(session.get().form?.keep).toEqual(keep);
    expect(loadScanForm(GROUP)?.keep).toEqual(keep);
    session.editForm((form) => ({ ...form, keptCopies: ['l3'] }));
    expect(loadScanForm(GROUP)?.keptCopies).toEqual(['l3']);
    session.startOver();
    expect(session.get().form).toBeNull();
    expect(loadScanForm(GROUP)).toBeNull();
  });

  it('opens the expense form on the reading, keeps that step on a reload, and ends on finish', () => {
    const session = new ScanSession(envOf());
    session.toForm();
    expect(session.get().phase.kind).toBe('capture');
    session.byHand();
    session.toForm();
    session.editDraft((d) => ({ ...d, title: 'Market' }));
    const again = new ScanSession(envOf());
    expect(again.get().phase.kind).toBe('form');
    expect(again.get().form?.draft.title).toBe('Market');
    again.backToReview();
    expect(new ScanSession(envOf()).get().phase.kind).toBe('review');
    again.toForm();
    again.finish();
    expect(again.get()).toMatchObject({ phase: { kind: 'capture' }, review: null, form: null });
    expect(new ScanSession(envOf()).get().phase.kind).toBe('capture');
  });
});

describe('a kept form from before named fees', () => {
  it('reads its one service charge as one unnamed fee', () => {
    const session = new ScanSession(envOf());
    session.byHand();
    const { form, review } = session.get();
    if (form === null || review === null) throw new Error('form expected');
    const { fees, ...items } = form.draft.split.items;
    expect(fees).toEqual([]);
    const old = {
      ...form,
      draft: {
        ...form.draft,
        split: {
          ...form.draft.split,
          items: { ...items, service: '0.60', serviceSplit: { mode: 'equal' } },
        },
      },
    };
    saveReviewDraft(GROUP, review, old as never, true);
    expect(loadScanForm(GROUP)?.draft.split.items.fees).toEqual([
      { id: expect.any(String), name: '', amount: '0.60', split: { mode: 'equal' } },
    ]);
    const plain = { ...old, draft: { ...old.draft, split: { ...old.draft.split, items } } };
    saveReviewDraft(GROUP, review, plain as never, true);
    expect(loadScanForm(GROUP)?.draft.split.items.fees).toEqual([]);
  });
});
