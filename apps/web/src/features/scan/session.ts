import { useEffect, useState, useSyncExternalStore } from 'react';
import type { CompareSide, MergeChoices, RowChoice } from '@balance/receipt-reader';
import type { ScanOcrLines } from '@balance/schema';
import type { ExpenseDraft } from '../expenses/form';
import type { GroupView } from '../settlements/group-view';
import { groupAuth } from '../../api/client';
import { useGroupSession } from '../../group/session';
import { useIsDemoGroup } from '../demo/state';
import { t } from '../../i18n';
import { syncInputs } from '../../state/sync-status';
import {
  applyRow,
  applyTotals,
  attachRows,
  chooseRow,
  chooseTotals,
  filesKey,
  lineEdited,
  noReadings,
  reviewFromSession,
  settle,
  startSession,
  syncAfterEdit,
  withReading,
  type CompareSession,
  type Reading,
  type Readings,
} from './compare';
import { SCAN_MAX_PHOTOS } from './constants';
import {
  clearReviewDraft,
  dropScanMemory,
  keepScanMemory,
  saveReviewDraft,
  scanMemory,
} from './draft-slot';
import { loadReviewDraft, loadScanForm, loadScanStep } from './draft-store';
import { scanDraftOf, type ScanHandOff } from './hand-off';
import { carryForm, rebaseForm } from './rebase';
import type { ScanFailure } from './failure';
import { deviceReader } from './ocr/device';
import { isPdfFile, planPicked } from './pdf/run';
import {
  appliedOf,
  currentSide,
  defaultsFor,
  failureSentence,
  isEdited,
  linesPrint,
  photosGone,
  photosInMemory,
  readingsOf,
  serverResult,
  singleResult,
  stitchResult,
} from './results';
import { emptyReview, type ReviewState } from './review';
import {
  runScan,
  scanMaxPhotos,
  sentToOf,
  type ScanLimits,
  type ScanOutcome,
  type ScanStage,
} from './run';
import { useScanLimits } from './status';
import { placesOfLines, type StitchPieces } from './stitch/draft';
import { addPhotos, emptyPhotoList, withRead, type PhotoList } from './stitch/photos';
import type { DeviceStage, PreparedPhoto } from './stitch/read-page';
import { runOnePhoto, runStitch, type StitchInput, type StitchOutcome } from './stitch/run';

// One scan of a receipt, from the capture to the review. Photos and readings stay in memory: only
// the review draft is kept, in the session storage of the tab.

export type ScanMode = 'device' | 'server';

type ScanPhase =
  | { kind: 'capture' }
  | { kind: 'camera' }
  | {
      kind: 'working';
      path: ScanMode;
      stage: ScanStage | DeviceStage;
      share: number | null;
      photo: { index: number; count: number } | null;
      photos?: number;
    }
  | { kind: 'failed'; failure: ScanFailure; path: ScanMode }
  | { kind: 'form' }
  | { kind: 'consent'; have: number; sent: number }
  | { kind: 'compare' }
  | { kind: 'review' };

type Progress = Partial<Omit<Extract<ScanPhase, { kind: 'working' }>, 'kind' | 'path'>>;

export interface ScanSnapshot {
  phase: ScanPhase;
  review: ReviewState | null;
  form: ScanHandOff | null;
  list: PhotoList;
  pieces: StitchPieces | null;
  readings: Readings;
  compare: CompareSession | null;
  compareNotes: string[];
  notice: string | null;
  photo: File | null;
  lastFile: File | null;
  prepared: ReadonlyMap<Blob, PreparedPhoto>;
  edited: boolean;
  restored: boolean;
}

export interface ScanEnv {
  /** What a scan reads of the group screen. */
  ctx: Pick<GroupView, 'groupId' | 'memberId' | 'state' | 'currency' | 'timeZone'>;
  auth: { token: string; grant: string | null };
  limits: ScanLimits | null;
  /** Photos of one receipt that the server reads in one scan. 1 keeps the one photo path. */
  serverMax: number;
  online: boolean;
}

type Done<T> = Exclude<T, { kind: 'cancelled' }>;

const isDone = <T extends { kind: string }>(outcome: T): outcome is Done<T> =>
  outcome.kind !== 'cancelled';

interface Live {
  signal: AbortSignal;
  working: (path: ScanMode, progress?: Progress) => void;
  keep: (file: Blob, picture: PreparedPhoto) => void;
}

type Back = { list: PhotoList; review: ReviewState | null };

const readOne = (file: File, currency: string, live: Live) =>
  runOnePhoto({
    file,
    currency,
    signal: live.signal,
    onStage: (stage, share) => live.working('device', { stage, share }),
    onPrepared: (picture) => live.keep(file, picture),
  });

const readMany = (
  photos: PhotoList['photos'],
  currency: string,
  live: Live,
  extra: Partial<StitchInput> = {},
) =>
  runStitch({
    photos,
    currency,
    signal: live.signal,
    onStage: (stage, share, at) => live.working('device', { stage, share, photo: at }),
    onPrepared: (id, picture) => {
      const photo = photos.find((p) => p.id === id);
      if (photo !== undefined) live.keep(photo.file, picture);
    },
    ...extra,
  });

const readServer = (
  env: ScanEnv,
  limits: ScanLimits,
  files: File[],
  live: Live,
  photos?: number,
  ocr?: ScanOcrLines | null,
) =>
  runScan({
    groupId: env.ctx.groupId,
    auth: env.auth,
    files,
    limits,
    signal: live.signal,
    onStage: (stage) =>
      live.working('server', photos === undefined ? { stage } : { stage, photos }),
    ...(ocr === undefined ? {} : { ocr }),
  });

interface SideInput {
  files: File[];
  photos: PhotoList['photos'] | null;
  env: ScanEnv;
  live: Live;
  device: Reading | null;
}

async function readSide(path: ScanMode, { files, photos, env, live, device }: SideInput) {
  const key = filesKey(files);
  const { currency } = env.ctx;
  if (path === 'device') {
    const [only] = files;
    const out =
      files.length === 1 && only !== undefined
        ? await readOne(only, currency, live)
        : await readMany(
            photos ?? addPhotos(emptyPhotoList, files, SCAN_MAX_PHOTOS).list.photos,
            currency,
            live,
          );
    return out.kind === 'done' ? { kind: out.kind, reading: { ...out, key }, shrunk: false } : out;
  }
  if (env.limits === null) {
    return { kind: 'failed', failure: { kind: env.online ? 'unavailable' : 'offline' } } as const;
  }
  const sent = files.slice(0, env.serverMax);
  // The OCR lines go along only when the server reads all the photos they are of.
  const ocr = sent.length === files.length ? (device?.ocr ?? null) : null;
  const out = await readServer(env, env.limits, sent, live, sent.length, ocr?.lines ?? null);
  if (out.kind !== 'done') return out;
  const { itemLines, ...done } = out;
  const places =
    ocr === null || itemLines === undefined || device?.places === undefined
      ? {}
      : { places: { ...device.places, items: placesOfLines(itemLines, ocr) } };
  const reading: Reading = { ...done, ...places, key: filesKey(sent), serverPhotos: sent.length };
  return { kind: out.kind, reading, shrunk: out.shrunk === true };
}

function sideNotes(path: ScanMode, all: number, shrunk: boolean, serverMax: number): string[] {
  if (path === 'device') return [];
  const sent = Math.min(all, serverMax);
  return [
    sent < all ? t.scan.stitch.limitDropped(sent, serverMax) : null,
    shrunk ? t.scan.stitch.shrunk : null,
  ].filter((n): n is string => n !== null);
}

type CompareStop =
  | { kind: 'cancelled' }
  | { kind: 'unavailable' }
  | { kind: 'consent'; have: Readings }
  | { kind: 'failed'; failure: ScanFailure; have: Readings }
  | { kind: 'done'; have: Readings; notes: string[] };

type SessionState = Omit<ScanSnapshot, 'edited' | 'restored'>;

export class ScanSession {
  private env: ScanEnv;
  private readonly restoredDraft: ReviewState | null;
  private state: SessionState;
  // The lines as the scan made them, to tell whether the member edited them.
  private fresh: string | null = null;
  private formEdited = false;
  private abort: AbortController | null = null;
  // Both readers on at the capture screen: after the device read, ask to send for a compare.
  private both = false;
  private pending: { files: File[]; have: Readings } | null = null;
  // Where to go back to when a read of the photos is cancelled or fails.
  private before: Back | null = null;
  private readonly listeners = new Set<() => void>();
  private snapshot: ScanSnapshot;
  // Set while the screen moves (panel <-> whole window): the next mount takes this session.
  private moving = false;

  constructor(env: ScanEnv) {
    this.env = env;
    const { groupId } = env.ctx;
    const draft = loadReviewDraft(groupId);
    this.restoredDraft = draft;
    const onForm = draft !== null && loadScanStep(groupId) === 'form';
    // Back on the screen in the same page: the photos and readings of the draft are still here.
    const memory = draft === null ? null : scanMemory(groupId);
    this.state = {
      phase: { kind: draft === null ? 'capture' : onForm ? 'form' : 'review' },
      review: draft,
      form: draft === null ? null : (loadScanForm(groupId) ?? this.formOf(draft)),
      list: memory?.list ?? emptyPhotoList,
      pieces: memory?.pieces ?? null,
      readings: memory?.readings ?? noReadings,
      compare: null,
      compareNotes: [],
      notice: null,
      photo: memory?.photo ?? null,
      lastFile: memory?.lastFile ?? null,
      prepared: memory?.prepared ?? new Map(),
    };
    this.fresh = memory?.fresh ?? null;
    this.snapshot = this.snapshotOf();
    if (draft !== null) saveReviewDraft(groupId, draft, this.state.form, onForm);
  }

  private snapshotOf = (): ScanSnapshot => {
    const { review, photo, list } = this.state;
    return {
      ...this.state,
      edited: review !== null && (this.formEdited || isEdited(review, this.fresh)),
      restored:
        this.restoredDraft !== null &&
        photo === null &&
        review !== null &&
        photosGone(review, list),
    };
  };

  private formOf = (review: ReviewState): ScanHandOff => scanDraftOf(review);

  private set = (patch: Partial<SessionState>) => {
    const was = this.state;
    this.state = { ...this.state, ...patch };
    // A new review makes the form's lines again, unless the patch brings its own form; the other
    // fields live on the form, so they stay as the member set them.
    if (this.state.review !== was.review && patch.form === undefined) {
      const form = this.state.review === null ? null : this.formOf(this.state.review);
      this.formEdited = false;
      this.state.form =
        form === null || was.form === null || was.review === null
          ? form
          : carryForm(was.form, this.formOf(was.review), form);
    }
    // The draft in the tab session follows every edit, with its step, so a reload opens it again.
    const { review, form, phase } = this.state;
    const kept = phase.kind === 'review' || phase.kind === 'form';
    const changed = review !== was.review || form !== was.form || was.phase.kind !== phase.kind;
    if (kept && review !== null && changed) {
      saveReviewDraft(this.env.ctx.groupId, review, form, phase.kind === 'form');
    }
    this.snapshot = this.snapshotOf();
    for (const listener of this.listeners) listener();
  };

  private toReview = () => this.set({ phase: { kind: 'review' } });

  private fail = (failure: ScanFailure, path: ScanMode) =>
    this.set({ phase: { kind: 'failed', failure, path } });

  private unavailable = (): ScanFailure => ({ kind: this.env.online ? 'unavailable' : 'offline' });

  private filesNow = () => photosInMemory(this.state.list.photos, this.state.photo);

  private stopRun = () => {
    this.abort?.abort();
    this.abort = null;
  };

  private run = <T extends { kind: string }>(
    task: (live: Live) => Promise<T>,
    done: (outcome: Done<T>) => void,
  ) => {
    this.abort?.abort();
    const controller = new AbortController();
    this.abort = controller;
    const { signal } = controller;
    const live: Live = {
      signal,
      working: (path, progress) => {
        if (signal.aborted) return;
        const base = { stage: 'preparing' as const, share: null, photo: null };
        this.set({ phase: { kind: 'working', path, ...base, ...progress } });
      },
      keep: (file, picture) => {
        if (!signal.aborted)
          this.set({ prepared: new Map(this.state.prepared).set(file, picture) });
      },
    };
    // A read reports its own failures as an outcome: a throw is a bug, reported as one.
    task(live)
      .then((outcome) => {
        if (this.abort !== controller) return;
        this.abort = null;
        if (isDone(outcome)) done(outcome);
      })
      .catch(reportError);
  };

  private failBack = (previous: Back, failure: ScanFailure, path: ScanMode) => {
    if (previous.review === null) this.fail(failure, path);
    else
      this.set({
        list: previous.list,
        notice: failureSentence(failure),
        phase: { kind: 'review' },
      });
  };

  private startReview = (review: ReviewState, photo: File | null) => {
    this.fresh = linesPrint(review);
    this.set({ compare: null, photo, review, phase: { kind: 'review' } });
  };

  private addReading = (path: ScanMode, reading: Reading) =>
    this.set({ readings: withReading(this.state.readings, path, reading) });

  private askConsent = (files: File[], have: Readings) => {
    this.pending = { files, have };
    this.set({
      phase: {
        kind: 'consent',
        have: files.length,
        sent: Math.min(files.length, this.env.serverMax),
      },
    });
  };

  private askToSend = (files: File[], reading: Reading) => {
    if (!this.both) return;
    this.both = false;
    this.askConsent(files, { device: reading, server: null });
  };

  private programmatic = (next: ReviewState, patch: Partial<SessionState> = {}) => {
    const { review, form } = this.state;
    if (review === null || !isEdited(review, this.fresh)) this.fresh = linesPrint(next);
    const rebased =
      form === null || review === null
        ? null
        : rebaseForm(
            form,
            { review, form: this.formOf(review) },
            { review: next, form: this.formOf(next) },
          );
    this.set({ review: next, form: rebased, ...patch });
  };

  private scanFile = (file: File, path: ScanMode) => {
    this.set({ lastFile: file, notice: null });
    this.before = null;
    const { limits } = this.env;
    if (path === 'server' && limits === null) {
      this.stopRun();
      this.fail(this.unavailable(), path);
      return;
    }
    const defaults = defaultsFor(this.env.ctx, false);
    this.run<ScanOutcome | StitchOutcome>(
      (live) => {
        live.working(path);
        return limits !== null && path === 'server'
          ? readServer(this.env, limits, [file], live)
          : readOne(file, this.env.ctx.currency, live);
      },
      (outcome) => {
        if (outcome.kind === 'failed') {
          this.both = false;
          this.fail(outcome.failure, path);
          return;
        }
        const { state: review, reading } = singleResult(outcome, file, defaults);
        this.addReading(path, reading);
        this.startReview(review, file);
        if (path === 'device') this.askToSend([file], reading);
      },
    );
  };

  stitch = (next: PhotoList, dropped = 0, from: StitchPieces | null = null) => {
    const previous = { list: this.state.list, review: this.state.review };
    this.run(
      (live) => {
        this.before = previous;
        // The server takes one photo: after photos were joined it has nothing to retry with.
        this.set({ lastFile: null, notice: null, list: next, pieces: from });
        live.working('device');
        return readMany(next.photos, this.env.ctx.currency, live, {
          ...(from === null ? {} : { pieces: from }),
          onRead: (id, read) => {
            if (!live.signal.aborted) this.set({ list: withRead(this.state.list, id, read) });
          },
        });
      },
      (outcome) => {
        if (outcome.kind === 'failed') {
          this.failBack(previous, outcome.failure, 'device');
          return;
        }
        const files = next.photos.map((p) => p.file);
        const made = stitchResult(
          outcome,
          files,
          previous.review,
          defaultsFor(this.env.ctx, false),
        );
        this.addReading('device', made.reading);
        this.startReview(made.state, null);
        this.set({
          notice:
            dropped > 0 ? t.scan.stitch.limitDropped(next.photos.length, SCAN_MAX_PHOTOS) : null,
        });
        this.askToSend(files, made.reading);
      },
    );
  };

  send = (next: PhotoList, dropped = 0) => {
    const { limits } = this.env;
    if (limits === null) {
      if (this.state.review !== null && this.state.phase.kind === 'review') {
        this.set({ notice: failureSentence(this.unavailable()) });
      } else this.fail(this.unavailable(), 'server');
      return;
    }
    const previous = { list: this.state.list, review: this.state.review };
    const files = next.photos.map((p) => p.file);
    const photos = files.length;
    this.run(
      (live) => {
        this.before = previous;
        this.set({ lastFile: null, notice: null, list: next });
        live.working('server', { photos });
        return readServer(this.env, limits, files, live, photos);
      },
      (outcome) => {
        if (outcome.kind === 'failed') {
          this.failBack(previous, outcome.failure, 'server');
          return;
        }
        const limit = { dropped, max: this.env.serverMax };
        const defaults = defaultsFor(this.env.ctx, false);
        const made = serverResult(outcome, files, previous.review, defaults, limit);
        const [only] = files;
        this.addReading('server', made.reading);
        this.startReview(made.state, photos === 1 && only !== undefined ? only : null);
        this.set({ notice: made.notice });
      },
    );
  };

  private openCompare = (have: Readings, current: CompareSide) => {
    const { compare, review } = this.state;
    const next =
      compare !== null && compare.device === have.device && compare.server === have.server
        ? compare
        : startSession(have, current);
    if (next === null) {
      this.set({ notice: t.scan.compare.currencyDiffers, phase: { kind: 'review' } });
      return;
    }
    if (next !== compare && review !== null) {
      // The lines get their rows now, so the marks show on the review after Back too. Only the
      // rows and places of the lines change: the form stays as it is.
      this.programmatic(attachRows(review, next), { form: this.state.form });
      this.set({ compare: { ...next, applied: true }, phase: { kind: 'compare' } });
    } else this.set({ compare: next, phase: { kind: 'compare' } });
  };

  private runCompare = (files: File[], start: Readings, consented: boolean) => {
    const { review, list } = this.state;
    if (review === null || files.length === 0) return;
    const key = filesKey(files);
    const current = currentSide(review);
    const sameList =
      list.photos.length === files.length && list.photos.every((p, i) => p.file === files[i]);
    const photos = sameList ? list.photos : null;
    const stop = (notice: string | null) => {
      this.before = null;
      this.set({ notice, phase: { kind: 'review' } });
    };
    this.run(
      async (live): Promise<CompareStop> => {
        this.before = { list, review };
        this.set({ notice: null });
        let have = start;
        const notes: string[] = [];
        for (const path of ['device', 'server'] as const) {
          if (have[path] !== null) continue;
          if (path === 'server' && this.env.limits === null) return { kind: 'unavailable' };
          if (path === 'server' && !consented) return { kind: 'consent', have };
          live.working(path);
          const input = { files, photos, env: this.env, live, device: have.device };
          const out = await readSide(path, input);
          if (out.kind === 'cancelled') return out;
          if (out.kind === 'failed') return { kind: 'failed', failure: out.failure, have };
          notes.push(...sideNotes(path, files.length, out.shrunk, this.env.serverMax));
          have = withReading(have, path, { ...out.reading, key });
        }
        return { kind: 'done', have, notes };
      },
      (outcome) => {
        if (outcome.kind === 'unavailable') stop(failureSentence(this.unavailable()));
        else if (outcome.kind === 'consent') {
          this.before = null;
          this.askConsent(files, outcome.have);
        } else if (outcome.kind === 'failed') {
          this.set({ readings: outcome.have });
          stop(failureSentence(outcome.failure));
        } else {
          this.before = null;
          this.set({ readings: outcome.have, compareNotes: outcome.notes });
          this.openCompare(outcome.have, current);
        }
      },
    );
  };

  private pickPhotos = (files: File[], path: ScanMode) => {
    const max = path === 'device' ? SCAN_MAX_PHOTOS : this.env.serverMax;
    const { list: first, dropped } = addPhotos(emptyPhotoList, files, max);
    this.before = null;
    const [only] = first.photos;
    if (path === 'device' && first.photos.length === 1 && only !== undefined) {
      this.set({ list: first });
      this.scanFile(only.file, 'device');
    } else if (path === 'device') this.stitch(first, dropped);
    else if (this.env.serverMax > 1) this.send(first, dropped);
    else {
      // This server reads one photo.
      this.set({ list: emptyPhotoList });
      const [file] = files;
      if (file !== undefined) this.scanFile(file, 'server');
    }
  };

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get = () => this.snapshot;

  setEnv = (next: ScanEnv) => {
    this.env = next;
  };

  pick = (files: File[], choice: { mode: ScanMode; both: boolean }) => {
    const serverAvailable = this.env.limits !== null;
    const path = serverAvailable && !choice.both ? choice.mode : 'device';
    // A PDF is read on this device.
    if (path === 'server' && !files.some(isPdfFile)) {
      this.both = false;
      this.pickPhotos(files, path);
      return;
    }
    this.run(
      (live) => {
        live.working('device');
        return planPicked(files, { currency: this.env.ctx.currency, signal: live.signal });
      },
      (plan) => {
        if (plan.kind === 'failed') this.fail(plan.failure, 'device');
        else if (plan.kind === 'pieces') {
          this.set({ prepared: new Map([...this.state.prepared, ...plan.prepared]) });
          this.before = null;
          this.stitch(plan.list, 0, plan.pieces);
        } else {
          this.both = serverAvailable && choice.both;
          this.pickPhotos(files, path);
        }
      },
    );
  };

  openCamera = () => this.set({ phase: { kind: 'camera' } });

  toCapture = () => this.set({ phase: { kind: 'capture' } });

  retry = () => this.set({ list: emptyPhotoList, phase: { kind: 'capture' } });

  backToReview = this.toReview;

  toForm = () => {
    if (this.state.form !== null) this.set({ phase: { kind: 'form' } });
  };

  cancel = () => {
    this.stopRun();
    this.both = false;
    // The reader worker stops with the cancel, so its memory goes back at once.
    deviceReader.terminate();
    const back = this.before;
    this.before = null;
    if (back !== null && back.review !== null) {
      this.set({ list: back.list, review: back.review, phase: { kind: 'review' } });
    } else this.set({ list: emptyPhotoList, phase: { kind: 'capture' } });
  };

  tryServer = () => {
    if (!tryServerOffered(this.snapshot, this.env.limits)) return;
    // After a device reading, the server reads the photos with its OCR lines and the two are
    // compared. The tap is the consent.
    const files = this.filesNow();
    const have = readingsOf(this.state.readings, files);
    if (have.device !== null) this.runCompare(files, have, true);
    // A server that reads several photos keeps the photo in the list for "Add another photo".
    else if (this.env.serverMax > 1 && this.state.list.photos.length === 1)
      this.send(this.state.list);
    else if (this.state.lastFile !== null) this.scanFile(this.state.lastFile, 'server');
  };

  byHand = () => this.startReview(emptyReview(defaultsFor(this.env.ctx, true)), null);

  startOver = () => {
    clearReviewDraft(this.env.ctx.groupId);
    this.both = false;
    this.pending = null;
    this.fresh = null;
    this.set({
      review: null,
      photo: null,
      list: emptyPhotoList,
      notice: null,
      readings: noReadings,
      compare: null,
      prepared: new Map(),
      pieces: null,
      phase: { kind: 'capture' },
    });
  };

  finish = () => this.startOver();

  startCompare = () => {
    const files = this.filesNow();
    const have = readingsOf(this.state.readings, files);
    if (have.device !== null && have.server !== null)
      this.openCompare(have, currentSide(this.state.review));
    else this.runCompare(files, have, false);
  };

  compareWithPhotos = (files: File[]) => {
    const { list: next } = addPhotos(emptyPhotoList, files, SCAN_MAX_PHOTOS);
    this.set({ list: next, readings: noReadings, compare: null });
    this.runCompare(
      next.photos.map((p) => p.file),
      noReadings,
      false,
    );
  };

  consent = (sendPhotos: boolean) => {
    const waiting = this.pending;
    this.pending = null;
    if (sendPhotos && waiting !== null) this.runCompare(waiting.files, waiting.have, true);
    else this.toReview();
  };

  useResult = (choices: MergeChoices, totalsChosen: boolean) => {
    const { compare, review } = this.state;
    if (compare === null || review === null) return;
    const next: CompareSession = {
      ...compare,
      choices,
      settled: totalsChosen || compare.settled.includes('totals') ? ['totals'] : [],
      applied: true,
    };
    try {
      const made = reviewFromSession(next, review, choices);
      this.programmatic(made, { compare: next, notice: null, phase: { kind: 'review' } });
      this.fresh = linesPrint(made);
    } catch {
      this.toReview();
    }
  };

  /** The one way the review changes. A hand edit settles the mark of the line it changes. */
  edit = (update: (review: ReviewState) => ReviewState) => {
    const { review, compare } = this.state;
    if (review === null) return;
    const next = update(review);
    const applied = appliedOf(compare);
    this.set(
      applied === null
        ? { review: next }
        : { review: next, compare: syncAfterEdit(applied, review, next) },
    );
  };

  editForm = (update: (form: ScanHandOff) => ScanHandOff) => {
    const { form } = this.state;
    if (form === null) return;
    const next = update(form);
    // Only the lines and charges are what a new reading replaces.
    if (next.draft.split.items !== form.draft.split.items) this.formEdited = true;
    this.set({ form: next });
  };

  editDraft = (update: (draft: ExpenseDraft) => ExpenseDraft) =>
    this.editForm((form) => ({ ...form, draft: update(form.draft) }));

  compareActions = () => {
    const { compare, review } = this.state;
    const session = appliedOf(compare);
    if (session === null || review === null) return undefined;
    return {
      onPick: (rowId: string, choice: RowChoice) => {
        const next = chooseRow(session, rowId, choice);
        this.set({ compare: next });
        this.programmatic(applyRow(review, next, rowId));
      },
      isEdited: (rowId: string) => lineEdited(session, review, rowId),
      onSettle: (id: string) => this.set({ compare: settle(session, id) }),
      onTotals: (side: CompareSide) => {
        const next = chooseTotals(session, side);
        this.set({ compare: next });
        this.programmatic(applyTotals(review, next));
      },
      onCompareAll: () => this.set({ phase: { kind: 'compare' } }),
    };
  };

  get groupId(): string {
    return this.env.ctx.groupId;
  }

  markMoving = () => {
    this.moving = true;
  };

  letGo = () => {
    if (this.moving) this.moving = false;
    else this.dispose();
  };

  /** Leaving the screen stops the read. A server job is not cancelled (it has no route). */
  dispose = () => {
    const { review, list, pieces, prepared, photo, lastFile, readings } = this.state;
    const { groupId } = this.env.ctx;
    if (review === null) dropScanMemory(groupId);
    else
      keepScanMemory(groupId, {
        list,
        pieces,
        prepared,
        photo,
        lastFile,
        readings,
        fresh: this.fresh,
      });
    this.stopRun();
    deviceReader.terminate();
  };
}

function tryServerOffered(snapshot: ScanSnapshot, limits: ScanLimits | null): boolean {
  return (
    limits !== null &&
    (snapshot.readings.device !== null ||
      (snapshot.lastFile !== null && snapshot.list.photos.length <= 1))
  );
}

function serverReaderOf(scanLimits: ScanLimits | null, demo: boolean) {
  const limits = demo ? null : scanLimits;
  return {
    limits,
    serverMax: limits === null ? 1 : scanMaxPhotos(limits),
    sentTo: limits === null ? null : sentToOf(limits),
    note: demo && scanLimits !== null ? t.demo.refused.serverReader : null,
  };
}

let handedOver: ScanSession | null = null;

export function handOverScan(session: ScanSession): void {
  session.markMoving();
  handedOver = session;
}

function takeHandedOver(groupId: string): ScanSession | null {
  const session = handedOver;
  handedOver = null;
  return session !== null && session.groupId === groupId ? session : null;
}

export function useScanAuth(): ScanEnv['auth'] | null {
  const session = useGroupSession();
  return session.status === 'ready' ? groupAuth(session.group) : null;
}

export function useScanSession(ctx: ScanEnv['ctx'], auth: ScanEnv['auth']) {
  const reader = serverReaderOf(useScanLimits(), useIsDemoGroup());
  const { online } = syncInputs.use();
  const env: ScanEnv = { ctx, auth, limits: reader.limits, serverMax: reader.serverMax, online };
  const [session] = useState(() => takeHandedOver(ctx.groupId) ?? new ScanSession(env));
  useEffect(() => session.setEnv(env));
  useEffect(() => () => session.letGo(), [session]);
  const snapshot = useSyncExternalStore(session.subscribe, session.get);
  const canTryServer = tryServerOffered(snapshot, reader.limits);
  return { session, snapshot, reader, online, canTryServer };
}
