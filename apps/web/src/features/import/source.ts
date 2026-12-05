import {
  detectImportSource,
  parseSettleUpCsv,
  parseSplitwiseCsv,
  planSettleUpImport,
  planSplitwiseImport,
  requiredRates,
  requiredSettleUpRates,
  type FileIssueCode,
  type ImportIssue,
  type ImportPlan,
  type SettleUpFile,
  type SplitwiseFile,
  type SplitwiseImportOptions,
} from '@balance/core';

/** A parsed file of any source the wizard reads. */
export type ImportFile = SplitwiseFile | SettleUpFile;

/** Sources of an import file. */
export type SourceId = 'splitwise' | 'settleup';

/** Options of a plan: the Splitwise options and, for Settle Up, the choice about file rates. */
export type PlanOptions = SplitwiseImportOptions & { readonly useFileRates?: boolean };

/** Result of reading a file. */
export type SourceParse =
  | { readonly ok: true; readonly file: ImportFile }
  | { readonly ok: false; readonly error: ImportIssue<FileIssueCode> };

/**
 * The calls that depend on where the file comes from. The wizard steps and the worker go through
 * this adapter, so a source is an entry in `IMPORT_SOURCES`, with no change to the steps.
 */
export interface ImportSource {
  readonly id: SourceId;
  /** Reads the file bytes. Never throws. */
  parse(bytes: Uint8Array): SourceParse;
  /** Plans the import. Never throws on bad input: problems are blockers in the plan. */
  plan(file: ImportFile, options: PlanOptions): ImportPlan;
  /** Currencies that need a rate typed by the member. */
  requiredRates(file: ImportFile, baseCurrency: string, useFileRates: boolean): string[];
  /** True when the file has no amount for the member of a column. */
  columnIsEmpty(file: ImportFile, index: number): boolean;
}

function isSplitwise(file: ImportFile): file is SplitwiseFile {
  return 'totals' in file;
}

/** Splitwise group export (04 Algorithms section 10). */
export const splitwiseSource: ImportSource = {
  id: 'splitwise',
  parse: (bytes) => parseSplitwiseCsv(bytes),
  plan: (file, options) => planSplitwiseImport(file as SplitwiseFile, options),
  requiredRates: (file, base) => requiredRates(file as SplitwiseFile, base),
  columnIsEmpty: (file, index) => {
    const f = file as SplitwiseFile;
    return (
      f.rows.every((row) => (row.nets[index] ?? 0) === 0) &&
      f.totals.every((total) => (total.balances[index] ?? 0) === 0)
    );
  },
};

/** Settle Up export (04 Algorithms section 11). The format was not checked against a real file. */
export const settleupSource: ImportSource = {
  id: 'settleup',
  parse: (bytes) => parseSettleUpCsv(bytes),
  plan: (file, options) => planSettleUpImport(file as SettleUpFile, options),
  requiredRates: (file, base, useFileRates) =>
    requiredSettleUpRates(file as SettleUpFile, base, useFileRates),
  columnIsEmpty: (file, index) => {
    const f = file as SettleUpFile;
    return f.rows.every((row) => {
      const paid = row.payers.some((p, i) => p === index && (row.paid[i] ?? 0) !== 0);
      const owes = row.participants.some(
        (p, i) => p === index && (row.splitAmounts === null || (row.splitAmounts[i] ?? 0) !== 0),
      );
      return !paid && !owes;
    });
  },
};

/** Sources the wizard knows, by ID. */
export const IMPORT_SOURCES: Readonly<Record<string, ImportSource>> = {
  [splitwiseSource.id]: splitwiseSource,
  [settleupSource.id]: settleupSource,
};

/** Source used when a request names none. */
export const DEFAULT_SOURCE_ID: SourceId = splitwiseSource.id;

/** The adapter for an ID, or the default one. */
export function sourceFor(id: string = DEFAULT_SOURCE_ID): ImportSource {
  return IMPORT_SOURCES[id] ?? splitwiseSource;
}

/** Which source a file looks like, from its header row. `unknown` when it fits neither. */
export function detectSource(bytes: Uint8Array): SourceId | 'unknown' {
  return detectImportSource(bytes);
}

/** True for a parsed Splitwise file. */
export const isSplitwiseFile = isSplitwise;
