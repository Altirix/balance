import { useRef, useSyncExternalStore } from 'react';

/** A clock that turns true once, `ms` after it is first watched, and starts again unwatched. */
class After {
  private passed = false;

  constructor(private readonly ms: number) {}

  readonly subscribe = (onChange: () => void): (() => void) => {
    const timer = setTimeout(() => {
      this.passed = true;
      onChange();
    }, this.ms);
    return () => clearTimeout(timer);
  };

  readonly snapshot = (): boolean => this.passed;
}

/** False until `ms` after the component first drew, then true. */
export function useAfter(ms: number): boolean {
  const after = useRef<After | null>(null);
  after.current ??= new After(ms);
  return useSyncExternalStore(after.current.subscribe, after.current.snapshot, () => false);
}
