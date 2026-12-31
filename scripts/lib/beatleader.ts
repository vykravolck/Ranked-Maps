/**
 * BeatLeader ranked metadata helpers: default modifier profile, live API difficulty
 * parser (with strict runtime validation), and star-based fallback estimation.
 */
import {
    asFiniteNumber,
    isRecord,
    type BeatLeaderMapInfo,
    type BeatLeaderModifierValues,
    type BeatLeaderRatings,
    type BeatLeaderSpeedCode,
} from "./types";

/** BeatLeader difficulty status code meaning "ranked". */
export const BEATLEADER_STATUS_RANKED = 3;

/**
 * Canonical order of modifier multipliers inside `RankedIndexFile.blModifierProfiles`.
 * Beat Saber mods decode modifier profiles positionally — do not reorder these keys.
 */
export const BL_MODIFIER_KEYS = [
    "da",
    "fs",
    "sf",
    "ss",
    "gn",
    "na",
    "nb",
    "nf",
    "no",
    "pm",
    "sc",
    "sa",
    "op",
] as const;

/** Default BeatLeader modifier multipliers shared by almost all ranked maps. */
export const DEFAULT_BEATLEADER_MODIFIER_VALUES: Readonly<Record<(typeof BL_MODIFIER_KEYS)[number], number>> = {
    da: 0,
    fs: 0.4,
    sf: 0.72,
    ss: -0.3,
    gn: 0,
    na: -0.3,
    nb: -0.2,
    nf: -1,
    no: -0.2,
    pm: 0,
    sc: -0.5,
    sa: 0,
    op: -0.5,
};

/** Speed modifier prefixes present in BeatLeader's `modifiersRating` object. */
export const BL_SPEED_CODES: readonly BeatLeaderSpeedCode[] = ["fs", "sf", "ss"];

/**
 * Median ratio between each BeatLeader sub-rating and overall stars across ranked maps,
 * used as a fallback when only the SongDetailsCache star value is available.
 */
const ESTIMATED_RATING_RATIOS = { pass: 0.638, acc: 1.246, tech: 0.549 } as const;

/** Estimates BeatLeader map metadata from an overall star rating alone. */
export function estimateBeatLeaderMapInfo(stars: number): BeatLeaderMapInfo {
    return {
        stars,
        passRating: stars * ESTIMATED_RATING_RATIOS.pass,
        accRating: stars * ESTIMATED_RATING_RATIOS.acc,
        techRating: stars * ESTIMATED_RATING_RATIOS.tech,
        modifierValues: { ...DEFAULT_BEATLEADER_MODIFIER_VALUES },
        speedRatings: null,
    };
}

/**
 * Validates and converts an untrusted BeatLeader API difficulty object into
 * {@link BeatLeaderMapInfo}, or returns `null` if the difficulty is unranked or incomplete.
 */
export function parseBeatLeaderDifficulty(raw: unknown): BeatLeaderMapInfo | null {
    if (!isRecord(raw)) return null;

    const status = asFiniteNumber(raw.status);
    const stars = asFiniteNumber(raw.stars);
    const passRating = asFiniteNumber(raw.passRating);
    const accRating = asFiniteNumber(raw.accRating);
    const techRating = asFiniteNumber(raw.techRating);

    if (
        status !== BEATLEADER_STATUS_RANKED ||
        stars === null ||
        stars <= 0 ||
        passRating === null ||
        passRating <= 0 ||
        accRating === null ||
        accRating <= 0 ||
        techRating === null ||
        techRating <= 0
    ) {
        return null;
    }

    const modifierValues: BeatLeaderModifierValues = { ...DEFAULT_BEATLEADER_MODIFIER_VALUES };
    if (isRecord(raw.modifierValues)) {
        for (const key of BL_MODIFIER_KEYS) {
            const parsed = asFiniteNumber(raw.modifierValues[key]);
            if (parsed !== null) modifierValues[key] = parsed;
        }
    }

    let speedRatings: Record<BeatLeaderSpeedCode, BeatLeaderRatings> | null = null;
    if (isRecord(raw.modifiersRating)) {
        const rating = raw.modifiersRating;
        const parsedSpeeds = {} as Record<BeatLeaderSpeedCode, BeatLeaderRatings>;
        for (const code of BL_SPEED_CODES) {
            parsedSpeeds[code] = {
                passRating: asFiniteNumber(rating[`${code}PassRating`]) ?? 0,
                accRating: asFiniteNumber(rating[`${code}AccRating`]) ?? 0,
                techRating: asFiniteNumber(rating[`${code}TechRating`]) ?? 0,
            };
        }
        speedRatings = parsedSpeeds;
    }

    return {
        stars,
        passRating,
        accRating,
        techRating,
        modifierValues,
        speedRatings,
    };
}
