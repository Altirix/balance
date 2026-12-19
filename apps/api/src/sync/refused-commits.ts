import { REFUSED_COMMIT_MEMO_SIZE, type PushErrorCode } from '@balance/schema';

export interface RefusedCommit {
  code: PushErrorCode;
  reason: string;
}

interface Entry extends RefusedCommit {
  headSeq: number;
}

/**
 * Refused commits (T1), keyed by group and batch at a head seq: a repeat at that head is answered
 * without the work. LRU, memory only, and only staged-event failures are stored.
 */
export class RefusedCommits {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly max: number = REFUSED_COMMIT_MEMO_SIZE) {}

  private static key(groupId: string, batchId: string): string {
    return `${groupId}|${batchId}`;
  }

  /** A stale entry is dropped. */
  get(groupId: string, batchId: string, headSeq: number): RefusedCommit | null {
    const key = RefusedCommits.key(groupId, batchId);
    const entry = this.entries.get(key);
    if (entry === undefined) return null;
    this.entries.delete(key);
    if (entry.headSeq !== headSeq) return null;
    // Re-insert: Map order is LRU first.
    this.entries.set(key, entry);
    return { code: entry.code, reason: entry.reason };
  }

  remember(groupId: string, batchId: string, headSeq: number, verdict: RefusedCommit): void {
    const key = RefusedCommits.key(groupId, batchId);
    this.entries.delete(key);
    while (this.entries.size >= this.max) {
      const oldest = this.entries.keys().next();
      if (oldest.done === true) break;
      this.entries.delete(oldest.value);
    }
    this.entries.set(key, { headSeq, code: verdict.code, reason: verdict.reason });
  }

  size(): number {
    return this.entries.size;
  }
}
