/**
 * When the chats stand beside the open chat, and how wide they are.
 *
 * Two questions, kept apart. Whether this device opens a chat as the detail
 * of the chats screen (beside the list when there is room, in its place when
 * not) is fixed for the device: an iPad, an iPhone that unfolds, or an
 * Android tablet. Whether there is room is the window's width, which on an
 * iPhone Duo changes with every fold. Because the open chat is a selection
 * rather than a pushed screen, folding and unfolding only change the width,
 * and the chat, its draft and its scroll stay where they were.
 */

/** iPhones that unfold into a screen with room for the chats beside a chat. */
const FOLDABLE_MODELS: ReadonlySet<string> = new Set([
  'iPhone19,4', // iPhone Duo: a 466 pt cover screen, 669 × 951 pt open
]);

export function isFoldableModel(modelId: string | null): boolean {
  return modelId !== null && FOLDABLE_MODELS.has(modelId);
}

/** Android's own tablet cut (`sw600dp`), in dp, on the window's shorter side. */
export const TABLET_MIN_SIDE = 600;

/**
 * Whether this device opens chats in place — the detail of the chats screen
 * instead of a pushed screen — so that rotation, folding and window resizing
 * never lose the open chat.
 *
 * On iOS the device class decides: an iPad, or a phone that unfolds. On
 * Android nothing else would ever open a chat in place, so a tablet does; a
 * phone in landscape is wider than the breakpoint but is no tablet, hence the
 * shorter side, which rotation does not change.
 */
export function isSplitDeviceClass(
  platform: string,
  isPad: boolean,
  foldable: boolean,
  window: { readonly width: number; readonly height: number }
): boolean {
  if (platform === 'ios') return isPad || foldable;
  return platform === 'android' && Math.min(window.width, window.height) >= TABLET_MIN_SIDE;
}

export interface SplitSizes {
  /** The narrowest window that shows two columns. */
  breakpoint: number;
  /** The sidebar's width from `fullSidebarFrom` up. */
  sidebar: number;
  /** The sidebar's width below `fullSidebarFrom`, so the chat keeps its room. */
  compactSidebar: number;
  fullSidebarFrom: number;
}

/** The sidebar's width in a window this wide, or null for one column. */
export function sidebarWidth(width: number, sizes: SplitSizes): number | null {
  if (width < sizes.breakpoint) return null;
  return width < sizes.fullSidebarFrom ? sizes.compactSidebar : sizes.sidebar;
}
