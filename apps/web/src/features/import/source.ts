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

/** A parsed file of any source the wizard reads. */
export type ImportFile = SplitwiseFile | SettleUpFile;

/**
 * The calls that depend on where the file comes from. The wizard steps and the worker go through
 * this table, so a new source is one more entry of `IMPORT_SOURCES`.
 */
interface ImportSource {
  /** Reads the file bytes. Never throws. */
  parse(
    bytes: Uint8Array,
  ):
    | { readonly ok: true; readonly file: ImportFile }
    | { readonly ok: false; readonly error: ImportIssue<FileIssueCode> };
  /** Plans the import. Never throws on bad input: problems are blockers in the plan. */
  plan(file: ImportFile, options: SplitwiseImportOptions & { useFileRates?: boolean }): ImportPlan;
  /** Currencies that need a rate typed by the member. */
  requiredRates(file: ImportFile, baseCurrency: string, useFileRates: boolean): string[];
  /** True when the file has no amount for the member of a column, so it can be left out. */
  columnIsEmpty(file: ImportFile, index: number): boolean;
}

/** The file as Splitwise's: only a Splitwise file has totals. */
function splitwiseFile(file: ImportFile): SplitwiseFile {
  if ('totals' in file) return file;
  throw new Error('Not a Splitwise file');
}

/** The file as Settle Up's: only a Settle Up file has its column map. */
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

/** Sources of an import file. */
export type SourceId = keyof typeof IMPORT_SOURCES;

/** The calls of a source. Splitwise when the ID is missing or unknown. */
export function sourceFor(id: string = 'splitwise'): ImportSource {
  return isSourceId(id) ? IMPORT_SOURCES[id] : IMPORT_SOURCES.splitwise;
}

/** Everything the plan needs except the ID source, which cannot cross a worker boundary. */
export type PlanInput = Omit<SplitwiseImportOptions, 'nextId'> & {
  /** Source of the file. Default Splitwise. */
  readonly source?: SourceId;
  /** Settle Up only: use the rates written in the file where they are valid. Default true. */
  readonly useFileRates?: boolean;
};

/** Result of reading a file: the parsed file and its digest, or the one file problem. */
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
      /** True when the header fits no known app. The member can choose the app. */
      readonly unknownSource?: boolean;
    };

/**
 * Reads and parses the bytes of an export (04 Algorithms sections 10.1 and 11.1). With no source
 * the header decides. A header that fits no app gives `unknownSource`, unless the CSV layer
 * itself stops: then the exact file problem is returned. Never throws.
 */
export async function parseBytes(bytes: Uint8Array, sourceId?: SourceId): Promise<ParseOutput> {
  const detected = sourceId ?? detectImportSource(bytes);
  const source: SourceId = detected === 'unknown' ? 'splitwise' : detected;
  const parsed = sourceFor(source).parse(bytes);
  if (parsed.ok) return { ok: true, file: parsed.file, sha256: await sha256Hex(bytes), source };
  const unknownSource = detected === 'unknown' && parsed.error.code === 'HEADER_INVALID';
  return unknownSource ? { ok: false, error: parsed.error, unknownSource } : parsed;
}

/** Plans the import with new UUIDv7 IDs. The same input and ID order give the same plan. */
export function planFrom(file: ImportFile, input: PlanInput): ImportPlan {
  const { source, ...options } = input;
  return sourceFor(source).plan(file, { ...options, nextId: newId });
}

/** Work of the worker: a parse or a plan. A request carries an `id` that pairs it with its answer. */
export type WorkerWork =
  | { readonly kind: 'parse'; readonly bytes: ArrayBuffer; readonly source?: SourceId }
  | { readonly kind: 'plan'; readonly file: ImportFile; readonly input: PlanInput };

export type WorkerRequest = WorkerWork & { readonly id: number };

function isSourceId(value: unknown): value is SourceId {
  return typeof value === 'string' && Object.hasOwn(IMPORT_SOURCES, value);
}

/**
 * Whether a message has the shape of a request. The worker drops any other message unanswered.
 * The file and the plan input are checked at the top only: a bad one inside makes the work
 * throw, which gives a `failed` answer.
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

/** What the worker answers. `failed` means the work threw, which a clean run never does. */
export type WorkerResponse =
  | { readonly id: number; readonly kind: 'parse'; readonly output: ParseOutput }
  | { readonly id: number; readonly kind: 'plan'; readonly plan: ImportPlan }
  | { readonly id: number; readonly kind: 'failed' };

/** Does the work of one request. The worker and the fallback in the page both call this. */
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
