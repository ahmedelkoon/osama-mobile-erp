import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Shared RTL-safe horizontal mouse drag-scroll hook for wide data tables.
 * - Ignores touch (leaves natural mobile scrolling untouched)
 * - Ignores clicks on interactive controls (button, a, input, select, textarea, [data-no-drag], [draggable="true"])
 * - Activates only after crossing a 4px movement threshold so short clicks select rows cleanly
 * - Adds select-none / grabbing cursor while dragging and restores cleanly on pointerup/cancel/leave
 */
export function useDragScroll<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const stateRef = useRef<{
    active: boolean;
    dragging: boolean;
    didDrag: boolean;
    startX: number;
    startScrollLeft: number;
    pointerId: number | null;
  }>({
    active: false,
    dragging: false,
    didDrag: false,
    startX: 0,
    startScrollLeft: 0,
    pointerId: null,
  });

  const endDrag = useCallback(() => {
    const el = ref.current;
    const st = stateRef.current;
    if (st.pointerId !== null && el) {
      try {
        if (el.hasPointerCapture(st.pointerId)) {
          el.releasePointerCapture(st.pointerId);
        }
      } catch {
        // ignore
      }
    }
    const wasDragging = st.dragging;
    st.active = false;
    st.dragging = false;
    st.didDrag = wasDragging;
    st.pointerId = null;
    setIsDragging(false);
    if (wasDragging) {
      window.setTimeout(() => {
        stateRef.current.didDrag = false;
      }, 60);
    }
  }, []);

  const onPointerDown = useCallback((e: React.PointerEvent<T>) => {
    // Only handle primary mouse button; leave touch/pen scrolling completely native
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (
      target.closest(
        'button, a, input, select, textarea, label, [contenteditable="true"], [role="button"], [data-no-drag], [draggable="true"]'
      )
    ) {
      return;
    }
    const el = ref.current;
    if (!el || el.scrollWidth <= el.clientWidth + 1) return;

    stateRef.current = {
      active: true,
      dragging: false,
      didDrag: false,
      startX: e.clientX,
      startScrollLeft: el.scrollLeft,
      pointerId: e.pointerId,
    };
  }, []);

  const onPointerMove = useCallback((e: React.PointerEvent<T>) => {
    const st = stateRef.current;
    if (!st.active) return;
    const el = ref.current;
    if (!el) return;

    const dx = e.clientX - st.startX;
    if (!st.dragging) {
      if (Math.abs(dx) < 4) return;
      st.dragging = true;
      setIsDragging(true);
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }

    // In Chromium/Firefox/Safari, scrollLeft handles RTL smoothly via subtracting deltaX
    el.scrollLeft = st.startScrollLeft - dx;
    e.preventDefault();
  }, []);

  const onClickCapture = useCallback((e: React.MouseEvent<T>) => {
    if (stateRef.current.didDrag) {
      e.preventDefault();
      e.stopPropagation();
      stateRef.current.didDrag = false;
    }
  }, []);

  useEffect(() => {
    const handleUp = () => {
      if (stateRef.current.active) endDrag();
    };
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [endDrag]);

  return {
    ref,
    isDragging,
    dragScrollProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
      onClickCapture,
    },
    dragScrollClassName: isDragging ? 'cursor-grabbing select-none' : 'cursor-grab',
  };
}
