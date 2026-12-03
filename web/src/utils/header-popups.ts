/**
 * Only one popup of the header (main menu, download menu, language menu) is open at a time. Each announces when it
 * opens, and every other one closes itself, so none has to know about the others.
 */
const POPUP_OPEN_EVENT = 'header-popup-open';

export function announcePopupOpen(id: string): void {
  document.dispatchEvent(new CustomEvent<{ id: string }>(POPUP_OPEN_EVENT, { detail: { id } }));
}

/** Calls `close` when a popup other than `id` opens. Returns the function that stops listening. */
export function closeOnOtherPopup(id: string, close: () => void): () => void {
  const handler = (event: Event): void => {
    if ((event as CustomEvent<{ id: string }>).detail.id !== id) close();
  };
  document.addEventListener(POPUP_OPEN_EVENT, handler);
  return () => document.removeEventListener(POPUP_OPEN_EVENT, handler);
}
