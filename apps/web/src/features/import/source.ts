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
import { newId } from '@balance/schema';
import { sha256Hex } from '../attachments/image';
import { isRecord, isRequestId } from '../../workers/owner-message';

export type ImportFile = SplitwiseFile | SettleUpFile;

/** The calls that depend on the app the file comes from: one entry of `IMPORT_SOURCES` each. */
interface ImportSource {
  parse(
    bytes: Uint8Array,
  ):
    | { readonly ok: true; readonly file: ImportFile }
    | { readonly ok: false; readonly error: ImportIssue<FileIssueCode> };
  plan(file: ImportFile, options: SplitwiseImportOptions & { useFileRates?: boolean }): ImportPlan;
  requiredRates(file: ImportFile, baseCurrency: string, useFileRates: boolean): string[];
  columnIsEmpty(file: ImportFile, index: number): boolean;
}

function splitwiseFile(file: ImportFile): SplitwiseFile {
  if ('totals' in file) return file;
  throw new Error('Not a Splitwise file');
}

function settleUpFile(file: ImportFile): SettleUpFile {
  if ('columns' in file) return file;
  throw new Error('Not a Settle Up file');
}

const IMPORT_SOURCES = {
  /** Splitwise group export (04 Algorithms section 10). */
  splitwise: {
    parse: parseSplitwiseCsv,
    plan: (file, options) => planSplitwiseImport(splitwiseFile(file), options),
    requiredRates: (file, base) => requiredRates(splitwiseFile(file), base),
    columnIsEmpty: (file, index) => {
      const { rows, totals } = splitwiseFile(file);
      return (
        rows.every((row) => (row.nets[index] ?? 0) === 0) &&
        totals.every((total) => (total.balances[index] ?? 0) === 0)
      );
    },
  },
  /** Settle Up export (04 Algorithms section 11). Checked against one real export (UTF-16 LE). */
  settleup: {
    parse: parseSettleUpCsv,
    plan: (file, options) => planSettleUpImport(settleUpFile(file), options),
    requiredRates: (file, base, useFileRates) =>
      requiredSettleUpRates(settleUpFile(file), base, useFileRates),
    columnIsEmpty: (file, index) =>
      settleUpFile(file).rows.every((row) => {
        const paid = row.payers.some((p, i) => p === index && (row.paid[i] ?? 0) !== 0);
        const owes = row.participants.some(
          (p, i) => p === index && (row.splitAmounts === null || (row.splitAmounts[i] ?? 0) !== 0),
        );
        return !paid && !owes;
      }),
  },
} as const satisfies Record<string, ImportSource>;

export type SourceId = keyof typeof IMPORT_SOURCES;

/** The calls of a source. Splitwise when the ID is missing or unknown. */
export function sourceFor(id: string = 'splitwise'): ImportSource {
  return isSourceId(id) ? IMPORT_SOURCES[id] : IMPORT_SOURCES.splitwise;
}

/** The plan options but the ID source, which cannot cross a worker boundary. */
export type PlanInput = Omit<SplitwiseImportOptions, 'nextId'> & {
  readonly source?: SourceId;
  readonly useFileRates?: boolean;
};

/** The parsed file and its digest, or the one file problem. */
export type ParseOutput =
  | {
      readonly ok: true;
      readonly file: ImportFile;
      readonly sha256: string;
      readonly source: SourceId;
    }
  | {
      readonly ok: false;
      readonly error: ImportIssue<FileIssueCode>;
      /** The header fits no known app: the member can choose it. */
      readonly unknownSource?: boolean;
    };

/**
 * Parses an export (04 Algorithms 10.1 and 11.1), as the header says when no source is given. A
 * header of no app gives `unknownSource`, unless the CSV layer stops first. Never throws.
 */
export async function parseBytes(bytes: Uint8Array, sourceId?: SourceId): Promise<ParseOutput> {
  const detected = sourceId ?? detectImportSource(bytes);
  const source: SourceId = detected === 'unknown' ? 'splitwise' : detected;
  const parsed = sourceFor(source).parse(bytes);
  if (parsed.ok) return { ok: true, file: parsed.file, sha256: await sha256Hex(bytes), source };
  const unknownSource = detected === 'unknown' && parsed.error.code === 'HEADER_INVALID';
  return unknownSource ? { ok: false, error: parsed.error, unknownSource } : parsed;
}

export function planFrom(file: ImportFile, input: PlanInput): ImportPlan {
  const { source, ...options } = input;
  return sourceFor(source).plan(file, { ...options, nextId: newId });
}

/** Work of the worker; a request's `id` pairs it with its answer. */
export type WorkerWork =
  | { readonly kind: 'parse'; readonly bytes: ArrayBuffer; readonly source?: SourceId }
  | { readonly kind: 'plan'; readonly file: ImportFile; readonly input: PlanInput };

export type WorkerRequest = WorkerWork & { readonly id: number };

function isSourceId(value: unknown): value is SourceId {
  return typeof value === 'string' && Object.hasOwn(IMPORT_SOURCES, value);
}

/**
 * Whether a message has the shape of a request; the worker drops others. The file and plan input
 * are checked at the top only: a bad one inside throws, which answers `failed`.
 */
export function isWorkerRequest(data: unknown): data is WorkerRequest {
  if (!isRecord(data) || !isRequestId(data.id)) return false;
  if (data.kind === 'parse') {
    return (
      data.bytes instanceof ArrayBuffer && (data.source === undefined || isSourceId(data.source))
    );
  }
  if (data.kind === 'plan') {
    return isRecord(data.file) && isRecord(data.input) && isSourceId(data.input.source);
  }
  return false;
}

/** What the worker answers; `failed`: the work threw. */
export type WorkerResponse =
  | { readonly id: number; readonly kind: 'parse'; readonly output: ParseOutput }
  | { readonly id: number; readonly kind: 'plan'; readonly plan: ImportPlan }
  | { readonly id: number; readonly kind: 'failed' };

/** Does the work of one request, in the worker or in the page. */
export async function handleRequest(request: WorkerRequest): Promise<WorkerResponse> {
  const { id } = request;
  try {
    if (request.kind === 'plan')
      return { id, kind: 'plan', plan: planFrom(request.file, request.input) };
    const output = await parseBytes(new Uint8Array(request.bytes), request.source);
    return { id, kind: 'parse', output };
  } catch {
    return { id, kind: 'failed' };
  }
}
