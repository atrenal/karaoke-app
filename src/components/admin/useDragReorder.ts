"use client";

import { useRef, useState, type PointerEvent } from "react";

export type Drag = { from: number; to: number };

/**
 * Where a row dropped at height `y` lands, given each row's vertical midpoint
 * when the drag started: after every other row whose midpoint is above `y`.
 */
export function dropIndex(mids: readonly number[], from: number, y: number) {
  return mids.filter((mid, i) => i !== from && mid < y).length;
}

/**
 * The move-song beforeId that takes the item at `from` to index `to`: before the
 * item now at `to` when moving up, before the one after it when moving down.
 */
export function beforeIdForMove(
  items: readonly { id: string }[],
  from: number,
  to: number
): string | null {
  if (to <= from) return items[to]?.id ?? null;
  return items[to + 1]?.id ?? null;
}

/**
 * Pointer drag on a handle, for mouse and touch alike. Rows don't move while
 * dragging (moving the DOM node would drop the pointer capture); the list shows
 * where the row will land, and onMove runs once on release.
 */
export function useDragReorder(onMove: (from: number, to: number) => void) {
  const listRef = useRef<HTMLOListElement>(null);
  const mids = useRef<number[]>([]);
  const [drag, setDrag] = useState<Drag | null>(null);

  const handleProps = (index: number) => ({
    onPointerDown(e: PointerEvent<HTMLElement>) {
      e.preventDefault();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      const rows = [...(listRef.current?.children ?? [])];
      mids.current = rows.map(row => {
        const box = row.getBoundingClientRect();
        return box.top + box.height / 2;
      });
      setDrag({ from: index, to: index });
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      if (!drag) return;
      setDrag({ ...drag, to: dropIndex(mids.current, drag.from, e.clientY) });
    },
    onPointerUp() {
      if (drag && drag.to !== drag.from) onMove(drag.from, drag.to);
      setDrag(null);
    },
    onPointerCancel() {
      setDrag(null);
    },
  });

  return { listRef, drag, handleProps };
}
