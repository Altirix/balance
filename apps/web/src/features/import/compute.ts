import {
  type FileIssueCode,
  type ImportIssue,
  type ImportPlan,
  type SplitwiseImportOptions,
} from '@balance/core';
import { newId } from '@balance/schema';
import { sha256Hex } from '../attachments/image/sha256';
import { detectSource, sourceFor, type ImportFile, type SourceId } from './source';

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

/** What the worker is asked to do. `id` pairs an answer with its question. */
export type WorkerRequest =
  | {
      readonly id: number;
      readonly kind: 'parse';
      readonly bytes: ArrayBuffer;
      readonly source?: SourceId;
    }
  | {
      readonly id: number;
      readonly kind: 'plan';
      readonly file: ImportFile;
      readonly input: PlanInput;
    };

/** A request before it gets its ID. */
export type WorkerWork =
  | { readonly kind: 'parse'; readonly bytes: ArrayBuffer; readonly source?: SourceId }
  | { readonly kind: 'plan'; readonly file: ImportFile; readonly input: PlanInput };

/** What the worker answers. `failed` means the work threw, which a clean run never does. */
export type WorkerResponse =
  | { readonly id: number; readonly kind: 'parse'; readonly output: ParseOutput }
  | { readonly id: number; readonly kind: 'plan'; readonly plan: ImportPlan }
  | { readonly id: number; readonly kind: 'failed' };

/**
 * Reads and parses the bytes of an export (04 Algorithms sections 10.1 and 11.1). With no source
 * the header decides. A header that fits no app gives `unknownSource`, unless the CSV layer
 * itself stops: then the exact file problem is returned. Never throws.
 */
export async function parseBytes(bytes: Uint8Array, sourceId?: SourceId): Promise<ParseOutput> {
  const detected = sourceId ?? detectSource(bytes);
  const id: SourceId = detected === 'unknown' ? 'splitwise' : detected;
  const parsed = sourceFor(id).parse(bytes);
  if (!parsed.ok) {
    const unknown = detected === 'unknown' && parsed.error.code === 'HEADER_INVALID';
    return unknown ? { ok: false, error: parsed.error, unknownSource: true } : parsed;
  }
  return { ok: true, file: parsed.file, sha256: await sha256Hex(bytes), source: id };
}

/** Plans the import with new UUIDv7 IDs, through the source adapter. The same input and ID order give the same plan. */
export function planFrom(file: ImportFile, input: PlanInput): ImportPlan {
  const { source, ...options } = input;
  return sourceFor(source).plan(file, { ...options, nextId: newId });
}

/** Does the work of one request. The worker and the fallback in the page both call this. */
export async function handleRequest(request: WorkerRequest): Promise<WorkerResponse> {
  try {
    if (request.kind === 'parse') {
      return {
        id: request.id,
        kind: 'parse',
        output: await parseBytes(new Uint8Array(request.bytes), request.source),
      };
    }
    return { id: request.id, kind: 'plan', plan: planFrom(request.file, request.input) };
  } catch {
    return { id: request.id, kind: 'failed' };
  }
}
