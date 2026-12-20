import { useRef, useState, type ChangeEvent } from 'react';
import { t } from '../../i18n';
import { Notice } from '../../components/Notice';

interface CompareEntryProps {
  toward: 'server' | 'device';
  /** After a reload the photos are not in memory. */
  hasPhotos: boolean;
  ready: boolean;
  onStart: () => void;
  onPick: (files: File[]) => void;
}

export function CompareEntry({ toward, hasPhotos, ready, onStart, onPick }: CompareEntryProps) {
  const e = t.scan.compare.entry;
  const [gone, setGone] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const picked = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length > 0) onPick(files);
  };
  return (
    <section className="stack" aria-label={e.toServer} data-testid="compare-entry">
      <button
        type="button"
        className="button button--secondary button--block"
        onClick={() => (hasPhotos || ready ? onStart() : setGone(true))}
      >
        {toward === 'server' ? e.toServer : e.toDevice}
      </button>
      <p className="field__hint">{toward === 'server' ? e.hintServer : e.hintDevice}</p>
      {gone ? (
        <div className="stack" data-testid="compare-gone">
          <Notice role="alert">{e.gone}</Notice>
          <button
            type="button"
            className="button button--secondary button--block"
            onClick={() => input.current?.click()}
          >
            {e.choose}
          </button>
        </div>
      ) : null}
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        aria-label={t.common.photosOfTheReceipt}
        data-testid="compare-photos-input"
        onChange={picked}
      />
    </section>
  );
}
