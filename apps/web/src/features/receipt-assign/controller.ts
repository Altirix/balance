import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { type ExpenseRecord, splitUnassignedAmong } from '@balance/core';
import { type ItemAssignmentChange, MemberId } from '@balance/schema';
import type { ItemsDraft, ItemsOpen } from '../expenses/split';
import { learnItemNames } from '../item-names';
import { type Receipt, saveAssignments, saveReceiptItems } from './actions';
import { contentOf, draftContentOf, receiptItems, tapsBetween, withPeopleOf } from './items';
import { applyRowsToInputs, overReceiptLimit, type ItemInputs } from './model';
import { TapQueue, type QueueClock } from './tap-queue';

export interface AssignControllerOptions {
  groupId: string;
  authorId: string;
  expenseId: string;
  /** Null when the receipt is not ready. */
  inputs: ItemInputs | null;
  pendingEventIds: readonly string[];
  /** False when the expense is deleted or no longer an item split. */
  enabled: boolean;
  windowMs?: number;
  clock?: QueueClock;
}

export interface AssignController {
  /** Lines with the taps that the state does not hold yet. */
  inputs: ItemInputs | null;
  /** Who had what, as rows; a weight of 0 removes the member. */
  assign: (rows: readonly ItemAssignmentChange[]) => void;
  /** Returns how many lines. */
  clearMembers: (memberIds: readonly string[]) => number;
  /** Returns how many lines. */
  splitRest: (memberIds: readonly string[]) => number;
  /** `failed`: the database refused it; `too_large`: not sent (M5 review, U1). */
  problem: TapProblem;
  /** Runs once every tap so far is written, and before any later one is. */
  afterTaps: (job: () => Promise<void>) => Promise<void>;
}

export type TapProblem = 'failed' | 'too_large' | null;

/** The state with the taps that wait on top, batched by `TapQueue`. */
export function useAssignController(options: AssignControllerOptions): AssignController {
  const { groupId, authorId, expenseId, enabled, windowMs, clock } = options;
  const [problem, setProblem] = useState<TapProblem>(null);
  const base = useRef<ItemInputs | null>(options.inputs);
  base.current = options.inputs;

  const queue = useMemo(
    () =>
      new TapQueue({
        write: (rows) => saveAssignments({ groupId, memberId: authorId }, expenseId, rows),
        onError: () => setProblem('failed'),
        ...(windowMs === undefined ? {} : { windowMs }),
        ...(clock === undefined ? {} : { clock }),
      }),
    [groupId, authorId, expenseId, windowMs, clock],
  );

  useSyncExternalStore(queue.subscribe, queue.getVersion, queue.getVersion);
  useEffect(
    () => () => {
      queue.dispose().catch(reportError);
    },
    [queue],
  );
  // A tab that goes to the background writes what waits.
  useEffect(() => {
    const onHide = () => {
      queue.flush().catch(reportError);
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
    };
  }, [queue]);

  const { pendingEventIds } = options;
  useEffect(() => {
    queue.prune(new Set(pendingEventIds));
  }, [queue, pendingEventIds]);
  useEffect(() => {
    if (!enabled) queue.discard();
  }, [queue, enabled]);

  const current = (): ItemInputs | null => {
    const b = base.current;
    return b === null ? null : applyRowsToInputs(b, queue.rows());
  };

  const send = (rows: readonly ItemAssignmentChange[]) => {
    if (!enabled || rows.length === 0) return;
    const now = current();
    if (now !== null && overReceiptLimit(now, rows)) {
      setProblem('too_large');
      return;
    }
    setProblem(null);
    queue.tap(rows);
  };

  return {
    inputs: current(),
    assign: send,
    clearMembers: (memberIds) => {
      const now = current();
      if (now === null) return 0;
      const rows = now.items.flatMap((line) =>
        line.assignees
          .filter((a) => memberIds.includes(a.member_id))
          .map((a) => ({ item_id: line.item_id, member_id: a.member_id, weight: 0 })),
      );
      send(rows);
      return new Set(rows.map((r) => r.item_id)).size;
    },
    splitRest: (memberIds) => {
      const now = current();
      if (now === null) return 0;
      const rows = splitUnassignedAmong(
        now,
        memberIds.map((id) => MemberId.parse(id)),
      );
      send(rows);
      // Refused over the entry limit: no line was split.
      if (overReceiptLimit(now, rows)) return 0;
      return new Set(rows.map((r) => r.item_id)).size;
    },
    problem,
    afterTaps: queue.after,
  };
}

/** Items changed on a saved receipt (a name, a price, a new item, a charge) but not in its state. */
interface ReceiptEdit {
  items: ItemsDraft;
  /** What the receipt held when the change began: another device's edit is never written over. */
  from: string;
  /** The version its save made; null while it is not saved. From there on the state shows it. */
  savedAs: number | null;
}

/**
 * The items of a saved receipt as Assign items edits them. Who had what goes out as taps, which
 * merge with other phones'. Anything else is held while its sheet is open, and saved as one edit of
 * the expense when it closes, or when the screen does.
 */
export function useReceiptItems(
  receipt: Receipt,
  record: ExpenseRecord,
  inputs: ItemInputs,
  controller: Pick<AssignController, 'assign' | 'afterTaps'>,
) {
  const [edit, setEdit] = useState<ReceiptEdit | null>(null);
  const [failed, setFailed] = useState(false);
  const held = useRef<ReceiptEdit | null>(null);
  /** The versions and the content this screen saved. */
  const own = useRef({ versions: new Set<number>(), content: '' });
  const live = receiptItems(record, inputs);
  const shown =
    edit === null || (edit.savedAs !== null && record.version >= edit.savedAs)
      ? live
      : withPeopleOf(edit.items, live);

  const save = () => {
    const saving = held.current;
    if (saving === null) return;
    held.current = null;
    const settle = (savedAs: number | null) =>
      setEdit((now) =>
        now?.items !== saving.items ? now : savedAs === null ? null : { ...now, savedAs },
      );
    controller
      .afterTaps(async () => {
        const saved = await saveReceiptItems(receipt, saving.items, [
          saving.from,
          own.current.content,
        ]);
        if (saved !== null) {
          own.current.versions.add(saved.version);
          own.current.content = saved.content;
        }
        settle(saved?.version ?? null);
        // Last: until the save is known as this screen's own, it reads as another device's.
        if (saved !== null) await learnItemNames(receipt, saving.items.lines);
      })
      .catch(() => {
        settle(null);
        setFailed(true);
      });
  };
  // Leaving with a sheet open keeps what was typed in it.
  const saveLast = useRef(save);
  useEffect(() => {
    saveLast.current = save;
  });
  useEffect(() => () => saveLast.current(), []);

  return {
    items: shown,
    /** A change was refused, or another device changed the receipt first. */
    failed,
    /** True for a version this screen saved itself. */
    isOwn: (version: number) => own.current.versions.has(version),
    /** `open` is the row that stays open after the change; null saves it. */
    change: (next: ItemsDraft, open: ItemsOpen) => {
      controller.assign(tapsBetween(shown, next, live));
      if (held.current !== null || draftContentOf(next) !== draftContentOf(shown)) {
        setFailed(false);
        const from = held.current?.from ?? contentOf(record.data);
        const changed: ReceiptEdit = { items: next, from, savedAs: null };
        held.current = changed;
        setEdit(changed);
      }
      if (open === null) save();
    },
  };
}
