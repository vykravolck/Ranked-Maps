/**
 * Shared domain and published index types for Beat Saber ranked maps.
 *
 * The JSON shapes of {@link RankedIndexFile} (v2) and {@link PPv3IndexFile} (v1)
 * are consumed directly by Beat Saber mods — keep their wire format backward-compatible.
 */

/** Piecewise-linear curve of `[accuracy, multiplier]` points sorted by descending accuracy. */
export type Curve = readonly (readonly [number, number])[];

/** Canonical Beat Saber difficulty names used in index keys. */
export type Difficulty = "Easy" | "Normal" | "Hard" | "Expert" | "ExpertPlus";

/** Canonical Beat Saber beatmap characteristics used in index keys. */
export const CHARACTERISTICS = [
    "Standard",
    "OneSaber",
    "NoArrows",
    "90Degree",
    "360Degree",
    "Lightshow",
    "Lawless",
] as const;

export type Characteristic = (typeof CHARACTERISTICS)[number];

/** Identifies a single beatmap difficulty (`"<HASH>_<Difficulty>_<Characteristic>"`). */
export interface MapRef {
    hash: string;
    difficulty: Difficulty;
    characteristic: Characteristic;
}

/** BeatLeader 3-axis difficulty ratings (pass, accuracy, tech). */
export interface BeatLeaderRatings {
    passRating: number;
    accRating: number;
    techRating: number;
}

/** BeatLeader per-map modifier multipliers keyed by lowercase code (e.g. `fs: 0.4`). */
export type BeatLeaderModifierValues = Partial<Record<string, number>>;

/** Speed modifier codes that carry dedicated per-map BeatLeader ratings. */
export type BeatLeaderSpeedCode = "fs" | "sf" | "ss";

/** Ranked metadata of a single difficulty on BeatLeader. */
export interface BeatLeaderMapInfo extends BeatLeaderRatings {
    stars: number;
    modifierValues: BeatLeaderModifierValues;
    /** Dedicated ratings for FS/SF/SS speed modifiers, or null when estimated from stars only. */
    speedRatings: Record<BeatLeaderSpeedCode, BeatLeaderRatings> | null;
}

/** Ranked metadata of a single difficulty on ScoreSaber PPv3 (Realm 2). */
export interface ScoreSaberV3MapInfo {
    stars: number;
    maxPP: number;
    positiveModifiers: boolean;
    /** Simplified per-map curve `[accuracy, multiplier]` sorted by descending accuracy. */
    curve: Curve;
    /** Positive-modifier curve when positive modifiers are enabled on the leaderboard, else null. */
    positiveModifierCurve: Curve | null;
}

/** Star ratings extracted from the SongDetailsCache dump, keyed by canonical map key. */
export interface RankedStars {
    scoresaber: Record<string, number>;
    beatleader: Record<string, number>;
}

/**
 * Compact BeatLeader row stored in `ranked-index.json`:
 * `[stars, pass, acc, tech, modifierProfileIndex]`
 * optionally followed by 9 numbers for FS, SF, and SS ratings (`pass, acc, tech` each).
 */
export type BeatLeaderRow = number[];

/** Published schema of `ranked-index.json` (version 2). */
export interface RankedIndexFile {
    version: 2;
    generatedAt: string;
    /** `"api"` when fetched live from BeatLeader; `"dump"` when estimated from SongDetailsCache stars. */
    beatleaderSource: "api" | "dump";
    /** ScoreSaber PPv2 stars keyed by canonical map key. */
    scoresaber: Record<string, number>;
    /** Compact BeatLeader rows keyed by canonical map key. */
    beatleader: Record<string, BeatLeaderRow>;
    /** Deduplicated modifier value profiles referenced by index from each BeatLeader row. */
    blModifierProfiles: number[][];
}

/**
 * Compact ScoreSaber PPv3 row stored in `ppv3-index.json`:
 * `[leaderboardId, stars, maxPP, positiveModifiersFlag (0 | 1), x0, y0, x1, y1, ...]`.
 */
export type PPv3Row = number[];

/** BeatLeader 3-axis difficulty features stored alongside PPv3 maps: `[accRating, passRating, techRating, nps]`. */
export type PPv3FeatureTuple = [number, number, number, number];

/** Published schema of `ppv3-index.json` (version 1). */
export interface PPv3IndexFile {
    version: 1;
    generatedAt: string;
    /** ScoreSaber PPv3 map rows keyed by canonical map key. */
    maps: Record<string, PPv3Row>;
    /** Optional flattened positive-modifier curves (`[x0, y0, ...]`) for maps where positive modifiers apply. */
    positiveModifierCurves?: Record<string, number[]>;
    /** Optional BeatLeader 3-axis features per map key for PPv3 recommenders. */
    features?: Record<string, PPv3FeatureTuple>;
}

/** Narrows an unknown value to a plain key-value object (excluding arrays and null). */
export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Returns a finite number or null for untrusted external fields. */
export function asFiniteNumber(value: unknown): number | null {
    return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Returns a non-empty string or null for untrusted external fields. */
export function asNonEmptyString(value: unknown): string | null {
    return typeof value === "string" && value.trim().length > 0 ? value : null;
}
