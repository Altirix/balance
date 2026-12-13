import { useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  GroupCreatedPayload,
  MAX_GROUP_NAME_LENGTH,
  MAX_MEMBER_NAME_LENGTH,
  type StoredEvent,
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
import { confirmedEvent } from '../../group/confirmed-event';
import { cleanMemberName, saveGroup } from '../../group/local';
import { newGroupToken } from '../../group/token';
import { t } from '../../i18n';
import { PageHeader } from '../../components/PageHeader';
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
  const [others, setOthers] = useState<string[]>(['']);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [shared, setShared] = useState<{ groupName: string; link: string } | null>(null);
  const draft = useRef<Draft | null>(null);
  const otherRefs = useRef<(HTMLInputElement | null)[]>([]);
  const focusLast = useRef(false);

  if (shared) {
    return (
      <ShareStep
        groupName={shared.groupName}
        link={shared.link}
        onContinue={() => void navigate('/group')}
      />
    );
  }

  function setOther(index: number, value: string) {
    setOthers((list) => list.map((v, i) => (i === index ? value : v)));
  }

  function addOther() {
    if (others.length >= MAX_OTHER_MEMBERS) return;
    focusLast.current = true;
    setOthers((list) => [...list, '']);
  }

  function onOtherKeyDown(event: KeyboardEvent<HTMLInputElement>, index: number) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (index === others.length - 1 && (others[index] ?? '').trim() !== '') addOther();
    else otherRefs.current[index + 1]?.focus();
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const strings = t.screens.createGroup;
    const groupName = GroupCreatedPayload.shape.name.safeParse(name);
    const creatorName = cleanMemberName(yourName);
    const otherNames = others.map((o) => o.trim()).filter((o) => o !== '');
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
        confirmedEvent(e, result.seqById.get(e.id) ?? i + 1, result.serverById.get(e.id)),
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
        <PageHeader title={s.title} />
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
      <PageHeader title={s.title} />
      <form className="stack" onSubmit={(e) => void onSubmit(e)} noValidate>
        <div className="field">
          <label className="field__label" htmlFor="group-name">
            {s.groupName}
          </label>
          <input
            id="group-name"
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={MAX_GROUP_NAME_LENGTH}
            autoComplete="off"
            autoCapitalize="words"
            placeholder={s.groupNameHint}
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? 'group-name-error' : undefined}
            required
          />
          {errors.name ? (
            <p id="group-name-error" className="field__error">
              {errors.name}
            </p>
          ) : null}
        </div>

        <div className="field">
          <label className="field__label" htmlFor="base-currency">
            {s.baseCurrency}
          </label>
          <select
            id="base-currency"
            className="input"
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
            aria-describedby="base-currency-hint"
          >
            <optgroup label={s.currencyCommon}>
              {currencies.common.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </optgroup>
            <optgroup label={s.currencyAll}>
              {currencies.others.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </optgroup>
          </select>
          <p id="base-currency-hint" className="field__hint">
            {s.baseCurrencyHint}
          </p>
        </div>

        <div className="field">
          <label className="field__label" htmlFor="time-zone">
            {s.timeZone}
          </label>
          <select
            id="time-zone"
            className="input"
            value={timeZone}
            onChange={(e) => setTimeZone(e.target.value)}
            aria-describedby="time-zone-hint"
          >
            {zones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
          <p id="time-zone-hint" className="field__hint">
            {s.timeZoneHint}
          </p>
        </div>

        <div className="field">
          <label className="field__label" htmlFor="your-name">
            {s.yourName}
          </label>
          <input
            id="your-name"
            className="input"
            value={yourName}
            onChange={(e) => setYourName(e.target.value)}
            maxLength={MAX_MEMBER_NAME_LENGTH}
            autoComplete="given-name"
            autoCapitalize="words"
            aria-invalid={errors.yourName ? true : undefined}
            aria-describedby={errors.yourName ? 'your-name-error' : undefined}
            required
          />
          {errors.yourName ? (
            <p id="your-name-error" className="field__error">
              {errors.yourName}
            </p>
          ) : null}
        </div>

        <fieldset className="fieldset" aria-describedby="other-members-hint">
          <legend className="fieldset__legend">{s.otherMembers}</legend>
          <p id="other-members-hint" className="field__hint">
            {s.otherMembersHint}
          </p>
          {others.map((value, index) => (
            <input
              // The list only grows, so the index is a stable key.
              key={index}
              ref={(el) => {
                otherRefs.current[index] = el;
                if (el && focusLast.current && index === others.length - 1) {
                  focusLast.current = false;
                  el.focus();
                }
              }}
              className="input"
              aria-label={s.otherMemberLabel(index + 1)}
              value={value}
              onChange={(e) => setOther(index, e.target.value)}
              onKeyDown={(e) => onOtherKeyDown(e, index)}
              maxLength={MAX_MEMBER_NAME_LENGTH}
              autoComplete="off"
              autoCapitalize="words"
              enterKeyHint="next"
            />
          ))}
          {errors.otherMembers ? <p className="field__error">{errors.otherMembers}</p> : null}
          {others.length < MAX_OTHER_MEMBERS ? (
            <button type="button" className="button button--secondary" onClick={addOther}>
              {s.addMember}
            </button>
          ) : null}
        </fieldset>

        {errors.form ? (
          <p role="alert" className="notice notice--error">
            {errors.form}
          </p>
        ) : null}
        <button type="submit" className="button button--block" disabled={busy}>
          {busy ? s.submitting : s.submit}
        </button>
      </form>
    </section>
  );
}
