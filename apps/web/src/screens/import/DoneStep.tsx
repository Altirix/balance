import { Link } from '../../app/router';
import { t } from '../../i18n';
import { StepHeading } from './StepHeading';

/** Route of the activity log, where a batch is undone. */
const ACTIVITY_PATH = '/activity';

/** Route of the group balances. */
const BALANCES_PATH = '/group';

const s = t.splitwise.done;

interface Props {
  expenses: number;
  settlements: number;
  members: number;
}

/** Step 6: shown only after the server accepted the commit event. Points to the undo. */
export function DoneStep({ expenses, settlements, members }: Props) {
  return (
    <section aria-labelledby="import-step-title" className="stack">
      <StepHeading id="import-step-title">{s.title}</StepHeading>
      <p role="status">{s.body(expenses, settlements, members)}</p>
      <p>{s.undoHint}</p>
      <div className="button-row">
        <Link className="button" to={ACTIVITY_PATH}>
          {t.common.openTheActivityLog}
        </Link>
        <Link className="button button--secondary" to={BALANCES_PATH}>
          {s.openBalances}
        </Link>
      </div>
    </section>
  );
}
