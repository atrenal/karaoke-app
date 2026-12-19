"use client";

import { useEffect, useState, type ReactNode } from "react";

type Props = {
  testId: string;
  /** What the second tap says, e.g. "Tap again to remove". */
  confirmLabel: string;
  onConfirm(): void;
  className?: string;
  children: ReactNode;
};

const CONFIRM_MS = 4_000;

/**
 * For actions that can't be undone from here: the first tap arms it, a second tap
 * within a few seconds does it.
 */
export function ConfirmButton({
  testId,
  confirmLabel,
  onConfirm,
  className = "",
  children,
}: Props) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), CONFIRM_MS);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <button
      type="button"
      data-testid={testId}
      data-armed={armed}
      onClick={() => {
        if (!armed) return setArmed(true);
        setArmed(false);
        onConfirm();
      }}
      className={`rounded-lg px-3 py-1 text-sm font-semibold focus:ring-2 focus:ring-red-400 ${armed ? "bg-red-600 text-white" : "border border-red-300 text-red-700"} ${className}`}
    >
      {armed ? confirmLabel : children}
    </button>
  );
}
