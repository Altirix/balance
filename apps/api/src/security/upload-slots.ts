import type { LimitsConfig } from '../config';
import { createWorkGate } from './work-gate';

/** Caps of the upload slots: `upload.maxInFlight` and `upload.maxInFlightPerIp`. */
export type UploadSlotLimits = Pick<LimitsConfig['upload'], 'maxInFlight' | 'maxInFlightPerIp'>;

/**
 * Caps attachment bodies that are read and held at once (M3 security review, S1). In memory,
 * for each process. Each body is held up to its type limit (`maxAttachmentBytes`, 5 MiB for a PDF) until the upload ends, so the
 * slots bound upload memory for the whole process and for one client IP key.
 */
export interface UploadSlots {
  /**
   * Takes one process slot and one slot of the IP key, in one step. Returns the release function,
   * or null at once when either is full, so the caller can refuse before it reads any body byte.
   * Call the release function once, also when the upload failed.
   */
  enter(ipKey: string): (() => void) | null;
  /** Bodies in flight in the process now. Never above `maxInFlight`. */
  inFlight(): number;
  /** Bodies in flight for one IP key now. Never above `maxInFlightPerIp`. */
  inFlightFor(ipKey: string): number;
}

/**
 * Builds the upload slots. The process cap is a work gate with no wait queue: an upload never
 * waits for a slot, it gets 429 and the client tries again later. The IP map holds only keys with
 * a body in flight, so it never has more than `maxInFlight` entries. It holds no request data.
 */
export function createUploadSlots(limits: UploadSlotLimits): UploadSlots {
  const gate = createWorkGate({ running: limits.maxInFlight, queued: 0 });
  const byIp = new Map<string, number>();

  return {
    enter(ipKey) {
      const used = byIp.get(ipKey) ?? 0;
      if (used >= limits.maxInFlightPerIp) return null;
      const slot = gate.enter();
      if (slot === null) return null;
      byIp.set(ipKey, used + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        slot.release();
        const left = (byIp.get(ipKey) ?? 1) - 1;
        if (left > 0) byIp.set(ipKey, left);
        else byIp.delete(ipKey);
      };
    },
    inFlight: () => gate.running(),
    inFlightFor: (ipKey) => byIp.get(ipKey) ?? 0,
  };
}
