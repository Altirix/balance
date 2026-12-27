import { liveItemNames } from '@balance/core';
import { LinkRow } from '../../components/Card';
import { t } from '../../i18n';
import { ListPage } from '../presets/Presets';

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
    />
  );
}
