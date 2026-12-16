/** Strings of the categories screen and the category picker (F15-A2). Merged as `categories`. */
export const categories = {
  title: 'Categories',
  moreLink: 'Categories',
  loading: 'Loading categories.',
  addSub: 'Add a sub-category',
  addSubTo: (parent: string) => `Add a sub-category to ${parent}`,
  parentLocked: 'This category has sub-categories, so it stays a top-level category.',
  /** A sub-category with its parent, for lists, the activity log, and budgets (D37). */
  path: (parent: string, name: string) => `${parent} › ${name}`,
  name: 'Name',
  icon: 'Icon',
  added: (name: string) => `The category ${name} was added.`,
  saved: (name: string) => `The category ${name} was saved.`,
  errorName: (max: number) => `Enter a name. Use 1 to ${max} characters.`,
  errorChars: 'The text has a hidden or special character. Remove it and try again.',
  errorDuplicate: 'A category already has this name. Use another name.',
  errorFailed: 'The change was not saved. Try again.',
  archivedOption: (name: string) => `${name} (archived)`,
  /** The category pages (gap 97, boards Categories, CategoryDetail, CategoryBudget). */
  pages: {
    newCategory: 'New',
    newLabel: 'New category',
    groupBudget: 'Group budget',
    wholeGroup: 'Whole group',
    yourCategories: 'Your categories',
    builtIn: 'Built in',
    builtInHint:
      'Built-in categories can’t be renamed, but you can give them a budget and sub-categories.',
    noOwn: 'No categories of your own yet.',
    join: (a: string, b: string) => `${a} · ${b}`,
    aMonth: (amount: string) => `${amount} a month`,
    used: (budget: string, spent: string) => `${budget} · ${spent} used`,
    subCount: (n: number) => (n === 1 ? '1 sub-category' : `${n} sub-categories`),
    inParent: (parent: string) => `in ${parent}`,
    yours: 'yours',
    noBudget: 'no budget',
    noBudgetYet: 'No budget',
    /** Detail head: "built in · €15.60 this month". */
    builtInLine: (spent: string) => `built in · ${spent} this month`,
    budgetHeading: 'Budget',
    monthlyBudget: 'Monthly budget',
    notSet: 'Not set',
    budgetMeta: (budget: string, spent: string, rest: string) =>
      `${budget} · ${spent} used, ${rest}`,
    left: (amount: string) => `${amount} left`,
    over: (amount: string) => `${amount} over`,
    subsHeading: 'Sub-categories',
    subBuiltIn: 'built in',
    subsHint: (parent: string) =>
      `Sub-categories use ${parent}’s colour and count towards its budget.`,
    notFound: 'This category is not in the group.',
    /** Detail head of your own category: "yours · €86.50 this month". */
    yoursLine: (spent: string) => `yours · ${spent} this month`,
    edit: 'Edit',
    editLabel: (name: string) => `Edit ${name}`,
    /** Deleted section (gap 103, board CategoriesDeleted). */
    deletedHeading: (n: number) => `Deleted · ${n}`,
    deletedHint:
      'Deleting a category keeps it on past expenses. It goes here, and you can restore it.',
    deleted: 'deleted',
    deletedOn: (day: string) => `deleted ${day}`,
    onExpenses: (n: number) => (n === 1 ? 'on 1 expense' : `on ${n} expenses`),
    restore: 'Restore',
    restoreLabel: (name: string) => `Restore ${name}`,
    restored: (name: string) => `The category ${name} was restored.`,
    restoreFailed: 'The category could not be restored. Try again.',
    /** The limit (gap 104, board CategoriesLimit). */
    limitHeading: (n: number, max: number) => `Your categories · ${n} of ${max}`,
    limitNote: (max: number) =>
      `You’ve reached ${max} categories. Delete one you don’t use to add another.`,
  },
  /** The category editor (gaps 99–102, boards CategoryEdit, CategoryNew). */
  editor: {
    newTitle: 'New category',
    namePlaceholder: 'e.g. Day trips',
    inside: 'Inside',
    topLevel: 'Top level',
    more: 'More…',
    moreLabel: 'More parents',
    headNewTop: 'top level · colour picked for you',
    headNewIn: (parent: string) => `in ${parent} · ${parent}’s colour`,
    headTop: 'top level · yours',
    headIn: (path: string) => `${path} · yours`,
    create: 'Create category',
    save: 'Save',
    delete: 'Delete',
    deleteLabel: (name: string) => `Delete ${name}`,
    confirmDelete: (name: string) =>
      `Delete ${name}? Past expenses keep it, and you can restore it from Deleted.`,
    confirmDeleteParent: (name: string) =>
      `Delete ${name} and its sub-categories? Past expenses keep them, and you can restore it from Deleted.`,
    confirmYes: 'Delete category',
    confirmNo: 'Keep it',
    deletedNotice: (name: string) => `The category ${name} was deleted.`,
  },
  /** The budget sheets (boards CategoryBudget, CategoriesGroupBudget). Monthly only. */
  budgetSheet: {
    title: (name: string) => `${name} budget`,
    groupTitle: 'Group budget',
    intro: (name: string) => `A monthly limit for ${name}. Its sub-categories count towards it.`,
    groupIntro:
      'A monthly limit for everything the group spends. Category budgets are set on each category.',
    amount: 'Amount',
    perMonth: 'a month',
    shows: (spent: string, budget: string, budgetAgain: string) =>
      `Shows in By category on Summary: ${spent} of ${budget} this month. The year view uses 12 × ${budgetAgain}.`,
    groupShows: (spent: string, budget: string) =>
      `Shows at the top of By category on Summary: ${spent} of ${budget}.`,
    remove: 'Remove',
    save: 'Save budget',
    close: 'Close',
  },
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
    /** Last chip of the Add expense row (board AddExpense): opens the sheet with every category. */
    searchOrCreate: 'Search or create',
    suggestedHeading: 'Suggested',
    /** Tag on a group's own top-level category in the sheet. */
    custom: 'Custom',
    noneCalled: (name: string) => `No category called “${name}” yet.`,
    newCategory: 'New category',
    create: (name: string) => `Create “${name}”`,
    manage: 'Edit or remove categories in More › Categories.',
    more: 'More…',
    moreLabel: 'More categories',
  },
} as const;
