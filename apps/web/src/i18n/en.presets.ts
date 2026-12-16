/** Strings of the preset screens and the preset parts of the expense form (F07). */
export const presets = {
  loading: 'Loading presets.',
  listLabel: 'Presets of this group',
  empty: 'No presets. Save a split to make one.',
  emptyAction: 'Add an expense',
  emptyHint: 'In the split editor, choose Shares, then Save as preset.',
  edit: (name: string) => `Edit ${name}`,
  remove: (name: string) => `Delete ${name}`,
  manage: 'Manage this preset',
  methodPercent: 'Percent',
  percentRow: (name: string, percent: string) => `${name} ${percent}%`,
  weightRow: (name: string, weight: string) => `${name} ${weight}`,
  confirmDelete: (name: string) =>
    `Delete the preset ${name}? Expenses that used it keep their split.`,
  confirmYes: 'Delete preset',
  deleted: (name: string) => `The preset ${name} was deleted.`,
  saved: (name: string) => `The preset ${name} was saved.`,
  back: 'Back to presets',
  form: {
    titleEdit: 'Edit preset',
    nameHint: 'For example: Rent 60/40',
    membersList: 'Members in the preset',
    include: (name: string) => `Include ${name}`,
    percentLabel: (name: string) => `${name}: percent`,
    weightLabel: (name: string) => `${name}: shares`,
    unitPercent: '%',
    fieldInvalidPercent: 'Enter a percent from 0 to 100.',
    fieldInvalidWeight: 'Enter a number of shares, 0 or more.',
    errorName: (max: number) => `Enter a name. Use 1 to ${max} characters.`,
    errorChars: 'The name has a hidden or special character. Remove it and try again.',
    errorDuplicate: 'A preset already has this name. Use another name.',
    errorSplit: 'Fix the split first.',
    fixErrors: 'Fix the problems above, then save.',
    notFound: 'This preset was not found. It may have been deleted.',
  },
  /** Reasons that only presets have. Split codes use the messages of the expense split. */
  issues: {
    PRESET_NAME_INVALID: 'The name is not valid.',
    PRESET_METHOD_UNSUPPORTED: 'A preset can use Percent or Weight only.',
    NO_ACTIVE_MEMBERS: 'Nobody is active on this date.',
  },
  issueFallback: 'This split cannot be saved as a preset.',
  /** Preset picker in the expense form. */
  picker: {
    none: 'No preset',
    /** Name of the button that opens the list: "Preset: Rent. Change". */
    trigger: (name: string) => `Preset: ${name}. Change`,
    editedNote: (name: string) =>
      `You changed the split from the preset ${name}. Choose the preset again to reset it.`,
    memberDropped: (name: string, date: string) =>
      `${name} is not active on ${date} and was left out of the split.`,
    percentRescaled: 'The percents were scaled so that they add up to 100%.',
    fallbackEqual:
      'No member of this preset is active on this date. The split is equal among the members who are active.',
    cannotApply:
      'This preset does not fit this expense. Pick another preset or edit the split by hand.',
    noActive: 'Nobody is active on this date, so the preset cannot fill the split.',
    warningsLabel: 'Preset notes',
    lineEqualAll: 'Equal · all members',
    lineEqual: (count: number) => `Equal · ${count} people`,
    lineNamed: (rows: string) => `Shares · ${rows}`,
    lineRatio: (values: readonly string[]) => `Shares · ${values.join(' : ')}`,
    namedRow: (name: string, value: string) => `${name} ${value}`,
    saveSplit: '+ Save this split as a preset…',
  },
  /** "Save as preset" in the split editor. */
  saveAs: {
    button: 'Save as preset',
    nameLabel: 'Preset name',
    nameHint: 'Saves this split for the whole group.',
    saved: (name: string) => `The preset ${name} was saved.`,
    unavailable: 'Only a Shares split can be saved as a preset.',
  },
} as const;
