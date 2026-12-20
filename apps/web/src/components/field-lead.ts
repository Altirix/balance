import type { CategoryVisual } from './category-visual';

/** What leads a detail field's value (DetailField): the category's tile, or members' avatars. */
export type FieldLead =
  | { kind: 'category'; visual: CategoryVisual }
  | { kind: 'members'; members: readonly { id: string; name: string; tone: number }[] };
