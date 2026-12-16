import { useEffect, useRef } from 'react';
import { t } from '../../i18n';
import { LinkPill } from '../../components/LinkPill';
import { PageHeader } from '../../components/PageHeader';

interface ShareStepProps {
  groupName: string;
  link: string;
  onContinue: () => void;
}

/** Step after create: the group link as a pill that copies on tap and, where the browser has it, the share sheet. */
export function ShareStep({ groupName, link, onContinue }: ShareStepProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const canShare = typeof navigator.share === 'function';

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  async function shareLink() {
    try {
      await navigator.share({
        title: t.app.name,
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
      <LinkPill
        link={link}
        label={t.screens.createGroup.shareLinkLabel}
        copyLabel={t.screens.createGroup.shareCopy}
        copied={t.screens.createGroup.shareCopied}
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
            {t.screens.createGroup.shareNative}
          </button>
        </div>
      ) : null}
      <button type="button" className="button button--block" onClick={onContinue}>
        {t.screens.createGroup.shareContinue}
      </button>
    </section>
  );
}
