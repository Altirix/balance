import { FormFooter } from '../../components/FormFooter';
import { focusOnMount } from '../../features/layout/focus';
import { t } from '../../i18n';
import { CodeCard } from '../../components/CodeCard';
import { LinkPill } from '../../components/LinkPill';
import { Notice } from '../../components/Notice';
import { PageHeader } from '../../components/PageHeader';

const s = t.screens.createGroup;

/**
 * Step after create (and restore): the group link as a QR code to scan, a pill that copies on tap
 * and, where the browser has it, the share sheet. `notice`: a status line above the link, such as restore photos
 * that still wait.
 */
export function ShareStep(props: {
  groupName: string;
  link: string;
  onContinue: () => void;
  notice?: string | null;
}) {
  const { groupName, link, onContinue, notice = null } = props;
  const shareLink = () => {
    navigator
      .share({ title: t.common.balance, text: s.shareMessage(groupName), url: link })
      // The member closed the share sheet. Nothing to do.
      .catch(() => undefined);
  };

  return (
    <section aria-labelledby="share-title" className="stack">
      <div>
        <PageHeader title={s.shareTitle} titleId="share-title" titleRef={focusOnMount} />
        <p>{s.shareIntro}</p>
      </div>
      <Notice tone="warning" role="status">
        {notice}
      </Notice>
      <CodeCard
        id="share-scan"
        title={t.security.link.scanTitle}
        qr={{ link, label: t.security.link.qrLabel }}
      />
      <LinkPill
        link={link}
        label={t.common.groupLink}
        copyLabel={s.shareCopy}
        copied={t.common.linkCopied}
        copyFailed={s.shareCopyFailed}
        hint={s.shareWarning}
      />
      {typeof navigator.share === 'function' ? (
        <div className="button-row">
          <button type="button" className="button button--secondary" onClick={shareLink}>
            {t.common.shareLink}
          </button>
        </div>
      ) : null}
      <FormFooter>
        <button type="button" className="button button--block" onClick={onContinue}>
          {s.shareContinue}
        </button>
      </FormFooter>
    </section>
  );
}
