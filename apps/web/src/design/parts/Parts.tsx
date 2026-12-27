import { useRef, useState, type ReactNode } from 'react';
import { DropdownList, DropdownPanel } from '../../components/Dropdown';
import { AmountHero, Money } from '../../components/AmountHero';
import { BottomSheet } from '../../components/BottomSheet';
import {
  ActionRow,
  AddRow,
  Card,
  FieldRow as IconFieldRow,
  InfoRow,
  LinkRow,
  List,
  NavRow,
  OpenRow,
  PickRow,
  PlainRows,
  Row,
  Rows,
  SectionLabel,
  SelectRow,
  Tabs,
} from '../../components/Card';
import { Segments } from '../../components/Segments';
import { CategoryTile, IconTile, type TileSize } from '../../components/CategoryTile';
import { DayGap } from '../../components/DayGap';
import { DropArea } from '../../components/DropArea';
import { SearchBar } from '../../components/SearchBar';
import { EmptyState } from '../../components/EmptyState';
import { ChatBubble } from '../../components/ChatBubble';
import { CodeCard } from '../../components/CodeCard';
import { FieldBlock } from '../../components/FieldBlock';
import { FieldProblems, FieldRow } from '../../components/FieldRow';
import { SheetActions } from '../../components/SheetActions';
import {
  FileIcon,
  AlertCircleIcon,
  ArchiveIcon,
  BookmarkIcon,
  CalendarIcon,
  CheckIcon,
  ChipCloseIcon,
  DownloadIcon,
  LinkIcon,
  PencilIcon,
  PlusIcon,
  ReceiptIcon,
  SearchIcon,
  TrashIcon,
  UsersIcon,
} from '../../components/icons';
import { LinkPill } from '../../components/LinkPill';
import { MemberAvatar, MemberStack } from '../../components/MemberAvatar';
import { PersonRow } from '../../components/PersonRow';
import { ProgressBar } from '../../components/ProgressBar';
import { MemberChip } from '../../components/MemberChip';
import { FieldError, Notice } from '../../components/Notice';
import { FlagPills } from '../../components/FlagPills';
import { CopyPill, IconCard } from '../../components/IconCard';
import { OtherTransfer, RoundGo, TransferCard, TransferRow } from '../../components/TransferCard';
import { PageHeader } from '../../components/PageHeader';
import { Tick } from '../../components/Tick';
import { UpdateCard } from '../../components/UpdateBanner';
import { ReadLine } from '../../components/ReadLine';
import { Panel } from '../../components/Panel';
import { FootPage } from '../../components/FootPage';
import { PillActions } from '../../components/PillActions';
import { CheckMark } from '../../components/CheckMark';
import { DetailField } from '../../components/DetailField';
import '../../styles/add-split.css';
import '../../styles/chip.css';
import '../../styles/reach-row.css';
import type { CategoryVisual } from '../../components/category-visual';
import { MoneyField, SwitchRow } from '../../components/form/fields';
import '../../styles/split-card.css';
import '../../styles/sheet.css';
import '../../styles/category-tile.css';
import '../../styles/category-picker.css';
import '../../styles/details-card.css';
import '../../styles/expenses.css';
import '../../styles/form-actions.css';
import '../../styles/balances.css';
import '../../styles/money-hero.css';
import '../../styles/receipt.css';
import '../../styles/scan.css';
import '../../styles/export.css';
import '../../styles/summary.css';

/*
 * The shared parts gallery (`pnpm --filter @balance/web dev`, then /parts.html). Each section is
 * one part of docs/design/parts.json with its states, drawn by the app's own components and CSS.
 * `pnpm design:parts` takes a picture of each section, light and dark, for
 * docs/design/components.md and the canvas page "Shared parts". A state that needs keyboard focus
 * marks its element with `data-focus`, or a wrapper with `data-focus-within` (its first control);
 * the picture script focuses it. One per part.
 */

const noop = () => undefined;

/** One labelled state of a part. */
function State({ name, children }: { name: string; children: ReactNode }) {
  return (
    <figure className="parts__state">
      <figcaption className="parts__state-name">{name}</figcaption>
      {children}
    </figure>
  );
}

function Part({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="parts__part" id={`part-${id}`} data-part={id} aria-label={title}>
      <h2 className="parts__title">{title}</h2>
      {children}
    </section>
  );
}

const SPLIT = ['equal', 'shares', 'exact', 'items'] as const;
const SPLIT_NAMES: Record<(typeof SPLIT)[number], string> = {
  equal: 'Equal',
  shares: 'Shares',
  exact: 'Exact',
  items: 'Items',
};
const PERIODS = ['month', 'year', 'all', 'custom'] as const;
const PERIOD_NAMES: Record<(typeof PERIODS)[number], string> = {
  month: 'This month',
  year: 'This year',
  all: 'All',
  custom: 'Custom',
};
const MEMBERS = ['Ana', 'Ben', 'Cleo', 'Dev'];
const FOOD: CategoryVisual = { tone: 'orange', icon: 'utensils' };
const TILE_SIZES: readonly TileSize[] = ['chip', 'sheet', 'row', 'summary', 'head', 'detail'];
const CATEGORY_VISUALS: readonly CategoryVisual[] = [
  FOOD,
  { tone: 'teal', icon: 'house' },
  { tone: 'blue', icon: 'car' },
  { tone: 'group', icon: 'tag' },
];

function CardPart() {
  return (
    <Part id="card" title="Card and section label">
      <State name="Label above, text rows (dividers)">
        <Card id="parts-card-details" title="Details" count="3 rows">
          <Rows>
            <Row label="Paid by" sub="You">
              <span>£ 42.00</span>
            </Row>
            <Row label="Date">
              <span>Today</span>
            </Row>
            <Row label="Category">
              <span>Food</span>
            </Row>
          </Rows>
        </Card>
      </State>
      <State name="Label with an action">
        <SectionLabel
          id="parts-label-action"
          action={<button className="button button--ghost">Preset ▾</button>}
        >
          Split
        </SectionLabel>
      </State>
      <State name="Empty card (one muted line)">
        <Card id="parts-card-empty" title="Recurring bills">
          <p className="empty-line">No recurring bills yet.</p>
        </Card>
      </State>
    </Part>
  );
}

function PlainListPart() {
  return (
    <Part id="list" title="List: List, PlainRows, IconTile">
      <State name="Plain rows led by tiles, add row last">
        <List id="parts-list" title="Presets">
          <Rows>
            <LinkRow
              to="/presets/1"
              lead={<IconTile Icon={BookmarkIcon} />}
              label="Everyone equally"
              sub="Ana 1, Ben 1, Chloe 1"
              value="Shares"
            />
            <LinkRow
              to="/presets/2"
              lead={<CategoryTile visual={{ tone: 'blue', icon: 'house' }} />}
              label="Rent"
              sub="Monthly · 1st"
              value="£ 1,200.00"
            />
            <li>
              <AddRow label="New preset" onClick={noop} />
            </li>
          </Rows>
        </List>
      </State>
      <State name="A pick sheet's choices: pick-list and choice-row">
        <div className="pick-list">
          {MEMBERS.slice(0, 3).map((m, i) => (
            <label key={m} className="add-split__row choice-row">
              <MemberAvatar name={m} index={i} />
              <span className="add-split__name">{m}</span>
              <input type="checkbox" defaultChecked={i === 0} />
            </label>
          ))}
        </div>
      </State>
      <State name="Dates to come on a timeline: timeline-row">
        <List id="parts-timeline" title="Next 3 runs">
          <Rows>
            {[
              ['Tue 15 Dec 2026', 'Due now'],
              ['Fri 15 Jan 2027', 'in 1 month'],
              ['Mon 15 Feb 2027', 'in 2 months'],
            ].map(([date, away]) => (
              <Row key={date} className="timeline-row" label={date} sub={away}>
                <span className="split-line__amount">£ 900.00</span>
              </Row>
            ))}
          </Rows>
        </List>
      </State>
      <State name="Rows with no name above them">
        <PlainRows>
          <li>
            <ActionRow
              Icon={ArchiveIcon}
              label="Archive this member"
              sub="Gone for good"
              danger
              onClick={noop}
            />
          </li>
        </PlainRows>
      </State>
    </Part>
  );
}

function RowsPart() {
  return (
    <Part id="rows" title="Rows: Row, OpenRow, SelectRow, FieldRow, SwitchRow, AddRow">
      <State name="Text rows in one card">
        <Card id="parts-rows" title="Rows">
          <Rows>
            <Row label="Row" sub="A muted second line">
              <span>Value</span>
            </Row>
            <OpenRow label="OpenRow" sub="Opens something" onClick={noop} />
            <OpenRow
              label="OpenRow, open in place"
              value="12.00"
              expanded
              onClick={noop}
              detail="What the row shows under itself"
            />
            <SelectRow
              id="parts-select"
              label="SelectRow"
              value="all"
              options={PERIODS}
              name={(p) => PERIOD_NAMES[p]}
              onChange={noop}
            />
            <FieldRow id="parts-fieldrow" label="FieldRow" defaultValue="Dinner" />
            <SwitchRow id="parts-switch" label="SwitchRow" sub="Pro-rata" checked onChange={noop} />
            <li>
              <AddRow label="AddRow" onClick={noop} />
            </li>
          </Rows>
        </Card>
      </State>
      <State name="AddRow states">
        <Card id="parts-addrows" title="Actions">
          <Rows>
            <li>
              <AddRow label="Add a member" onClick={noop} />
            </li>
            <li>
              <AddRow label="Disabled" disabled onClick={noop} />
            </li>
            <li>
              <AddRow label="Delete" Icon={TrashIcon} danger onClick={noop} />
            </li>
          </Rows>
        </Card>
      </State>
      <State name="Focus (keyboard)">
        <div data-focus-within>
          <Card id="parts-rows-focus" title="Focus">
            <Rows>
              <OpenRow label="Focused row" sub="Ring inside the card" onClick={noop} />
            </Rows>
          </Card>
        </div>
      </State>
    </Part>
  );
}

function NavRowsPart() {
  return (
    <Part id="nav-rows" title="Icon rows: NavRow, ActionRow, InfoRow, PickRow">
      <State name="Icon rows in a list">
        <List id="parts-navrows" title="Group">
          <Rows>
            <li>
              <NavRow
                to="/members"
                Icon={UsersIcon}
                label="NavRow"
                sub="Opens a screen"
                value="4"
              />
            </li>
            <li>
              <ActionRow
                Icon={DownloadIcon}
                label="ActionRow"
                sub="Does something here"
                onClick={noop}
              />
            </li>
            <li>
              <InfoRow Icon={ReceiptIcon} label="InfoRow" value="GBP" />
            </li>
            <li>
              <PickRow
                id="parts-pick"
                Icon={CalendarIcon}
                label="PickRow"
                value="all"
                options={PERIODS}
                name={(p) => PERIOD_NAMES[p]}
                onChange={noop}
              />
            </li>
            <li>
              <IconFieldRow Icon={PencilIcon} label={<label htmlFor="parts-from">From</label>}>
                <input
                  id="parts-from"
                  className="more__row-input"
                  type="date"
                  defaultValue="2026-12-01"
                />
              </IconFieldRow>
            </li>
          </Rows>
        </List>
      </State>
      <State name="Disabled and danger">
        <Card id="parts-navrows-states" title="States">
          <Rows>
            <li>
              <NavRow
                to="/x"
                disabled
                Icon={CalendarIcon}
                label="Disabled"
                sub="Muted, not a link"
              />
            </li>
            <li>
              <ActionRow Icon={TrashIcon} danger label="Delete group" End={null} onClick={noop} />
            </li>
          </Rows>
        </Card>
      </State>
    </Part>
  );
}

function TabsPart() {
  const [split, setSplit] = useState<(typeof SPLIT)[number]>('equal');
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>('month');
  return (
    <Part id="tabs" title="Tabs and Segments">
      <State name="Tabs: switches a panel">
        <Tabs
          label="Split"
          options={SPLIT}
          value={split}
          name={(o) => SPLIT_NAMES[o]}
          tabId={(o) => `parts-tab-${o}`}
          controls="parts-tab-panel"
          onChange={setSplit}
        />
      </State>
      <State name="Segments: a choice with no panel">
        <Segments
          label="Period"
          options={PERIODS}
          value={period}
          name={(o) => PERIOD_NAMES[o]}
          scroll
          className="period-control"
          onChange={setPeriod}
        />
      </State>
      <State name="Segments, several on, one disabled">
        <Segments
          label="Readers"
          options={['phone', 'server', 'manual'] as const}
          value={['phone', 'server']}
          name={(o) => ({ phone: 'Phone', server: 'Server', manual: 'Manual' })[o]}
          disabled={(o) => o === 'manual'}
          onChange={noop}
        />
      </State>
      <State name="Focus (keyboard)">
        <div data-focus-within>
          <Segments
            label="Items"
            options={['all', 'some'] as const}
            value="all"
            name={(o) => (o === 'all' ? 'All items' : 'Some items')}
            onChange={noop}
          />
        </div>
      </State>
    </Part>
  );
}

function ButtonsPart() {
  return (
    <Part id="buttons" title="Buttons">
      <State name="Primary, secondary, danger, ghost">
        <div className="parts__line">
          <button type="button" className="button">
            Save
          </button>
          <button type="button" className="button button--secondary">
            Cancel
          </button>
          <button type="button" className="button button--danger">
            Delete
          </button>
          <button type="button" className="button button--ghost">
            Ghost
          </button>
        </div>
      </State>
      <State name="Delete on a secondary pill, alone under a card">
        <div className="stack">
          <button type="button" className="button button--secondary button--delete button--lone">
            Delete item
          </button>
        </div>
      </State>
      <State name="Disabled">
        <div className="parts__line">
          <button type="button" className="button" disabled>
            Save
          </button>
          <button type="button" className="button button--secondary" disabled>
            Cancel
          </button>
        </div>
      </State>
      <State name="Block (full width)">
        <button type="button" className="button button--block">
          Add expense
        </button>
      </State>
      <State name="Icon buttons: plain, framed, header add">
        <div className="parts__line">
          <button type="button" className="icon-button" aria-label="Search">
            <SearchIcon className="icon" />
          </button>
          <button type="button" className="icon-button icon-button--framed" aria-label="Close">
            <ChipCloseIcon className="icon" />
          </button>
          <button
            type="button"
            className="icon-button icon-button--framed header-add"
            aria-label="Add"
          >
            <PlusIcon className="icon" />
          </button>
        </div>
      </State>
      <State name="Focus (keyboard)">
        <button type="button" className="button" data-focus>
          Focused
        </button>
      </State>
    </Part>
  );
}

/** The markup of a search chip (screens/expenses/SearchPanel.tsx), which has no component yet. */
function SearchChip({ label, error }: { label: string; error?: boolean }) {
  return (
    <span className="search-chip" data-error={error}>
      {error === true ? <AlertCircleIcon className="icon search-chip__alert" /> : null}
      <button type="button" className="search-chip__label">
        {label}
      </button>
      <button type="button" className="search-chip__remove" aria-label={`Remove ${label}`}>
        <ChipCloseIcon className="icon" />
      </button>
    </span>
  );
}

function ChipsPart() {
  return (
    <Part id="chips" title="Chips">
      <State name="Chip (cat-chip): pick a category or a day">
        <div className="parts__line">
          <button type="button" className="cat-chip">
            Yesterday
          </button>
        </div>
      </State>
      <State name="Member chip: choose who (pressed), add a member, everyone, all members">
        <div className="parts__line">
          <MemberChip name="Ana" tone={0} aria-pressed="true" />
          <MemberChip name="Ben" tone={1} aria-pressed="false" />
          <MemberChip name="Chloe" tone={2} />
          <button type="button" className="chip member-chip">
            <MemberStack
              members={[
                { id: 'a', name: 'Ana', tone: 0 },
                { id: 'b', name: 'Ben', tone: 1 },
              ]}
            />
            <span className="member-chip__name">Everyone</span>
          </button>
          <button type="button" className="chip chip--more">
            All 9 members…
          </button>
        </div>
      </State>
      <State name="Search chip (filter): normal, error">
        <div className="search-row">
          <SearchChip label="category:food" />
          <SearchChip label="date:yestrday" error />
          <button type="button" className="search-add">
            + Filter
          </button>
        </div>
      </State>
    </Part>
  );
}

function AvatarsPart() {
  return (
    <Part id="avatars" title="Member avatars and category tiles">
      <State name="MemberAvatar: four tones by join order">
        <div className="parts__line">
          {MEMBERS.map((m, i) => (
            <MemberAvatar key={m} name={m} index={i} />
          ))}
        </div>
      </State>
      <State name="MemberAvatar: row size">
        <div className="parts__line">
          {MEMBERS.map((m, i) => (
            <MemberAvatar key={m} name={m} index={i} size="row" />
          ))}
        </div>
      </State>
      <State name="MemberAvatar: mini size">
        <div className="parts__line">
          {MEMBERS.map((m, i) => (
            <MemberAvatar key={m} name={m} index={i} size="mini" />
          ))}
        </div>
      </State>
      <State name="CategoryTile: tones">
        <div className="parts__line">
          {CATEGORY_VISUALS.map((v) => (
            <CategoryTile key={`${v.tone}-${v.icon}`} visual={v} />
          ))}
        </div>
      </State>
      <State name="CategoryTile: sizes">
        <div className="parts__line">
          {TILE_SIZES.map((s) => (
            <CategoryTile key={s} visual={FOOD} size={s} />
          ))}
        </div>
      </State>
    </Part>
  );
}

function PersonRowsPart() {
  return (
    <Part id="person-rows" title="People list: PersonRow">
      <State name="PersonRow: a plain list of people (Members, Who are you)">
        <div className="plain-list">
          <ul>
            {MEMBERS.slice(0, 2).map((m, i) => (
              <li key={m}>
                <PersonRow
                  lead={<MemberAvatar name={m} index={i} />}
                  name={m}
                  sub="Active"
                  tag={i === 0 ? 'This device' : undefined}
                  chevron
                  label={m}
                  onClick={() => undefined}
                />
              </li>
            ))}
          </ul>
          <AddRow label="Add a member" onClick={() => undefined} />
        </div>
      </State>
    </Part>
  );
}

function FieldsPart() {
  return (
    <Part id="fields" title="Text field">
      <State name="Rows of a card: filled, focus, disabled">
        <Card id="parts-fields" title="Group">
          <Rows>
            <FieldRow id="parts-name" label="Group name" defaultValue="Flat 4B" />
            <FieldRow id="parts-you" label="Your name" defaultValue="Ana" data-focus />
            <FieldRow id="parts-currency" label="Currency" defaultValue="GBP" disabled />
          </Rows>
        </Card>
      </State>
      <State name="Errors: empty (the short ask in red; the full error for screen readers), typed (red value, what is wrong under the card)">
        <Card id="parts-fields-error" title="Details">
          <Rows>
            <FieldRow
              id="parts-ask"
              label="Your name"
              value=""
              error="Enter a name. Use 1 to 40 characters."
              ask="Enter a name"
              onChange={noop}
            />
            <FieldRow
              id="parts-long"
              label="Description"
              value="Dinner at Café Rouge with everyone from the office party"
              error="Use 40 characters or fewer. This one has 57."
              onChange={noop}
            />
          </Rows>
        </Card>
        <FieldProblems
          problems={[
            {
              id: 'parts-long',
              label: 'Description',
              error: '40 characters or fewer (57).',
            },
          ]}
        />
      </State>
    </Part>
  );
}

function AmountsPart() {
  return (
    <Part id="amounts" title="Amount field and amount hero">
      <State name="MoneyField hero (Add expense, Refund)">
        <MoneyField label="Amount" currency="GBP" value="42.00" onChange={noop} />
      </State>
      <State name="A sum typed in it: the keys a phone's keypad lacks, and the total">
        <MoneyField label="Amount" currency="GBP" value="12.50+8" onChange={noop} />
      </State>
      <State name="Amount rows: filled, empty (the ask), typed wrong (listed under the card)">
        <Card id="parts-amounts" title="Payment">
          <Rows>
            <FieldRow
              id="parts-amount"
              label="Amount"
              inputMode="decimal"
              value="16.00"
              unit="GBP"
              onChange={noop}
            />
            <FieldRow
              id="parts-tip"
              label="Tip"
              inputMode="decimal"
              value=""
              unit="GBP"
              error="Enter an amount, for example 12.50"
              ask="Enter an amount"
              onChange={noop}
            />
            <FieldRow
              id="parts-tip-bad"
              label="Tip"
              inputMode="decimal"
              value="12.5.0"
              unit="GBP"
              error="Enter an amount, for example 12.50"
              onChange={noop}
            />
          </Rows>
        </Card>
        <FieldProblems
          problems={[{ id: 'parts-tip-bad', label: 'Tip', error: 'enter an amount like 12.50.' }]}
        />
      </State>
      <State name="AmountHero: owes, owed, settled">
        <div className="parts__stack">
          <AmountHero label="You owe the group" tone="owes">
            <Money text="−£ 16.00" />
          </AmountHero>
          <AmountHero label="You are owed" tone="owed">
            <Money text="£ 24.50" />
          </AmountHero>
          <AmountHero label="All settled" tone="settled" sub="Nothing to pay">
            <Money text="£ 0.00" />
          </AmountHero>
        </div>
      </State>
    </Part>
  );
}

function TransfersPart() {
  return (
    <Part id="transfers" title="Transfer card: TransferCard">
      <State name="Mine to pay and to receive, others' as muted lines, Settle up ›">
        <TransferCard
          label="Your transfers"
          title="You pay 1 · get 1"
          total="£ 52.10"
          action={{ to: '/group/settle', text: 'Settle up' }}
        >
          <TransferRow pays other="Ben" amount="£ 40.00" to="/group/settle" />
          <TransferRow pays={false} other="Chloe" amount="£ 12.10" to="/group/settle" />
          <OtherTransfer text="Dev → Ben · £ 8.00" to="/group/settle" />
        </TransferCard>
      </State>
      <State name="RoundGo, big: pay, receive">
        <div className="parts__line">
          <RoundGo kind="pay" big />
          <RoundGo kind="receive" big />
        </div>
      </State>
    </Part>
  );
}

function IconCardPart() {
  return (
    <Part id="icon-card" title="Icon card: IconCard">
      <State name="Nothing to settle">
        <IconCard
          id="parts-icon-card-settled"
          Icon={CheckIcon}
          title="Nothing to settle"
          text="Everyone is even."
          status
        />
      </State>
      <State name="Invite the others, with a CopyPill">
        <IconCard
          id="parts-icon-card-invite"
          Icon={LinkIcon}
          title="Invite the others"
          text="Send them the group link."
          note=""
        >
          <CopyPill text="balance.local/j/4F7K-9TQ2" label="Copy group link" onClick={noop} />
        </IconCard>
      </State>
    </Part>
  );
}

function FlagsPart() {
  return (
    <Part id="flags" title="Flag pills: FlagPills">
      <State name="One tone per reason">
        <FlagPills
          flags={[
            { key: 'total', look: 'total', text: 'Total is off by £ 1.20' },
            { key: 'unsure', look: 'unsure', text: 'Hard to read' },
            { key: 'twice', look: 'twice', text: 'Read twice?' },
            { key: 'differ', look: 'differ', text: 'Readers differ' },
            { key: 'llm', look: 'llm', text: 'Only the server found it' },
            { key: 'ocr', look: 'ocr', text: 'Only this device found it' },
          ]}
        />
      </State>
    </Part>
  );
}

function PillsPart() {
  return (
    <Part id="pills" title="Copy pill">
      <State name="LinkPill: tap to copy">
        <LinkPill
          link="balance.local/j/4F7K-9TQ2"
          label="Group link"
          copyLabel="Copy group link"
          copied="Link copied."
          copyFailed="Could not copy."
          hint="Anyone with the link can join."
        />
      </State>
    </Part>
  );
}

function NoticesPart() {
  return (
    <Part id="notices" title="Notices and errors">
      <State name="Notice: info, warning, error">
        <div className="parts__stack">
          <Notice>Rates are from 15 Dec.</Notice>
          <Notice tone="warning">2 changes are waiting to sync.</Notice>
          <Notice tone="error">Could not save. Try again.</Notice>
        </div>
      </State>
      <State name="UpdateCard: a new version, and one this device needs to sync">
        <div className="parts__stack">
          <UpdateCard toSync={false} />
          <UpdateCard toSync />
        </div>
      </State>
      <State name="FieldError (under a field or a form)">
        <FieldError>Ana and Ben: enter an amount, for example 12.50.</FieldError>
      </State>
    </Part>
  );
}

function EmptyPart() {
  return (
    <Part id="empty" title="Empty state">
      <State name="EmptyState (whole page)">
        <EmptyState
          icon={<ReceiptIcon className="icon" />}
          title="No expenses yet"
          text="Add the first one and Balance works out who owes whom."
          action={
            <button type="button" className="button button--secondary">
              Add expense
            </button>
          }
        />
      </State>
    </Part>
  );
}

function HeaderPart() {
  return (
    <Part id="header" title="Screen header">
      <State name="PageHeader: back, title, action">
        <PageHeader
          title="Categories"
          onBack={noop}
          action={
            <button
              type="button"
              className="icon-button icon-button--framed header-add"
              aria-label="Add"
            >
              <PlusIcon className="icon" />
            </button>
          }
        />
      </State>
    </Part>
  );
}

function ListPart() {
  return (
    <Part id="day-list" title="Day head and day gap">
      <State name="Dated list (Expenses, Activity)">
        <h3 className="text-meta day-head">Today</h3>
        <DayGap />
        <h3 className="text-meta day-head">Mon 14 Dec</h3>
      </State>
    </Part>
  );
}

function SearchPart() {
  return (
    <Part id="search" title="Search bar: SearchBar">
      <State name="A list's search (Activity), with its filters under it">
        <SearchBar
          label="Search activity"
          placeholder="Search activity"
          value=""
          onChange={() => undefined}
        >
          <Segments
            label="Filter activity"
            options={['all', 'expenses']}
            value="all"
            name={(k) => (k === 'all' ? 'All' : 'Expenses')}
            look="pills"
            onChange={() => undefined}
          />
        </SearchBar>
      </State>
    </Part>
  );
}

function DropAreaPart() {
  return (
    <Part id="drop-area" title="Drop area: DropArea">
      <State name="The start of a scan on a computer">
        <DropArea
          Icon={FileIcon}
          title="Drop photos or a PDF here"
          sub="or paste a screenshot with Ctrl+V"
          button="Choose files"
          onChoose={noop}
        />
      </State>
    </Part>
  );
}

function FooterPart() {
  return (
    <Part id="footer" title="Sticky form footer">
      <State name="Summary line and the action">
        <div className="parts__frame">
          <div className="form-actions">
            <p className="text-meta form-actions__summary">Split equally between 3 people</p>
            <button type="button" className="button button--block">
              Save expense
            </button>
          </div>
        </div>
      </State>
      <State name="Two buttons (Assign items of a saved receipt)">
        <div className="parts__frame">
          <div className="form-actions">
            <p className="text-meta form-actions__summary">4 items left. Not in balances yet.</p>
            <div className="button-row button-row--fill">
              <button type="button" className="button button--secondary">
                Split the rest
              </button>
              <button type="button" className="button">
                Done
              </button>
            </div>
          </div>
        </div>
      </State>
      <State name="A problem replaces the summary">
        <div className="parts__frame">
          <div className="form-actions">
            <p role="alert" className="text-meta form-actions__problem">
              Fix the fields marked in red.
            </p>
            <button type="button" className="button button--block">
              Save expense
            </button>
          </div>
        </div>
      </State>
    </Part>
  );
}

function SheetPart() {
  const modal = { rootRef: { current: null }, onKeyDown: noop };
  return (
    <Part id="sheet" title="Bottom sheet">
      <State name="BottomSheet: grab, title, ×, content">
        <div className="parts__frame parts__frame--sheet">
          <BottomSheet
            modal={modal}
            titleId="parts-sheet-title"
            title="Paid by"
            closeLabel="Close"
            portal={false}
            onClose={noop}
          >
            <Rows>
              {MEMBERS.slice(0, 3).map((m, i) => (
                <Row key={m} label={m}>
                  <MemberAvatar name={m} index={i} />
                </Row>
              ))}
            </Rows>
          </BottomSheet>
        </div>
      </State>
    </Part>
  );
}

function DropdownPart() {
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <Part id="dropdown" title="Dropdown: SelectRow, PickRow, Dropdown">
      <State name="Open under its row (Paid by, Period, Day of month)">
        <div className="parts__dropdown">
          <Card id="parts-dropdown" title="Paid by">
            <Rows>
              <Row label="Who paid" className="pick-row">
                <span className="pick-row__value" aria-hidden="true">
                  Ben ▾
                </span>
                <button
                  ref={trigger}
                  id="parts-dropdown-trigger"
                  type="button"
                  className="pick-row__input"
                  aria-expanded="true"
                >
                  Ben
                </button>
                <DropdownPanel triggerRef={trigger} onClose={noop}>
                  <DropdownList
                    id="parts-dropdown-trigger"
                    listId="parts-dropdown-list"
                    value="Ben"
                    options={MEMBERS}
                    name={(m) => m}
                    optionDisabled={(m) => m === 'Dev'}
                    onPick={noop}
                    onClose={noop}
                  />
                </DropdownPanel>
              </Row>
            </Rows>
          </Card>
        </div>
      </State>
    </Part>
  );
}

/** Every part by its id in docs/design/parts.json, in that order. */
function FieldBlockPart() {
  return (
    <Part id="field-block" title="Field with hint and error: FieldBlock">
      <State name="Hint, and a warning the input points to (a name like a member's)">
        <FieldBlock
          id="parts-block-name"
          label="Name"
          hint="As the others know them."
          notice={{ id: 'parts-block-alike', text: 'Looks like Ana, who is already in the group.' }}
        >
          {(aria) => (
            <input id="parts-block-name" className="input" defaultValue="Anna" {...aria} />
          )}
        </FieldBlock>
      </State>
      <State name="Error under the hint">
        <FieldBlock
          id="parts-block-date"
          label="Move-in date"
          error="Pick a day from 2000 to 2099."
        >
          {(aria) => (
            <input id="parts-block-date" className="input" defaultValue="1999-12-31" {...aria} />
          )}
        </FieldBlock>
      </State>
    </Part>
  );
}

function SheetActionsPart() {
  return (
    <Part id="sheet-actions" title="Sheet button row: SheetActions">
      <State name="Main action, then the way out">
        <SheetActions
          primary={{ label: 'Add member', onClick: noop }}
          secondary={{ label: 'Cancel', onClick: noop }}
        />
      </State>
      <State name="A delete, and a busy main action">
        <SheetActions
          primary={{ label: 'Delete photo', danger: true, onClick: noop }}
          secondary={{ label: 'Keep it', onClick: noop }}
        />
        <SheetActions
          primary={{ label: 'Saving…', disabled: true, onClick: noop }}
          secondary={{ label: 'Go back', disabled: true, onClick: noop }}
        />
      </State>
    </Part>
  );
}

function CodeCardPart() {
  return (
    <Part id="code-card" title="Code card: CodeCard">
      <State name="A sign-in code with its time left">
        <CodeCard id="parts-code" title="Sign-in code" code="K7P-4QX">
          <p role="status" className="field__hint">
            Works for 9:42
          </p>
        </CodeCard>
      </State>
      <State name="The check digits of a device code">
        <CodeCard id="parts-check" title="Check" code="482 913" />
      </State>
      <State name="A link as a QR code to scan">
        <CodeCard
          id="parts-scan"
          title="Scan to join"
          qr={{ link: '/g#t=demo&g=parts', label: 'QR code of the group link' }}
        />
      </State>
    </Part>
  );
}

function TickPart() {
  return (
    <Part id="tick" title="Round tick: Tick">
      <State name="Off and on (an item row on Assign items)">
        <div className="parts__line">
          <Tick on={false} />
          <Tick on />
        </div>
      </State>
    </Part>
  );
}

/** Three read lines over a stand-in for the receipt's picture. */
const READ_LINES = [
  { state: 'hover', y: 12 },
  { state: 'open', y: 52 },
  { state: 'place', y: 92 },
] as const;

function ReadLinePart() {
  return (
    <Part id="read-line" title="Read line: ReadLine">
      <State name="Hover, open (its place), place (its other places)">
        <svg className="parts__receipt" viewBox="0 0 320 132" width="320" height="132">
          {READ_LINES.map(({ state, y }) => (
            <ReadLine key={state} box={{ x: 16, y, w: 288, h: 28 }} state={state} />
          ))}
        </svg>
      </State>
      <State name="At rest">
        <svg className="parts__receipt" viewBox="0 0 320 52" width="320" height="52">
          <ReadLine box={{ x: 16, y: 12, w: 288, h: 28 }} />
        </svg>
      </State>
    </Part>
  );
}

function PanelPart() {
  return (
    <Part id="panel" title="Panel: Panel">
      <State name="Default: a heading and content that is not rows">
        <Panel as="section" aria-label="Totals">
          <h3 className="text-meta text-caps section-label">Totals</h3>
          <p className="parts__panel-text">Ana 12.40 · Ben 8.10 · Cleo 4.00</p>
        </Panel>
      </State>
      <State name='look="tight" (the compare view&apos;s readings)'>
        <Panel look="tight">
          <p className="parts__panel-text">On this device: 24.50</p>
        </Panel>
      </State>
      <State name="plain: the frame on the page colour">
        <Panel plain>
          <p className="parts__panel-text">Split the rest between everyone</p>
        </Panel>
      </State>
    </Part>
  );
}

function ReachRowPart() {
  return (
    <Part id="reach-row" title="Whole-row link: .reach-row">
      <State name="Rows that reach 8px past their text (hover tints the reach)">
        <Card id="parts-reach" title="Payments">
          {['Ana paid Ben', 'Cleo paid Dev'].map((line, i) => (
            <a key={line} className="reach-row parts__reach" href="#part-reach-row">
              <span>{line}</span>
              <span>{i === 0 ? '12.00' : '4.50'}</span>
            </a>
          ))}
        </Card>
      </State>
    </Part>
  );
}

function FootPagePart() {
  return (
    <Part id="foot-page" title="Page with a foot note: FootPage">
      <State name="The note at the foot of the window">
        <div className="parts__frame parts__frame--page">
          <FootPage note="Open a group link to join it.">
            <p className="parts__panel-text">Your groups</p>
          </FootPage>
        </div>
      </State>
    </Part>
  );
}

function PillActionsPart() {
  return (
    <Part id="pill-actions" title="Sheet pill buttons: PillActions">
      <State name="A filter sheet: Clear, then the main action">
        <PillActions
          way={{ label: 'Clear', onClick: noop }}
          main={{ label: 'Show 12', onClick: noop }}
        />
      </State>
      <State name="An edit sheet: the way out removes (red)">
        <PillActions
          way={{ label: 'Remove', danger: true, onClick: noop }}
          main={{ label: 'Save', onClick: noop }}
        />
      </State>
      <State name="A delete: the main action in the error fill; disabled">
        <div className="parts__stack">
          <PillActions
            way={{ label: 'Keep it', onClick: noop }}
            main={{ label: 'Delete', danger: true, onClick: noop }}
          />
          <PillActions main={{ label: 'Save', disabled: true, onClick: noop }} />
        </div>
      </State>
    </Part>
  );
}

function CheckMarkPart() {
  return (
    <Part id="check-mark" title="Check mark: CheckMark">
      <State name="Passed, failed, a warning, nothing to check (in its line's colour)">
        <p className="parts__check parts__check--ok">
          <CheckMark state="ok">Adds up to the printed total</CheckMark>
        </p>
        <p className="parts__check parts__check--bad">
          <CheckMark state="bad">Does not add up. Off by £1.04</CheckMark>
        </p>
        <p className="parts__check">
          <CheckMark state="warn">
            The lines come to £87.72, but the bill says £89.72. A long line wraps under its text.
          </CheckMark>
        </p>
        <p className="parts__check">
          <CheckMark state="idle">No printed total</CheckMark>
        </p>
      </State>
    </Part>
  );
}

const PARTS: Record<string, () => ReactNode> = {
  card: CardPart,
  list: PlainListPart,
  rows: RowsPart,
  'nav-rows': NavRowsPart,
  tabs: TabsPart,
  buttons: ButtonsPart,
  transfers: TransfersPart,
  'icon-card': IconCardPart,
  chips: ChipsPart,
  flags: FlagsPart,
  avatars: AvatarsPart,
  'person-rows': PersonRowsPart,
  fields: FieldsPart,
  'field-block': FieldBlockPart,
  amounts: AmountsPart,
  pills: PillsPart,
  notices: NoticesPart,
  empty: EmptyPart,
  header: HeaderPart,
  'day-list': ListPart,
  search: SearchPart,
  'drop-area': DropAreaPart,
  footer: FooterPart,
  sheet: SheetPart,
  'sheet-actions': SheetActionsPart,
  dropdown: DropdownPart,
  progress: ProgressPart,
  'code-card': CodeCardPart,
  tick: TickPart,
  'read-line': ReadLinePart,
  panel: PanelPart,
  'reach-row': ReachRowPart,
  'foot-page': FootPagePart,
  'pill-actions': PillActionsPart,
  'check-mark': CheckMarkPart,
  'detail-list': DetailListPart,
  'chat-bubble': ChatBubblePart,
};

function ChatBubblePart() {
  return (
    <Part id="chat-bubble" title="Chat bubble: ChatBubble">
      <State name="Someone else's, mine">
        <ul className="plain-list">
          <ChatBubble
            mine={false}
            beside={<MemberAvatar name="Ben" index={1} size="row" />}
            meta="Ben · 12 Nov 18:32"
          >
            The wine was only for Chloe and me. Should I change the split?
          </ChatBubble>
          <ChatBubble mine meta="12 Nov 18:40">
            Yes please, I had none of it.
          </ChatBubble>
        </ul>
      </State>
    </Part>
  );
}

function DetailListPart() {
  return (
    <Part id="detail-list" title="Detail list: DetailField">
      <State name="Plain, members, category">
        <dl className="detail-list">
          <DetailField label="Date">12 Nov</DetailField>
          <DetailField
            label="Paid by"
            lead={{
              kind: 'members',
              members: [
                { id: 'ana', name: 'Ana', tone: 0 },
                { id: 'ben', name: 'Ben', tone: 1 },
              ],
            }}
          >
            Ana and Ben
          </DetailField>
          <DetailField label="Category" lead={{ kind: 'category', visual: FOOD }}>
            Eating out
          </DetailField>
        </dl>
      </State>
    </Part>
  );
}

function ProgressPart() {
  return (
    <Part id="progress" title="Progress bar: ProgressBar">
      <State name="Sending, with the count under it (restore, import)">
        <ProgressBar
          label="Restore progress"
          max={131}
          value={121}
          status="Sending the photos: 121 of 131."
        />
      </State>
      <State name="Length not known yet (making the group, reading a receipt)">
        <ProgressBar label="Making the new group" status="Making the new group." />
      </State>
      <State name="Thin, beside text (the reader download)">
        <div className="text-meta scan__reader">
          <ProgressBar
            label="Reader 13 of 21 MB"
            value={62}
            size="thin"
            className="scan__reader-bar"
          />
          <span>Reader 13 of 21 MB</span>
        </div>
      </State>
    </Part>
  );
}

/** The gallery: every part, or only `only` (`?part=<id>`, for one canvas board at a time). */
export function Parts({ only, asset = false }: { only?: string | null; asset?: boolean }) {
  const shown = Object.entries(PARTS).filter(([id]) => only == null || id === only);
  return (
    <main className={asset ? 'parts parts--assets' : 'parts'}>
      {shown.map(([id, Draw]) => (
        <Draw key={id} />
      ))}
    </main>
  );
}
