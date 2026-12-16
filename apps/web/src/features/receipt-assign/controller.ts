import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { splitUnassignedAmong, toggleItemMember } from '@balance/core';
import type { ItemAssignmentChange, ItemId, MemberId } from '@balance/schema';
import { saveAssignments } from './actions';
import { WEIGHT_UI_MAX } from './constants';
import { applyRowsToInputs, overReceiptLimit, type ItemInputs } from './model';
import { TapQueue, type QueueClock } from './tap-queue';

export interface AssignControllerOptions {
  groupId: string;
  /** The member this device is: the author of every event. */
  authorId: string;
  expenseId: string;
  /** Lines in the state now (confirmed log and outbox), or null when the receipt is not ready. */
  inputs: ItemInputs | null;
  /** `pendingEventIds` of the state. */
  pendingEventIds: readonly string[];
  /** False when the expense is deleted or no longer an item split: taps are off. */
  enabled: boolean;
  windowMs?: number;
  clock?: QueueClock;
}

export interface AssignController {
  /** Lines with the taps that the state does not hold yet. */
  inputs: ItemInputs | null;
  /** Tap on a line: add the member, or remove them. */
  toggle: (itemId: ItemId, memberId: string) => void;
  /** Set one weight (0 removes the member). */
  setWeight: (itemId: ItemId, memberId: string, weight: number) => void;
  /** Remove a member from every line. Returns how many lines. */
  clearMember: (memberId: string) => number;
  /** One member on each line that has none. Returns how many lines. */
  splitRest: (memberIds: readonly string[]) => number;
  /** True when a tap was refused by the database. Reset by the next tap. */
  failed: boolean;
  /**
   * True when the last tap was not sent because the receipt would hold more than
   * `MAX_RECEIPT_ASSIGNEE_ENTRIES` member entries (M5 review, U1). `failed` is true too, so the screen
   * shows its alert. Reset by the next tap that is sent.
   */
  tooLarge: boolean;
}

/**
 * Taps of the assign screen. The screen reads `inputs`: the state with the taps that wait
 * on top. Taps are batched by `TapQueue` and saved as `expense.items_assigned` events.
 */
export function useAssignController(options: AssignControllerOptions): AssignController {
  const { groupId, authorId, expenseId, enabled, windowMs, clock } = options;
  const [failed, setFailed] = useState(false);
  const [tooLarge, setTooLarge] = useState(false);
  const base = useRef<ItemInputs | null>(options.inputs);
  base.current = options.inputs;

  const queue = useMemo(
    () =>
      new TapQueue({
        write: (rows) => saveAssignments({ groupId, memberId: authorId }, expenseId, rows),
        onError: () => setFailed(true),
        ...(windowMs === undefined ? {} : { windowMs }),
        ...(clock === undefined ? {} : { clock }),
      }),
    [groupId, authorId, expenseId, windowMs, clock],
  );

  const version = useSyncExternalStore(queue.subscribe, queue.getVersion, queue.getVersion);
  // The stored taps are written when the screen goes away or the expense changes.
  useEffect(() => () => void queue.dispose(), [queue]);
  // A tab that goes to the background writes what waits.
  useEffect(() => {
    const onHide = () => void queue.flush();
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

  const inputs = useMemo(
    () => (options.inputs === null ? null : applyRowsToInputs(options.inputs, queue.rows())),
    // `version` changes each time the rows of the queue change.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` is the change signal of the queue rows
    [options.inputs, queue, version],
  );

  /** The lines right now, including taps made in this same moment. */
  const current = useCallback((): ItemInputs | null => {
    const b = base.current;
    return b === null ? null : applyRowsToInputs(b, queue.rows());
  }, [queue]);

  const send = useCallback(
    (rows: readonly ItemAssignmentChange[]) => {
      if (!enabled || rows.length === 0) return;
      const now = current();
      // Every device and the server refuse a receipt over the entry limit: never queue such taps.
      if (now !== null && overReceiptLimit(now, rows)) {
        setTooLarge(true);
        setFailed(true);
        return;
      }
      setTooLarge(false);
      setFailed(false);
      queue.tap(rows);
    },
    [enabled, queue, current],
  );

  const toggle = useCallback(
    (itemId: ItemId, memberId: string) => {
      const now = current();
      if (now === null) return;
      send([toggleItemMember(now, itemId, memberId as MemberId)]);
    },
    [current, send],
  );

  const setWeight = useCallback(
    (itemId: ItemId, memberId: string, weight: number) => {
      const w = Math.max(0, Math.min(WEIGHT_UI_MAX, Math.trunc(weight)));
      send([{ item_id: itemId, member_id: memberId as MemberId, weight: w }]);
    },
    [send],
  );

  const clearMember = useCallback(
    (memberId: string) => {
      const now = current();
      if (now === null) return 0;
      const rows = now.items
        .filter((line) => line.assignees.some((a) => a.member_id === memberId))
        .map((line) => ({ item_id: line.item_id, member_id: memberId as MemberId, weight: 0 }));
      send(rows);
      return rows.length;
    },
    [current, send],
  );

  const splitRest = useCallback(
    (memberIds: readonly string[]) => {
      const now = current();
      if (now === null) return 0;
      const rows = splitUnassignedAmong(now, memberIds as MemberId[]);
      send(rows);
      // Refused over the entry limit: no line was split.
      if (overReceiptLimit(now, rows)) return 0;
      return new Set(rows.map((r) => r.item_id)).size;
    },
    [current, send],
  );

  return { inputs, toggle, setWeight, clearMember, splitRest, failed, tooLarge };
}
