import { useEffect, useRef } from 'react';
import { t } from '../../i18n';
import { LinkPill } from '../../components/LinkPill';
import { Notice } from '../../components/Notice';
import { PageHeader } from '../../components/PageHeader';

interface ShareStepProps {
  groupName: string;
  link: string;
  onContinue: () => void;
  /** A status line above the link, for example photos of a restore that still wait. */
  notice?: string | null;
}

/** Step after create: the group link as a pill that copies on tap and, where the browser has it, the share sheet. */
export function ShareStep({ groupName, link, onContinue, notice = null }: ShareStepProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const canShare = typeof navigator.share === 'function';

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  async function shareLink() {
    try {
      await navigator.share({
        title: t.common.balance,
        text: t.screens.createGroup.shareMessage(groupName),
        url: link,
      });
    } catch {
      // The member closed the share sheet. Nothing to do.
    }
  }

  return (
    <section aria-labelledby="share-title" className="stack">
      <div>
        <PageHeader
          title={t.screens.createGroup.shareTitle}
          titleId="share-title"
          titleRef={headingRef}
        />
        <p>{t.screens.createGroup.shareIntro}</p>
      </div>
      {/* Only the photos of a restored backup that did not all go out. */}
      <Notice tone="warning" role="status">
        {notice}
      </Notice>
      <LinkPill
        link={link}
        label={t.common.groupLink}
        copyLabel={t.screens.createGroup.shareCopy}
        copied={t.common.linkCopied}
        copyFailed={t.screens.createGroup.shareCopyFailed}
        hint={t.screens.createGroup.shareWarning}
      />
      {canShare ? (
        <div className="button-row">
          <button
            type="button"
            className="button button--secondary"
            onClick={() => void shareLink()}
          >
            {t.common.shareLink}
          </button>
        </div>
      ) : null}
      <button type="button" className="button button--block" onClick={onContinue}>
        {t.screens.createGroup.shareContinue}
      </button>
    </section>
  );
}
