import type { ExistingMember, MemberMapping } from '@balance/core';
import { usableRates } from './rates';
import { sourceFor, type ImportFile, type SourceId } from './source';

/** Steps of the wizard before the import starts. Import and done are phases of the screen. */
export type WizardStep = 'file' | 'members' | 'rates' | 'preview';

/** A file that was read. */
export interface LoadedFile {
  readonly name: string;
  readonly size: number;
  readonly sha256: string;
  readonly file: ImportFile;
  /** Source of the file, as detected or chosen. */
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
  /** Settle Up: use the rates in the file where they are valid. Default true. */
  readonly useFileRates: boolean;
  /** Rate text of each needed currency, as typed. */
  readonly rates: Readonly<Record<string, string>>;
}

export type WizardAction =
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
};

/** Steps in order for a file: the rate step only when a foreign currency is in it. */
export function stepsFor(needed: readonly string[], optional = false): readonly WizardStep[] {
  return needed.length > 0 || optional
    ? ['file', 'members', 'rates', 'preview']
    : ['file', 'members', 'preview'];
}

/** 1-based number of the step, and how many steps there are. */
export function stepNumber(state: Pick<WizardState, 'step' | 'needed'> & Partial<WizardState>): {
  n: number;
  total: number;
} {
  const steps = stepsFor(state.needed, ratesAreOptional(state));
  return { n: steps.indexOf(state.step) + 1, total: steps.length };
}

/**
 * A Settle Up file with other currencies always has the rate step, even when its own rates cover
 * every currency, so the member can choose "Enter my own rates".
 */
export function ratesAreOptional(state: Partial<Pick<WizardState, 'loaded' | 'foreign'>>): boolean {
  return state.loaded?.source === 'settleup' && (state.foreign?.length ?? 0) > 0;
}

/** Moves to the next or the previous step. A step that does not apply is skipped. */
export function reducer(state: WizardState, action: WizardAction): WizardState {
  switch (action.type) {
    case 'loaded':
      return {
        step: 'members',
        loaded: action.loaded,
        mapping: action.mapping,
        needed: action.needed,
        foreign: action.foreign ?? action.needed,
        useFileRates: true,
        rates: {},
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
    case 'next': {
      const steps = stepsFor(state.needed, ratesAreOptional(state));
      const next = steps[steps.indexOf(state.step) + 1];
      return next === undefined || state.loaded === null ? state : { ...state, step: next };
    }
    case 'back': {
      const steps = stepsFor(state.needed, ratesAreOptional(state));
      const previous = steps[steps.indexOf(state.step) - 1];
      return previous === undefined ? state : { ...state, step: previous };
    }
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
  const first = new Map<string, number>();
  const bad = new Set<number>();
  mapping.forEach((m, index) => {
    if (m.kind !== 'existing') return;
    const seen = first.get(m.memberId);
    if (seen === undefined) first.set(m.memberId, index);
    else {
      bad.add(seen);
      bad.add(index);
    }
  });
  return bad;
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

/** True when the member step can go on. */
export function canLeaveMembers(state: WizardState, existing: readonly ExistingMember[]): boolean {
  return (
    state.loaded !== null && membersProblem(state.loaded.file, state.mapping, existing) === null
  );
}

/** True when every needed currency has a usable rate. */
export function canLeaveRates(state: WizardState, baseCurrency: string): boolean {
  return usableRates(state.needed, state.rates, baseCurrency) !== null;
}

/** Number of rows in each foreign currency, for the rate step. */
export function rowsByCurrency(file: ImportFile): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const row of file.rows) counts.set(row.currency, (counts.get(row.currency) ?? 0) + 1);
  return counts;
}
