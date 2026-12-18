"use client";

import { useState } from "react";
import { AdjustmentsHorizontalIcon } from "@heroicons/react/24/outline";
import {
  FILTER_LABELS,
  SONG_FILTERS,
  SORT_LABELS,
  type SongFilter,
  type SongSort,
} from "@/party/sort";

export type SortChoice = { sort: SongSort; filter: SongFilter };
export const DEFAULT_SORT: SortChoice = { sort: "match", filter: "all" };

function Chip({
  testId,
  on,
  label,
  onPick,
}: {
  testId: string;
  on: boolean;
  label: string;
  onPick(): void;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={on}
      onClick={onPick}
      className={`rounded-full px-3 py-1.5 text-sm font-medium focus:ring-2 focus:ring-purple-500 ${
        on
          ? "bg-purple-600 text-white"
          : "bg-gray-100 text-gray-800 hover:bg-gray-200"
      }`}
    >
      {label}
    </button>
  );
}

/** The sort and filter toggle that sits inside the search row. */
export function SortButton({
  open,
  active,
  onToggle,
}: {
  open: boolean;
  active: boolean;
  onToggle(): void;
}) {
  return (
    <button
      type="button"
      data-testid="sort-button"
      aria-expanded={open}
      aria-controls="sort-panel"
      aria-label={active ? "Sort and filter (changed)" : "Sort and filter"}
      onClick={onToggle}
      className={`relative shrink-0 rounded-lg border p-3 focus:ring-2 focus:ring-purple-500 ${
        open || active
          ? "border-purple-300 bg-purple-50 text-purple-700"
          : "border-gray-300 text-gray-600 hover:bg-gray-50"
      }`}
    >
      <AdjustmentsHorizontalIcon className="h-5 w-5" aria-hidden />
      {active && (
        <span
          data-testid="sort-active-dot"
          className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-purple-600"
        />
      )}
    </button>
  );
}

/** Sort and filter chips, shown only when the guest opens them. */
export function SortPanel({
  sorts,
  value,
  onChange,
}: {
  sorts: readonly SongSort[];
  value: SortChoice;
  onChange(next: SortChoice): void;
}) {
  const changed =
    value.sort !== DEFAULT_SORT.sort || value.filter !== DEFAULT_SORT.filter;
  return (
    <div
      id="sort-panel"
      data-testid="sort-panel"
      className="space-y-3 border-b border-gray-200 bg-white px-4 pb-4"
    >
      <fieldset>
        <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
          Sort by
        </legend>
        <div className="flex flex-wrap gap-2">
          {sorts.map(sort => (
            <Chip
              key={sort}
              testId={`sort-option-${sort}`}
              on={value.sort === sort}
              label={SORT_LABELS[sort]}
              onPick={() => onChange({ ...value, sort })}
            />
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
          Show
        </legend>
        <div className="flex flex-wrap gap-2">
          {SONG_FILTERS.map(filter => (
            <Chip
              key={filter}
              testId={`filter-option-${filter}`}
              on={value.filter === filter}
              label={FILTER_LABELS[filter]}
              onPick={() => onChange({ ...value, filter })}
            />
          ))}
        </div>
      </fieldset>
      {changed && (
        <button
          type="button"
          data-testid="sort-reset"
          onClick={() => onChange(DEFAULT_SORT)}
          className="text-sm font-medium text-purple-700 underline"
        >
          Reset
        </button>
      )}
    </div>
  );
}

/** Sort and filter state plus whether the panel is open. */
export function useSortChoice() {
  const [choice, setChoice] = useState<SortChoice>(DEFAULT_SORT);
  const [open, setOpen] = useState(false);
  const active =
    choice.sort !== DEFAULT_SORT.sort || choice.filter !== DEFAULT_SORT.filter;
  return {
    choice,
    setChoice,
    open,
    toggle: () => setOpen(o => !o),
    active,
  };
}
