import { t } from '../../i18n';
import { InfoIcon } from '../../components/icons';
import { formatDemoReset, useDemoInfo } from './state';

const s = t.demo.notice;

/**
 * Permanent notice of the public demo group (D36): anyone can see and change it, and it resets
 * every N hours, with the time of the next reset. It sits in the page flow above the content,
 * like the other banners, on every group screen.
 */
export function DemoNotice() {
  const demo = useDemoInfo();
  if (demo === null) return null;
  return (
    <div
      className="notice notice--info notice--icon"
      role="note"
      aria-label={s.label}
      data-testid="demo-notice"
    >
      <InfoIcon className="notice__icon" />
      <p className="notice__body">{s.body(demo.reset_hours, formatDemoReset(demo.resets_at))}</p>
    </div>
  );
}

/** One short line that says why the demo group does not offer an action. */
export function DemoRefusal({ reason }: { reason: string }) {
  return (
    <p className="notice notice--info" data-testid="demo-refusal">
      {reason}
    </p>
  );
}
