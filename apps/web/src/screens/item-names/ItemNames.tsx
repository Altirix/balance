import { liveItemNames, unnamedPrints } from '@balance/core';
import { SCAN_MAX_ITEMS } from '@balance/schema';
import { useNavigate } from '../../app/router';
import { AddRow, LinkRow, List, OpenRow, Rows } from '../../components/Card';
import { CheckIcon } from '../../components/icons';
import { notSaved } from '../../components/useSubmit';
import { useTask } from '../../components/useTask';
import { setItemNames } from '../../features/item-names';
import { useNameAnswers } from '../../features/scan/names';
import type { GroupView } from '../../features/settlements/group-view';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';
import { ListPage } from '../presets/Presets';
import { AskNames } from './AskNames';

/** The group's own names for what its receipts print (board ItemNames). A row opens the editor. */
export function ItemNames() {
  const s = t.itemNames;
  return (
    <ListPage
      title={s.title}
      loading={s.loading}
      cardId="item-names-title"
      listLabel={s.listLabel}
      newLabel={s.add}
      newPath="/more/item-names/new"
      hint={s.hint}
      rows={({ state }) =>
        liveItemNames(state).map(({ id, data }) => (
          <LinkRow
            key={id}
            to={`/more/item-names/${id}`}
            name={s.edit(data.name, data.printed_name)}
            label={data.name}
            sub={data.printed_name}
          />
        ))
      }
      more={(ctx) => <Unnamed ctx={ctx} />}
    />
  );
}

/**
 * Shorthand on the group's receipts that has no readable name yet (board ItemNamesSeen). A row
 * opens the editor with it filled in; the LLM can suggest names, which count once saved.
 */
function Unnamed({ ctx }: { ctx: GroupView }) {
  const s = t.itemNames;
  const navigate = useNavigate();
  const answerOf = useNameAnswers(ctx.groupId);
  const saving = useTask(notSaved);
  const seen = unnamedPrints(ctx.state);
  if (seen.length === 0) return null;
  const suggested = seen.flatMap(({ printed }) => {
    const name = answerOf(printed);
    return name == null ? [] : [{ printed_name: printed, name }];
  });
  const toAsk = seen.map((x) => x.printed).filter((printed) => answerOf(printed) == null);
  return (
    <List id="item-names-seen" title={s.unnamed}>
      <Rows label={s.unnamedLabel}>
        {seen.map(({ printed, expense }) => {
          const name = answerOf(printed) ?? '';
          return (
            <OpenRow
              key={printed}
              label={name === '' ? printed : name}
              sub={
                name === ''
                  ? s.seenIn(expense.title, formatShortDate(expense.date, ctx.today))
                  : s.suggested(printed)
              }
              onClick={() => {
                navigate('/more/item-names/new', { state: { printed, name } }).catch(reportError);
              }}
            />
          );
        })}
        {suggested.length === 0 ? null : (
          <li>
            <AddRow
              Icon={CheckIcon}
              label={s.saveSuggested(suggested.length)}
              sub={saving.problem === null ? undefined : t.common.changeNotSaved}
              disabled={saving.busy}
              onClick={() => saving.run(() => setItemNames(ctx.who, suggested))}
            />
          </li>
        )}
        <AskNames groupId={ctx.groupId} names={toAsk.slice(0, SCAN_MAX_ITEMS)} />
      </Rows>
    </List>
  );
}
