import { REFUSED_COMMIT_MEMO_SIZE, type PushErrorCode } from '@balance/schema';

/** The stored verdict on a refused `import.committed`. */
export interface RefusedCommit {
  code: PushErrorCode;
  reason: string;
}

interface Entry extends RefusedCommit {
  headSeq: number;
}

/**
 * Refused import commits of this API process (security review M4-13, T1). Key: group ID and batch
 * ID, with the group head seq at the refusal. A commit applies every staged event of its batch,
 * so a refusal costs real work. A later commit of the same batch at the same head gets the stored
 * verdict at once, without that work. A new head (anything stored in the group) makes the entry
 * stale, and the next commit runs in full.
 *
 * | Rule | Detail |
 * |---|---|
 * | Bounded | At most `max` keys. A new key drops the least recently used one. |
 * | Memory only | Lost on restart. The commit budgets still bound the work. |
 * | What is stored | Only a failure of a staged event, never a cheap check (count, sender). |
 *
 * The verdict holds for the batch at that head, also when other events come before the commit in
 * a push. Only the device of the batch can commit it, and that device never sends a refused
 * commit again.
 */
export class RefusedCommits {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly max: number = REFUSED_COMMIT_MEMO_SIZE) {}

  private static key(groupId: string, batchId: string): string {
    return `${groupId}|${batchId}`;
  }

  /** The stored verdict for this batch at this head, or null. A stale entry is dropped. */
  get(groupId: string, batchId: string, headSeq: number): RefusedCommit | null {
    const key = RefusedCommits.key(groupId, batchId);
    const entry = this.entries.get(key);
    if (entry === undefined) return null;
    this.entries.delete(key);
    if (entry.headSeq !== headSeq) return null;
    // Re-insert, so the Map order stays least recently used first.
    this.entries.set(key, entry);
    return { code: entry.code, reason: entry.reason };
  }

  /** Stores a refusal of this batch at this head. */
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

  /** Number of keys held now. Never above the cap. */
  size(): number {
    return this.entries.size;
  }
}
