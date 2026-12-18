import { useRef } from 'react';
import { useLocation, useNavigate } from '../../app/router';
import { SheetAsPage } from '../../components/SheetAsPage';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { MORE_SHEETS } from './more-sheets';

const MORE_PATH = '/more';

/**
 * Group PIN, Group link, Leave and Delete as pages (`/more/pin` and so on): on a wide window they
 * open beside the More list like More's other pages (features/layout/panels.ts), not as sheets
 * over it. The same sheet, drawn as a page; closing it goes back to More.
 */
export function SheetPage() {
  const ctx = useExpenseScreenContext();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const back = useRef<HTMLElement | null>(null);
  const Open = Object.values(MORE_SHEETS).find((sheet) => sheet.path === pathname)?.Sheet;
  if (ctx === null || Open === undefined) return null;
  return (
    <SheetAsPage.Provider value>
      <Open
        groupId={ctx.groupId}
        returnRef={back}
        onClose={() => {
          navigate(MORE_PATH, { replace: true }).catch(reportError);
        }}
      />
    </SheetAsPage.Provider>
  );
}
