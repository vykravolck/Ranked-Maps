/**
 * Builds `ranked-index.json` (schema v2) published to the `ranked-index` branch by
 * `.github/workflows/ranked-index.yml`.
 *
 * Data sources:
 * - ScoreSaber PPv2 stars: SongDetailsCache protobuf dump (`songDetails2_v3.gz`).
 * - BeatLeader ranked maps: BeatLeader REST API (full pass/acc/tech ratings, modifier
 *   profiles, and FS/SF/SS speed ratings).
 *
 * Fallback behavior:
 * If BeatLeader refuses CI requests (e.g. Cloudflare block), BeatLeader data from
 * `PREVIOUS_INDEX_URL` is reused when available; otherwise ratings are estimated from
 * SongDetailsCache star values so the index stays fresh for ScoreSaber.
 *
 * Usage:
 *   npm run build:index -- [outputPath]
 *
 * Env:
 *   PREVIOUS_INDEX_URL (optional) - previously published `ranked-index.json` URL.
 */
import { writeFileSync } from "node:fs";
import { parseBeatLeaderDifficulty } from "./lib/beatleader";
import { ResilientJsonClient, sleep, sortRecordKeys } from "./lib/http";
import { mapKey, normalizeCharacteristic, normalizeDifficulty } from "./lib/mapKey";
import {
    buildIndexFromStars,
    encodeBeatLeaderRow,
    isRankedIndexFile,
    RANKED_INDEX_VERSION,
} from "./lib/rankedIndex";
import { downloadRankedStars } from "./lib/songDetailsDump";
import {
    asFiniteNumber,
    asNonEmptyString,
    isRecord,
    type BeatLeaderRow,
    type RankedIndexFile,
} from "./lib/types";

const OUTPUT_PATH = process.argv[2] ?? "ranked-index.json";
const PREVIOUS_INDEX_URL = process.env.PREVIOUS_INDEX_URL;

const BEATLEADER_HOSTS: readonly string[] = [
    "https://api.beatleader.xyz",
    "https://api.beatleader.com",
];
const BEATLEADER_PAGE_SIZE = 100;
const REQUEST_DELAY_MS = 250;

/** Sanity floors preventing a broken upstream response from overwriting a good published index. */
const MIN_SCORESABER_ENTRIES = 3000;
const MIN_BEATLEADER_ENTRIES = 2000;

interface BeatLeaderBuildResult {
    rows: Record<string, BeatLeaderRow>;
    profiles: number[][];
    source: RankedIndexFile["beatleaderSource"];
}

const http = new ResilientJsonClient({
    timeoutMs: 15_000,
    retryDelaysMs: [2_000, 5_000],
});

/** Fetches every ranked difficulty from BeatLeader's paginated leaderboards endpoint. */
async function fetchBeatLeaderRanked(): Promise<BeatLeaderBuildResult> {
    const rows: Record<string, BeatLeaderRow> = {};
    const profiles: number[][] = [];

    for (let page = 1; ; page++) {
        const raw = await http.getJsonFromHosts(
            BEATLEADER_HOSTS,
            `/leaderboards?type=ranked&page=${page}&count=${BEATLEADER_PAGE_SIZE}`,
        );
        if (!isRecord(raw) || !Array.isArray(raw.data)) {
            throw new Error(`Unexpected BeatLeader leaderboards payload on page ${page}`);
        }

        for (const item of raw.data) {
            if (!isRecord(item) || !isRecord(item.song) || !isRecord(item.difficulty)) continue;
            const hash = asNonEmptyString(item.song.hash);
            const diffName = asNonEmptyString(item.difficulty.difficultyName);
            const modeName = asNonEmptyString(item.difficulty.modeName);
            if (!hash || !diffName || !modeName) continue;

            const info = parseBeatLeaderDifficulty(item.difficulty);
            if (!info) continue;

            const key = mapKey({
                hash: hash.trim().toUpperCase(),
                difficulty: normalizeDifficulty(diffName),
                characteristic: normalizeCharacteristic(modeName),
            });
            rows[key] = encodeBeatLeaderRow(info, profiles);
        }

        const total = isRecord(raw.metadata) ? asFiniteNumber(raw.metadata.total) : null;
        if (total !== null && page * BEATLEADER_PAGE_SIZE >= total) break;
        if (raw.data.length < BEATLEADER_PAGE_SIZE) break;
        await sleep(REQUEST_DELAY_MS);
    }

    const entryCount = Object.keys(rows).length;
    if (entryCount < MIN_BEATLEADER_ENTRIES) {
        throw new Error(`Only ${entryCount} BeatLeader entries received (floor: ${MIN_BEATLEADER_ENTRIES})`);
    }

    return { rows, profiles, source: "api" };
}

/** Reuses BeatLeader rows from the currently published index if it originated from the live API. */
async function loadPreviousBeatLeaderData(): Promise<BeatLeaderBuildResult | null> {
    if (!PREVIOUS_INDEX_URL) return null;
    try {
        const raw = await http.getJson(PREVIOUS_INDEX_URL, { allowNotFound: true });
        if (!isRankedIndexFile(raw) || raw.beatleaderSource !== "api") return null;
        console.warn(`Reusing BeatLeader data from previously published index (${raw.generatedAt})`);
        return {
            rows: raw.beatleader,
            profiles: raw.blModifierProfiles,
            source: "api",
        };
    } catch {
        return null;
    }
}

async function main(): Promise<void> {
    const stars = await downloadRankedStars();
    const ssCount = Object.keys(stars.scoresaber).length;
    if (ssCount < MIN_SCORESABER_ENTRIES) {
        throw new Error(`Suspicious SongDetails dump: only ${ssCount} ScoreSaber entries`);
    }

    let beatleader: BeatLeaderBuildResult;
    try {
        beatleader = await fetchBeatLeaderRanked();
    } catch (err) {
        console.warn(`::warning::BeatLeader API unavailable, falling back.\n${String(err)}`);
        const fromDump = buildIndexFromStars(stars);
        beatleader = (await loadPreviousBeatLeaderData()) ?? {
            rows: fromDump.beatleader,
            profiles: fromDump.blModifierProfiles,
            source: "dump",
        };
    }

    const index: RankedIndexFile = {
        version: RANKED_INDEX_VERSION,
        generatedAt: new Date().toISOString(),
        beatleaderSource: beatleader.source,
        scoresaber: sortRecordKeys(stars.scoresaber),
        beatleader: sortRecordKeys(beatleader.rows),
        blModifierProfiles: beatleader.profiles,
    };

    const json = JSON.stringify(index);
    writeFileSync(OUTPUT_PATH, json);
    console.log(
        `${OUTPUT_PATH}: ${ssCount} ScoreSaber, ${Object.keys(beatleader.rows).length} BeatLeader difficulties ` +
            `(BeatLeader source: ${beatleader.source}, ${beatleader.profiles.length} modifier profiles, ` +
            `${(json.length / 1024).toFixed(1)} KB)`,
    );
}

await main();
