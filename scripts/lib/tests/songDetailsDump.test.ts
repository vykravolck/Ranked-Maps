import { describe, expect, it } from "vitest";
import { parseSongDetailsDump } from "../songDetailsDump";

function encodeVarint(value: number): number[] {
    const bytes: number[] = [];
    let remaining = value;
    do {
        let byte = remaining % 128;
        remaining = Math.floor(remaining / 128);
        if (remaining > 0) byte |= 0x80;
        bytes.push(byte);
    } while (remaining > 0);
    return bytes;
}

const varintField = (field: number, value: number) => [...encodeVarint(field * 8), ...encodeVarint(value)];
const bytesField = (field: number, payload: number[]) => [
    ...encodeVarint(field * 8 + 2),
    ...encodeVarint(payload.length),
    ...payload,
];

const hexToBytes = (hex: string) => hex.match(/../g)!.map((byte) => parseInt(byte, 16));

const HASH_A = "395477673eeadf9b79b9c6b58e99d87c138e0d77";
const HASH_B = "0000000000000000000000000000000000000001";
const HASH_C = "ffffffffffffffffffffffffffffffffffffffff";

function encodeDifficulty(fields: { characteristic?: number; difficulty?: number; ss?: number; bl?: number }): number[] {
    return [
        ...(fields.characteristic !== undefined ? varintField(1, fields.characteristic) : []),
        ...(fields.difficulty !== undefined ? varintField(2, fields.difficulty) : []),
        ...(fields.ss ? varintField(4, fields.ss) : []),
        ...(fields.bl ? varintField(5, fields.bl) : []),
    ];
}

function encodeSong(rankedStates: number, diffs: number[][]): number[] {
    return [
        ...diffs.flatMap((diff) => bytesField(11, diff)),
        ...(rankedStates ? varintField(13, rankedStates) : []),
    ];
}

function encodeContainer(hashes: string[], songs: number[][]): Uint8Array {
    return new Uint8Array([
        ...bytesField(3, hashes.flatMap(hexToBytes)),
        ...songs.flatMap((song) => bytesField(4, song)),
    ]);
}

describe("SongDetailsCache protobuf decoder", () => {
    it("extracts ScoreSaber and BeatLeader ranked star ratings while skipping unranked songs", () => {
        const dump = encodeContainer(
            [HASH_A, HASH_B, HASH_C],
            [
                // Ranked on both platforms (defaults: Standard + ExpertPlus)
                encodeSong(3, [
                    encodeDifficulty({ ss: 842, bl: 949 }),
                    encodeDifficulty({ difficulty: 3, bl: 650 }), // Expert, BL only
                ]),
                // Unranked: must be ignored even if star values exist
                encodeSong(0, [encodeDifficulty({ ss: 500, bl: 500 })]),
                // ScoreSaber ranked OneSaber Hard
                encodeSong(1, [encodeDifficulty({ characteristic: 2, difficulty: 2, ss: 325 })]),
            ],
        );

        const stars = parseSongDetailsDump(dump);
        expect(stars.scoresaber).toEqual({
            [`${HASH_A.toUpperCase()}_ExpertPlus_Standard`]: 8.42,
            [`${HASH_C.toUpperCase()}_Hard_OneSaber`]: 3.25,
        });
        expect(stars.beatleader).toEqual({
            [`${HASH_A.toUpperCase()}_ExpertPlus_Standard`]: 9.49,
            [`${HASH_A.toUpperCase()}_Expert_Standard`]: 6.5,
        });
    });

    it("rejects dumps missing the hashes field", () => {
        expect(() => parseSongDetailsDump(new Uint8Array())).toThrow(/missing hashes/i);
    });
});
