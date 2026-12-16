import { useGroupState } from '../../features/expenses/state';
import { currencyName } from '../../features/currency/format';
import { t } from '../../i18n';

/**
 * The group currency, read only. Out of scope for v1 (F04): the base currency cannot change
 * after the group is created, because every stored base amount depends on it.
 */
export function GroupCurrency({ groupId }: { groupId: string }) {
  const state = useGroupState(groupId);
  const code = state?.group?.data.base_currency;
  if (code === undefined) return null;
  const s = t.currency.group;
  return (
    <section aria-labelledby="group-currency-title" className="stack">
      <h2 id="group-currency-title">{t.common.groupCurrency}</h2>
      <p>{s.body(currencyName(code), code)}</p>
    </section>
  );
}
