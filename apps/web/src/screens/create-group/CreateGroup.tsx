import { FieldProblems, problemsOf } from '../../components/FieldRow';
import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { AddRow, Card, Rows, SelectRow } from '../../components/Card';
import { CloseIcon } from '../../components/icons';
import { Link, useNavigate } from '../../app/router';
import {
  MAX_GROUP_NAME_LENGTH,
  MAX_MEMBER_NAME_LENGTH,
  stripForbiddenChars,
} from '@balance/schema';
import {
  isGroupCreationClosed,
  markGroupCreationClosed,
  useKnownGroupCreationClosed,
} from '../../features/instance';
import {
  checkNewGroup,
  newGroupDraft,
  sendNewGroup,
  type NewGroupDraft,
  type NewGroupErrors,
} from '../../features/instance/new-group';
import { useTask } from '../../features/layout/task';
import { deviceTimeZone } from '../../group/events';
import { t } from '../../i18n';
import { PageHeader } from '../../components/PageHeader';
import { TextRow } from '../../components/form/DetailsCard';
import { Notice } from '../../components/Notice';
import '../../styles/details-card.css';
import '../../styles/create-group.css';
import { currencyOptions, defaultCurrency, timeZoneOptions } from './currencies';
import { ShareStep } from './ShareStep';

/** Most extra members on the create form. More can join later. */
const MAX_OTHER_MEMBERS = 20;

/** Create group: name, base currency, time zone, your name, optional members. Then share step. */
export function CreateGroup() {
  const navigate = useNavigate();
  const closed = useKnownGroupCreationClosed();
  const [deviceZone] = useState(deviceTimeZone);
  const zones = timeZoneOptions(deviceZone);

  const [name, setName] = useState('');
  const [currency, setCurrency] = useState(() => defaultCurrency());
  const [timeZone, setTimeZone] = useState(deviceZone);
  const [yourName, setYourName] = useState('');
  const [others, setOthers] = useState<Other[]>([]);
  const [errors, setErrors] = useState<NewGroupErrors>({});
  // A refusal because the server closed group creation shows the closed page, not an error.
  const sending = useTask<string>(() => t.screens.createGroup.errorFailed);
  const [shared, setShared] = useState<{ groupName: string; link: string } | null>(null);
  const draft = useRef<NewGroupDraft | null>(null);

  if (shared) {
    return (
      <ShareStep
        groupName={shared.groupName}
        link={shared.link}
        onContinue={() => {
          navigate('/group').catch(reportError);
        }}
      />
    );
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const checked = checkNewGroup({
      name,
      currency,
      timeZone,
      yourName,
      otherNames: others.map((o) => o.name),
    });
    if (!checked.ok) {
      setErrors(checked.errors);
      sending.reset();
      return;
    }
    const { group } = checked;
    setErrors({});
    sending.run(async () => {
      try {
        draft.current = await newGroupDraft(group, draft.current);
        const link = await sendNewGroup(group, draft.current);
        setShared({ groupName: group.name, link });
      } catch (err) {
        // A stale answer: the server closed group creation after this page loaded its settings.
        if (!isGroupCreationClosed(err)) throw err;
        markGroupCreationClosed();
      }
    });
  }

  const s = t.screens.createGroup;
  if (closed) return <CreationClosed />;
  return (
    <section aria-labelledby="screen-title">
      <PageHeader title={t.common.createGroup} />
      <form className="stack" onSubmit={onSubmit} noValidate>
        <Card id="details-title" title={s.details}>
          <Rows>
            <TextRow
              id="group-name"
              label={t.common.groupName}
              value={name}
              maxLength={MAX_GROUP_NAME_LENGTH}
              placeholder={s.groupNameHint}
              ask={t.common.ask.groupName}
              error={errors.name ?? null}
              onChange={setName}
            />
            <CurrencyRow value={currency} onChange={setCurrency} />
            <SelectRow
              id="time-zone"
              label={t.common.timeZone}
              sub={s.timeZoneHint}
              value={timeZone}
              options={zones}
              name={(zone) => zone}
              onChange={setTimeZone}
            />
            <TextRow
              id="your-name"
              label={t.common.yourName}
              value={yourName}
              maxLength={MAX_MEMBER_NAME_LENGTH}
              placeholder={s.yourNameHint}
              ask={t.common.ask.yourName}
              error={errors.yourName ?? null}
              onChange={setYourName}
            />
          </Rows>
        </Card>

        <FieldProblems
          problems={problemsOf([
            { id: 'group-name', value: name, error: errors.name },
            { id: 'your-name', value: yourName, error: errors.yourName },
          ])}
        />

        <OtherMembers others={others} onChange={setOthers} />
        <FieldProblems
          problems={problemsOf([{ id: 'other-members', error: errors.otherMembers }])}
        />

        <Notice tone="error" role="alert">
          {sending.problem}
        </Notice>
        <button type="submit" className="button button--block" disabled={sending.busy}>
          {sending.busy ? s.submitting : t.common.createGroup}
        </button>
      </form>
    </section>
  );
}

/** A member row of the create form: an id for each row, as rows can be removed. */
interface Other {
  id: number;
  name: string;
}

/**
 * The members besides the creator, typed one a row. Enter on the last name adds a row; on
 * another name it moves to the next one. A new row takes focus.
 */
function OtherMembers({
  others,
  onChange,
}: {
  others: Other[];
  onChange: (update: (list: Other[]) => Other[]) => void;
}) {
  const s = t.screens.createGroup;
  const nextId = useRef(1);
  const otherRefs = useRef(new Map<number, HTMLInputElement>());
  const focusId = useRef<number | null>(null);

  function setOther(id: number, name: string) {
    onChange((list) => list.map((o) => (o.id === id ? { id, name } : o)));
  }

  function addOther() {
    if (others.length >= MAX_OTHER_MEMBERS) return;
    const id = nextId.current++;
    focusId.current = id;
    onChange((list) => [...list, { id, name: '' }]);
  }

  function onOtherKeyDown(event: KeyboardEvent<HTMLInputElement>, index: number) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const next = others[index + 1];
    if (next !== undefined) otherRefs.current.get(next.id)?.focus();
    else if ((others[index]?.name ?? '').trim() !== '') addOther();
  }

  return (
    <Card
      id="members-title"
      title={t.common.members}
      count={s.people(1 + others.filter((o) => o.name.trim() !== '').length)}
    >
      <Rows>
        {others.map((other, index) => (
          <li key={other.id} className="split-line">
            <input
              ref={(el) => {
                if (el === null) otherRefs.current.delete(other.id);
                else otherRefs.current.set(other.id, el);
                if (el !== null && focusId.current === other.id) {
                  focusId.current = null;
                  el.focus();
                }
              }}
              className="details-card__input create-group__member"
              aria-label={s.otherMemberLabel(index + 1)}
              placeholder={t.common.name}
              value={other.name}
              onChange={(e) => setOther(other.id, stripForbiddenChars(e.target.value, false))}
              onKeyDown={(e) => onOtherKeyDown(e, index)}
              maxLength={MAX_MEMBER_NAME_LENGTH}
              autoComplete="off"
              autoCapitalize="words"
              enterKeyHint="next"
            />
            <button
              type="button"
              className="split-line__remove"
              aria-label={s.removeMember(other.name.trim() || s.otherMemberLabel(index + 1))}
              onClick={() => onChange((list) => list.filter((o) => o.id !== other.id))}
            >
              <CloseIcon className="icon" />
            </button>
          </li>
        ))}
        {others.length < MAX_OTHER_MEMBERS ? (
          <li className="split-line">
            <AddRow label={t.common.addAMember} onClick={addOther} />
          </li>
        ) : null}
      </Rows>
    </Card>
  );
}

/** The page in place of the form on a server where only the operator creates groups (D36). */
function CreationClosed() {
  const s = t.screens.createGroup;
  return (
    <section aria-labelledby="screen-title" className="stack">
      <PageHeader title={t.common.createGroup} />
      <p role="status" className="notice notice--info">
        {s.creationClosed}
      </p>
      <p>
        <Link to="/">{s.creationClosedBack}</Link>
      </p>
    </section>
  );
}

/** The base currency: the common ones first, then all others. */
function CurrencyRow({ value, onChange }: { value: string; onChange: (code: string) => void }) {
  const s = t.screens.createGroup;
  const currencies = currencyOptions();
  return (
    <SelectRow
      id="base-currency"
      label={s.baseCurrency}
      sub={s.baseCurrencyHint}
      value={value}
      options={[...currencies.common, ...currencies.others].map((c) => c.code)}
      groups={[
        { label: t.common.commonCurrencies, options: currencies.common.map((c) => c.code) },
        { label: t.common.allCurrencies, options: currencies.others.map((c) => c.code) },
      ]}
      name={(code) => currencies.labels.get(code) ?? code}
      onChange={onChange}
    />
  );
}
