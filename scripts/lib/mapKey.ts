/**
 * Canonical beatmap difficulty key utilities (`"<HASH>_<Difficulty>_<Characteristic>"`).
 *
 * ScoreSaber, BeatLeader, and SongDetailsCache each spell difficulties and game modes
 * differently (numeric IDs, `"Expert+"`, `"SoloStandard"`, etc.). Normalizing them here
 * guarantees consistent keys across both published indexes.
 */
import { CHARACTERISTICS, type Characteristic, type Difficulty, type MapRef } from "./types";

/** Canonical difficulty list in ascending Beat Saber / SongDetailsCache enum order (0..4). */
export const DIFFICULTIES: readonly Difficulty[] = [
    "Easy",
    "Normal",
    "Hard",
    "Expert",
    "ExpertPlus",
];

/** Normalizes any difficulty spelling (`"Expert+"`, `"expertplus"`, `"9"`, …) to a {@link Difficulty}. */
export function normalizeDifficulty(value: string | null | undefined): Difficulty {
    const clean = (value ?? "").toLowerCase().replace(/[^a-z0-9+]/g, "");
    if (!clean || clean.includes("+") || clean.includes("plus") || clean === "9") return "ExpertPlus";
    if (clean.includes("expert") || clean === "7") return "Expert";
    if (clean.includes("hard") || clean === "5") return "Hard";
    if (clean.includes("normal") || clean === "3") return "Normal";
    if (clean.includes("easy") || clean === "1") return "Easy";
    return "ExpertPlus";
}

/** Normalizes a beatmap characteristic (`"SoloStandard"`, `"ThreeSixtyDegree"`, `"360Degree"`, …). */
export function normalizeCharacteristic(value: string | null | undefined): Characteristic {
    const clean = (value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
    if (clean.includes("onesaber")) return "OneSaber";
    if (clean.includes("noarrows")) return "NoArrows";
    if (clean.includes("360") || clean.includes("threesixty")) return "360Degree";
    if (clean.includes("90") || clean.includes("ninety")) return "90Degree";
    if (clean.includes("lightshow")) return "Lightshow";
    if (clean.includes("lawless")) return "Lawless";
    return "Standard";
}

/** Checks whether a string is one of the supported canonical characteristics. */
export function isCharacteristic(value: string | undefined): value is Characteristic {
    return value !== undefined && (CHARACTERISTICS as readonly string[]).includes(value);
}

/** Constructs a normalized {@link MapRef} from raw external identifiers. */
export function makeMapRef(hash: string, difficulty: string, characteristic: string): MapRef {
    return {
        hash: hash.trim().toUpperCase(),
        difficulty: normalizeDifficulty(difficulty),
        characteristic: normalizeCharacteristic(characteristic),
    };
}

/** Serializes a {@link MapRef} into the canonical index key (`"HASH_Difficulty_Characteristic"`). */
export function mapKey({ hash, difficulty, characteristic }: MapRef): string {
    return `${hash}_${difficulty}_${characteristic}`;
}
