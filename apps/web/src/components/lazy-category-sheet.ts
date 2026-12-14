import { lazy } from 'react';

/** The category sheet, loaded when first opened: it stays out of the start bundle. */
export const LazyCategorySheet = lazy(() =>
  import('./CategorySheet').then((m) => ({ default: m.CategorySheet })),
);
