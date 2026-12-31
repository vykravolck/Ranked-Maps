/**
 * Minimal protobuf reader for the SongDetailsCache dump (`songDetails2_v3.gz`).
 *
 * The dump contains every BeatSaver map along with ScoreSaber and BeatLeader
 * ranked star ratings, refreshed multiple times a day (~10 MB gzipped).
 *
 * @see https://github.com/kinsi55/BeatSaber_SongDetails (protobuf schema: `Structs/*.cs`)
 */
import { USER_AGENT } from "./http";
import { DIFFICULTIES, isCharacteristic, mapKey } from "./mapKey";
import type { RankedStars } from "./types";

export const SONG_DETAILS_DUMP_URLS: readonly string[] = [
    "https://raw.githubusercontent.com/kinsi55/BeatSaberScrappedData/master/songDetails2_v3.gz",
    "https://cdn.jsdelivr.net/gh/kinsi55/BeatSaberScrappedData/songDetails2_v3.gz",
];

const DUMP_FETCH_TIMEOUT_MS = 25_000;

// SongProto.rankedStates bitflags
const RANKED_SCORESABER = 1 << 0;
const RANKED_BEATLEADER = 1 << 1;

// SongDifficultyProto characteristic enum indices
const PROTO_CHARACTERISTICS = [
    "Custom",
    "Standard",
    "OneSaber",
    "NoArrows",
    "90Degree",
    "360Degree",
    "Lightshow",
    "Lawless",
] as const;

const DEFAULT_CHARACTERISTIC = 1; // Standard
const DEFAULT_DIFFICULTY = 4; // ExpertPlus

const HEX_TABLE = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0").toUpperCase());

/** Downloads and decompresses the SongDetailsCache dump from the first reachable mirror. */
export async function downloadRankedStars(): Promise<RankedStars> {
    const errors: string[] = [];
    for (const url of SONG_DETAILS_DUMP_URLS) {
        try {
            const res = await fetch(url, {
                headers: { "User-Agent": USER_AGENT },
                signal: AbortSignal.timeout(DUMP_FETCH_TIMEOUT_MS),
            });
            if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
            const decompressed = res.body.pipeThrough(new DecompressionStream("gzip"));
            const buffer = new Uint8Array(await new Response(decompressed).arrayBuffer());
            return parseSongDetailsDump(buffer);
        } catch (err) {
            errors.push(`${url}: ${err instanceof Error ? err.message : String(err)}`);
        }
    }
    throw new Error(`Failed to download SongDetails dump:\n  ${errors.join("\n  ")}`);
}

// --- Minimal protobuf wire decoder (varints and length-delimited fields only) ---

function readVarint(buf: Uint8Array, pos: { p: number }): number {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
        if (pos.p >= buf.length) throw new Error("Unexpected end of protobuf varint");
        byte = buf[pos.p++];
        // Use multiplication instead of bitwise shift so values above 32 bits remain exact.
        result += (byte & 0x7f) * 2 ** shift;
        shift += 7;
    } while (byte & 0x80);
    return result;
}

type FieldHandler = (field: number, value: number, start: number, end: number) => void;

/**
 * Walks fields in a protobuf message slice `[start, end)`.
 * Varint fields invoke `onField(field, value, 0, 0)`; length-delimited fields invoke
 * `onField(field, -1, sliceStart, sliceEnd)`.
 */
function readMessage(buf: Uint8Array, start: number, end: number, onField: FieldHandler): void {
    const pos = { p: start };
    while (pos.p < end) {
        const tag = readVarint(buf, pos);
        const field = Math.floor(tag / 8);
        const wireType = tag & 7;
        switch (wireType) {
            case 0:
                onField(field, readVarint(buf, pos), 0, 0);
                break;
            case 1:
                if (pos.p + 8 > end) throw new Error("Truncated 64-bit protobuf field");
                pos.p += 8;
                break;
            case 2: {
                const length = readVarint(buf, pos);
                if (pos.p + length > end) throw new Error("Truncated length-delimited protobuf field");
                onField(field, -1, pos.p, pos.p + length);
                pos.p += length;
                break;
            }
            case 5:
                if (pos.p + 4 > end) throw new Error("Truncated 32-bit protobuf field");
                pos.p += 4;
                break;
            default:
                throw new Error(`Unsupported protobuf wire type ${wireType}`);
        }
    }
}

/** Parses a decompressed `SongProtoContainer` and returns ranked star ratings only. */
export function parseSongDetailsDump(buf: Uint8Array): RankedStars {
    let hashesStart = -1;
    const songs: [number, number][] = [];

    readMessage(buf, 0, buf.length, (field, _value, start, end) => {
        if (field === 3) hashesStart = start; // 20-byte SHA-1 hashes aligned by song index
        else if (field === 4) songs.push([start, end]);
    });

    if (hashesStart < 0) throw new Error("Invalid SongDetails dump: missing hashes field");

    const result: RankedStars = { scoresaber: {}, beatleader: {} };

    songs.forEach(([start, end], index) => {
        let rankedStates = 0;
        const diffs: [number, number][] = [];

        readMessage(buf, start, end, (field, value, dStart, dEnd) => {
            if (field === 13) rankedStates = value;
            else if (field === 11) diffs.push([dStart, dEnd]);
        });

        if (!(rankedStates & (RANKED_SCORESABER | RANKED_BEATLEADER))) return;

        const hashOffset = hashesStart + index * 20;
        if (hashOffset + 20 > buf.length) return;

        let hash = "";
        for (let b = 0; b < 20; b++) hash += HEX_TABLE[buf[hashOffset + b]];

        for (const [dStart, dEnd] of diffs) {
            let characteristic = DEFAULT_CHARACTERISTIC;
            let difficulty = DEFAULT_DIFFICULTY;
            let ssStarsT100 = 0;
            let blStarsT100 = 0;

            readMessage(buf, dStart, dEnd, (field, value) => {
                if (field === 1) characteristic = value;
                else if (field === 2) difficulty = value;
                else if (field === 4) ssStarsT100 = value;
                else if (field === 5) blStarsT100 = value;
            });

            const characteristicName = PROTO_CHARACTERISTICS[characteristic];
            const difficultyName = DIFFICULTIES[difficulty];
            if (!difficultyName || !isCharacteristic(characteristicName)) continue;

            const key = mapKey({
                hash,
                difficulty: difficultyName,
                characteristic: characteristicName,
            });
            if (rankedStates & RANKED_SCORESABER && ssStarsT100 > 0) {
                result.scoresaber[key] = ssStarsT100 / 100;
            }
            if (rankedStates & RANKED_BEATLEADER && blStarsT100 > 0) {
                result.beatleader[key] = blStarsT100 / 100;
            }
        }
    });

    return result;
}
