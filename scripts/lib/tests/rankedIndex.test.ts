import { describe, expect, it } from "vitest";
import { BEATLEADER_STATUS_RANKED, DEFAULT_BEATLEADER_MODIFIER_VALUES, parseBeatLeaderDifficulty } from "../beatleader";
import {
    buildIndexFromStars,
    decodeBeatLeaderRow,
    encodeBeatLeaderRow,
    isRankedIndexFile,
    RANKED_INDEX_VERSION,
} from "../rankedIndex";
import type { BeatLeaderMapInfo, RankedIndexFile } from "../types";

const SAMPLE_MAP: BeatLeaderMapInfo = {
    stars: 9.49,
    passRating: 4.392,
    accRating: 8.821,
    techRating: 7.92,
    modifierValues: { ...DEFAULT_BEATLEADER_MODIFIER_VALUES },
    speedRatings: {
        fs: { passRating: 5.565, accRating: 9.588, techRating: 8.683 },
        sf: { passRating: 7.531, accRating: 10.505, techRating: 9.73 },
        ss: { passRating: 3.518, accRating: 8.131, techRating: 7.12 },
    },
};

describe("BeatLeader API parser", () => {
    it("parses valid ranked difficulties and rejects unranked ones", () => {
        const parsed = parseBeatLeaderDifficulty({
            status: BEATLEADER_STATUS_RANKED,
            stars: 9.49,
            passRating: 4.39,
            accRating: 8.82,
            techRating: 7.92,
            modifierValues: { fs: 0.45 },
            modifiersRating: {
                fsPassRating: 5.5,
                fsAccRating: 9.5,
                fsTechRating: 8.6,
                sfPassRating: 7.5,
                sfAccRating: 10.5,
                sfTechRating: 9.7,
                ssPassRating: 3.5,
                ssAccRating: 8.1,
                ssTechRating: 7.1,
            },
        });

        expect(parsed).not.toBeNull();
        expect(parsed?.modifierValues.fs).toBe(0.45);
        expect(parsed?.modifierValues.nf).toBe(-1);
        expect(parsed?.speedRatings?.sf.accRating).toBe(10.5);

        expect(parseBeatLeaderDifficulty({ status: 0, stars: 9.49, passRating: 4, accRating: 8, techRating: 7 })).toBeNull();
        expect(parseBeatLeaderDifficulty(null)).toBeNull();
    });
});

describe("ranked-index v2 encoding & validation", () => {
    it("round-trips ratings, modifier profiles, and speed ratings", () => {
        const profiles: number[][] = [];
        const encoded = encodeBeatLeaderRow(SAMPLE_MAP, profiles);
        const decoded = decodeBeatLeaderRow(encoded, profiles);

        expect(decoded.stars).toBeCloseTo(SAMPLE_MAP.stars, 3);
        expect(decoded.passRating).toBeCloseTo(SAMPLE_MAP.passRating, 3);
        expect(decoded.accRating).toBeCloseTo(SAMPLE_MAP.accRating, 3);
        expect(decoded.techRating).toBeCloseTo(SAMPLE_MAP.techRating, 3);
        expect(decoded.modifierValues).toEqual(SAMPLE_MAP.modifierValues);
        expect(decoded.speedRatings?.fs.accRating).toBeCloseTo(SAMPLE_MAP.speedRatings!.fs.accRating, 3);
    });

    it("deduplicates identical modifier profiles across maps", () => {
        const profiles: number[][] = [];
        encodeBeatLeaderRow(SAMPLE_MAP, profiles);
        encodeBeatLeaderRow({ ...SAMPLE_MAP, stars: 6.12 }, profiles);
        expect(profiles).toHaveLength(1);
    });

    it("builds a valid dump fallback index and validates schema v2", () => {
        const index: RankedIndexFile = buildIndexFromStars(
            {
                scoresaber: { ABC_ExpertPlus_Standard: 8.5 },
                beatleader: { ABC_ExpertPlus_Standard: 9.1 },
            },
            "2026-12-31T00:00:00.000Z",
        );

        expect(isRankedIndexFile(index)).toBe(true);
        expect(index.version).toBe(RANKED_INDEX_VERSION);
        expect(index.beatleaderSource).toBe("dump");
        expect(isRankedIndexFile({ ...index, version: 1 })).toBe(false);
        expect(isRankedIndexFile(null)).toBe(false);
    });
});
