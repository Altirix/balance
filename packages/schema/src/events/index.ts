import { attachmentEventBodies } from './attachment';
import { budgetEventBodies } from './budget';
import { categoryEventBodies } from './category';
import { commentEventBodies } from './comment';
import { expenseEventBodies } from './expense';
import { groupEventBodies } from './group';
import { itemNameEventBodies } from './item-name';
import { logEventBodies } from './log';
import { memberEventBodies } from './member';
import { presetEventBodies } from './preset';
import { recurringEventBodies } from './recurring';
import { settlementEventBodies } from './settlement';

export * from './attachment';
export * from './budget';
export * from './category';
export * from './comment';
export * from './common';
export * from './expense';
export * from './group';
export * from './item-name';
export * from './log';
export * from './member';
export * from './preset';
export * from './recurring';
export * from './settlement';

/** All event body schemas, one for each event type in the catalogue. */
export const eventBodies = [
  ...groupEventBodies,
  ...memberEventBodies,
  ...expenseEventBodies,
  ...settlementEventBodies,
  ...presetEventBodies,
  ...recurringEventBodies,
  ...categoryEventBodies,
  ...attachmentEventBodies,
  ...budgetEventBodies,
  ...commentEventBodies,
  ...itemNameEventBodies,
  ...logEventBodies,
] as const;
