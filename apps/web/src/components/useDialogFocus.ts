import { useLayoutEffect, useRef, type RefObject } from "react";

const focusableSelector = 'button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])';

export function useDialogFocus(open: boolean, dialogRef: RefObject<HTMLElement | null>, onClose: () => void, initialSelector?: string) {
  const closeRef = useRef(onClose);
  useLayoutEffect(() => { closeRef.current = onClose; }, [onClose]);

  useLayoutEffect(() => {
    if (!open || !dialogRef.current) return;
    const dialog = dialogRef.current;
    const trigger = document.activeElement;
    const controls = () => Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector))
      .filter((element) => !element.matches(":disabled") && element.getClientRects().length > 0);
    const initial = initialSelector ? dialog.querySelector<HTMLElement>(initialSelector) : null;
    (initial ?? controls()[0] ?? dialog).focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      // Let an open unit dropdown handle Escape before closing its parent dialog.
      if (event.key === "Escape" && !dialog.querySelector('[role="listbox"]')) {
        event.preventDefault();
        closeRef.current();
      }
      if (event.key !== "Tab") return;
      const items = controls();
      const first = items[0];
      const last = items[items.length - 1];
      if (!first) { event.preventDefault(); dialog.focus(); return; }
      const outsideControls = !items.includes(document.activeElement as HTMLElement);
      if (event.shiftKey && (document.activeElement === first || outsideControls)) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || outsideControls)) {
        event.preventDefault(); first.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      // Return to the opening control so Tab continues through the payroll fields.
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, [open, dialogRef, initialSelector]);
}
