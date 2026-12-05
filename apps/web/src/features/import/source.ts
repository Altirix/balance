import {
  parseSplitwiseCsv,
  planSplitwiseImport,
  type ImportPlan,
  type SplitwiseFile,
  type SplitwiseImportOptions,
  type SplitwiseParseResult,
} from '@balance/core';

/**
 * The only two calls that depend on where the file comes from. The wizard steps and the worker go
 * through this adapter, so a second source (another app's export) is a new adapter and an entry in
 * `IMPORT_SOURCES`, with no change to the steps. Only Splitwise is wired.
 */
export interface ImportSource {
  readonly id: string;
  /** Reads the file bytes. Never throws. */
  parse(bytes: Uint8Array): SplitwiseParseResult;
  /** Plans the import. Never throws on bad input: problems are blockers in the plan. */
  plan(file: SplitwiseFile, options: SplitwiseImportOptions): ImportPlan;
}

/** Splitwise group export (04 Algorithms section 10). */
export const splitwiseSource: ImportSource = {
  id: 'splitwise',
  parse: (bytes) => parseSplitwiseCsv(bytes),
  plan: (file, options) => planSplitwiseImport(file, options),
};

/** Sources the wizard knows, by ID. */
export const IMPORT_SOURCES: Readonly<Record<string, ImportSource>> = {
  [splitwiseSource.id]: splitwiseSource,
};

/** Source used when a request names none. */
export const DEFAULT_SOURCE_ID = splitwiseSource.id;

/** The adapter for an ID, or the default one. */
export function sourceFor(id: string = DEFAULT_SOURCE_ID): ImportSource {
  return IMPORT_SOURCES[id] ?? splitwiseSource;
}
