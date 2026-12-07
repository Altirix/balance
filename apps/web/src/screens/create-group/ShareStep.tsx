import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';
import { PageHeader } from '../../components/PageHeader';

interface ShareStepProps {
  groupName: string;
  link: string;
  onContinue: () => void;
}

type CopyState = 'idle' | 'copied' | 'failed';

/** Step after create: the group link with Copy and, where the browser has it, the share sheet. */
export function ShareStep({ groupName, link, onContinue }: ShareStepProps) {
  const [copy, setCopy] = useState<CopyState>('idle');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const canShare = typeof navigator.share === 'function';

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setCopy('copied');
    } catch {
      inputRef.current?.select();
      setCopy('failed');
    }
  }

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
      <div className="field">
        <label className="field__label" htmlFor="group-link">
          {t.screens.createGroup.shareLinkLabel}
        </label>
        <input
          id="group-link"
          ref={inputRef}
          className="input link-box"
          readOnly
          value={link}
          onFocus={(e) => e.currentTarget.select()}
        />
        <p className="field__hint">{t.screens.createGroup.shareWarning}</p>
      </div>
      <div className="button-row">
        <button type="button" className="button" onClick={() => void copyLink()}>
          {t.screens.createGroup.shareCopy}
        </button>
        {canShare ? (
          <button
            type="button"
            className="button button--secondary"
            onClick={() => void shareLink()}
          >
            {t.screens.createGroup.shareNative}
          </button>
        ) : null}
      </div>
      <p role="status" className="field__hint">
        {copy === 'copied' ? t.screens.createGroup.shareCopied : null}
        {copy === 'failed' ? t.screens.createGroup.shareCopyFailed : null}
      </p>
      <button type="button" className="button button--block" onClick={onContinue}>
        {t.screens.createGroup.shareContinue}
      </button>
    </section>
  );
}
