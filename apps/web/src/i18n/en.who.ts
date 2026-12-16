/**
 * Strings of "Who are you?" (boards Join, JoinAddMe, JoinAddMeError, JoinNoMatch,
 * JoinFromSettings). Merged into `en` as `screens.whoAreYou`.
 */
export const whoAreYou = {
  titleStart: 'Who are ',
  titleEnd: '?',
  opened: (group: string) => `You opened the group ${group}`,
  changeEyebrow: 'Change who you are',
  hint: 'Tap your name. This device remembers it.',
  people: (n: number) => `${n} people in this group.`,
  youAreNow: (name: string) => `You are ${name} on this device. Tap another name to switch.`,
  memberSince: (date: string) => `Member since ${date}`,
  lockedHint: 'Linked to an account. Sign in to use it.',
  memberLocked: (name: string) => `${name}, linked to an account`,
  memberLabel: (name: string, date: string) => `${name}, member since ${date}`,
  filterLabel: 'Find your name',
  filterNone: (query: string) => `No one called “${query}” in this group.`,
  notListed: "I'm not listed",
  notListedSub: 'Add me to the group',
  notListedLabel: 'I am not listed. Add me to the group',
  addNamed: (name: string) => `Add “${name}” to the group`,
  addNamedSub: 'Not in the list? Add yourself',
  addNamedLabel: (name: string) => `Add ${name} to the group`,
  addTitle: 'Add me to the group',
  nameHint: 'This is how the group will see you.',
  add: 'Add me',
  nameTaken: (name: string, withArticle: string) =>
    `There is already ${withArticle} in this group. If that is you, tap ${name} above. ` +
    `If not, add a surname or initial, like “${name} S”.`,
  errorName: (max: number) => `Enter your name. Use 1 to ${max} characters.`,
  errorNameChars: 'Your name has a hidden or special character. Remove it and try again.',
  errorFailed: 'Could not save your choice on this device. Try again.',
  foot: 'Only this device stores your choice. You can change it in Settings.',
  footChange: 'Switching only changes this device. Nothing in the group changes.',
} as const;
