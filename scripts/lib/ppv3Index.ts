/**
 * Schema v1 encoder, decoder, and validator for `ppv3-index.json`.
 *
 * Stores ScoreSaber PPv3 (Realm 2) per-map curves simplified via vertical-error
 * Douglas-Peucker (`<= 0.25 PP` max error) plus optional positive-modifier curves
 * and BeatLeader 3-axis features (`[accRating, passRating, techRating, nps]`).
 */
import { round2, round4, round5, simplifyCurve } from "./curves";
import {
    asFiniteNumber,
    isRecord,
    type Curve,
    type PPv3IndexFile,
    type PPv3Row,
    type ScoreSaberV3MapInfo,
} from "./types";

export const PPV3_INDEX_VERSION = 1 as const;

/** Target maximum vertical curve approximation error in PP when simplifying raw API curves. */
export const PPV3_CURVE_TOLERANCE_PP = 0.25;

/** Validates and extracts `[accuracy, multiplier]` pairs from an untrusted API curve array. */
export function parseCurvePoints(raw: unknown): [number, number][] {
    if (!Array.isArray(raw)) return [];
    const points: [number, number][] = [];
    for (const item of raw) {
        if (!Array.isArray(item) || item.length < 2) continue;
        const x = asFiniteNumber(item[0]);
        const y = asFiniteNumber(item[1]);
        if (x !== null && y !== null) points.push([x, y]);
    }
    return points;
}

/** Simplifies and flattens a curve to `[x0, y0, x1, y1, ...]` (5-decimal x, 4-decimal y). */
export function encodeCurveFlat(
    curve: Curve,
    maxPP: number,
    tolerancePP = PPV3_CURVE_TOLERANCE_PP,
): number[] {
    const maxYError = maxPP > 0 ? tolerancePP / maxPP : 0.001;
    const simplified = simplifyCurve(curve, maxYError);
    const flat: number[] = [];
    for (const [x, y] of simplified) {
        flat.push(round5(x), round4(y));
    }
    return flat;
}

/** Decodes a flat `[x0, y0, x1, y1, ...]` array back into coordinate pairs starting at `offset`. */
export function decodeCurveFlat(flat: readonly number[], offset = 0): [number, number][] {
    const pairs: [number, number][] = [];
    for (let i = offset; i + 1 < flat.length; i += 2) {
        const x = flat[i];
        const y = flat[i + 1];
        if (Number.isFinite(x) && Number.isFinite(y)) pairs.push([x, y]);
    }
    return pairs;
}

/** Encodes a ScoreSaber PPv3 map entry into a compact row array. */
export function encodePPv3Row(
    leaderboardId: number,
    info: ScoreSaberV3MapInfo,
    tolerancePP = PPV3_CURVE_TOLERANCE_PP,
): PPv3Row {
    return [
        leaderboardId,
        round2(info.stars),
        round2(info.maxPP),
        info.positiveModifiers ? 1 : 0,
        ...encodeCurveFlat(info.curve, info.maxPP, tolerancePP),
    ];
}

/** Decodes a compact PPv3 row (and optional positive-modifier curve) back into {@link ScoreSaberV3MapInfo}. */
export function decodePPv3Row(
    row: PPv3Row,
    posCurveFlat?: readonly number[],
): ScoreSaberV3MapInfo | null {
    if (!Array.isArray(row) || row.length < 8) return null;
    const [, stars, maxPP, posFlag] = row;
    if (!Number.isFinite(stars) || !Number.isFinite(maxPP) || stars <= 0 || maxPP <= 0) return null;

    const curve = decodeCurveFlat(row, 4);
    if (curve.length < 2) return null;

    const posCurve = Array.isArray(posCurveFlat) ? decodeCurveFlat(posCurveFlat) : [];
    return {
        stars,
        maxPP,
        positiveModifiers: posFlag === 1,
        curve,
        positiveModifierCurve: posCurve.length >= 2 ? posCurve : null,
    };
}

/** Runtime type guard validating an untrusted `ppv3-index.json` payload. */
export function isPPv3IndexFile(data: unknown): data is PPv3IndexFile {
    if (!isRecord(data)) return false;
    if (data.version !== PPV3_INDEX_VERSION) return false;
    if (typeof data.generatedAt !== "string") return false;
    if (!isRecord(data.maps)) return false;
    if (data.positiveModifierCurves !== undefined && !isRecord(data.positiveModifierCurves)) return false;
    if (data.features !== undefined && !isRecord(data.features)) return false;
    return true;
}
