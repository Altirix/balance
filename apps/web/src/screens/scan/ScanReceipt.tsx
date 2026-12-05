import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { loadLastCurrency } from '../../features/currency/last';
import { selectableMembers } from '../../features/expenses/members';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import { dateInZone } from '../../group/events';
import { useGroupSession } from '../../group/session';
import {
  clearReviewDraft,
  loadReviewDraft,
  saveReviewDraft,
} from '../../features/scan/draft-store';
import type { ScanFailure } from '../../features/scan/failure';
import { runScan, type ScanStage } from '../../features/scan/run';
import {
  emptyReview,
  reviewFromScan,
  type ReviewDefaults,
  type ReviewState,
} from '../../features/scan/review';
import { useScanLimits } from '../../features/scan/status';
import { syncInputs } from '../../state/sync-status';
import { CaptureView } from './CaptureView';
import { FailureView } from './FailureView';
import { ProgressView } from './ProgressView';
import { ReviewView } from './ReviewView';

type Phase =
  | { kind: 'capture' }
  | { kind: 'working'; stage: ScanStage }
  | { kind: 'failed'; failure: ScanFailure }
  | { kind: 'review' };

/** Route "/group/scan": capture, progress, a refusal message, and the review of the receipt. */
export function ScanReceipt() {
  const ctx = useExpenseScreenContext();
  const session = useGroupSession();
  if (ctx === null || session.status !== 'ready') return null;
  const auth = { token: session.group.token, grant: session.group.grant ?? null };
  return <ScanFlow ctx={ctx} auth={auth} />;
}

interface FlowProps {
  ctx: ExpenseScreenContext;
  auth: { token: string; grant: string | null };
}

function defaultsFor(ctx: ExpenseScreenContext, byHand: boolean): ReviewDefaults {
  const selectable = selectableMembers(ctx.state);
  const payerId = selectable.some((m) => m.id === ctx.memberId)
    ? ctx.memberId
    : (selectable[0]?.id ?? '');
  return {
    date: dateInZone(ctx.timeZone),
    payerId,
    currency: byHand ? (loadLastCurrency(ctx.groupId) ?? ctx.currency) : ctx.currency,
  };
}

function ScanFlow({ ctx, auth }: FlowProps) {
  const navigate = useNavigate();
  const limits = useScanLimits();
  const online = syncInputs.use().online;
  const [restored] = useState(() => loadReviewDraft(ctx.groupId));
  const [review, setReview] = useState<ReviewState | null>(restored);
  const [phase, setPhase] = useState<Phase>(() =>
    restored === null ? { kind: 'capture' } : { kind: 'review' },
  );
  // The picked photo stays in memory for "Keep the photo". It is never written to storage here.
  const [photo, setPhoto] = useState<File | null>(null);
  const abort = useRef<AbortController | null>(null);
  const { groupId } = ctx;

  // A draft that waits in the tab session is kept up to date while the member edits it.
  useEffect(() => {
    if (phase.kind === 'review' && review !== null) saveReviewDraft(groupId, review);
  }, [phase.kind, review, groupId]);

  // Leaving the screen stops the poll. The job is not cancelled on the server (it has no route).
  useEffect(() => () => abort.current?.abort(), []);

  // The heading takes focus when the view changes, so a screen reader hears the new view.
  useEffect(() => {
    document.getElementById('scan-title')?.focus();
  }, [phase.kind]);

  const startReview = useCallback((state: ReviewState, file: File | null) => {
    setPhoto(file);
    setReview(state);
    setPhase({ kind: 'review' });
  }, []);

  const onPick = (file: File) => {
    if (limits === null) {
      setPhase({ kind: 'failed', failure: { kind: online ? 'unavailable' : 'offline' } });
      return;
    }
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setPhase({ kind: 'working', stage: 'preparing' });
    void runScan({
      groupId,
      auth,
      file,
      limits,
      signal: controller.signal,
      onStage: (stage) => {
        if (!controller.signal.aborted) setPhase({ kind: 'working', stage });
      },
    }).then((outcome) => {
      if (abort.current !== controller) return;
      abort.current = null;
      if (outcome.kind === 'cancelled') return;
      if (outcome.kind === 'failed') {
        setPhase({ kind: 'failed', failure: outcome.failure });
        return;
      }
      startReview(reviewFromScan(outcome.draft, outcome.warnings, defaultsFor(ctx, false)), file);
    });
  };

  const onCancel = () => {
    abort.current?.abort();
    abort.current = null;
    setPhase({ kind: 'capture' });
  };

  const byHand = () => startReview(emptyReview(defaultsFor(ctx, true)), null);

  const startOver = () => {
    clearReviewDraft(groupId);
    setReview(null);
    setPhoto(null);
    setPhase({ kind: 'capture' });
  };

  const back = () => void navigate('/group/add');

  if (phase.kind === 'working') return <ProgressView stage={phase.stage} onCancel={onCancel} />;
  if (phase.kind === 'failed') {
    return (
      <FailureView
        failure={phase.failure}
        onTryAgain={() => setPhase({ kind: 'capture' })}
        onByHand={byHand}
        onBack={back}
      />
    );
  }
  if (phase.kind === 'review' && review !== null) {
    return (
      <ReviewView
        ctx={ctx}
        state={review}
        onChange={(update) => setReview((s) => (s === null ? s : update(s)))}
        photo={photo}
        restored={restored !== null && photo === null && review.scanned}
        onStartOver={startOver}
        onBack={back}
      />
    );
  }
  return <CaptureView canScan={limits !== null} onPick={onPick} onByHand={byHand} onBack={back} />;
}
