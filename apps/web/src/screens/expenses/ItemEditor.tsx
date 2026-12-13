import { useState } from 'react';
import { MAX_RECEIPT_ITEMS } from '@balance/schema';
import { t } from '../../i18n';
import { formatAmount } from '../../features/expenses/format';
import { initialOf, type MemberOption } from '../../features/expenses/members';
import {
  newItemLine,
  type ItemLineDraft,
  type ItemsDraft,
  type SplitEvaluation,
} from '../../features/expenses/split-draft';
import { Avatar, Notice } from './fields';
import { MemberTools, filterMembers, needsMemberTools } from './MemberTools';
import { ItemExtras, ItemLineRow, OwesSection } from './ItemEditorParts';
import '../../styles/split.css';

interface ItemEditorProps {
  items: ItemsDraft;
  onChange: (items: ItemsDraft) => void;
  members: MemberOption[];
  evaluation: SplitEvaluation;
  currency: string;
  refund: boolean;
  /** Signed total of the expense, or null while the amount is not valid. */
  expenseTotal?: number | null;
}

/**
 * Item method: type receipt lines, pick a member, tap lines to assign (D21).
 * A line can have several members. Money in the breakdown comes from core `itemSplitPreview`.
 */
export function ItemEditor(props: ItemEditorProps) {
  const { items, onChange, members, evaluation, currency } = props;
  const s = t.expenses.items;
  const [selected, setSelected] = useState<string | undefined>(members[0]?.id);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<ReadonlySet<string>>(new Set());
  const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? '?';

  const setLines = (lines: ItemLineDraft[]) => onChange({ ...items, lines });
  const patchLine = (id: string, patch: Partial<ItemLineDraft>) =>
    setLines(items.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  const setEditingFor = (id: string, on: boolean) =>
    setEditing((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const toggleAssign = (line: ItemLineDraft) => {
    if (selected === undefined) return;
    const has = line.assignees.includes(selected);
    // Weights of a saved receipt stay with their members. A member who leaves the line loses theirs.
    const weights = { ...line.weights };
    if (has) delete weights[selected];
    patchLine(line.id, {
      assignees: has
        ? line.assignees.filter((a) => a !== selected)
        : members.map((m) => m.id).filter((id) => id === selected || line.assignees.includes(id)),
      weights,
    });
  };

  const atLineLimit = items.lines.length >= MAX_RECEIPT_ITEMS;
  const addLine = () => {
    if (atLineLimit) return;
    const line = newItemLine();
    setLines([...items.lines, line]);
    setEditingFor(line.id, true);
  };

  const tools = needsMemberTools(members.length);
  const shownMembers = tools ? filterMembers(members, query) : members;
  const expenseTotal = props.expenseTotal ?? null;

  const preview = evaluation.preview;
  const lineError = (id: string) => evaluation.itemErrors.lines[id];

  return (
    <div className="item-editor">
      <p className="field__hint">{s.hint}</p>

      {tools ? <MemberTools query={query} onQuery={setQuery} total={members.length} /> : null}
      <div role="group" aria-label={s.memberPicker} className="chip-strip">
        {shownMembers.map((m) => (
          <button
            key={m.id}
            type="button"
            className="chip"
            aria-pressed={selected === m.id}
            title={m.name}
            onClick={() => setSelected(m.id)}
          >
            <Avatar letter={initialOf(m.name)} />
            <span className="chip__name">{m.name}</span>
          </button>
        ))}
      </div>
      {shownMembers.length === 0 ? (
        <p className="member-empty field__hint">{t.expenses.split.noMatch}</p>
      ) : null}

      {items.lines.length === 0 ? (
        <p className="field__hint">
          {s.emptyLines}
          {expenseTotal !== null && expenseTotal !== 0
            ? ` ${s.amountNote(formatAmount(Math.abs(expenseTotal), currency))}`
            : ''}
        </p>
      ) : null}
      <ul className="item-lines" aria-label={s.lines}>
        {items.lines.map((line, index) => (
          <ItemLineRow
            key={line.id}
            line={line}
            index={index}
            open={editing.has(line.id)}
            errors={lineError(line.id)}
            currency={currency}
            selected={selected}
            nameOf={nameOf}
            onAssign={() => toggleAssign(line)}
            onOpen={(open) => setEditingFor(line.id, open)}
            onPatch={(patch) => patchLine(line.id, patch)}
            onRemove={() => setLines(items.lines.filter((l) => l.id !== line.id))}
          />
        ))}
      </ul>
      <button
        type="button"
        className="button button--secondary button--block"
        onClick={addLine}
        disabled={atLineLimit}
        aria-describedby={atLineLimit ? 'item-limit' : undefined}
      >
        {s.add}
      </button>
      {atLineLimit ? (
        <p id="item-limit" className="field__hint" role="status">
          {s.limitReached(MAX_RECEIPT_ITEMS)}
        </p>
      ) : null}

      <ItemExtras
        items={items}
        onChange={onChange}
        members={members}
        currency={currency}
        fallbackMemberId={selected ?? members[0]?.id ?? ''}
      />

      {props.refund ? <Notice tone="error">{s.refundNotice}</Notice> : null}

      {items.lines.length > 0 ? (
        <OwesSection preview={preview} currency={currency} nameOf={nameOf} />
      ) : null}
    </div>
  );
}
