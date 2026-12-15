/** Assign items copy that loads with the screen (`en.lazy.ts`): its Charges card and Who had it. */
export const assign = {
  charges: 'Charges',
  // The people on an item (boards ScanItemsWho, WhoAdd, Preset, BigAdd, BigSheet).
  who: {
    title: 'Who had it',
    rows: 'People who had it',
    add: 'Add a person',
    lead: 'Add:',
    addOneLabel: (name: string) => `Add ${name} to this item`,
    remove: (name: string) => `Take ${name} off this item`,
    count: (name: string) => `How many ${name} had`,
    less: (name: string) => `One fewer for ${name}`,
    more: (name: string) => `One more for ${name}`,
    notHad: (n: number) =>
      n === 1 ? '1 member did not have it.' : `${n} members did not have it.`,
    everyoneNot: 'Everyone not on this item',
  },
};
