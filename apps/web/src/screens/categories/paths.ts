/** Routes of the category pages (gap 97). */
export const CATEGORIES_PATH = '/more/categories';
export const NEW_CATEGORY_PATH = `${CATEGORIES_PATH}/new`;
export const categoryPath = (id: string) => `${CATEGORIES_PATH}/${id}`;
export const categoryEditPath = (id: string) => `${CATEGORIES_PATH}/${id}/edit`;
