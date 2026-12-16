/** Strings of the categories screen and the category picker (F15-A2). Merged as `categories`. */
export const categories = {
  loading: 'Loading categories.',
  addSub: 'Add a sub-category',
  addSubTo: (parent: string) => `Add a sub-category to ${parent}`,
  /** A sub-category with its parent, for lists, the activity log, and budgets (D37). */
  path: (parent: string, name: string) => `${parent} › ${name}`,
  icon: 'Icon',
  added: (name: string) => `The category ${name} was added.`,
  saved: (name: string) => `The category ${name} was saved.`,
  errorName: (max: number) => `Enter a name. Use 1 to ${max} characters.`,
  errorChars: 'The text has a hidden or special character. Remove it and try again.',
  errorDuplicate: 'A category already has this name. Use another name.',
  archivedOption: (name: string) => `${name} (archived)`,
  /** The category pages (gap 97, boards Categories, CategoryDetail, CategoryBudget). */
  pages: {
    newCategory: 'New',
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
    /** The Category card and its sheet (card-reuse sheet 17). */
    category: 'Category',
    categories: 'Categories',
    choose: 'Choose a category',
    chooseHint: 'Pick one, or add a new one',
    chooseError: 'Choose a category, or add a new one.',
    newMeta: 'New · colour picked for you',
    colourOf: (name: string) => `${name}’s colour`,
    subName: 'Sub-category',
    topLevel: 'Top level',
    topLevelMeta: 'Tap to put it inside another',
    subPlaceholder: 'Optional, e.g. Takeaway',
    namePlaceholder: 'e.g. Day trips',
    search: 'Search',
    addNew: 'Add new category',
    details: 'Details',
    add: 'Add',
    addHint: 'You can add a sub-category inside it next.',
    create: 'Create category',
    createSub: 'Create sub-category',
    createBoth: 'Create both',
    deleteLabel: (name: string) => `Delete ${name}`,
    confirmDelete: (name: string) =>
      `Delete ${name}? Past expenses keep it, and you can restore it from Deleted.`,
    confirmDeleteParent: (name: string) =>
      `Delete ${name} and its sub-categories? Past expenses keep them, and you can restore it from Deleted.`,
    confirmYes: 'Delete category',
    deletedNotice: (name: string) => `The category ${name} was deleted.`,
  },
  /** The budget sheets (boards CategoryBudget, CategoriesGroupBudget). Monthly only. */
  budgetSheet: {
    title: (name: string) => `${name} budget`,
    intro: (name: string) => `A monthly limit for ${name}. Its sub-categories count towards it.`,
    groupIntro:
      'A monthly limit for everything the group spends. Category budgets are set on each category.',
    perMonth: 'a month',
    shows: (spent: string, budget: string, budgetAgain: string) =>
      `Shows in By category on Summary: ${spent} of ${budget} this month. The year view uses 12 × ${budgetAgain}.`,
    groupShows: (spent: string, budget: string) =>
      `Shows at the top of By category on Summary: ${spent} of ${budget}.`,
    save: 'Save budget',
  },
  /** Category field and its list of categories in a sheet. */
  parentLocked: 'Has sub-categories, so it stays top level',
  picker: {
    /** Name of the field's button: "Category: Utilities › Electricity, change". */
    trigger: (legend: string, name: string) => `${legend}: ${name}, change`,
    chooser: (legend: string) => `${legend}: choose one`,
    noMatch: 'No category has this name.',
    /** Last chip of the Add expense row (board AddExpense): opens the sheet with every category. */
    searchOrCreate: 'Search or create',
    /** Tag on a group's own top-level category in the sheet. */
    custom: 'Custom',
    noneCalled: (name: string) => `No category called “${name}” yet.`,
    create: (name: string) => `Create “${name}”`,
    manage: 'Edit or remove categories in More › Categories.',
    moreLabel: 'More categories',
  },
} as const;
