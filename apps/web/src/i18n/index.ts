import { en, type Strings } from './en';

/** Active strings. Only English exists now. */
export const t: Strings = en;

let lazyCopy: Promise<void> | undefined;

/**
 * Adds the copy of the screens that load on first use to `t`. Called by those screens' loaders
 * (app/lazy.tsx). Loads once; a failed load is tried again on the next call.
 */
export function loadLazyCopy(): Promise<void> {
  lazyCopy ??= import('./en.lazy').then(
    (m) => {
      Object.assign(en, m.lazyCopy);
    },
    (cause: unknown) => {
      lazyCopy = undefined;
      throw cause;
    },
  );
  return lazyCopy;
}
