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
import { deviceEngine } from '../../features/scan/ocr/engine';
import { useReaderState } from '../../features/scan/ocr/reader-state';
import { runOnDevice, type DeviceStage } from '../../features/scan/ocr/run';
import { runScan, type ScanStage } from '../../features/scan/run';
import {
  emptyReview,
  reviewFromScan,
  type ReviewDefaults,
  type ReviewState,
} from '../../features/scan/review';
import { useScanLimits } from '../../features/scan/status';
import { syncInputs } from '../../state/sync-status';
import { CaptureView, type ScanMode } from './CaptureView';
import { FailureView } from './FailureView';
import { ProgressView } from './ProgressView';
import { ReviewView } from './ReviewView';

type Phase =
  | { kind: 'capture' }
  | { kind: 'working'; path: ScanMode; stage: ScanStage | DeviceStage; share: number | null }
  | { kind: 'failed'; failure: ScanFailure; path: ScanMode }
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
  const reader = useReaderState();
  const serverAvailable = limits !== null;
  const [mode, setMode] = useState<ScanMode>('device');
  // The last picked photo stays in memory, so "Try the server instead" needs no new pick.
  const [lastFile, setLastFile] = useState<File | null>(null);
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
  useEffect(
    () => () => {
      abort.current?.abort();
      void deviceEngine.terminate();
    },
    [],
  );

  // The heading takes focus when the view changes, so a screen reader hears the new view.
  useEffect(() => {
    document.getElementById('scan-title')?.focus();
  }, [phase.kind]);

  const startReview = useCallback((state: ReviewState, file: File | null) => {
    setPhoto(file);
    setReview(state);
    setPhase({ kind: 'review' });
  }, []);

  const finish = (controller: AbortController, file: File, path: ScanMode) => {
    return (
      outcome: Awaited<ReturnType<typeof runScan>> | Awaited<ReturnType<typeof runOnDevice>>,
    ) => {
      if (abort.current !== controller) return;
      abort.current = null;
      if (outcome.kind === 'cancelled') return;
      if (outcome.kind === 'failed') {
        setPhase({ kind: 'failed', failure: outcome.failure, path });
        return;
      }
      const defaults = defaultsFor(ctx, false);
      if ('info' in outcome) {
        startReview(reviewFromScan(outcome.draft, outcome.warnings, defaults, outcome.info), file);
      } else {
        startReview(reviewFromScan(outcome.draft, outcome.warnings, defaults), file);
      }
    };
  };

  const scanFile = (file: File, path: ScanMode) => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setLastFile(file);
    setPhase({ kind: 'working', path, stage: 'preparing', share: null });
    if (path === 'server') {
      if (limits === null) {
        abort.current = null;
        setPhase({ kind: 'failed', failure: { kind: online ? 'unavailable' : 'offline' }, path });
        return;
      }
      void runScan({
        groupId,
        auth,
        file,
        limits,
        signal: controller.signal,
        onStage: (stage) => {
          if (!controller.signal.aborted) setPhase({ kind: 'working', path, stage, share: null });
        },
      }).then(finish(controller, file, path));
      return;
    }
    void runOnDevice({
      file,
      currency: ctx.currency,
      signal: controller.signal,
      onStage: (stage, share) => {
        if (!controller.signal.aborted) setPhase({ kind: 'working', path, stage, share });
      },
    }).then(finish(controller, file, path));
  };

  const onPick = (file: File) => scanFile(file, serverAvailable ? mode : 'device');

  const onCancel = () => {
    abort.current?.abort();
    abort.current = null;
    // The reader worker stops with the cancel. Its memory goes back at once.
    void deviceEngine.terminate();
    setPhase({ kind: 'capture' });
  };

  const tryServer =
    serverAvailable && lastFile !== null ? () => scanFile(lastFile, 'server') : undefined;

  const byHand = () => startReview(emptyReview(defaultsFor(ctx, true)), null);

  const startOver = () => {
    clearReviewDraft(groupId);
    setReview(null);
    setPhoto(null);
    setPhase({ kind: 'capture' });
  };

  const back = () => void navigate('/group/add');

  if (phase.kind === 'working') {
    return (
      <ProgressView stage={phase.stage} path={phase.path} share={phase.share} onCancel={onCancel} />
    );
  }
  if (phase.kind === 'failed') {
    return (
      <FailureView
        failure={phase.failure}
        onTryAgain={() => setPhase({ kind: 'capture' })}
        onByHand={byHand}
        onBack={back}
        onServer={phase.path === 'device' ? tryServer : undefined}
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
        onTryServer={tryServer}
      />
    );
  }
  return (
    <CaptureView
      serverAvailable={serverAvailable}
      mode={mode}
      onModeChange={setMode}
      reader={reader}
      online={online}
      onPick={onPick}
      onByHand={byHand}
      onBack={back}
    />
  );
}
