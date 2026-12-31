import { describe, expect, it } from "vitest";
import { interpolate } from "../curves";
import {
    decodePPv3Row,
    encodeCurveFlat,
    encodePPv3Row,
    isPPv3IndexFile,
    parseCurvePoints,
    PPV3_INDEX_VERSION,
} from "../ppv3Index";
import type { PPv3IndexFile, ScoreSaberV3MapInfo } from "../types";

const SAMPLE_INFO: ScoreSaberV3MapInfo = {
    stars: 14.57,
    maxPP: 613.53,
    positiveModifiers: false,
    curve: [
        [1, 5.5],
        [0.99, 2.2],
        [0.97, 1.3],
        [0.95, 1.0],
        [0.925, 0.9], // nearly collinear with [0.95, 1.0] and [0.9, 0.8]
        [0.9, 0.8],
        [0.6, 0.18],
        [0, 0],
    ],
    positiveModifierCurve: null,
};

describe("ppv3-index v1 encoding & validation", () => {
    it("simplifies curves while keeping interpolated PP error within tolerance", () => {
        const flat = encodeCurveFlat(SAMPLE_INFO.curve, SAMPLE_INFO.maxPP, 0.25);
        expect(flat.length / 2).toBeLessThan(SAMPLE_INFO.curve.length);

        const row = encodePPv3Row(123456, SAMPLE_INFO, 0.25);
        const decoded = decodePPv3Row(row);
        expect(decoded).not.toBeNull();

        for (const acc of [0.995, 0.98, 0.96, 0.95, 0.925, 0.85, 0.7]) {
            const origPP = interpolate(SAMPLE_INFO.curve, acc) * SAMPLE_INFO.maxPP;
            const decodedPP = interpolate(decoded!.curve, acc) * decoded!.maxPP;
            expect(Math.abs(origPP - decodedPP)).toBeLessThanOrEqual(0.35);
        }
    });

    it("round-trips positive modifier curves when enabled", () => {
        const posCurve: [number, number][] = [
            [1.14, 1.25],
            [1.0, 1.12],
            [0.95, 1.046],
            [0, 0],
        ];
        const info: ScoreSaberV3MapInfo = {
            ...SAMPLE_INFO,
            positiveModifiers: true,
            positiveModifierCurve: posCurve,
        };
        const row = encodePPv3Row(42, info);
        const posFlat = encodeCurveFlat(posCurve, info.maxPP);
        const decoded = decodePPv3Row(row, posFlat);

        expect(decoded?.positiveModifiers).toBe(true);
        expect(decoded?.positiveModifierCurve).not.toBeNull();
        expect(decoded?.positiveModifierCurve?.[0]).toEqual([1.14, 1.25]);
    });

    it("filters malformed curve points and validates PPv3 index files", () => {
        expect(parseCurvePoints([[1, 2], ["bad", 3], [0.5], [0, 0]])).toEqual([
            [1, 2],
            [0, 0],
        ]);

        const valid: PPv3IndexFile = {
            version: PPV3_INDEX_VERSION,
            generatedAt: "2026-12-31T00:00:00.000Z",
            maps: { HASH_ExpertPlus_Standard: encodePPv3Row(1, SAMPLE_INFO) },
            features: { HASH_ExpertPlus_Standard: [5.1, 4.2, 3.3, 6.4] },
        };
        expect(isPPv3IndexFile(valid)).toBe(true);
        expect(isPPv3IndexFile({ ...valid, version: 2 })).toBe(false);
        expect(isPPv3IndexFile(null)).toBe(false);
    });
});
