import { z } from "zod";
import { GuestIdSchema, QueueItemIdSchema } from "./ids.ts";
import { AvatarSchema, ColorSchema, SingerSchema } from "./guest.ts";
import { TrackSchema } from "./track.ts";

/** Lowest score for each grade, best first. Anything lower is an F. */
export const GRADE_THRESHOLDS = [
  [95, "A+"],
  [90, "A"],
  [85, "A-"],
  [80, "B+"],
  [75, "B"],
  [70, "B-"],
  [65, "C+"],
  [60, "C"],
  [50, "D"],
] as const;

export const GRADES = [...GRADE_THRESHOLDS.map(([, g]) => g), "F"] as const;
export type Grade = (typeof GRADE_THRESHOLDS)[number][1] | "F";
export const GradeSchema = z.enum(GRADES as unknown as [Grade, ...Grade[]]);

export function gradeFor(score: number): Grade {
  for (const [min, grade] of GRADE_THRESHOLDS) if (score >= min) return grade;
  return "F";
}

export const RatingSchema = z.object({
  grade: GradeSchema,
  score: z.number().int().min(0).max(100),
  message: z.string(),
});
export type Rating = z.infer<typeof RatingSchema>;

export const HISTORY_STATUSES = [
  "completed",
  "vote-skipped",
  "host-skipped",
] as const;
export type HistoryStatus = (typeof HISTORY_STATUSES)[number];

/** GET /api/history. Host skips are recorded with no rating. */
export const HistoryEntrySchema = z.object({
  queueItemId: QueueItemIdSchema,
  track: TrackSchema,
  guestId: GuestIdSchema,
  singer: SingerSchema,
  endedAt: z.number().int(),
  status: z.enum(HISTORY_STATUSES),
  rating: RatingSchema.nullable(),
  /** Total cheer taps received during the song. */
  cheers: z.number().int().nonnegative(),
});
export type HistoryEntry = z.infer<typeof HistoryEntrySchema>;

/** GET /api/leaderboard, best score first. */
export const LeaderboardEntrySchema = z.object({
  guestId: GuestIdSchema,
  name: z.string(),
  avatarEmoji: AvatarSchema,
  color: ColorSchema,
  bestScore: z.number().int(),
  bestGrade: GradeSchema,
  bestSongTitle: z.string(),
  songsSung: z.number().int().nonnegative(),
});
export type LeaderboardEntry = z.infer<typeof LeaderboardEntrySchema>;
