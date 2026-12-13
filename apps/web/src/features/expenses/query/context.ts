import type { ProjectionState } from '@balance/core';
import { allCategoryOptions } from '../../categories/view';
import type { QueryCategory, QueryContext, QueryMember } from './model';
import { handleOf } from './read';

/**
 * Handles of the members: the first name (`ines`), or the first name and the first letter of the
 * next name when two share a first name (`ines.s`), or the whole name when that still clashes.
 * Archived members keep a handle, so old expenses stay searchable.
 */
export function memberHandles(members: readonly { id: string; name: string }[]): QueryMember[] {
  const words = members.map((m) =>
    handleOf(m.name)
      .split('-')
      .filter((w) => w !== ''),
  );
  const first = words.map((w) => w[0] ?? '');
  const count = (list: readonly string[], value: string) => list.filter((v) => v === value).length;
  const second = words.map((w, i) => {
    const name = first[i] ?? '';
    if (count(first, name) === 1) return name;
    const initial = w[1]?.[0];
    return initial === undefined ? name : `${name}.${initial}`;
  });
  return members.map((m, i) => {
    const short = second[i] ?? '';
    const handle = count(second, short) === 1 && short !== '' ? short : handleOf(m.name);
    return { id: m.id, name: m.name, handle };
  });
}

/** Categories with handles: the label (`eating-out`), or `parent.label` when two share it. */
function categoryHandles(state: ProjectionState): QueryCategory[] {
  const options = allCategoryOptions(state);
  const labels = options.map((o) => handleOf(o.label));
  const labelOf = new Map(options.map((o) => [o.id, o.label]));
  return options.map((o, i) => {
    const own = labels[i] ?? '';
    const clash = labels.filter((l) => l === own).length > 1;
    const parent = o.parentId === null ? undefined : labelOf.get(o.parentId);
    return {
      id: o.id,
      label: o.label,
      parentId: o.parentId,
      handle: clash && parent !== undefined ? `${handleOf(parent)}.${own}` : own,
    };
  });
}

/** What the search needs from the group: members, categories, today, who this device is. */
export function queryContextOf(state: ProjectionState, meId: string, today: string): QueryContext {
  const members = Object.values(state.members).map((m) => ({ id: m.id, name: m.data.name }));
  return {
    today,
    meId,
    members: memberHandles(members),
    categories: categoryHandles(state),
    currency: state.group?.data.base_currency ?? 'EUR',
  };
}
