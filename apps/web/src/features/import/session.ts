import { createContext, useContext, useRef, useSyncExternalStore } from 'react';
import { suggestMemberMapping, type ImportPlan, type ProjectionState } from '@balance/core';
import { MAX_IMPORT_FILE_BYTES } from '@balance/schema';
import { inBackground } from '../../app/background';
import { getDeviceId } from '../../db/identity';
import { useLiveQuery } from '../../db/live';
import { getDb } from '../../db/schema';
import { loadJob, planTooLarge, type ImportCapacity, type ImportJob } from './job';
import { readFileBytes } from './read-file';
import {
  closeOpenBatch,
  continueImport,
  discardImport,
  loadForeignOpenBatches,
  startImport,
  type OpenBatch,
  type RunOutcome,
  type RunResult,
} from './run';
import { createImportRunner, type ImportRunner } from './runner';
import { sourceFor, type SourceId } from './source';
import {
  existingMembersOf,
  planInputFor,
  reducer,
  repeatChoices,
  START,
  usableRates,
  type LoadedFile,
  type WizardState,
} from './wizard';

/*
 * One visit of the import screen as an external store: the wizard, the plan the worker made for
 * it, the file step, the run, and the notice of open batches. Its resources (the worker, the
 * device ID, an import left half done) open while a screen watches it and close when none does.
 */

/** Where the sending stands. */
export type RunView =
  | { kind: 'running'; sent: number; total: number; resumed: boolean }
  | {
      kind: 'stopped';
      outcome: Exclude<RunOutcome, 'done'>;
      sent: number;
      total: number;
      refused: number;
      code: string | null;
      noRoom: ImportCapacity | null;
    };

type ImportPhase =
  | { name: 'wizard' }
  | { name: 'run'; view: RunView; job: ImportJob | null }
  | { name: 'done'; job: ImportJob };

/** Why a file could not be read. The screen says it in words. */
export type FileProblem =
  | { kind: 'too-large' }
  | { kind: 'unreadable' }
  | { kind: 'unknown-source' }
  | { kind: 'parse'; message: string; line: number | null; column: number | null };

interface PickedFile {
  name: string;
  size: number;
  data: Uint8Array;
}

/** The file step: the file read so far, the app it comes from, and how the read went. */
export interface FileView {
  picked: PickedFile | null;
  source: SourceId | 'auto';
  busy: boolean;
  /** A file handed from Your data or a drop is being read: only the progress shows. */
  readingHanded: boolean;
  problem: FileProblem | null;
  /** "How to export" is open. */
  howOpen: boolean;
}

/** The close of another device's open batch: the one asked about, and how the close went. */
interface BatchClose {
  asking: string | null;
  status: 'idle' | 'closing' | 'failed';
}

export interface ImportView {
  wizard: WizardState;
  phase: ImportPhase;
  /** The plan of the repeats or preview step, or null while the worker makes it. */
  plan: ImportPlan | null;
  /** The plan is over the batch byte cap: Import stays off. */
  tooLarge: boolean;
  planFailed: boolean;
  deviceId: string | null;
  file: FileView;
  batchClose: BatchClose;
}

/** The group and member the import works in. */
export interface ImportContext {
  groupId: string;
  memberId: string;
  currency: string;
  state: ProjectionState;
}

/** A run that failed before the server answered. */
const STALLED: RunView = {
  kind: 'stopped',
  outcome: 'stalled',
  sent: 0,
  total: 0,
  refused: 0,
  code: null,
  noRoom: null,
};

/** A run stopped before the end: refused, stalled or out of room. */
function stoppedView(result: RunResult, outcome: 'stalled' | 'refused'): RunView {
  const { sent, total, refused, code, noRoom } = result;
  return { kind: 'stopped', outcome, sent, total, refused, code, noRoom };
}

const FRESH_FILE: FileView = {
  picked: null,
  source: 'auto',
  busy: false,
  readingHanded: false,
  problem: null,
  howOpen: false,
};

const FRESH: ImportView = {
  wizard: START,
  phase: { name: 'wizard' },
  plan: null,
  tooLarge: false,
  planFailed: false,
  deviceId: null,
  file: FRESH_FILE,
  batchClose: { asking: null, status: 'idle' },
};

type WizardAction = Parameters<typeof reducer>[1];

function sameList(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((item, i) => Object.is(item, b[i]));
}

export class ImportSession {
  private view: ImportView = FRESH;
  private readonly listeners = new Set<() => void>();
  /** Counts opens and closes: work of an earlier open finds a newer count and is dropped. */
  private visit = 0;
  private worker: ImportRunner | null = null;
  private running = false;
  /** What the last plan was made from; a plan is asked for again only when it changes. */
  private planDeps: readonly unknown[] = [];

  constructor(public context: ImportContext) {}

  readonly snapshot = (): ImportView => this.view;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) this.open();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.close();
    };
  };

  private get runner(): ImportRunner {
    this.worker ??= createImportRunner();
    return this.worker;
  }

  private set(change: Partial<ImportView> | ((view: ImportView) => Partial<ImportView>)): void {
    const patch = typeof change === 'function' ? change(this.view) : change;
    this.view = { ...this.view, ...patch };
    this.replan();
    for (const listener of this.listeners) listener();
  }

  private setFile(change: Partial<FileView>): void {
    this.set((view) => ({ file: { ...view.file, ...change } }));
  }

  /** Runs `then` with the result of `work` unless the screen closed or opened again meanwhile. */
  private whileOpen<T>(work: Promise<T>, then: (value: T) => void, failed?: () => void): void {
    const visit = this.visit;
    work.then(
      (value) => {
        if (visit === this.visit) then(value);
      },
      () => {
        if (visit === this.visit) failed?.();
      },
    );
  }

  /** The screen opened: read the device ID, and go on with an import that was not finished. */
  private open(): void {
    this.visit += 1;
    this.whileOpen(getDeviceId(), (deviceId) => this.set({ deviceId }));
    this.whileOpen(loadJob(this.context.groupId, getDb()), (job) => {
      if (job !== null) inBackground(this.resume(job));
    });
  }

  private close(): void {
    this.visit += 1;
    this.worker?.dispose();
    this.worker = null;
    this.planDeps = [];
  }

  /** Asks the worker for a plan when what it is made from changed on the repeats or preview step. */
  private replan(): void {
    const { wizard, deviceId } = this.view;
    const { groupId, currency, memberId } = this.context;
    const planStep = wizard.step === 'repeats' || wizard.step === 'preview';
    // The repeats step plans without its own choices, so a switch doesn't plan again.
    const choices = wizard.step === 'preview' ? wizard.repeats : null;
    const { loaded, mapping, needed, rates, useFileRates } = wizard;
    const deps = [planStep, choices, loaded, mapping, needed, rates, useFileRates, deviceId];
    deps.push(groupId, currency, memberId);
    if (sameList(deps, this.planDeps)) return;
    this.planDeps = deps;
    if (!planStep || loaded === null || deviceId === null) return;
    const input = planInputFor({
      groupId,
      baseCurrency: currency,
      authorMemberId: memberId,
      deviceId,
      state: this.context.state,
      mapping,
      rates: usableRates(needed, rates, currency) ?? {},
      fileSha256: loaded.sha256,
      source: loaded.source,
      useFileRates,
      ...(choices === null ? {} : { repeats: repeatChoices({ repeats: choices }) }),
    });
    this.view = { ...this.view, plan: null, tooLarge: false, planFailed: false };
    this.whileOpen(
      this.runner.plan(loaded.file, input),
      (plan) => {
        // A newer plan was asked for meanwhile: this one is stale.
        if (this.planDeps === deps) this.set({ plan, tooLarge: plan.ready && planTooLarge(plan) });
      },
      () => {
        if (this.planDeps === deps) this.set({ planFailed: true });
      },
    );
  }

  dispatch(action: WizardAction): void {
    this.set((view) => ({ wizard: reducer(view.wizard, action) }));
  }

  /** Next, Back or another file: the plan of the step left behind is dropped. */
  move(action: Extract<WizardAction, { type: 'next' | 'back' | 'reset' }>): void {
    this.set((view) => ({
      plan: null,
      tooLarge: false,
      wizard: reducer(view.wizard, action),
      // Another file starts the file step again.
      ...(action.type === 'reset' ? { file: FRESH_FILE } : {}),
    }));
  }

  private loaded(loaded: LoadedFile): void {
    const { currency, state } = this.context;
    const existing = existingMembersOf(state).filter((m) => m.archived !== true);
    const source = sourceFor(loaded.source);
    this.dispatch({
      type: 'loaded',
      loaded,
      mapping: suggestMemberMapping(loaded.file, existing),
      needed: source.requiredRates(loaded.file, currency, true),
      foreign: source.requiredRates(loaded.file, currency, false),
    });
  }

  useFileRates(use: boolean): void {
    const { loaded } = this.view.wizard;
    if (loaded === null) return;
    const needed = sourceFor(loaded.source).requiredRates(loaded.file, this.context.currency, use);
    this.dispatch({ type: 'fileRates', use, needed });
  }

  /** Reads the picked bytes as `source`: a good file moves on to the members step. */
  private async parse(picked: PickedFile, source: SourceId | 'auto'): Promise<void> {
    this.setFile({ busy: true, problem: null });
    try {
      const result = await this.runner.parse(picked.data, source === 'auto' ? undefined : source);
      if (result.ok) {
        const { sha256, file } = result;
        this.loaded({ name: picked.name, size: picked.size, sha256, file, source: result.source });
      } else if (result.unknownSource === true) {
        this.setFile({ problem: { kind: 'unknown-source' } });
      } else {
        const { message, line, column } = result.error;
        this.setFile({ problem: { kind: 'parse', message, line, column } });
      }
    } catch {
      this.setFile({ problem: { kind: 'unreadable' } });
    } finally {
      this.setFile({ busy: false });
    }
  }

  /** A file was picked: the size limit is checked before the file is read. */
  async pickFile(file: File): Promise<void> {
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      this.setFile({ problem: { kind: 'too-large' } });
      return;
    }
    this.setFile({ busy: true, problem: null });
    try {
      const picked = { name: file.name, size: file.size, data: await readFileBytes(file) };
      this.setFile({ picked });
      await this.parse(picked, this.view.file.source);
    } catch {
      this.setFile({ problem: { kind: 'unreadable' }, busy: false });
    }
  }

  /** A file handed from Your data or a drop: only the progress shows while it is read. */
  async readHanded(file: File): Promise<void> {
    this.setFile({ readingHanded: true });
    await this.pickFile(file).finally(() => this.setFile({ readingHanded: false }));
  }

  /** Another app was chosen: the file read so far is read again as that app's. */
  async chooseSource(source: SourceId | 'auto'): Promise<void> {
    this.setFile({ source });
    const { picked } = this.view.file;
    if (picked !== null) await this.parse(picked, source);
  }

  showHow(open: boolean): void {
    this.setFile({ howOpen: open });
  }

  private show(result: RunResult): void {
    this.set({
      phase:
        result.outcome === 'done'
          ? { name: 'done', job: result.job }
          : { name: 'run', job: result.job, view: stoppedView(result, result.outcome) },
    });
  }

  private progress(resumed: boolean) {
    return (sent: number, total: number) =>
      this.set(({ phase }) => ({
        phase:
          phase.name === 'run' && phase.view.kind === 'running'
            ? { ...phase, view: { kind: 'running', sent, total, resumed } }
            : phase,
      }));
  }

  private async run(
    work: (onProgress: (sent: number, total: number) => void) => Promise<RunResult>,
    resumed: boolean,
  ): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      this.show(await work(this.progress(resumed)));
    } catch {
      this.set(({ phase }) => ({
        phase: { name: 'run', job: phase.name === 'run' ? phase.job : null, view: STALLED },
      }));
    } finally {
      this.running = false;
    }
  }

  /** Goes on with an import that stopped: its events not sent yet go out. */
  resume(job: ImportJob): Promise<void> {
    const total = job.eventIds.length + 1;
    this.set({
      phase: { name: 'run', job, view: { kind: 'running', sent: 0, total, resumed: true } },
    });
    return this.run((onProgress) => continueImport(job, onProgress), true);
  }

  /** Import: the plan of the preview goes out. */
  begin(): Promise<void> {
    const { plan } = this.view;
    if (plan === null || !plan.ready) return Promise.resolve();
    const total = plan.events.length;
    this.set({
      phase: { name: 'run', job: null, view: { kind: 'running', sent: 0, total, resumed: false } },
    });
    return this.run((onProgress) => startImport(plan, onProgress), false);
  }

  /** Drops the import that stopped, and starts the wizard again. */
  async discard(job: ImportJob | null): Promise<void> {
    if (job !== null) await discardImport(job, { memberId: this.context.memberId });
    this.set({ ...FRESH, deviceId: this.view.deviceId });
  }

  /** Asks to close another device's open batch, or stops asking (null). */
  askClose(batchId: string | null): void {
    this.set({ batchClose: { asking: batchId, status: 'idle' } });
  }

  /** Closes another device's open batch for every member, with a `batch.rolled_back`. */
  async closeBatch(batchId: string): Promise<void> {
    const { groupId, memberId } = this.context;
    this.set({ batchClose: { asking: batchId, status: 'closing' } });
    const done = await closeOpenBatch(groupId, batchId, memberId).catch(() => false);
    this.set({ batchClose: { asking: done ? null : batchId, status: done ? 'idle' : 'failed' } });
  }
}

/** The import of one group, for the screen. A new group starts a new one. */
export function useImportSession(context: ImportContext): {
  session: ImportSession;
  view: ImportView;
} {
  const ref = useRef<ImportSession | null>(null);
  if (ref.current?.context.groupId !== context.groupId) ref.current = new ImportSession(context);
  const session = ref.current;
  // The latest state and names, for the next plan; a change of them alone plans nothing.
  session.context = context;
  const view = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  return { session, view };
}

const NO_BATCHES: readonly OpenBatch[] = [];

/** Open batches of other devices in the group, live. Empty until the device ID is known. */
export function useForeignOpenBatches(
  groupId: string,
  state: ProjectionState,
  deviceId: string | null,
): readonly OpenBatch[] {
  return useLiveQuery(
    () =>
      deviceId === null ? NO_BATCHES : loadForeignOpenBatches(groupId, state, deviceId, getDb()),
    [groupId, state, deviceId],
    NO_BATCHES,
  );
}

const ImportContextValue = createContext<{ session: ImportSession; view: ImportView } | null>(null);

/** Gives the steps of the import screen its session. */
export const ImportProvider = ImportContextValue.Provider;

/** The import session of the screen, in one of its steps. */
export function useImport(): { session: ImportSession; view: ImportView } {
  const value = useContext(ImportContextValue);
  if (value === null) throw new Error('An import step needs the import screen');
  return value;
}
