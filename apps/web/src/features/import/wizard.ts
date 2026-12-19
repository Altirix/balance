import type {
  ExistingMember,
  MemberMapping,
  ProjectionState,
  RepeatAmountMode,
  RepeatChoice,
} from '@balance/core';
import { rateTextForCore } from '../../components/rate-text';
import { chooseDraftRate } from '../expenses/rate-draft';
import { sourceFor, type ImportFile, type PlanInput, type SourceId } from './source';

/** Steps of the wizard before the import starts. Import and done are phases of the screen. */
type WizardStep = 'file' | 'members' | 'rates' | 'repeats' | 'preview';

/** A file that was read, with the source it was detected or chosen as. */
export interface LoadedFile {
  readonly name: string;
  readonly size: number;
  readonly sha256: string;
  readonly file: ImportFile;
  readonly source: SourceId;
}

/** State of the wizard. The plan is not here: it comes from the worker for each change. */
export interface WizardState {
  readonly step: WizardStep;
  readonly loaded: LoadedFile | null;
  /** One choice for each member column of the file. */
  readonly mapping: readonly MemberMapping[];
  /** Currencies that need a rate typed by the member, in code order. */
  readonly needed: readonly string[];
  /** Currencies of the file other than the group currency, in code order. */
  readonly foreign: readonly string[];
  /** Settle Up: use the rates in the file where they are valid. */
  readonly useFileRates: boolean;
  /** Rate text of each needed currency, as typed. */
  readonly rates: Readonly<Record<string, string>>;
  /** Choices of the "Repeat bills" step, by series key. Series not here keep what was found. */
  readonly repeats: Readonly<Record<string, RepeatChoice>>;
}

type WizardAction =
  | {
      readonly type: 'loaded';
      readonly loaded: LoadedFile;
      readonly mapping: readonly MemberMapping[];
      readonly needed: readonly string[];
      readonly foreign?: readonly string[];
    }
  | { readonly type: 'fileRates'; readonly use: boolean; readonly needed: readonly string[] }
  | { readonly type: 'map'; readonly index: number; readonly mapping: MemberMapping }
  | { readonly type: 'rate'; readonly code: string; readonly text: string }
  | {
      readonly type: 'repeat';
      readonly key: string;
      readonly keep: boolean;
      readonly amountMode?: RepeatAmountMode;
    }
  | { readonly type: 'next' }
  | { readonly type: 'back' }
  | { readonly type: 'reset' };

/** The wizard before a file is chosen. */
export const START: WizardState = {
  step: 'file',
  loaded: null,
  mapping: [],
  needed: [],
  foreign: [],
  useFileRates: true,
  rates: {},
  repeats: {},
};

/** Steps in order for a file: the rate step only when a currency needs a rate or `optional`. */
export function stepsFor(needed: readonly string[], optional = false): readonly WizardStep[] {
  return needed.length > 0 || optional
    ? ['file', 'members', 'rates', 'repeats', 'preview']
    : ['file', 'members', 'repeats', 'preview'];
}

/**
 * A Settle Up file with other currencies always has the rate step, even when its own rates cover
 * every currency, so the member can choose "Enter my own rates".
 */
export function ratesAreOptional(state: Partial<Pick<WizardState, 'loaded' | 'foreign'>>): boolean {
  return state.loaded?.source === 'settleup' && (state.foreign?.length ?? 0) > 0;
}

type StepFacts = Pick<WizardState, 'step' | 'needed'> & Partial<WizardState>;

const stepsOf = (state: StepFacts) => stepsFor(state.needed, ratesAreOptional(state));

/**
 * 1-based number of the step, and how many steps there are. The file is chosen on Your data or
 * dropped on the app, so the count starts at the members (the file step is 0).
 */
export function stepNumber(state: StepFacts): { n: number; total: number } {
  const steps: readonly WizardStep[] = stepsOf(state).filter((step) => step !== 'file');
  return { n: steps.indexOf(state.step) + 1, total: steps.length };
}

/** The step `offset` away from this one, or this one at either end. */
function moveStep(state: WizardState, offset: 1 | -1): WizardState {
  const steps = stepsOf(state);
  const step = steps[steps.indexOf(state.step) + offset];
  return step === undefined ? state : { ...state, step };
}

export function reducer(state: WizardState, action: WizardAction): WizardState {
  switch (action.type) {
    case 'loaded':
      return {
        ...START,
        step: 'members',
        loaded: action.loaded,
        mapping: action.mapping,
        needed: action.needed,
        foreign: action.foreign ?? action.needed,
      };
    case 'fileRates':
      return { ...state, useFileRates: action.use, needed: action.needed };
    case 'map':
      return {
        ...state,
        mapping: state.mapping.map((m, i) => (i === action.index ? action.mapping : m)),
      };
    case 'rate':
      return { ...state, rates: { ...state.rates, [action.code]: action.text } };
    case 'repeat': {
      const { key, keep, amountMode } = action;
      const choice = amountMode === undefined ? { key, keep } : { key, keep, amountMode };
      return { ...state, repeats: { ...state.repeats, [key]: choice } };
    }
    case 'next':
      return state.loaded === null ? state : moveStep(state, 1);
    case 'back':
      return moveStep(state, -1);
    case 'reset':
      return START;
  }
}

/** True when a column has no amount in any row or total, so it can be left out. */
export function columnIsEmpty(file: ImportFile, index: number, source?: SourceId): boolean {
  return sourceFor(source ?? ('totals' in file ? 'splitwise' : 'settleup')).columnIsEmpty(
    file,
    index,
  );
}

/** Indexes of the columns that use an existing member that another column also uses. */
export function duplicateColumns(mapping: readonly MemberMapping[]): ReadonlySet<number> {
  const columns = new Map<string, number[]>();
  mapping.forEach((m, index) => {
    if (m.kind === 'existing') columns.set(m.memberId, [...(columns.get(m.memberId) ?? []), index]);
  });
  return new Set([...columns.values()].filter((list) => list.length > 1).flat());
}

/** Why the member step cannot go on, or null. */
export function membersProblem(
  file: ImportFile,
  mapping: readonly MemberMapping[],
  existing: readonly ExistingMember[],
): 'twice' | 'unknown' | 'skip' | null {
  if (duplicateColumns(mapping).size > 0) return 'twice';
  const known = new Set(existing.map((m) => m.id));
  for (const [index, m] of mapping.entries()) {
    if (m.kind === 'existing' && !known.has(m.memberId)) return 'unknown';
    if (m.kind === 'skip' && !columnIsEmpty(file, index)) return 'skip';
  }
  return null;
}

export function canLeaveMembers(state: WizardState, existing: readonly ExistingMember[]): boolean {
  return (
    state.loaded !== null && membersProblem(state.loaded.file, state.mapping, existing) === null
  );
}

export function canLeaveRates(state: WizardState, baseCurrency: string): boolean {
  return usableRates(state.needed, state.rates, baseCurrency) !== null;
}

/** Number of rows in each currency, for the rate step. */
export function rowsByCurrency(file: ImportFile): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const row of file.rows) counts.set(row.currency, (counts.get(row.currency) ?? 0) + 1);
  return counts;
}

/** What the rate step knows about the text of one currency. */
type RateCheck =
  | { readonly status: 'empty' }
  | { readonly status: 'ok'; readonly rate: string }
  | { readonly status: 'invalid'; readonly code: string };

/**
 * Checks the typed rate of one currency like the own-rate field of an expense: the text is cleaned
 * like that field does, and core `parseRate` judges it. The rate cache is not read, because an
 * import has no provider rate for past dates (04 Algorithms section 10.5), so the date and the
 * table only fill the call.
 */
export function checkRate(text: string, currency: string, baseCurrency: string): RateCheck {
  const manual = rateTextForCore(text);
  if (manual === '') return { status: 'empty' };
  const choice = chooseDraftRate({
    table: { pivot: 'EUR', days: {} },
    date: '2000-01-01',
    currency,
    baseCurrency,
    manual,
  });
  if (choice.status === 'ready') return { status: 'ok', rate: choice.rate };
  if (choice.status === 'manual-invalid') return { status: 'invalid', code: choice.code };
  return { status: 'empty' };
}

/** Canonical rate text for each needed currency, or null while one is not usable. */
export function usableRates(
  needed: readonly string[],
  typed: Readonly<Record<string, string>>,
  baseCurrency: string,
): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const code of needed) {
    const check = checkRate(typed[code] ?? '', code, baseCurrency);
    if (check.status !== 'ok') return null;
    out[code] = check.rate;
  }
  return out;
}

/** The choices of the "Repeat bills" step for the plan. */
export function repeatChoices(state: Pick<WizardState, 'repeats'>): RepeatChoice[] {
  return Object.values(state.repeats);
}

/** Members of the group for the mapping step, by name. */
export function existingMembersOf(state: ProjectionState): ExistingMember[] {
  return Object.values(state.members)
    .map((record) => ({ id: record.id, name: record.data.name, archived: record.archived }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Inputs of the plan from the group, the device, and the choices of the wizard. */
export function planInputFor({
  state,
  now = new Date(),
  ...input
}: Omit<PlanInput, 'clientTs' | 'existingMembers'> & {
  readonly state: ProjectionState;
  readonly now?: Date;
}): PlanInput {
  return { ...input, clientTs: now.toISOString(), existingMembers: existingMembersOf(state) };
}
