/** Strings of the categories screen and the category picker (F15-A2). Merged as `categories`. */
export const categories = {
  title: 'Categories',
  moreLink: 'Categories',
  loading: 'Loading categories.',
  intro:
    'Add your own categories and sub-categories. They show in the expense form and in the summaries.',
  defaultsHeading: 'Default categories',
  defaultsHint:
    'Every group has these. They cannot be changed, but you can add your own sub-categories to them.',
  defaultsList: 'Default categories',
  customHeading: 'Your categories',
  customList: 'Custom categories of this group',
  customEmpty: 'No custom categories yet.',
  archivedHeading: 'Archived categories',
  archivedList: 'Archived categories of this group',
  archivedHint: 'Old expenses keep an archived category. New expenses cannot use it.',
  add: 'Add category',
  addHeading: 'New category',
  addSub: 'Add a sub-category',
  addSubTo: (parent: string) => `Add a sub-category to ${parent}`,
  addSubHeading: (parent: string) => `New sub-category of ${parent}`,
  subList: (parent: string) => `Sub-categories of ${parent}`,
  parent: 'Parent category',
  parentNone: 'None: a top-level category',
  parentHint: 'A sub-category counts in its parent in the summaries and budgets. One level only.',
  parentLocked: 'This category has sub-categories, so it stays a top-level category.',
  /** A sub-category with its parent, for lists, the activity log, and budgets (D37). */
  path: (parent: string, name: string) => `${parent} › ${name}`,
  editHeading: (name: string) => `Edit ${name}`,
  name: 'Name',
  nameHint: 'For example: Pets',
  icon: 'Icon',
  iconHint:
    'Pick one. Without one, a sub-category shows its parent’s icon and a top-level category a tag.',
  /** An emoji an older group stored, shown as the first tile of the icon grid. */
  iconEmoji: (emoji: string) => `Current icon ${emoji}`,
  save: 'Save category',
  cancel: 'Cancel',
  edit: (name: string) => `Edit ${name}`,
  manage: 'Manage this category',
  archive: (name: string) => `Archive ${name}`,
  archiveShort: 'Archive',
  confirmArchive: (name: string) =>
    `Archive ${name}? Old expenses keep it, but it leaves the category list.`,
  confirmArchiveParent: (name: string) =>
    `Archive ${name}? Old expenses keep it, but it and its sub-categories leave the category list.`,
  confirmYes: 'Archive category',
  confirmNo: 'Keep it',
  added: (name: string) => `The category ${name} was added.`,
  saved: (name: string) => `The category ${name} was saved.`,
  archived: (name: string) => `The category ${name} was archived.`,
  limit: (max: number) => `A group can have ${max} categories of its own. Archive one first.`,
  errorName: (max: number) => `Enter a name. Use 1 to ${max} characters.`,
  errorChars: 'The text has a hidden or special character. Remove it and try again.',
  errorDuplicate: 'A category already has this name. Use another name.',
  errorFailed: 'The change was not saved. Try again.',
  archivedOption: (name: string) => `${name} (archived)`,
  /** Category field and its list of categories in a sheet. */
  picker: {
    /** Name of the field's button: "Category: Utilities › Electricity, change". */
    trigger: (legend: string, name: string) => `${legend}: ${name}, change`,
    chooser: (legend: string) => `${legend}: choose one`,
    close: 'Close',
    search: 'Search categories',
    noMatch: 'No category has this name.',
    /** Mark by the label while the app chose the category from the description (D41). */
    suggested: 'Suggested',
  },
} as const;
