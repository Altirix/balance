import { useCallback, useRef, useState } from 'react';
import type { PresetRecord } from '@balance/core';
import { AddRow, Card, Row, Rows } from '../../components/Card';
import { CloseIcon } from '../../components/icons';
import { MemberAvatar } from '../../components/MemberAvatar';
import { MemberChip } from '../../components/MemberChip';
import {
  countOf,
  presetOnLine,
  toggleAssignee,
  withCount,
  withoutPerson,
  withPeople,
  withPreset,
} from '../../features/expenses/item-people';
import type { MemberOption } from '../../features/expenses/members';
import type { ItemLineDraft } from '../../features/expenses/split-draft';
import { presetLine } from '../../features/presets';
import { t } from '../../i18n';
import PresetMenu from '../presets/PresetMenu';
import { AddChips } from './AddChips';
import { CountStepper } from './ItemSheet';
import { DropdownPanel } from '../../components/Dropdown';

interface WhoHadItProps {
  id: string;
  line: ItemLineDraft;
  /** The quantity of the item: past one, each person has − n +. */
  quantity: number;
  /** Everyone who can have the item, in group order. */
  members: readonly MemberOption[];
  tones: ReadonlyMap<string, number>;
  presets: readonly PresetRecord[];
  onPatch: (patch: Pick<ItemLineDraft, 'assignees' | 'weights'>) => void;
  /** On a wide window: every member is a chip, on or off, with no "Add a person" step. */
  chips?: boolean;
}

/**
 * "Who had it" in the item sheet (boards ScanItemsWho, WhoAdd, Preset, BigAdd, BigSheet): only
 * the people who had the item. With more than one of it, or two people or more, each has − n +
 * and − at 1 takes them off; one person on a single item has a × instead. "Add a person" opens
 * chips, past three "All N members…". A preset shares the item as it splits. On a wide window
 * (board ScanItemsDeskItem) every member is a chip, one tap on or off, and the rows show only to
 * count.
 */
export function WhoHadIt(props: WhoHadItProps) {
  const { line, members } = props;
  const w = t.assign.who;
  const order = members.map((m) => m.id);
  const on = members.filter((m) => line.assignees.includes(m.id));
  const addable = members.filter((m) => !line.assignees.includes(m.id));
  const counting = props.quantity > 1 || on.length > 1;
  const [menu, setMenu] = useState(false);
  const closeMenu = useCallback(() => setMenu(false), []);
  const pillRef = useRef<HTMLButtonElement>(null);
  const live = presetOnLine(line, props.presets, order);
  const hasPresets = props.presets.length > 0 && members.length > 1;
  return (
    <Card
      id={props.id}
      title={w.title}
      action={
        hasPresets ? (
          <button
            type="button"
            className="split-card__preset split-card__preset--plain"
            aria-label={t.presets.picker.trigger(live?.data.name ?? t.presets.picker.none)}
            aria-expanded={menu}
            ref={pillRef}
            onClick={() => setMenu(!menu)}
          >
            {live?.data.name ?? t.common.preset} <span aria-hidden="true">▾</span>
          </button>
        ) : undefined
      }
    >
      {menu ? (
        <DropdownPanel triggerRef={pillRef} className="preset-menu" onClose={closeMenu}>
          <ItemPresets
            {...props}
            order={order}
            chosenId={live?.id ?? null}
            onDone={() => setMenu(false)}
          />
        </DropdownPanel>
      ) : null}
      {props.chips === true ? (
        <div role="group" aria-label={w.rows} className="item-who__chips">
          {members.map((m) => (
            <MemberChip
              key={m.id}
              name={m.name}
              tone={props.tones.get(m.id) ?? 0}
              aria-pressed={line.assignees.includes(m.id)}
              onClick={() => props.onPatch(toggleAssignee(line, m.id, order))}
            />
          ))}
        </div>
      ) : null}
      {/* With nobody yet the card is just "Add a person", with no line over it. */}
      {on.length === 0 || (props.chips === true && !counting) ? null : (
        <Rows label={w.rows}>
          {on.map((m) => (
            <Row
              key={m.id}
              className="item-who"
              label={
                <>
                  <MemberAvatar name={m.name} index={props.tones.get(m.id) ?? 0} />
                  {m.name}
                </>
              }
            >
              {counting ? (
                <CountStepper
                  count={countOf(line, m.id)}
                  label={w.count(m.name)}
                  lessLabel={w.less(m.name)}
                  moreLabel={w.more(m.name)}
                  min={0}
                  onChange={(n) => props.onPatch(withCount(line, m.id, n))}
                />
              ) : (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={w.remove(m.name)}
                  onClick={() => props.onPatch(withoutPerson(line, m.id))}
                >
                  <CloseIcon className="icon" />
                </button>
              )}
            </Row>
          ))}
        </Rows>
      )}
      {props.chips === true ? null : (
        <AddPeople
          addable={addable}
          everyone={members.length}
          tones={props.tones}
          onAdd={(ids) => props.onPatch(withPeople(line, ids, order))}
        />
      )}
    </Card>
  );
}

/** "Add a person", then a chip per person who did not have it. */
function AddPeople(props: {
  addable: readonly MemberOption[];
  everyone: number;
  tones: ReadonlyMap<string, number>;
  onAdd: (ids: readonly string[]) => void;
}) {
  const w = t.assign.who;
  const [open, setOpen] = useState(false);
  if (props.addable.length === 0) return null;
  if (!open) return <AddRow label={w.add} onClick={() => setOpen(true)} />;
  return (
    <AddChips
      members={props.addable}
      everyone={props.everyone}
      counts={new Map()}
      tones={props.tones}
      label={w.add}
      lead={w.lead}
      chipLabel={w.addOneLabel}
      texts={{ title: w.title, lead: w.notHad, everyone: w.everyoneNot, foot: null }}
      onAdd={props.onAdd}
    />
  );
}

/** The preset list: one tap shares the item as the preset splits. */
function ItemPresets(
  props: WhoHadItProps & { order: readonly string[]; chosenId: string | null; onDone: () => void },
) {
  const { line, order, presets } = props;
  const nameOf = (id: string) => props.members.find((m) => m.id === id)?.name ?? '?';
  return (
    <PresetMenu
      presets={presets}
      chosenId={props.chosenId}
      lineOf={(preset) => presetLine(preset, nameOf, order)}
      onChoose={(id) => {
        props.onDone();
        const preset = presets.find((p) => p.id === id);
        const patch = preset === undefined ? null : withPreset(line, preset, order);
        if (patch !== null) props.onPatch(patch);
      }}
      onSave={null}
      canSave={false}
    />
  );
}
