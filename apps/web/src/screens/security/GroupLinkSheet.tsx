import { useId, useRef, type RefObject } from 'react';
import { Notice } from '../../components/Notice';
import { BottomSheet } from '../../components/BottomSheet';
import { CodeCard } from '../../components/CodeCard';
import { useModal } from '../../components/useModal';
import { LinkIcon, RepeatIcon } from '../../components/icons';
import { LinkPill } from '../../components/LinkPill';
import { useTask } from '../../components/useTask';
import { createStore, useOwned } from '../../state/store';
import { groupLink, rotateLink, useGroupAccess } from '../../features/security';
import { t } from '../../i18n';
import { outcomeMessage } from './PinEntry';

const s = t.security.link;
const share = t.screens.createGroup;

/**
 * The group link as a QR code to scan and a pill to copy (board SettingsLink, More's Group link
 * row), and "Get a new link?" one step further (board SettingsLinkNew). The new token is made on
 * this device; the old link stops working at once for every device.
 */
export function GroupLinkSheet(props: {
  groupId: string;
  returnRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const { groupId } = props;
  const uid = useId();
  const row = useGroupAccess(groupId);
  const asking = useOwned(() => createStore(false));
  const rotation = useTask<string>(() => t.security.pin.errorFailed);
  // The token that the rotation replaced. The new link shows only once the stored row has moved on.
  const replaced = useRef<string | null>(null);
  const working = rotation.busy;
  const done = rotation.state.kind === 'done';
  const error = rotation.problem;
  // Focus starts on the ×, so Escape and Tab work at once (nothing here is typed).
  const { rootRef, keepRef, onKeyDown } = useModal(props.onClose, working, props.returnRef);

  function rotate() {
    replaced.current = row?.token ?? null;
    rotation.run(async () => {
      const result = await rotateLink(groupId);
      if (result.kind === 'done') return;
      return result.kind === 'unreachable' ? s.errorUnreachable : outcomeMessage(result);
    });
  }

  // The link is built from IndexedDB at render time and never kept in component state.
  const link =
    row === undefined || row.token === replaced.current ? null : groupLink(groupId, row.token);
  const confirming = asking.use() && !done;

  return (
    <BottomSheet
      modal={{ rootRef, onKeyDown }}
      titleId={`${uid}-title`}
      title={confirming ? s.confirmTitle : s.title}
      closeLabel={t.common.close}
      closeRef={keepRef}
      className="stack"
      busy={working}
      onClose={props.onClose}
    >
      {confirming ? (
        <>
          <p className="field__hint">{s.rotateAbout}</p>
          {row?.pinSet === true ? <p className="field__hint">{s.rotateWithPin}</p> : null}
          {error === null ? null : (
            <p role="alert" className="field__error">
              {error}
            </p>
          )}
          <button
            type="button"
            className="button button--block"
            disabled={working}
            onClick={rotate}
          >
            <LinkIcon className="icon" />
            {working ? s.working : s.confirm}
          </button>
        </>
      ) : (
        <>
          <LinkShare link={link} fresh={done} />
          {done ? null : (
            <button
              type="button"
              className="button button--block button--secondary"
              onClick={() => asking.set(true)}
            >
              <RepeatIcon className="icon" />
              {s.getNew}
            </button>
          )}
        </>
      )}
    </BottomSheet>
  );
}

/** The link to join as a QR code and a pill that copies it; `fresh` once it was just made. */
function LinkShare({ link, fresh }: { link: string | null; fresh: boolean }) {
  return (
    <div className="stack">
      {fresh ? (
        <Notice tone="success" role="status">
          {s.done}
        </Notice>
      ) : (
        <p className="field__hint">{share.shareIntro}</p>
      )}
      {link === null ? null : (
        <>
          <CodeCard id="link-scan" title={s.scanTitle} qr={{ link, label: s.qrLabel }} />
          <LinkPill
            link={link}
            label={fresh ? s.newLinkLabel : t.common.groupLink}
            copyLabel={fresh ? s.copy : share.shareCopy}
            copied={t.common.linkCopied}
            copyFailed={s.copyFailed}
            hint={share.shareWarning}
          />
          {typeof navigator.share === 'function' ? (
            <button
              type="button"
              className="button button--secondary"
              onClick={() => shareLink(link)}
            >
              {t.common.shareLink}
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}

/** The browser's share sheet with the link; closing it does nothing. */
function shareLink(url: string) {
  navigator.share({ title: t.common.balance, url }).catch(() => undefined);
}
