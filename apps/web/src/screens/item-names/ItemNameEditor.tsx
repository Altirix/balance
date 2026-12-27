import {
  isRecord,
  type ItemNameRecord,
  liveItemNames,
  nameProblem,
  printedKey,
} from '@balance/core';
import { MAX_ITEM_LABEL_LENGTH, normalizeLabel } from '@balance/schema';
import { useLocation, useNavigate, useParams } from '../../app/router';
import { Card, Rows } from '../../components/Card';
import { FieldProblems, problemsOf } from '../../components/FieldRow';
import { TextRow } from '../../components/form/DetailsCard';
import { PageHeader } from '../../components/PageHeader';
import { SaveRow } from '../../components/SaveRow';
import { useSubmit } from '../../components/useSubmit';
import { clearItemName, saveItemName } from '../../features/item-names';
import type { GroupView } from '../../features/settlements/group-view';
import { t } from '../../i18n';
import { ManageCard } from '../presets/PresetActions';
import { createStore, useOwned } from '../../state/store';
import { AskNames } from './AskNames';
import { useRecord } from '../RecordPage';
import '../../styles/details-card.css';

const PRINTED_ID = 'item-name-printed';
const NAME_ID = 'item-name-readable';
const LIST = '/more/item-names';

/** Routes "/more/item-names/new" and "/more/item-names/:nameId". */
export function ItemNameEditor() {
  const { nameId = 'new' } = useParams();
  const s = t.itemNames;
  const found = useRecord(
    (g) => (nameId === 'new' ? 'new' : liveItemNames(g.state).find((r) => r.id === nameId)),
    { body: s.notFound, back: { to: LIST, label: s.back } },
  );
  if (found.page !== undefined) return found.page;
  const { g, record } = found;
  return record === 'new' ? <Editor ctx={g} /> : <Editor key={record.id} ctx={g} saved={record} />;
}

/** The names that a row of "Not named yet" opens the editor with. */
function filledIn(state: unknown): { printed: string; name: string } {
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  return isRecord(state)
    ? { printed: text(state.printed), name: text(state.name) }
    : { printed: '', name: '' };
}

/** One receipt name and the readable name for it (board ItemNameEditor). */
function Editor({ ctx, saved }: { ctx: GroupView; saved?: ItemNameRecord }) {
  const s = t.itemNames;
  const navigate = useNavigate();
  // An edit saves against the version the editor opened with, so a change from elsewhere conflicts.
  const from = filledIn(useLocation().state);
  const draft = useOwned(() =>
    createStore({
      opened: saved,
      printed: saved?.data.printed_name ?? from.printed,
      name: saved?.data.name ?? from.name,
    }),
  );
  const { opened, printed, name } = draft.use();
  const toList = (notice: string) => navigate(LIST, { replace: true, state: { notice } });

  const taken = liveItemNames(ctx.state).some(
    (r) => r.id !== saved?.id && printedKey(r.data.printed_name) === printedKey(printed),
  );
  const noPrinted = nameProblem(printed, MAX_ITEM_LABEL_LENGTH) !== null;
  const noName = nameProblem(name, MAX_ITEM_LABEL_LENGTH) !== null;

  const saving = useSubmit(
    () => t.common.changeNotSaved,
    () => {
      if (noPrinted || taken) return PRINTED_ID;
      if (noName) return NAME_ID;
      const names = { printed_name: normalizeLabel(printed), name: normalizeLabel(name) };
      return async () => {
        await saveItemName(ctx.who, opened, names);
        await toList(s.saved(names.name));
        return undefined;
      };
    },
  );
  const { attempted } = saving;
  const printedError = taken ? s.duplicate : attempted && noPrinted ? t.common.ask.name : null;
  const nameError = attempted && noName ? t.common.ask.name : null;

  return (
    <section aria-labelledby="screen-title" className="stack">
      <PageHeader title={saved ? s.editTitle : s.add} backTo={LIST} backLabel={s.back} />
      <form className="stack" onSubmit={saving.onSubmit} noValidate>
        <Card id="item-name-details" title={t.expenses.form.details}>
          <Rows>
            <TextRow
              id={PRINTED_ID}
              label={s.receiptName}
              value={printed}
              maxLength={MAX_ITEM_LABEL_LENGTH}
              placeholder={s.receiptNameHint}
              ask={t.common.ask.name}
              error={printedError}
              onChange={(text) => draft.set((d) => ({ ...d, printed: text }))}
            />
            <TextRow
              id={NAME_ID}
              label={s.readableName}
              value={name}
              maxLength={MAX_ITEM_LABEL_LENGTH}
              placeholder={t.common.ask.name}
              ask={t.common.ask.name}
              error={nameError}
              onChange={(text) => draft.set((d) => ({ ...d, name: text }))}
            />
            {noName && !noPrinted && !taken ? (
              <AskNames
                groupId={ctx.groupId}
                names={[normalizeLabel(printed)]}
                onNamed={(_, [given]) => {
                  // A name typed while the LLM was asked stays.
                  draft.set((d) => (d.name.trim() === '' ? { ...d, name: given ?? '' } : d));
                }}
              />
            ) : null}
          </Rows>
        </Card>
        <FieldProblems
          problems={problemsOf([
            { id: PRINTED_ID, value: printed, error: printedError },
            { id: NAME_ID, value: name, error: nameError },
          ])}
        />
        {saved === undefined ? null : (
          <ManageCard
            id="item-name-actions"
            title={s.manage}
            name={saved.data.name}
            removeName={s.remove(saved.data.name)}
            confirm={{ title: s.confirmTitle, yes: s.confirmYes, body: s.confirmBody }}
            onDelete={async () => {
              await clearItemName(ctx.who, saved);
              await toList(s.deleted(saved.data.name));
            }}
          />
        )}
        <SaveRow
          problem={
            saving.problem ?? (attempted && (printedError ?? nameError) ? s.fixErrors : null)
          }
          busy={saving.busy}
          label={s.save}
        />
      </form>
    </section>
  );
}
