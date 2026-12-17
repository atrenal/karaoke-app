"use client";

import { SONG_CATALOG } from "@karaoke/shared";
import { languageName } from "@/party/songlist";

export type Filters = { lang: string | null; decade: number | null };

/** Chips for every featured language, then a few big ones, then everything else. */
const LANGUAGES = [
  ...SONG_CATALOG.featuredLanguages,
  "es",
  "pt",
  "zh",
  "other",
] as const;

function Chip({
  label,
  active,
  onClick,
  testId,
}: {
  label: string;
  active: boolean;
  onClick(): void;
  testId: string;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={active}
      onClick={onClick}
      className={`min-h-11 shrink-0 rounded-full px-4 py-2 text-sm font-medium ${
        active
          ? "bg-purple-600 text-white"
          : "border border-gray-300 bg-white text-gray-700"
      }`}
    >
      {label}
    </button>
  );
}

/** Language and decade chips; "All" clears each. */
export function SongFilters({
  filters,
  onChange,
}: {
  filters: Filters;
  onChange(f: Filters): void;
}) {
  return (
    <div className="space-y-2 px-4 py-3" data-testid="song-catalog-filters">
      <div className="flex gap-2 overflow-x-auto" aria-label="Language">
        <Chip
          testId="song-lang-all"
          label="All languages"
          active={!filters.lang}
          onClick={() => onChange({ ...filters, lang: null })}
        />
        {LANGUAGES.map(code => (
          <Chip
            key={code}
            testId={`song-lang-${code}`}
            label={code === "other" ? "Other languages" : languageName(code)}
            active={filters.lang === code}
            onClick={() => onChange({ ...filters, lang: code })}
          />
        ))}
      </div>
      <div className="flex gap-2 overflow-x-auto" aria-label="Decade">
        <Chip
          testId="song-decade-all"
          label="Any year"
          active={!filters.decade}
          onClick={() => onChange({ ...filters, decade: null })}
        />
        {SONG_CATALOG.decades.map(d => (
          <Chip
            key={d}
            testId={`song-decade-${d}`}
            label={`${String(d).slice(2)}s`}
            active={filters.decade === d}
            onClick={() => onChange({ ...filters, decade: d })}
          />
        ))}
      </div>
    </div>
  );
}

/** "Filipino · 90s", or null with no filter on. */
export function describeFilters(filters: Filters): string | null {
  const parts = [
    filters.lang ? languageName(filters.lang) : null,
    filters.decade ? `${String(filters.decade).slice(2)}s` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}
