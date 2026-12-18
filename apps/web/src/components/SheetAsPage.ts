import { createContext } from 'react';

/**
 * True where a sheet is drawn as a page instead (More's Group PIN, Group link, Leave and Delete
 * beside the More list on a wide window, screens/settings/SheetPage.tsx): `BottomSheet` draws
 * the screen's bar and content in the page, and `useModal` neither holds focus nor stops the page
 * from scrolling.
 */
export const SheetAsPage = createContext(false);
