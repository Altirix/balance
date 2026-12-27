import { printedKey } from '@balance/core';
import { askItemNames } from '../../api/scan';
import { AddRow } from '../../components/Card';
import { SparkleIcon } from '../../components/icons';
import { notSaved } from '../../components/useSubmit';
import { useTask } from '../../components/useTask';
import type { ItemsDraft } from '../../features/expenses/split';
import { namesToAsk, withAskedNames } from '../../features/scan/names';
import { useScanAuth } from '../../features/scan/session';
import { t } from '../../i18n';
import { createStore, useOwned } from '../../state/store';
import { useScanScreen } from './scan-screen';

/**
 * "Name 2 items with the LLM": the last row of the items while some print has no readable name and
 * this server has an LLM. Only a tap sends the names. One the LLM does not know is not asked again.
 */
export function NameItems({ items }: { items: ItemsDraft }) {
  const { ctx, flow } = useScanScreen();
  const auth = useScanAuth();
  const missed = useOwned(() => createStore<ReadonlySet<string>>(new Set()));
  const unknown = missed.use();
  const asking = useTask(notSaved);
  const s = t.scan.scanned.naming;
  const names = namesToAsk(items).filter((name) => !unknown.has(printedKey(name)));
  const said = asking.problem === null ? null : s.failed;
  const left = asking.state.kind === 'done' && names.length === 0 ? unknown.size : 0;
  if (auth === null || flow.reader.limits === null || (names.length === 0 && left === 0))
    return null;
  const ask = () =>
    asking.run(async () => {
      const given = await askItemNames(ctx.groupId, auth, names);
      flow.session.editDraft((draft) => {
        const { split } = draft;
        return { ...draft, split: { ...split, items: withAskedNames(split.items, names, given) } };
      });
      const without = names.filter((_, i) => given[i] == null).map(printedKey);
      missed.set((known) => new Set([...known, ...without]));
    });
  return (
    <li>
      {names.length === 0 ? null : (
        <AddRow
          Icon={SparkleIcon}
          label={asking.busy ? s.busy : s.ask(names.length)}
          sub={s.sends(flow.reader.sentTo)}
          disabled={asking.busy || !flow.online}
          onClick={ask}
        />
      )}
      <p role="status" className={said === null ? 'field__hint' : 'field__error'}>
        {said ?? (left > 0 ? s.unknown(left) : null)}
      </p>
    </li>
  );
}
