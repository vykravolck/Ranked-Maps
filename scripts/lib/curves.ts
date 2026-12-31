/**
 * Piecewise-linear curve helpers and fixed-decimal rounding utilities used when
 * encoding compact JSON indexes.
 */
import type { Curve } from "./types";

/**
 * Linear interpolation on a curve sorted by descending x.
 * Values above the first point clamp to the first y; values below the last clamp to the last y.
 */
export function interpolate(curve: Curve, x: number): number {
    if (x >= curve[0][0]) return curve[0][1];
    for (let i = 1; i < curve.length; i++) {
        const [x1, y1] = curve[i - 1];
        const [x2, y2] = curve[i];
        if (x >= x2) {
            return x1 === x2 ? y2 : y2 + ((x - x2) / (x1 - x2)) * (y1 - y2);
        }
    }
    return curve[curve.length - 1][1];
}

/**
 * Iterative vertical-error Douglas-Peucker curve simplification.
 *
 * Unlike perpendicular-distance simplification, this bounds `|y - lerp(x)|` directly,
 * which maps linearly to PP error (`deltaPP = deltaY * maxPP`).
 */
export function simplifyCurve(points: Curve, maxYError: number): [number, number][] {
    if (points.length <= 2) return points.map(([x, y]) => [x, y]);

    const keep = new Uint8Array(points.length);
    keep[0] = 1;
    keep[points.length - 1] = 1;

    const stack: [number, number][] = [[0, points.length - 1]];
    while (stack.length > 0) {
        const range = stack.pop();
        if (!range) break;
        const [start, end] = range;
        const [x1, y1] = points[start];
        const [x2, y2] = points[end];

        let maxErr = 0;
        let splitIdx = -1;
        for (let i = start + 1; i < end; i++) {
            const [x, y] = points[i];
            const predicted = x1 === x2 ? y1 : y1 + ((x - x1) / (x2 - x1)) * (y2 - y1);
            const err = Math.abs(y - predicted);
            if (err > maxErr) {
                maxErr = err;
                splitIdx = i;
            }
        }

        if (maxErr > maxYError && splitIdx !== -1) {
            keep[splitIdx] = 1;
            stack.push([start, splitIdx], [splitIdx, end]);
        }
    }

    const simplified: [number, number][] = [];
    for (let i = 0; i < points.length; i++) {
        if (keep[i]) simplified.push([points[i][0], points[i][1]]);
    }
    return simplified;
}

/** Rounds to 2 decimal places (stars, maxPP, BeatLeader features). */
export const round2 = (value: number): number => Math.round(value * 1e2) / 1e2;

/** Rounds to 3 decimal places (BeatLeader ranked-index rows). */
export const round3 = (value: number): number => Math.round(value * 1e3) / 1e3;

/** Rounds to 4 decimal places (PPv3 curve y-multipliers). */
export const round4 = (value: number): number => Math.round(value * 1e4) / 1e4;

/** Rounds to 5 decimal places (PPv3 curve x-accuracies). */
export const round5 = (value: number): number => Math.round(value * 1e5) / 1e5;
