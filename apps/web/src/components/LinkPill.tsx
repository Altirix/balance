import { useId, useRef, useState } from 'react';
import { t } from '../i18n';
import { CopyIcon } from './icons';

interface LinkPillProps {
  /** The link to show and copy. */
  link: string;
  /** Visible label above the pill, such as "Group link". */
  label: string;
  /** Accessible name of the pill button, such as "Copy group link". */
  copyLabel: string;
  /** Status text after a copy, such as "Link copied." */
  copied: string;
  /** Status text when the clipboard refused, such as "Could not copy. ..." */
  copyFailed: string;
  /** Optional hint under the pill before any copy (a warning to keep the link private). */
  hint?: string;
  /** The status line before a copy; "Tap the link to copy it." by default. */
  tapHint?: string;
}

type CopyState = 'idle' | 'copied' | 'failed';

/**
 * A link (or any short text, such as an IBAN) that copies itself: the whole pill is one button with the link text and a copy icon.
 * A status line under it says "Link copied". When the clipboard refuses, the pill turns into a
 * read-only field with the link selected, so the member can copy it by hand.
 */
export function LinkPill(props: LinkPillProps) {
  const { link, label, copyLabel, copied, copyFailed, hint } = props;
  const [copy, setCopy] = useState<CopyState>('idle');
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setCopy('copied');
    } catch {
      setCopy('failed');
      // The field replaces the pill in the next render; select it then.
      requestAnimationFrame(() => inputRef.current?.select());
    }
  }

  return (
    <div className="field">
      {copy === 'failed' ? (
        <>
          <label className="field__label" htmlFor={`${id}-input`}>
            {label}
          </label>
          <input
            id={`${id}-input`}
            ref={inputRef}
            className="input link-box"
            readOnly
            value={link}
            onFocus={(e) => e.currentTarget.select()}
          />
        </>
      ) : (
        <>
          <p className="field__label" id={`${id}-label`}>
            {label}
          </p>
          <button
            type="button"
            className="link-pill"
            aria-label={copyLabel}
            aria-describedby={`${id}-label ${id}-text`}
            onClick={() => void copyLink()}
          >
            <span className="link-pill__text" id={`${id}-text`}>
              {link}
            </span>
            <CopyIcon className="icon link-pill__icon" />
          </button>
        </>
      )}
      {hint === undefined ? null : <p className="field__hint">{hint}</p>}
      <p role="status" className="field__hint">
        {copy === 'copied'
          ? copied
          : copy === 'failed'
            ? copyFailed
            : (props.tapHint ?? t.app.linkTapToCopy)}
      </p>
    </div>
  );
}
