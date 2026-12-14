import type { ImportPlan } from '@balance/core';
import {
  handleRequest,
  type ImportFile,
  type ParseOutput,
  type PlanInput,
  type SourceId,
  type WorkerRequest,
  type WorkerResponse,
  type WorkerWork,
} from './source';

/** Parse and plan, wherever they run. */
export interface ImportRunner {
  /** Reads the file bytes. The bytes are copied out of the caller; the caller keeps its own. */
  parse(bytes: Uint8Array, source?: SourceId): Promise<ParseOutput>;
  plan(file: ImportFile, input: PlanInput): Promise<ImportPlan>;
  /** Stops the worker. A runner is not used after this. */
  dispose(): void;
}

/**
 * A runner for this page: a module worker when the browser has one and it works, else the page
 * itself after one turn, so the page can paint a "working" message before heavy work starts.
 */
export function createImportRunner(): ImportRunner {
  let worker: Worker | null = null;
  let broken = typeof Worker !== 'function';
  let lastId = 0;
  const waiting = new Map<number, (response: WorkerResponse) => void>();

  function stop(markBroken: boolean): void {
    broken ||= markBroken;
    worker?.terminate();
    worker = null;
    for (const [id, resolve] of waiting) resolve({ id, kind: 'failed' });
    waiting.clear();
  }

  function start(): Worker | null {
    if (broken || worker !== null) return worker;
    try {
      worker = new Worker(new URL('./import.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      broken = true;
      return null;
    }
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      waiting.get(event.data.id)?.(event.data);
      waiting.delete(event.data.id);
    };
    worker.onerror = () => stop(true);
    worker.onmessageerror = () => stop(true);
    return worker;
  }

  /** `make` builds the work again for the fallback, because the worker takes over the bytes. */
  async function run(make: () => WorkerWork): Promise<WorkerResponse> {
    const target = start();
    if (target !== null) {
      const request: WorkerRequest = { ...make(), id: (lastId += 1) };
      const transfer = request.kind === 'parse' ? [request.bytes] : [];
      const answer = await new Promise<WorkerResponse>((resolve) => {
        waiting.set(request.id, resolve);
        target.postMessage(request, transfer);
      });
      if (answer.kind !== 'failed') return answer;
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    return handleRequest({ ...make(), id: (lastId += 1) });
  }

  return {
    async parse(bytes, source) {
      const response = await run(() => ({
        kind: 'parse',
        bytes: bytes.slice().buffer,
        ...(source ? { source } : {}),
      }));
      if (response.kind !== 'parse') throw new Error('The import work failed');
      return response.output;
    },
    async plan(file, input) {
      const response = await run(() => ({ kind: 'plan', file, input }));
      if (response.kind !== 'plan') throw new Error('The import work failed');
      return response.plan;
    },
    dispose: () => stop(false),
  };
}
