import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { splitUnassignedAmong, toggleItemMember } from '@balance/core';
import { type ItemAssignmentChange, type ItemId, MemberId } from '@balance/schema';
import { saveAssignments } from './actions';
import { WEIGHT_UI_MAX } from './constants';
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
  toggle: (itemId: ItemId, memberId: string) => void;
  /** 0 removes the member. */
  setWeight: (itemId: ItemId, memberId: string, weight: number) => void;
  /** Returns how many lines. */
  clearMember: (memberId: string) => number;
  /** Returns how many lines. */
  splitRest: (memberIds: readonly string[]) => number;
  /** `failed`: the database refused it; `too_large`: not sent (M5 review, U1). */
  problem: TapProblem;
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
    toggle: (itemId, memberId) => {
      const now = current();
      if (now === null) return;
      send([toggleItemMember(now, itemId, MemberId.parse(memberId))]);
    },
    setWeight: (itemId, memberId, weight) => {
      const w = Math.max(0, Math.min(WEIGHT_UI_MAX, Math.trunc(weight)));
      send([{ item_id: itemId, member_id: MemberId.parse(memberId), weight: w }]);
    },
    clearMember: (memberId) => {
      const now = current();
      if (now === null) return 0;
      const member = MemberId.parse(memberId);
      const rows = now.items
        .filter((line) => line.assignees.some((a) => a.member_id === member))
        .map((line) => ({ item_id: line.item_id, member_id: member, weight: 0 }));
      send(rows);
      return rows.length;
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
  };
}
