import { useState } from 'react';
import type { CompareSide } from '@balance/receipt-reader';
import { t } from '../../i18n';
import { Panel } from '../../components/Panel';
import { CheckMark } from '../../components/CheckMark';
import type { TotalsDiffer } from '../../features/scan/compare';
import { TotalsTable } from './CompareParts';

interface TotalsMarkProps {
  totals: TotalsDiffer;
  onPick: (side: CompareSide) => void;
  onSettle: () => void;
}

/** Where the readers disagree on the totals: a mark that opens both readings. */
export function TotalsMark({ totals, onPick, onSettle }: TotalsMarkProps) {
  const r = t.scan.compare.review;
  const [open, setOpen] = useState(false);
  const text = totals.resolved ? r.checked : r.totalsMark;
  const panelId = 'scan-mark-totals-panel';
  return (
    <div
      className="compare-mark"
      data-state={totals.resolved ? 'resolved' : 'open'}
      data-kind="totals"
    >
      <button
        id={'scan-mark-totals'}
        type="button"
        className="compare-mark__toggle"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={r.markName(text, t.common.totalsAndTaxTable)}
        onClick={() => setOpen((o) => !o)}
      >
        <CheckMark state={totals.resolved ? 'ok' : 'warn'} />
        <span className="compare-mark__text">{text}</span>
        <span className="compare-mark__caret" aria-hidden="true">
          {open ? '▴' : '▾'}
        </span>
      </button>
      {open ? (
        <Panel
          id={panelId}
          look="tight"
          className="compare-panel"
          role="group"
          aria-label={r.markName(text, t.common.totalsAndTaxTable)}
        >
          <TotalsTable device={totals.device} server={totals.server} fields={totals.fields} />
          <div className="button-row">
            <button type="button" className="button button--secondary" onClick={() => onPick('a')}>
              {r.totalsDevice}
            </button>
            <button type="button" className="button button--secondary" onClick={() => onPick('b')}>
              {r.totalsServer}
            </button>
            <button type="button" className="button button--ghost" onClick={onSettle}>
              {r.looksRight}
            </button>
          </div>
        </Panel>
      ) : null}
    </div>
  );
}
