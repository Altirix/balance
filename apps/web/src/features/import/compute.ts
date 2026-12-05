import {
  type FileIssueCode,
  type ImportIssue,
  type ImportPlan,
  type SplitwiseFile,
  type SplitwiseImportOptions,
} from '@balance/core';
import { newId } from '@balance/schema';
import { sha256Hex } from '../attachments/image/sha256';
import { sourceFor } from './source';

/** Everything the plan needs except the ID source, which cannot cross a worker boundary. */
export type PlanInput = Omit<SplitwiseImportOptions, 'nextId'>;

/** Result of reading a file: the parsed file and its digest, or the one file problem. */
export type ParseOutput =
  | { readonly ok: true; readonly file: SplitwiseFile; readonly sha256: string }
  | { readonly ok: false; readonly error: ImportIssue<FileIssueCode> };

/** What the worker is asked to do. `id` pairs an answer with its question. */
export type WorkerRequest =
  | { readonly id: number; readonly kind: 'parse'; readonly bytes: ArrayBuffer }
  | {
      readonly id: number;
      readonly kind: 'plan';
      readonly file: SplitwiseFile;
      readonly input: PlanInput;
    };

/** A request before it gets its ID. */
export type WorkerWork =
  | { readonly kind: 'parse'; readonly bytes: ArrayBuffer }
  | { readonly kind: 'plan'; readonly file: SplitwiseFile; readonly input: PlanInput };

/** What the worker answers. `failed` means the work threw, which a clean run never does. */
export type WorkerResponse =
  | { readonly id: number; readonly kind: 'parse'; readonly output: ParseOutput }
  | { readonly id: number; readonly kind: 'plan'; readonly plan: ImportPlan }
  | { readonly id: number; readonly kind: 'failed' };

/** Reads and parses the bytes of a Splitwise export (04 Algorithms section 10.1). Never throws. */
export async function parseBytes(bytes: Uint8Array, sourceId?: string): Promise<ParseOutput> {
  const parsed = sourceFor(sourceId).parse(bytes);
  if (!parsed.ok) return parsed;
  return { ok: true, file: parsed.file, sha256: await sha256Hex(bytes) };
}

/** Plans the import with new UUIDv7 IDs, through the source adapter. The same input and ID order give the same plan. */
export function planFrom(file: SplitwiseFile, input: PlanInput, sourceId?: string): ImportPlan {
  return sourceFor(sourceId).plan(file, { ...input, nextId: newId });
}

/** Does the work of one request. The worker and the fallback in the page both call this. */
export async function handleRequest(request: WorkerRequest): Promise<WorkerResponse> {
  try {
    if (request.kind === 'parse') {
      return {
        id: request.id,
        kind: 'parse',
        output: await parseBytes(new Uint8Array(request.bytes)),
      };
    }
    return { id: request.id, kind: 'plan', plan: planFrom(request.file, request.input) };
  } catch {
    return { id: request.id, kind: 'failed' };
  }
}
