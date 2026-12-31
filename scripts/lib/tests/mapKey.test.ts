import { describe, expect, it } from "vitest";
import { makeMapRef, mapKey, normalizeCharacteristic, normalizeDifficulty } from "../mapKey";

describe("mapKey normalization", () => {
    it("normalizes difficulty names and ScoreSaber numeric IDs", () => {
        expect(normalizeDifficulty("1")).toBe("Easy");
        expect(normalizeDifficulty("3")).toBe("Normal");
        expect(normalizeDifficulty("5")).toBe("Hard");
        expect(normalizeDifficulty("7")).toBe("Expert");
        expect(normalizeDifficulty("9")).toBe("ExpertPlus");
        expect(normalizeDifficulty("Expert+")).toBe("ExpertPlus");
        expect(normalizeDifficulty("expert_plus")).toBe("ExpertPlus");
    });

    it("normalizes characteristic spellings", () => {
        expect(normalizeCharacteristic("SoloStandard")).toBe("Standard");
        expect(normalizeCharacteristic("OneSaber")).toBe("OneSaber");
        expect(normalizeCharacteristic("ThreeSixtyDegree")).toBe("360Degree");
        expect(normalizeCharacteristic("NinetyDegree")).toBe("90Degree");
        expect(normalizeCharacteristic("Lawless")).toBe("Lawless");
    });

    it("builds uppercase canonical keys", () => {
        const ref = makeMapRef("  395477673eeadf9b79b9c6b58e99d87c138e0d77 ", "Expert+", "SoloStandard");
        expect(mapKey(ref)).toBe("395477673EEADF9B79B9C6B58E99D87C138E0D77_ExpertPlus_Standard");
    });
});
