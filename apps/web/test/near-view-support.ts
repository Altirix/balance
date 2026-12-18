import { act } from '@testing-library/react';
import { onTestFinished, vi } from 'vitest';

/**
 * jsdom has no IntersectionObserver. This stands in for the browser's for one test: `scrollNear`
 * plays the browser telling every watcher of an element that it has come near the screen.
 */
export function fakeScreenWatch() {
  const watchers = new Set<{ el: Element; tell: IntersectionObserverCallback; self: unknown }>();
  class FakeObserver {
    private readonly mine = new Set<Element>();
    constructor(private readonly tell: IntersectionObserverCallback) {}
    observe(el: Element) {
      this.mine.add(el);
      watchers.add({ el, tell: this.tell, self: this });
    }
    unobserve(el: Element) {
      for (const w of watchers) if (w.self === this && w.el === el) watchers.delete(w);
    }
    disconnect() {
      for (const w of watchers) if (w.self === this) watchers.delete(w);
    }
    takeRecords() {
      return [];
    }
  }
  vi.stubGlobal('IntersectionObserver', FakeObserver);
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  return {
    scrollNear(el: Element) {
      const told = [...watchers].filter((w) => w.el === el);
      act(() => {
        for (const w of told) {
          const entry = { target: el, isIntersecting: true } as IntersectionObserverEntry;
          w.tell([entry], w.self as IntersectionObserver);
        }
      });
    },
  };
}
