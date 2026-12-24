/**
 * Placement of a drop-down under a header button, so it stays inside the
 * window also after the header wraps or in a narrow window.
 */

/** Gap between the popup and the window edges, in pixels. */
const EDGE = 4;

/** Fixed position and size of a popup, in pixels. Long names wrap inside the width. */
export interface PopupPlacement {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
}

/**
 * Places a popup under its button, right-aligned with it when it fits.
 *
 * @param button Button that opens the popup.
 * @param width  Width of the popup when the window is wide enough.
 */
export function popupPlacement(button: HTMLElement, width: number): PopupPlacement {
  const rect = button.getBoundingClientRect();
  const shown = Math.min(width, Math.max(0, window.innerWidth - 2 * EDGE));
  const top = rect.bottom + 2;
  return {
    left: Math.min(Math.max(EDGE, rect.right - shown), window.innerWidth - EDGE - shown),
    top,
    width: shown,
    maxHeight: Math.max(0, window.innerHeight - top - EDGE),
  };
}
