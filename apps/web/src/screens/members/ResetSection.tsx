import { useState } from 'react';
import type { MemberLinkInfo, MemberLinksResponse, MemberResetInfo } from '@balance/schema';
import type { MemberAction } from '../../api/accounts';
import { t } from '../../i18n';

interface ResetSectionProps {
  link: MemberLinkInfo;
  /** True when this device's account is the owner of the member. */
  mine: boolean;
  links: MemberLinksResponse;
  busy: boolean;
  act: (action: MemberAction) => Promise<boolean>;
}

/** A due time in the words of this device. */
function dueText(dueAt: string): string {
  return new Date(dueAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * The reset of a linked member (D52): start it, vote, or, for the owner, cancel it. A reset that
 * ends unlinks the member and clears its payment details.
 */
export function ResetSection(props: ResetSectionProps) {
  const reset = props.link.reset ?? null;
  if (reset !== null) return <RunningReset {...props} reset={reset} />;
  return props.mine ? null : <StartReset busy={props.busy} act={props.act} />;
}

function StartReset({ busy, act }: Pick<ResetSectionProps, 'busy' | 'act'>) {
  const r = t.account.reset;
  const [asking, setAsking] = useState(false);
  return (
    <div className="stack">
      <h3>{r.heading}</h3>
      <p className="field__hint">{r.intro}</p>
      {asking ? (
        <div role="alert" className="stack">
          <p>{r.startConfirm}</p>
          <div className="button-row">
            <button
              type="button"
              className="button button--secondary"
              onClick={() => setAsking(false)}
            >
              {t.account.remove.no}
            </button>
            <button
              type="button"
              className="button button--danger"
              disabled={busy}
              onClick={() => void act('reset').then(() => setAsking(false))}
            >
              {r.start}
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="button button--secondary" onClick={() => setAsking(true)}>
          {r.start}
        </button>
      )}
    </div>
  );
}

function RunningReset({
  reset,
  mine,
  links,
  busy,
  act,
}: ResetSectionProps & { reset: MemberResetInfo }) {
  const r = t.account.reset;
  const me = links.acting_member_id;
  const voted = me !== null && reset.voters.includes(me);
  const canVote = !mine && me !== null && reset.kind === 'vote' && !voted;
  const progress =
    reset.kind === 'vote'
      ? `${r.votes(reset.voters.length, reset.needed)} ${reset.due_at === null ? r.voteWait : ''}`
      : r.timed;
  return (
    <div className="stack" role={mine ? 'alert' : undefined}>
      <h3>{r.heading}</h3>
      {mine ? <p className="notice notice--warning">{r.mineWarning}</p> : null}
      <p>{progress.trim()}</p>
      {reset.due_at === null ? null : <p>{r.due(dueText(reset.due_at))}</p>}
      {voted ? <p className="field__hint">{r.voted}</p> : null}
      <div className="button-row">
        {canVote ? (
          <button
            type="button"
            className="button button--secondary"
            disabled={busy}
            onClick={() => void act('reset/vote')}
          >
            {r.vote}
          </button>
        ) : null}
        {mine ? (
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() => void act('reset/cancel')}
          >
            {r.cancel}
          </button>
        ) : null}
      </div>
    </div>
  );
}
