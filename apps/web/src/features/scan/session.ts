import { useEffect, useState, useSyncExternalStore } from 'react';
import type { CompareSide, MergeChoices, RowChoice } from '@balance/receipt-reader';
import type { ExpenseDraft } from '../expenses/expense-draft';
import type { ExpenseScreenContext } from '../expenses/state';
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
import { clearReviewDraft, saveReviewDraft } from './draft-slot';
import { loadReviewDraft, loadScanForm, loadScanStep } from './draft-store';
import { dropScanMemory, keepScanMemory, scanMemory } from './tab-memory';
import { scanDraftOf, type ScanHandOff } from './hand-off';
import { carryForm, rebaseForm } from './rebase';
import type { ScanFailure } from './failure';
import { deviceReader } from './ocr/device';
import { placesOfLines } from './ocr-lines';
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
import type { StitchPieces } from './stitch/draft';
import { addPhotos, emptyPhotoList, withRead, type PhotoList } from './stitch/photos';
import type { DeviceStage, PreparedPhoto } from './stitch/read-page';
import { runOnePhoto, runStitch, type StitchOutcome } from './stitch/run';

/*
 * One scan of a receipt, from the capture to the review: which view shows, the photos and their
 * readings, the compare of two readings, and the review draft. The scan screen only draws the
 * snapshot and calls the actions. Photos and readings stay in memory: only the review draft is
 * kept, in the session storage of the tab (draft-store.ts).
 */

export type ScanMode = 'device' | 'server';

export type ScanPhase =
  | { kind: 'capture' }
  /** The guided receipt camera (device path only). */
  | { kind: 'camera' }
  | {
      kind: 'working';
      path: ScanMode;
      stage: ScanStage | DeviceStage;
      share: number | null;
      /** Which photo of several is being read, or null. */
      photo: { index: number; count: number } | null;
      /** Photos of this scan on the server path, when there are several. */
      photos?: number;
    }
  | { kind: 'failed'; failure: ScanFailure; path: ScanMode }
  /** The expense form on the reading (Scan into Items): "Use these items" opens it. */
  | { kind: 'form' }
  /** Before the photos go to the server for a compare: the words, then a tap. */
  | { kind: 'consent'; have: number; sent: number }
  /** The side by side of the two readings. */
  | { kind: 'compare' }
  | { kind: 'review' };

type Progress = Partial<Omit<Extract<ScanPhase, { kind: 'working' }>, 'kind' | 'path'>>;

export interface ScanSnapshot {
  phase: ScanPhase;
  review: ReviewState | null;
  /**
   * The expense form's draft of the review (Scan into Items): made again from the review each
   * time the review changes (a reading, a compare choice), edited through `editDraft` between.
   */
  form: ScanHandOff | null;
  /** The photos of the receipt. Each keeps the text its read left, so a photo is read once. */
  list: PhotoList;
  /** Set when the list holds the parts of one PDF or one long screenshot (13.6), not photos. */
  pieces: StitchPieces | null;
  /** The two readings of the photos in memory. */
  readings: Readings;
  compare: CompareSession | null;
  compareNotes: string[];
  /** A sentence above the photos of the review: a failed read again, or photos left out. */
  notice: string | null;
  /** The one picked photo, for "Keep the photo". */
  photo: File | null;
  /** The last picked photo, so "Try the server instead" needs no new pick. */
  lastFile: File | null;
  /** The pictures the reader read of each photo, by the photo's file. Never stored or sent. */
  prepared: ReadonlyMap<Blob, PreparedPhoto>;
  /** True when the member changed the lines since the last reading. */
  edited: boolean;
  /** A draft from before a reload whose photos are gone. */
  restored: boolean;
}

export interface ScanEnv {
  ctx: ExpenseScreenContext;
  auth: { token: string; grant: string | null };
  limits: ScanLimits | null;
  /** Photos of one receipt that the server reads in one scan. 1 keeps the one photo path. */
  serverMax: number;
  online: boolean;
}

type Done<T> = Exclude<T, { kind: 'cancelled' }>;

const isDone = <T extends { kind: string }>(outcome: T): outcome is Done<T> =>
  outcome.kind !== 'cancelled';

/** What a running read may do while it is the current one. */
interface Live {
  signal: AbortSignal;
  working: (path: ScanMode, progress?: Progress) => void;
  keep: (file: Blob, picture: PreparedPhoto) => void;
}

interface SideInput {
  files: File[];
  /** The photos of the review with their reads, when the list is the same photos. */
  photos: PhotoList['photos'] | null;
  env: ScanEnv;
  live: Live;
  /** The device reading of the same photos, read first: its OCR lines go to the server. */
  device: Reading | null;
}

/** One reading of a compare: on this device, or on the server with the photos it takes. */
async function readSide(path: ScanMode, { files, photos, env, live, device }: SideInput) {
  const key = filesKey(files);
  const { currency } = env.ctx;
  if (path === 'device') {
    const [only] = files;
    const list = photos ?? addPhotos(emptyPhotoList, files, SCAN_MAX_PHOTOS).list.photos;
    const out =
      files.length === 1 && only !== undefined
        ? await runOnePhoto({
            file: only,
            currency,
            signal: live.signal,
            onStage: (stage, share) => live.working(path, { stage, share }),
            onPrepared: (picture) => live.keep(only, picture),
          })
        : await runStitch({
            photos: list,
            currency,
            signal: live.signal,
            onStage: (stage, share, at) => live.working(path, { stage, share, photo: at }),
            onPrepared: (id, picture) => {
              const photo = list.find((p) => p.id === id);
              if (photo !== undefined) live.keep(photo.file, picture);
            },
          });
    return out.kind === 'done' ? { kind: out.kind, reading: { ...out, key }, shrunk: false } : out;
  }
  if (env.limits === null) {
    return { kind: 'failed', failure: { kind: env.online ? 'unavailable' : 'offline' } } as const;
  }
  const sent = files.slice(0, env.serverMax);
  // The device's OCR lines go along only when the server reads all the photos they are of.
  const ocr = sent.length === files.length ? (device?.ocr ?? null) : null;
  const out = await runScan({
    files: sent,
    groupId: env.ctx.groupId,
    auth: env.auth,
    limits: env.limits,
    signal: live.signal,
    onStage: (stage) => live.working(path, { stage, photos: sent.length }),
    ocr: ocr?.lines ?? null,
  });
  if (out.kind !== 'done') return out;
  const { itemLines, ...done } = out;
  const places =
    ocr === null || itemLines === undefined || device?.places === undefined
      ? {}
      : { places: { ...device.places, items: placesOfLines(itemLines, ocr) } };
  const reading: Reading = { ...done, ...places, key: filesKey(sent), serverPhotos: sent.length };
  return { kind: out.kind, reading, shrunk: out.shrunk === true };
}

/** Never silent: say when photos were left out of the server reading or made smaller. */
function sideNotes(path: ScanMode, all: number, shrunk: boolean, serverMax: number): string[] {
  if (path === 'device') return [];
  const sent = Math.min(all, serverMax);
  return [
    sent < all ? t.scan.stitch.limitDropped(sent, serverMax) : null,
    shrunk ? t.scan.stitch.shrunk : null,
  ].filter((n): n is string => n !== null);
}

/** What stops a compare from reading both sides: no server reader, or no consent yet. */
type CompareStop =
  | { kind: 'cancelled' }
  | { kind: 'unavailable' }
  | { kind: 'consent'; have: Readings }
  | { kind: 'failed'; failure: ScanFailure; have: Readings }
  | { kind: 'done'; have: Readings; notes: string[] };

type SessionState = Omit<ScanSnapshot, 'edited' | 'restored'>;

/** One scan of a receipt. The screen reads `get()` through `useScanSession`. */
export class ScanSession {
  private env: ScanEnv;
  private readonly restoredDraft: ReviewState | null;
  private state: SessionState;

  // The lines as the scan made them, to tell whether the member edited them.
  private fresh: string | null = null;
  // True once the member changed the form's draft since it was last made from the review.
  private formEdited = false;
  private abort: AbortController | null = null;

  // Both readers on at the capture screen: after the device read, ask to send for a compare.
  private both = false;

  // What waits for the tap on the consent step.
  private pending: { files: File[]; have: Readings } | null = null;

  // Where to go back to when a read of the photos is cancelled or fails.
  private before: { list: PhotoList; review: ReviewState | null } | null = null;
  private readonly listeners = new Set<() => void>();
  private snapshot: ScanSnapshot;

  constructor(env: ScanEnv) {
    this.env = env;
    this.restoredDraft = loadReviewDraft(env.ctx.groupId);
    const onForm = this.restoredDraft !== null && loadScanStep(env.ctx.groupId) === 'form';
    // Back on the screen in the same page: the photos and readings of the draft are still here.
    const memory = this.restoredDraft === null ? null : scanMemory(env.ctx.groupId);
    this.state = {
      phase:
        this.restoredDraft === null
          ? { kind: 'capture' }
          : onForm
            ? { kind: 'form' }
            : { kind: 'review' },
      review: this.restoredDraft,
      form:
        this.restoredDraft === null
          ? null
          : (loadScanForm(env.ctx.groupId) ?? this.formOf(this.restoredDraft)),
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
    // The kept draft is written again as it reads now.
    if (this.restoredDraft !== null) {
      saveReviewDraft(env.ctx.groupId, this.restoredDraft, this.state.form, onForm);
    }
  }

  private snapshotOf = (): ScanSnapshot => ({
    ...this.state,
    edited:
      this.state.review !== null && (this.formEdited || isEdited(this.state.review, this.fresh)),
    restored:
      this.restoredDraft !== null &&
      this.state.photo === null &&
      this.state.review !== null &&
      photosGone(this.state.review, this.state.list),
  });

  private formOf = (review: ReviewState): ScanHandOff =>
    scanDraftOf(review, { groupMemberIds: Object.keys(this.env.ctx.state.members) });

  private set = (patch: Partial<SessionState>) => {
    const was = this.state;
    this.state = { ...this.state, ...patch };
    // A new review makes the form's lines again, unless the patch brings its own. The other
    // fields and the keep switches live on the form, so they stay as the member set them.
    if (this.state.review !== was.review && patch.form === undefined) {
      const form = this.state.review === null ? null : this.formOf(this.state.review);
      this.formEdited = false;
      this.state.form =
        form === null || was.form === null || was.review === null
          ? form
          : carryForm(was.form, this.formOf(was.review), form);
    }
    // A draft that waits in the tab session is kept up to date while the member edits it, with
    // the step it is on, so a reload opens the same one.
    const { review, form, phase } = this.state;
    if ((phase.kind === 'review' || phase.kind === 'form') && review !== null) {
      if (review !== was.review || form !== was.form || was.phase.kind !== phase.kind) {
        saveReviewDraft(this.env.ctx.groupId, review, form, phase.kind === 'form');
      }
    }
    this.snapshot = this.snapshotOf();
    for (const listener of this.listeners) listener();
  };

  private toReview = () => this.set({ phase: { kind: 'review' } });

  private unavailable = (): ScanFailure => ({ kind: this.env.online ? 'unavailable' : 'offline' });

  private filesNow = () => photosInMemory(this.state.list.photos, this.state.photo);

  private stopRun = () => {
    this.abort?.abort();
    this.abort = null;
  };

  /**
   * Starts a read of the photos: a read still running is cancelled first. Its progress and its
   * outcome count only while it is the current read.
   */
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

  /**
   * A read of the photos failed. With no review yet the failure view shows; else the review stays
   * as it was and the reason shows above the photos.
   */
  private failBack = (
    previous: { list: PhotoList; review: ReviewState | null },
    failure: ScanFailure,
    path: ScanMode,
  ) => {
    if (previous.review === null) this.set({ phase: { kind: 'failed', failure, path } });
    else
      this.set({
        list: previous.list,
        notice: failureSentence(failure),
        phase: { kind: 'review' },
      });
  };

  private startReview = (review: ReviewState, photo: File | null) => {
    this.fresh = linesPrint(review);
    // A new reading ends the compare of the old one.
    this.set({ compare: null, photo, review, phase: { kind: 'review' } });
  };

  private addReading = (path: ScanMode, reading: Reading) =>
    this.set({ readings: withReading(this.state.readings, path, reading) });

  /** After both readers were on and the device read: ask before the photos go to the server. */
  private askToSend = (files: File[], reading: Reading) => {
    if (!this.both) return;
    this.both = false;
    this.pending = { files, have: { device: reading, server: null } };
    this.set({ phase: this.consentPhase(files) });
  };

  private consentPhase = (files: File[]): ScanPhase => ({
    kind: 'consent',
    have: files.length,
    sent: Math.min(files.length, this.env.serverMax),
  });

  /**
   * A change that the compare makes to the review. It keeps the "edited" mark of the member, and
   * the form takes the change only where the member has not edited it (`rebaseForm`).
   */
  private programmatic = (next: ReviewState, patch: Partial<SessionState> = {}) => {
    const edited = this.state.review !== null && isEdited(this.state.review, this.fresh);
    if (!edited) this.fresh = linesPrint(next);
    this.set({ review: next, form: this.rebased(next), ...patch });
  };

  /** The form after the review becomes `next` by a compare choice. */
  private rebased = (next: ReviewState): ScanHandOff | null => {
    const { review, form } = this.state;
    if (form === null || review === null) return null;
    const before = { review, form: this.formOf(review) };
    return rebaseForm(form, before, { review: next, form: this.formOf(next) });
  };

  private scanFile = (file: File, path: ScanMode) => {
    this.set({ lastFile: file, notice: null });
    this.before = null;
    const { limits } = this.env;
    if (path === 'server' && limits === null) {
      this.stopRun();
      this.set({ phase: { kind: 'failed', failure: this.unavailable(), path } });
      return;
    }
    const defaults = defaultsFor(this.env.ctx, false);
    this.run<ScanOutcome | StitchOutcome>(
      (live) => {
        live.working(path);
        if (path === 'server' && limits !== null) {
          return runScan({
            groupId: this.env.ctx.groupId,
            auth: this.env.auth,
            files: [file],
            limits,
            signal: live.signal,
            onStage: (stage) => live.working(path, { stage }),
          });
        }
        return runOnePhoto({
          file,
          currency: this.env.ctx.currency,
          signal: live.signal,
          onStage: (stage, share) => live.working(path, { stage, share }),
          onPrepared: (picture) => live.keep(file, picture),
        });
      },
      (outcome) => {
        if (outcome.kind === 'failed') {
          this.both = false;
          this.set({ phase: { kind: 'failed', failure: outcome.failure, path } });
          return;
        }
        const { state: review, reading } = singleResult(outcome, file, defaults);
        this.addReading(path, reading);
        this.startReview(review, file);
        if (path === 'device') this.askToSend([file], reading);
      },
    );
  };

  /**
   * Reads the photos of the list that no read has seen, then joins them all into one draft. Each
   * photo is read once and keeps its text, so adding one photo reads one photo. A cancel or a
   * failure with a review on screen goes back to that review as it was.
   */
  /** A change of the photos of the review, read again on this device (or a first read). */
  stitch = (next: PhotoList, dropped = 0, from: StitchPieces | null = null) => {
    const previous = { list: this.state.list, review: this.state.review };
    this.run(
      (live) => {
        this.before = previous;
        // The server takes one photo: after photos were joined it has nothing to retry with.
        this.set({ lastFile: null, notice: null, list: next, pieces: from });
        live.working('device');
        return runStitch({
          ...(from === null ? {} : { pieces: from }),
          photos: next.photos,
          currency: this.env.ctx.currency,
          signal: live.signal,
          onStage: (stage, share, at) => live.working('device', { stage, share, photo: at }),
          onRead: (id, read) => {
            if (!live.signal.aborted) this.set({ list: withRead(this.state.list, id, read) });
          },
          onPrepared: (id, picture) => {
            const photo = next.photos.find((p) => p.id === id);
            if (photo !== undefined) live.keep(photo.file, picture);
          },
        });
      },
      (outcome) => {
        if (outcome.kind === 'failed') {
          this.failBack(previous, outcome.failure, 'device');
          return;
        }
        const files = next.photos.map((p) => p.file);
        const defaults = defaultsFor(this.env.ctx, false);
        const made = stitchResult(outcome, files, previous.review, defaults);
        this.addReading('device', made.reading);
        this.startReview(made.state, null);
        const over = dropped > 0;
        this.set({
          notice: over ? t.scan.stitch.limitDropped(next.photos.length, SCAN_MAX_PHOTOS) : null,
        });
        this.askToSend(files, made.reading);
      },
    );
  };

  /**
   * Sends the photos of the list to the server in one scan, in the order of the list. The scan
   * keeps no photo on the server, so every change of the list sends all of them again. A cancel or
   * a failure with a review on screen goes back to that review as it was.
   */
  send = (next: PhotoList, dropped = 0) => {
    const { limits } = this.env;
    if (limits === null) {
      if (this.state.review !== null && this.state.phase.kind === 'review') {
        this.set({ notice: failureSentence(this.unavailable()) });
      } else this.set({ phase: { kind: 'failed', failure: this.unavailable(), path: 'server' } });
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
        return runScan({
          groupId: this.env.ctx.groupId,
          auth: this.env.auth,
          files,
          limits,
          signal: live.signal,
          onStage: (stage) => live.working('server', { stage, photos }),
        });
      },
      (outcome) => {
        if (outcome.kind === 'failed') {
          this.failBack(previous, outcome.failure, 'server');
          return;
        }
        const limit = { dropped, max: this.env.serverMax };
        const made = serverResult(
          outcome,
          files,
          previous.review,
          defaultsFor(this.env.ctx, false),
          limit,
        );
        const [only] = files;
        this.addReading('server', made.reading);
        this.startReview(made.state, photos === 1 && only !== undefined ? only : null);
        this.set({ notice: made.notice });
      },
    );
  };

  /** Opens the side by side of two readings. */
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
      // The lines get their rows now, so the marks show on the review after Back as well as
      // after "Use this result". The review is the reading of the current side, so it holds the
      // default choices already.
      // Only the rows and places of the lines change: the form stays as it is.
      this.programmatic(attachRows(review, next), { form: this.state.form });
      this.set({ compare: { ...next, applied: true }, phase: { kind: 'compare' } });
    } else this.set({ compare: next, phase: { kind: 'compare' } });
  };

  /**
   * Reads the photos the other way and opens the compare. The device reading comes first (it needs
   * no consent), then the server reading after the member has seen the words and tapped. The
   * server reading is a normal scan: limits, progress, cancel, and failures are the same. A cancel
   * or a failure goes back to the review as it was, with the reason above the photos.
   */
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
          const out = await readSide(path, {
            files,
            photos,
            env: this.env,
            live,
            device: have.device,
          });
          if (out.kind === 'cancelled') return out;
          if (out.kind === 'failed') return { kind: 'failed', failure: out.failure, have };
          notes.push(...sideNotes(path, files.length, out.shrunk, this.env.serverMax));
          have = withReading(have, path, { ...out.reading, key });
        }
        return { kind: 'done', have, notes };
      },
      (outcome) => {
        if (outcome.kind === 'unavailable') {
          stop(failureSentence(this.unavailable()));
        } else if (outcome.kind === 'consent') {
          this.before = null;
          this.pending = { files, have: outcome.have };
          this.set({ phase: this.consentPhase(files) });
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

  /** Photos from the gallery or the guided camera, read on this device. */
  private readOnDevice = (files: File[]) => {
    const { list: first, dropped } = addPhotos(emptyPhotoList, files, SCAN_MAX_PHOTOS);
    const [only] = first.photos;
    this.before = null;
    if (first.photos.length === 1 && only !== undefined) {
      // One photo works as it always did.
      this.set({ list: first });
      this.scanFile(only.file, 'device');
      return;
    }
    this.stitch(first, dropped);
  };

  private pickPhotos = (files: File[], path: ScanMode) => {
    if (path === 'device') {
      this.readOnDevice(files);
      return;
    }
    if (this.env.serverMax > 1) {
      const { list: first, dropped } = addPhotos(emptyPhotoList, files, this.env.serverMax);
      this.before = null;
      this.send(first, dropped);
      return;
    }
    // This server reads one photo.
    this.set({ list: emptyPhotoList });
    const [file] = files;
    if (file !== undefined) this.scanFile(file, 'server');
  };

  private canTryServer = () => tryServerOffered(this.snapshot, this.env.limits);

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get = () => this.snapshot;

  /** The reader settings and the group, as the screen knows them now. */
  setEnv = (next: ScanEnv) => {
    this.env = next;
  };

  /** Photos from the gallery or the guided camera. A PDF or a long screenshot is split first. */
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
        if (plan.kind === 'failed') {
          this.set({ phase: { kind: 'failed', failure: plan.failure, path: 'device' } });
          return;
        }
        if (plan.kind === 'pieces') {
          const prepared = new Map(this.state.prepared);
          for (const [file, picture] of plan.prepared) prepared.set(file, picture);
          this.set({ prepared });
          this.before = null;
          this.stitch(plan.list, 0, plan.pieces);
          return;
        }
        this.both = serverAvailable && choice.both;
        this.pickPhotos(files, path);
      },
    );
  };

  openCamera = () => this.set({ phase: { kind: 'camera' } });

  toCapture = () => this.set({ phase: { kind: 'capture' } });

  /** "Try again" of the failure view. */
  retry = () => this.set({ list: emptyPhotoList, phase: { kind: 'capture' } });

  backToReview = this.toReview;

  /** "Use these items": the expense form opens on the reading. */
  toForm = () => {
    if (this.state.form !== null) this.set({ phase: { kind: 'form' } });
  };

  cancel = () => {
    this.stopRun();
    this.both = false;
    // The reader worker stops with the cancel. Its memory goes back at once.
    deviceReader.terminate();
    const back = this.before;
    this.before = null;
    if (back !== null && back.review !== null) {
      this.set({ list: back.list, review: back.review, phase: { kind: 'review' } });
    } else this.set({ list: emptyPhotoList, phase: { kind: 'capture' } });
  };

  tryServer = () => {
    if (!this.canTryServer()) return;
    // After a reading on this device, the server reads the photos with its OCR lines, and the two
    // readings are compared: lines where they differ are marked. The tap is the consent.
    const files = this.filesNow();
    const have = readingsOf(this.state.readings, files);
    if (have.device !== null) {
      this.runCompare(files, have, true);
      return;
    }
    // A server that reads several photos keeps the photo in the list, so "Add another photo"
    // works on the new draft.
    if (this.env.serverMax > 1 && this.state.list.photos.length === 1) this.send(this.state.list);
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

  /**
   * The form saved the expense and stored its photos: the scan ends. The kept draft and the
   * pictures go, and the next scan starts at the capture.
   */
  finish = () => this.startOver();

  /** The compare button of the review. */
  startCompare = () => {
    const files = this.filesNow();
    const have = readingsOf(this.state.readings, files);
    if (have.device !== null && have.server !== null)
      this.openCompare(have, currentSide(this.state.review));
    else this.runCompare(files, have, false);
  };

  /** Photos chosen again after a reload: nothing in memory is of them, so both are read. */
  compareWithPhotos = (files: File[]) => {
    const { list: next } = addPhotos(emptyPhotoList, files, SCAN_MAX_PHOTOS);
    this.set({ list: next, readings: noReadings, compare: null });
    this.runCompare(
      next.photos.map((p) => p.file),
      noReadings,
      false,
    );
  };

  /** The answer of the consent step: send the photos for the compare, or not. */
  consent = (sendPhotos: boolean) => {
    const waiting = this.pending;
    this.pending = null;
    if (sendPhotos && waiting !== null) this.runCompare(waiting.files, waiting.have, true);
    else this.toReview();
  };

  /** "Use this result": the choices go into the review. */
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

  /** The one way the form changes between readings (a total fix sets the printed total aside). */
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

  /** What the review can do with the marks of an applied compare, or undefined. */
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

  // Set while the screen moves to another place in the page (the wide window's panel or the whole
  // window): the screen that comes next takes this session as it is, so nothing is read again.
  private moving = false;

  get groupId(): string {
    return this.env.ctx.groupId;
  }

  /** The screen is about to move: its next mount takes this session (handOverScan). */
  markMoving = () => {
    this.moving = true;
  };

  /** The screen that moved lets go of its session; the one that took it keeps it. */
  letGo = () => {
    if (this.moving) {
      this.moving = false;
      return;
    }
    this.dispose();
  };

  /** Leaving the screen stops the read. A server job is not cancelled (it has no route). */
  dispose = () => {
    const { review, list, pieces, prepared, photo, lastFile, readings } = this.state;
    const groupId = this.env.ctx.groupId;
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

/** "Try the server instead": a server reader, and a device reading or one photo of this visit. */
function tryServerOffered(snapshot: ScanSnapshot, limits: ScanLimits | null): boolean {
  if (limits === null) return false;
  return (
    snapshot.readings.device !== null ||
    (snapshot.lastFile !== null && snapshot.list.photos.length <= 1)
  );
}

/**
 * The server reader as this group may use it. The public demo group never sends a photo to the
 * server reader (D36): reading on this device only, as on a server with the scan off. The server
 * refuses it as well.
 */
function serverReaderOf(scanLimits: ScanLimits | null, demo: boolean) {
  const limits = demo ? null : scanLimits;
  return {
    limits,
    serverMax: limits === null ? 1 : scanMaxPhotos(limits),
    sentTo: limits === null ? null : sentToOf(limits),
    note: demo && scanLimits !== null ? t.demo.refused.serverReader : null,
  };
}

/** The session of a screen that is moving, for the screen that comes next. */
let handedOver: ScanSession | null = null;

/** The scan screen moves (panel <-> whole window): its next mount carries on with this session. */
export function handOverScan(session: ScanSession): void {
  session.markMoving();
  handedOver = session;
}

function takeHandedOver(groupId: string): ScanSession | null {
  const session = handedOver;
  handedOver = null;
  return session !== null && session.groupId === groupId ? session : null;
}

/** The headers of the group open now, for the scan's requests; null while it is not ready. */
export function useScanAuth(): ScanEnv['auth'] | null {
  const session = useGroupSession();
  return session.status === 'ready' ? groupAuth(session.group) : null;
}

/** The scan session of the screen, with the server reader of the group. */
export function useScanSession(ctx: ExpenseScreenContext, auth: ScanEnv['auth']) {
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
