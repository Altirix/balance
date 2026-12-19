import { useLayoutEffect, useRef } from 'react';
import { crumbOf, type SummaryView } from '../../features/summary';
import { t } from '../../i18n';
import { ChevronRightIcon, CloseIcon } from '../../components/icons';

interface SummaryCrumbsProps {
  trail: readonly SummaryView[];
  today: string;
  /** Goes back to the step at `index` of the trail. */
  onStep: (index: number) => void;
  /** Closes the opened views: back to the period control. */
  onClose: () => void;
}

/**
 * The breadcrumb that replaces the period control on an opened month, week or day (gap 98, C2;
 * boards SummaryMonthOpened, SummaryWeekOpened, SummaryDayOpened): × closes, earlier steps are
 * chips that go back to them, and the current step is dark. The path is how you got there.
 */
export function SummaryCrumbs({ trail, today, onStep, onClose }: SummaryCrumbsProps) {
  const s = t.summary;
  const last = trail.length - 1;
  const list = useRef<HTMLOListElement>(null);
  // A path wider than the screen scrolls so the current step shows.
  useLayoutEffect(() => {
    const el = list.current;
    if (el !== null) el.scrollLeft = el.scrollWidth;
  }, [trail]);
  return (
    <nav className="crumbs" aria-label={s.crumbs}>
      <button type="button" className="crumbs__close" aria-label={s.crumbsClose} onClick={onClose}>
        <CloseIcon className="icon" />
      </button>
      <ol ref={list} className="crumbs__list">
        {trail.map((view, index) => {
          const label = crumbOf(view, today);
          return (
            // A step opens inside the one before: each view is in the trail once.
            <li key={JSON.stringify(view)} className="crumbs__item">
              {index > 0 ? <ChevronRightIcon className="icon crumbs__sep" /> : null}
              {index === last ? (
                <span className="crumbs__step crumbs__step--current" aria-current="page">
                  {label}
                </span>
              ) : (
                <button
                  type="button"
                  className="crumbs__step"
                  aria-label={s.backTo(label)}
                  onClick={() => onStep(index)}
                >
                  {label}
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
