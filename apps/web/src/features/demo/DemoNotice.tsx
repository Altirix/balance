import { t } from '../../i18n';
import { InfoIcon } from '../../components/icons';
import { formatDateTime } from '../../group/format';
import { useDemoInfo } from './state';

/** On every group screen: anyone can see and change the group, and when it resets next. */
export function DemoNotice() {
  const demo = useDemoInfo();
  if (demo === null) return null;
  const s = t.demo.notice;
  const resetsAt = formatDateTime(demo.resets_at) || demo.resets_at;
  return (
    <div
      className="notice notice--info notice--icon"
      role="note"
      aria-label={s.label}
      data-testid="demo-notice"
    >
      <InfoIcon className="notice__icon" />
      <p className="notice__body">{s.body(demo.reset_hours, resetsAt)}</p>
    </div>
  );
}

/** Why the demo group does not offer an action. */
export function DemoRefusal({ reason }: { reason: string }) {
  return (
    <p className="notice notice--info" data-testid="demo-refusal">
      {reason}
    </p>
  );
}
