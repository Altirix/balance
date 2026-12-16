import { FieldProblems, problemsOf } from '../../components/FieldRow';
import { useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { AddRow, Card, Rows, SelectRow } from '../../components/Card';
import { CloseIcon } from '../../components/icons';
import { Link, useNavigate } from '../../app/router';
import {
  GroupCreatedPayload,
  MAX_GROUP_NAME_LENGTH,
  MAX_MEMBER_NAME_LENGTH,
  type StoredEvent,
  stripForbiddenChars,
} from '@balance/schema';
import { createGroup } from '../../api/client';
import {
  isGroupCreationClosed,
  markGroupCreationClosed,
  useKnownGroupCreationClosed,
} from '../../features/instance';
import { getDeviceId } from '../../db/identity';
import { buildCreateGroupEvents, deviceTimeZone, type CreateGroupEvents } from '../../group/events';
import { buildGroupLink } from '../../group/link';
import { nameProblem } from '../../group/name-check';
import { cleanMemberName, saveGroup, toStoredEvent } from '../../group/local';
import { newGroupToken } from '../../group/token';
import { t } from '../../i18n';
import { PageHeader } from '../../components/PageHeader';
import { TextRow } from '../expenses/DetailsCard';
import { Notice } from '../../components/Notice';
import '../../styles/details-card.css';
import '../../styles/create-group.css';
import { currencyOptions, defaultCurrency, timeZoneOptions } from './currencies';
import { ShareStep } from './ShareStep';

/** Most extra members on the create form. More can join later. */
const MAX_OTHER_MEMBERS = 20;

/** Events and token for one create attempt. A retry with the same input reuses them (D06). */
interface Draft extends CreateGroupEvents {
  key: string;
  token: string;
}

interface Errors {
  name?: string;
  yourName?: string;
  otherMembers?: string;
  form?: string;
}

/** One name error: bad characters, too long, or missing. */
function nameError(
  problem: ReturnType<typeof nameProblem>,
  texts: { chars: string; long: string; missing: string },
): string {
  if (problem === 'chars') return texts.chars;
  return problem === 'long' ? texts.long : texts.missing;
}

/** The errors of the group name, your name and the other names. Empty when all are fine. */
function formErrors(name: string, yourName: string, otherNames: readonly string[]): Errors {
  const strings = t.screens.createGroup;
  const next: Errors = {};
  if (!GroupCreatedPayload.shape.name.safeParse(name).success) {
    next.name = nameError(nameProblem(name, MAX_GROUP_NAME_LENGTH), {
      chars: strings.errorNameChars,
      long: strings.errorNameLong(MAX_GROUP_NAME_LENGTH),
      missing: strings.errorName,
    });
  }
  if (cleanMemberName(yourName) === null) {
    next.yourName = nameError(nameProblem(yourName, MAX_MEMBER_NAME_LENGTH), {
      chars: strings.errorYourNameChars,
      long: strings.errorYourNameLong(MAX_MEMBER_NAME_LENGTH),
      missing: strings.errorYourName,
    });
  }
  if (otherNames.some((n) => cleanMemberName(n) === null)) {
    next.otherMembers = otherNames.some((n) => nameProblem(n, MAX_MEMBER_NAME_LENGTH) === 'chars')
      ? strings.errorMemberChars
      : strings.errorMemberName(MAX_MEMBER_NAME_LENGTH);
  }
  return next;
}

/** Create group: name, base currency, time zone, your name, optional members. Then share step. */
export function CreateGroup() {
  const navigate = useNavigate();
  const closed = useKnownGroupCreationClosed();
  const deviceZone = useMemo(() => deviceTimeZone(), []);
  const currencies = useMemo(() => currencyOptions(), []);
  const zones = useMemo(() => timeZoneOptions(deviceZone), [deviceZone]);

  const [name, setName] = useState('');
  const [currency, setCurrency] = useState(() => defaultCurrency());
  const [timeZone, setTimeZone] = useState(deviceZone);
  const [yourName, setYourName] = useState('');
  // The other members: an id for each row, as rows can be removed.
  const [others, setOthers] = useState<{ id: number; name: string }[]>([]);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [shared, setShared] = useState<{ groupName: string; link: string } | null>(null);
  const draft = useRef<Draft | null>(null);
  const nextId = useRef(1);
  const otherRefs = useRef(new Map<number, HTMLInputElement>());
  const focusId = useRef<number | null>(null);

  if (shared) {
    return (
      <ShareStep
        groupName={shared.groupName}
        link={shared.link}
        onContinue={() => void navigate('/group')}
      />
    );
  }

  function setOther(id: number, name: string) {
    setOthers((list) => list.map((o) => (o.id === id ? { id, name } : o)));
  }

  function addOther() {
    if (others.length >= MAX_OTHER_MEMBERS) return;
    const id = nextId.current++;
    focusId.current = id;
    setOthers((list) => [...list, { id, name: '' }]);
  }

  /** Enter on the last name adds a row; on another name it moves to the next one. */
  function onOtherKeyDown(event: KeyboardEvent<HTMLInputElement>, index: number) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const next = others[index + 1];
    if (next !== undefined) otherRefs.current.get(next.id)?.focus();
    else if ((others[index]?.name ?? '').trim() !== '') addOther();
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const strings = t.screens.createGroup;
    const groupName = GroupCreatedPayload.shape.name.safeParse(name);
    const creatorName = cleanMemberName(yourName);
    const otherNames = others.map((o) => o.name.trim()).filter((o) => o !== '');
    const cleanOthers = otherNames.map(cleanMemberName);

    if (!groupName.success || creatorName === null || cleanOthers.some((n) => n === null)) {
      setErrors(formErrors(name, yourName, otherNames));
      return;
    }

    setBusy(true);
    setErrors({});
    try {
      const key = JSON.stringify([groupName.data, currency, timeZone, creatorName, cleanOthers]);
      if (draft.current?.key !== key) {
        const built = buildCreateGroupEvents({
          name: groupName.data,
          baseCurrency: currency,
          timeZone,
          creatorName,
          otherNames: cleanOthers as string[],
          deviceId: await getDeviceId(),
        });
        draft.current = { ...built, key, token: newGroupToken() };
      }
      const { events, groupId, creatorId, token: clientToken } = draft.current;

      const result = await createGroup(clientToken, events);
      const token = clientToken;
      const stored: StoredEvent[] = events.map((e, i) =>
        toStoredEvent(e, result.seqById.get(e.id) ?? i + 1, result.serverById.get(e.id)),
      );
      await saveGroup({
        groupId,
        token,
        name: groupName.data,
        baseCurrency: currency,
        events: stored,
        cursorSeq: stored.length,
        selectedMemberId: creatorId,
      });
      setShared({ groupName: groupName.data, link: buildGroupLink(groupId, token) });
    } catch (err) {
      // A stale answer: the server closed group creation after this page loaded its settings.
      if (isGroupCreationClosed(err)) markGroupCreationClosed();
      else setErrors({ form: strings.errorFailed });
    } finally {
      setBusy(false);
    }
  }

  const s = t.screens.createGroup;
  if (closed) {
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
  return (
    <section aria-labelledby="screen-title">
      <PageHeader title={t.common.createGroup} />
      <form className="stack" onSubmit={(e) => void onSubmit(e)} noValidate>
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
            <SelectRow
              id="base-currency"
              label={s.baseCurrency}
              sub={s.baseCurrencyHint}
              value={currency}
              options={[...currencies.common, ...currencies.others].map((c) => c.code)}
              groups={[
                { label: t.common.commonCurrencies, options: currencies.common.map((c) => c.code) },
                { label: t.common.allCurrencies, options: currencies.others.map((c) => c.code) },
              ]}
              name={(code) => currencies.labels.get(code) ?? code}
              onChange={setCurrency}
            />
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
                  onClick={() => setOthers((list) => list.filter((o) => o.id !== other.id))}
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
        <FieldProblems
          problems={problemsOf([{ id: 'other-members', error: errors.otherMembers }])}
        />
        <p className="field__hint">{s.otherMembersHint}</p>

        <Notice tone="error" role="alert">
          {errors.form}
        </Notice>
        <button type="submit" className="button button--block" disabled={busy}>
          {busy ? s.submitting : t.common.createGroup}
        </button>
      </form>
    </section>
  );
}
