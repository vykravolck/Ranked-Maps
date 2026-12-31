/**
 * Schema v2 encoder, decoder, validator, and fallback builder for `ranked-index.json`.
 *
 * Compact layout (~280 KB gzipped):
 * - `scoresaber`: mapKey -> star rating
 * - `beatleader`: mapKey -> `[stars, pass, acc, tech, profileIndex, ...optional 9 speed ratings]`
 * - `blModifierProfiles`: deduplicated list of modifier multiplier vectors
 */
import {
    BL_MODIFIER_KEYS,
    BL_SPEED_CODES,
    DEFAULT_BEATLEADER_MODIFIER_VALUES,
    estimateBeatLeaderMapInfo,
} from "./beatleader";
import { round3 } from "./curves";
import {
    isRecord,
    type BeatLeaderMapInfo,
    type BeatLeaderModifierValues,
    type BeatLeaderRow,
    type RankedIndexFile,
    type RankedStars,
} from "./types";

export const RANKED_INDEX_VERSION = 2 as const;

/** Encodes BeatLeader map metadata into a compact row and registers its deduplicated modifier profile. */
export function encodeBeatLeaderRow(info: BeatLeaderMapInfo, profiles: number[][]): BeatLeaderRow {
    const profile = BL_MODIFIER_KEYS.map((key) => info.modifierValues[key] ?? 0);
    let profileIndex = profiles.findIndex(
        (existing) => existing.length === profile.length && existing.every((value, i) => value === profile[i]),
    );
    if (profileIndex < 0) {
        profileIndex = profiles.push(profile) - 1;
    }

    const row: BeatLeaderRow = [
        round3(info.stars),
        round3(info.passRating),
        round3(info.accRating),
        round3(info.techRating),
        profileIndex,
    ];

    if (info.speedRatings) {
        for (const code of BL_SPEED_CODES) {
            const ratings = info.speedRatings[code];
            row.push(round3(ratings.passRating), round3(ratings.accRating), round3(ratings.techRating));
        }
    }

    return row;
}

/** Decodes a compact BeatLeader row back into full {@link BeatLeaderMapInfo}. */
export function decodeBeatLeaderRow(row: BeatLeaderRow, profiles: readonly number[][]): BeatLeaderMapInfo {
    const [stars, passRating, accRating, techRating, profileIndex] = row;
    const profile = profiles[profileIndex];

    const modifierValues: BeatLeaderModifierValues = profile
        ? Object.fromEntries(BL_MODIFIER_KEYS.map((key, i) => [key, profile[i]]))
        : { ...DEFAULT_BEATLEADER_MODIFIER_VALUES };

    const readSpeed = (offset: number) => ({
        passRating: row[offset],
        accRating: row[offset + 1],
        techRating: row[offset + 2],
    });

    return {
        stars,
        passRating,
        accRating,
        techRating,
        modifierValues,
        speedRatings: row.length >= 14 ? { fs: readSpeed(5), sf: readSpeed(8), ss: readSpeed(11) } : null,
    };
}

/** Builds a fallback v2 ranked index from SongDetailsCache star ratings (BeatLeader ratings estimated). */
export function buildIndexFromStars(
    stars: RankedStars,
    generatedAt = new Date().toISOString(),
): RankedIndexFile {
    const blModifierProfiles: number[][] = [];
    const beatleader: Record<string, BeatLeaderRow> = {};

    for (const [key, blStars] of Object.entries(stars.beatleader)) {
        beatleader[key] = encodeBeatLeaderRow(estimateBeatLeaderMapInfo(blStars), blModifierProfiles);
    }

    return {
        version: RANKED_INDEX_VERSION,
        generatedAt,
        beatleaderSource: "dump",
        scoresaber: stars.scoresaber,
        beatleader,
        blModifierProfiles,
    };
}

/** Runtime type guard validating an untrusted `ranked-index.json` payload. */
export function isRankedIndexFile(data: unknown): data is RankedIndexFile {
    if (!isRecord(data)) return false;
    return (
        data.version === RANKED_INDEX_VERSION &&
        typeof data.generatedAt === "string" &&
        (data.beatleaderSource === "api" || data.beatleaderSource === "dump") &&
        isRecord(data.scoresaber) &&
        isRecord(data.beatleader) &&
        Array.isArray(data.blModifierProfiles)
    );
}
