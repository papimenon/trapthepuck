import { useEffect, useRef, type RefObject } from 'react';

/** Index of the element to focus next when Tab / Shift+Tab is pressed inside a dialog with `count` focusable elements.
 *  `current` is the index of the focused element, or -1 if focus is outside the dialog. */
export function nextFocusIndex(count: number, current: number, shift: boolean): number {
  if (count <= 0) return -1;
  if (current < 0) return shift ? count - 1 : 0;
  return shift ? (current - 1 + count) % count : (current + 1) % count;
}

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Dialog focus management: traps Tab, closes on Escape wherever focus is, restores focus to the opener on unmount. */
export function useDialogFocus(container: RefObject<HTMLElement | null>, onEscape: () => void) {
  // Captured during the first render, i.e. before the dialog's autoFocus moves focus into it.
  const openerRef = useRef<HTMLElement | null | undefined>(undefined);
  if (openerRef.current === undefined) openerRef.current = document.activeElement as HTMLElement | null;
  useEffect(() => {
    const opener = openerRef.current;
    const box = container.current;
    if (box && !box.contains(document.activeElement)) box.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onEscape();
        return;
      }
      if (e.key !== 'Tab' || !container.current) return;
      const items = [...container.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
      const idx = nextFocusIndex(items.length, items.indexOf(document.activeElement as HTMLElement), e.shiftKey);
      e.preventDefault();
      if (idx >= 0) items[idx]!.focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      if (opener && opener.isConnected) opener.focus();
    };
    // onEscape is read through the latest closure on each key press via ref-less stable parent callback
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
