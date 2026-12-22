import { Session } from 'node:inspector';

/*
 * How much work a piece of code does, as a count and not as a time, so the answer is the same on
 * every machine: how often each block of the repository's code ran (V8's own coverage counters),
 * and how many elements the built-in array methods went over.
 */

const session = new Session();
session.connect();

interface Coverage {
  result: { url: string; functions: { ranges: { count: number }[] }[] }[];
}

/** The answer comes before `post` returns: the session is to this same thread. */
function ask(method: string, params: object = {}): unknown {
  let answer: unknown;
  session.post(method, params, (error, result) => {
    if (error !== null) throw new Error(error.message);
    answer = result;
  });
  return answer;
}

// Vitest's coverage uses the same counters with the same settings, so they are never stopped.
ask('Profiler.enable');
ask('Profiler.startPreciseCoverage', { callCount: true, detailed: true });

const blocksRun = () => {
  let count = 0;
  for (const file of (ask('Profiler.takePreciseCoverage') as Coverage).result) {
    if (!/\/(packages|apps)\/[^/]+\/src\//.test(file.url)) continue;
    for (const { ranges } of file.functions) for (const range of ranges) count += range.count;
  }
  return count;
};

type Method = (this: unknown, ...args: unknown[]) => unknown;

/** Runs `run` while `count` hears how many elements each built-in loop goes over. */
function withBuiltIns(count: (elements: number) => void, run: () => void): void {
  const undo: (() => void)[] = [];
  const watch = (owner: object, name: string, size: (self: unknown, args: unknown[]) => number) => {
    const known = Object.getOwnPropertyDescriptor(owner, name);
    const method = known?.value as Method;
    const watched: Method = function (...args) {
      count(size(this, args));
      return method.apply(this, args);
    };
    Object.defineProperty(owner, name, { ...known, value: watched });
    undo.push(() => Object.defineProperty(owner, name, known ?? {}));
  };
  // Spreads, `for...of` and `new Map(list)` all take their elements from the iterator.
  watch(Object.getPrototypeOf([][Symbol.iterator]()) as object, 'next', () => 1);
  for (const name of ['slice', 'concat', 'includes', 'indexOf', 'join']) {
    watch(Array.prototype, name, (self) => (self as unknown[]).length);
  }
  const own = (_: unknown, [value]: unknown[]) => Reflect.ownKeys(Object(value) as object).length;
  for (const name of ['keys', 'values', 'entries']) watch(Object, name, own);
  try {
    run();
  } finally {
    for (const restore of undo) restore();
  }
}

/** The work of one run. */
export function workOf(run: () => void): number {
  let elements = 0;
  blocksRun();
  withBuiltIns((n) => (elements += n), run);
  return blocksRun() + elements;
}
