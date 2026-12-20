import { Link } from '../app/router';
import { StatusPage } from '../components/StatusPage';
import { t } from '../i18n';

export interface Gone {
  /** The page's heading; "Page not found" when the body says what is gone. */
  title?: string;
  body: string;
  back: { to: string; label: string };
  /** The record went while the screen was open: the line is read out at once. */
  alert?: boolean;
}

/** The 404 page (board NotFound): an unknown path, or a record of the group that is gone. */
export function NotFound({
  title = t.screens.notFound.title,
  body = t.screens.notFound.body,
  back = { to: '/', label: t.common.goToStart },
  alert = false,
}: Partial<Gone>) {
  return (
    <StatusPage
      mark={{ code: '404' }}
      title={title}
      text={<p role={alert ? 'alert' : undefined}>{body}</p>}
      action={
        <Link className="button" to={back.to}>
          {back.label}
        </Link>
      }
    />
  );
}
