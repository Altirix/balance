import type { ImportPlan } from '@balance/core';
import type { ImportFile, SourceId } from './source';
import {
  handleRequest,
  type ParseOutput,
  type PlanInput,
  type WorkerWork,
  type WorkerRequest,
  type WorkerResponse,
} from './compute';

/** Parse and plan, wherever they run. */
export interface ImportRunner {
  /** Reads the file bytes. The bytes are copied out of the caller; the caller keeps its own. */
  parse(bytes: Uint8Array, source?: SourceId): Promise<ParseOutput>;
  plan(file: ImportFile, input: PlanInput): Promise<ImportPlan>;
  /** Stops the worker. A runner is not used after this. */
  dispose(): void;
}

/** The page could not get an answer from the work. */
export class RunnerError extends Error {
  constructor() {
    super('The import work failed');
    this.name = 'RunnerError';
  }
}

/** Gives the page one turn to paint a "working" message before heavy sync work starts. */
function nextTurn(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Work in the page itself: used where there is no worker (old browsers, the test runner). */
function inlineRunner(): ImportRunner {
  let ids = 0;
  const run = async (request: WorkerWork): Promise<WorkerResponse> => {
    await nextTurn();
    return handleRequest({ ...request, id: (ids += 1) } as WorkerRequest);
  };
  return {
    async parse(bytes, source) {
      const copy = bytes.slice().buffer;
      const response = await run({ kind: 'parse', bytes: copy, ...(source ? { source } : {}) });
      if (response.kind !== 'parse') throw new RunnerError();
      return response.output;
    },
    async plan(file, input) {
      const response = await run({ kind: 'plan', file, input });
      if (response.kind !== 'plan') throw new RunnerError();
      return response.plan;
    },
    dispose() {},
  };
}

/** Work in a module worker, with the page fallback when the worker cannot start or breaks. */
function workerRunner(): ImportRunner {
  const fallback = inlineRunner();
  let worker: Worker | null = null;
  let broken = false;
  let ids = 0;
  const waiting = new Map<number, (response: WorkerResponse) => void>();

  function failAll(markBroken = true): void {
    if (markBroken) broken = true;
    worker?.terminate();
    worker = null;
    for (const [id, resolve] of waiting) resolve({ id, kind: 'failed' });
    waiting.clear();
  }

  function start(): Worker | null {
    if (broken) return null;
    if (worker !== null) return worker;
    try {
      worker = new Worker(new URL('./import.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const resolve = waiting.get(event.data.id);
        waiting.delete(event.data.id);
        resolve?.(event.data);
      };
      worker.onerror = () => failAll();
      worker.onmessageerror = () => failAll();
      return worker;
    } catch {
      broken = true;
      return null;
    }
  }

  function ask(request: WorkerWork, transfer: Transferable[]) {
    const target = start();
    if (target === null) return null;
    return new Promise<WorkerResponse>((resolve) => {
      ids += 1;
      waiting.set(ids, resolve);
      target.postMessage({ ...request, id: ids }, transfer);
    });
  }

  return {
    async parse(bytes, source) {
      const copy = bytes.slice().buffer;
      const answer = ask({ kind: 'parse', bytes: copy, ...(source ? { source } : {}) }, [copy]);
      const response = answer === null ? null : await answer;
      if (response?.kind === 'parse') return response.output;
      return fallback.parse(bytes, source);
    },
    async plan(file, input) {
      const answer = ask({ kind: 'plan', file, input }, []);
      const response = answer === null ? null : await answer;
      if (response?.kind === 'plan') return response.plan;
      return fallback.plan(file, input);
    },
    dispose() {
      failAll(false);
    },
  };
}

/** A runner for this page: a module worker when the browser has one, else the page itself. */
export function createImportRunner(): ImportRunner {
  return typeof Worker === 'function' ? workerRunner() : inlineRunner();
}
