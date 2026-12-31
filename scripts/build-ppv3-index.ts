/**
 * Builds `ppv3-index.json` (schema v1) published to the `ranked-index` branch by
 * `.github/workflows/ranked-index.yml`.
 *
 * Data sources:
 * - ScoreSaber PPv3 (Realm 2) ranked leaderboards and dynamic per-map `/pp-curve` data.
 * - BeatLeader 3-axis ratings (`[accRating, passRating, techRating, nps]`) used by
 *   PPv3 recommenders to model map difficulty style.
 *
 * Incremental updates:
 * When `PREVIOUS_PPV3_INDEX_URL` is set, maps whose `leaderboardId`, `stars`, and
 * `positiveModifiers` flag have not changed reuse their cached simplified curves, and
 * previously fetched BeatLeader features are carried over automatically.
 *
 * Usage:
 *   npm run build:ppv3-index -- [outputPath] [--limit N]
 *
 * Env:
 *   PREVIOUS_PPV3_INDEX_URL (optional) - previously published `ppv3-index.json` URL.
 */
import { writeFileSync } from "node:fs";
import { round2 } from "./lib/curves";
import { ResilientJsonClient, sleep, sortRecordKeys } from "./lib/http";
import { mapKey, normalizeCharacteristic, normalizeDifficulty } from "./lib/mapKey";
import {
    encodeCurveFlat,
    encodePPv3Row,
    isPPv3IndexFile,
    parseCurvePoints,
    PPV3_INDEX_VERSION,
} from "./lib/ppv3Index";
import {
    asFiniteNumber,
    asNonEmptyString,
    isRecord,
    type PPv3FeatureTuple,
    type PPv3IndexFile,
    type PPv3Row,
} from "./lib/types";

const SCORESABER_ORIGIN = "https://scoresaber.com";
const BEATLEADER_ORIGIN = "https://api.beatleader.com";

const PPV3_REALM_ID = 2;
const PAGE_SIZE = 100;
const MIN_PPV3_ENTRIES = 3000;

const CURVE_CONCURRENCY = 3;
const PAGE_DELAY_MS = 150;
const CURVE_DELAY_MS = 150;

const BL_MAX_RANKED_PAGES = 40;
const BL_HASH_FALLBACK_CAP = 350;
const BL_HASH_CONCURRENCY = 4;

interface CliOptions {
    outputPath: string;
    limit: number | null;
}

interface RankedTarget {
    key: string;
    leaderboardId: number;
    stars: number;
    positiveModifiers: boolean;
}

const http = new ResilientJsonClient({
    timeoutMs: 15_000,
    retryDelaysMs: [5_000, 15_000, 30_000],
});

/** Parses optional `[outputPath]` and `--limit N` CLI arguments. */
function parseCliArgs(argv: readonly string[]): CliOptions {
    let outputPath = "ppv3-index.json";
    let limit: number | null = null;

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "--limit" && argv[i + 1]) {
            const parsed = Number(argv[++i]);
            if (Number.isInteger(parsed) && parsed > 0) limit = parsed;
        } else if (!arg.startsWith("--")) {
            outputPath = arg;
        }
    }

    return { outputPath, limit };
}

/** Downloads the previously published PPv3 index for incremental reuse, or returns null. */
async function loadPreviousIndex(url: string | undefined): Promise<PPv3IndexFile | null> {
    if (!url) return null;
    try {
        const raw = await http.getJson(url, { allowNotFound: true });
        if (!isPPv3IndexFile(raw)) return null;
        console.log(
            `Loaded previous PPv3 index (${Object.keys(raw.maps).length} maps, generated ${raw.generatedAt})`,
        );
        return raw;
    } catch {
        return null;
    }
}

/** Lists every currently ranked ScoreSaber PPv3 (Realm 2) difficulty. */
async function listRankedTargets(limit: number | null): Promise<RankedTarget[]> {
    const targets: RankedTarget[] = [];
    const seen = new Set<string>();

    for (let page = 1; ; page++) {
        const url =
            `${SCORESABER_ORIGIN}/api/v2/leaderboards` +
            `?realmId=${PPV3_REALM_ID}&status=RANKED&limit=${PAGE_SIZE}&page=${page}`;
        const raw = await http.getJson(url, { allowNotFound: true });
        if (!isRecord(raw) || !Array.isArray(raw.data) || raw.data.length === 0) break;

        for (const item of raw.data) {
            if (!isRecord(item) || !isRecord(item.map) || !isRecord(item.difficulty) || !isRecord(item.realm)) {
                continue;
            }
            const leaderboardId = asFiniteNumber(item.id);
            const hash = asNonEmptyString(item.map.hash);
            const diffNum = asFiniteNumber(item.difficulty.difficulty);
            const gameMode = asNonEmptyString(item.difficulty.gameMode);
            const stars = asFiniteNumber(item.realm.stars);
            if (
                leaderboardId === null ||
                !hash ||
                diffNum === null ||
                !gameMode ||
                stars === null ||
                stars <= 0
            ) {
                continue;
            }

            const key = mapKey({
                hash: hash.trim().toUpperCase(),
                difficulty: normalizeDifficulty(String(diffNum)),
                characteristic: normalizeCharacteristic(gameMode.replace(/^Solo/, "")),
            });
            if (seen.has(key)) continue;
            seen.add(key);

            targets.push({
                key,
                leaderboardId,
                stars: round2(stars),
                positiveModifiers: item.realm.positiveModifiers === true,
            });
            if (limit !== null && targets.length >= limit) return targets;
        }

        const totalPages = isRecord(raw.metadata) ? asFiniteNumber(raw.metadata.totalPages) : null;
        if (totalPages !== null && page >= totalPages) break;
        if (raw.data.length < PAGE_SIZE) break;
        await sleep(PAGE_DELAY_MS);
    }

    return targets;
}

/** Extracts BeatLeader `[acc, pass, tech, nps]` tuples from an untrusted BeatLeader map object. */
function collectBeatLeaderFeatures(
    rawMap: unknown,
    validKeys: ReadonlySet<string>,
    features: Record<string, PPv3FeatureTuple>,
): number {
    if (!isRecord(rawMap) || !Array.isArray(rawMap.difficulties)) return 0;
    const hash = asNonEmptyString(rawMap.hash)?.trim().toUpperCase();
    if (!hash) return 0;

    let added = 0;
    for (const diff of rawMap.difficulties) {
        if (!isRecord(diff)) continue;
        const diffName = asNonEmptyString(diff.difficultyName);
        const modeName = asNonEmptyString(diff.modeName);
        if (!diffName || !modeName) continue;

        const key = mapKey({
            hash,
            difficulty: normalizeDifficulty(diffName),
            characteristic: normalizeCharacteristic(modeName),
        });
        if (!validKeys.has(key) || features[key]) continue;

        const acc = asFiniteNumber(diff.accRating) ?? 0;
        const pass = asFiniteNumber(diff.passRating) ?? 0;
        const tech = asFiniteNumber(diff.techRating) ?? 0;
        const nps = asFiniteNumber(diff.nps) ?? 0;
        if (acc <= 0 && pass <= 0 && tech <= 0) continue;

        features[key] = [round2(acc), round2(pass), round2(tech), round2(nps)];
        added++;
    }

    return added;
}

/** Populates BeatLeader 3-axis difficulty features via previous cache, bulk ranked pass, and per-hash fallback. */
async function fetchBeatLeaderFeatures(
    validKeys: ReadonlySet<string>,
    previousFeatures: Record<string, PPv3FeatureTuple> | undefined,
    limit: number | null,
): Promise<Record<string, PPv3FeatureTuple>> {
    const features: Record<string, PPv3FeatureTuple> = {};
    let reused = 0;

    if (previousFeatures) {
        for (const key of validKeys) {
            const prev = previousFeatures[key];
            if (Array.isArray(prev) && prev.length >= 4) {
                features[key] = [prev[0], prev[1], prev[2], prev[3]];
                reused++;
            }
        }
    }

    let bulkAdded = 0;
    try {
        for (let page = 1; page <= BL_MAX_RANKED_PAGES; page++) {
            const url = `${BEATLEADER_ORIGIN}/maps?count=${PAGE_SIZE}&type=ranked&page=${page}`;
            const raw = await http.getJson(url, { allowNotFound: true });
            if (!isRecord(raw) || !Array.isArray(raw.data) || raw.data.length === 0) break;

            for (const item of raw.data) {
                bulkAdded += collectBeatLeaderFeatures(item, validKeys, features);
            }

            const total = isRecord(raw.metadata) ? asFiniteNumber(raw.metadata.total) : null;
            if (total !== null && page * PAGE_SIZE >= total) break;
            if (raw.data.length < PAGE_SIZE) break;
            await sleep(PAGE_DELAY_MS);
        }
    } catch (err) {
        console.warn("[PPv3/BL] Bulk BeatLeader ranked fetch failed, keeping partial features:", err);
    }

    // Incremental per-hash lookup for PPv3 maps not covered by BeatLeader's ranked list.
    const missingHashes = new Set<string>();
    for (const key of validKeys) {
        if (features[key]) continue;
        const hash = key.split("_")[0];
        if (hash) missingHashes.add(hash);
    }

    const fallbackCap = limit !== null ? Math.min(limit, 10) : BL_HASH_FALLBACK_CAP;
    const fallbackHashes = Array.from(missingHashes).slice(0, fallbackCap);
    let fallbackIdx = 0;
    let fallbackAdded = 0;

    async function fallbackWorker(): Promise<void> {
        while (true) {
            const idx = fallbackIdx++;
            if (idx >= fallbackHashes.length) return;
            const hash = fallbackHashes[idx];
            try {
                const rawMap = await http.getJson(
                    `${BEATLEADER_ORIGIN}/map/hash/${hash.toLowerCase()}`,
                    { allowNotFound: true },
                );
                if (rawMap) fallbackAdded += collectBeatLeaderFeatures(rawMap, validKeys, features);
            } catch {
                // Non-fatal: the map simply remains without BeatLeader 3-axis features.
            }
            await sleep(CURVE_DELAY_MS);
        }
    }

    if (fallbackHashes.length > 0) {
        const workers = Math.min(BL_HASH_CONCURRENCY, fallbackHashes.length);
        await Promise.all(Array.from({ length: workers }, () => fallbackWorker()));
    }

    console.log(
        `[PPv3/BL] Features: ${Object.keys(features).length}/${validKeys.size} keys ` +
            `(reused: ${reused}, bulk: ${bulkAdded}, fallback: ${fallbackAdded})`,
    );
    return features;
}

async function main(): Promise<void> {
    const { outputPath, limit } = parseCliArgs(process.argv.slice(2));
    const previous = await loadPreviousIndex(process.env.PREVIOUS_PPV3_INDEX_URL);
    const targets = await listRankedTargets(limit);

    if (limit === null && targets.length < MIN_PPV3_ENTRIES) {
        throw new Error(`Suspicious PPv3 list: only ${targets.length} ranked maps returned`);
    }

    const maps: Record<string, PPv3Row> = {};
    const positiveModifierCurves: Record<string, number[]> = {};
    const toFetch: RankedTarget[] = [];
    let reused = 0;

    for (const target of targets) {
        const prevRow = previous?.maps[target.key];
        const posFlag = target.positiveModifiers ? 1 : 0;
        const unchanged =
            Array.isArray(prevRow) &&
            prevRow.length >= 8 &&
            prevRow[0] === target.leaderboardId &&
            prevRow[1] === target.stars &&
            prevRow[3] === posFlag;

        if (unchanged) {
            maps[target.key] = prevRow;
            const prevPosCurve = previous?.positiveModifierCurves?.[target.key];
            if (target.positiveModifiers && Array.isArray(prevPosCurve) && prevPosCurve.length >= 4) {
                positiveModifierCurves[target.key] = prevPosCurve;
            }
            reused++;
        } else {
            toFetch.push(target);
        }
    }

    console.log(`PPv3 targets: ${targets.length} total, ${reused} reused, ${toFetch.length} to fetch`);

    let nextIdx = 0;
    let fetched = 0;
    let skipped = 0;
    let completed = 0;

    async function curveWorker(): Promise<void> {
        while (true) {
            const idx = nextIdx++;
            if (idx >= toFetch.length) return;
            const target = toFetch[idx];
            try {
                const url =
                    `${SCORESABER_ORIGIN}/api/v2/realms/${PPV3_REALM_ID}/pp-curve` +
                    `?leaderboardId=${target.leaderboardId}`;
                const raw = await http.getJson(url, { allowNotFound: true });
                const maxPP = isRecord(raw) ? asFiniteNumber(raw.maxPP) : null;
                const curve = isRecord(raw) ? parseCurvePoints(raw.curve) : [];

                if (!isRecord(raw) || curve.length < 2 || maxPP === null || maxPP <= 0) {
                    skipped++;
                } else {
                    const posCurve = parseCurvePoints(raw.positiveModifierCurve);
                    const info = {
                        stars: target.stars,
                        maxPP,
                        positiveModifiers: target.positiveModifiers,
                        curve,
                        positiveModifierCurve: posCurve.length >= 2 ? posCurve : null,
                    };
                    maps[target.key] = encodePPv3Row(target.leaderboardId, info);
                    if (target.positiveModifiers && info.positiveModifierCurve) {
                        positiveModifierCurves[target.key] = encodeCurveFlat(info.positiveModifierCurve, maxPP);
                    }
                    fetched++;
                }
            } catch (err) {
                console.warn(`[PPv3] Failed to fetch curve for ${target.key} (#${target.leaderboardId}):`, err);
                skipped++;
            }

            completed++;
            if (completed % 250 === 0 || completed === toFetch.length) {
                console.log(`Progress: ${completed}/${toFetch.length} (fetched: ${fetched}, skipped: ${skipped})`);
            }
            await sleep(CURVE_DELAY_MS);
        }
    }

    if (toFetch.length > 0) {
        const workers = Math.min(CURVE_CONCURRENCY, toFetch.length);
        await Promise.all(Array.from({ length: workers }, () => curveWorker()));
    }

    const totalMaps = Object.keys(maps).length;
    if (limit === null && totalMaps < MIN_PPV3_ENTRIES) {
        throw new Error(`Too few PPv3 maps built: ${totalMaps} (< ${MIN_PPV3_ENTRIES})`);
    }

    const features = await fetchBeatLeaderFeatures(new Set(Object.keys(maps)), previous?.features, limit);

    const index: PPv3IndexFile = {
        version: PPV3_INDEX_VERSION,
        generatedAt: new Date().toISOString(),
        maps: sortRecordKeys(maps),
        ...(Object.keys(positiveModifierCurves).length > 0
            ? { positiveModifierCurves: sortRecordKeys(positiveModifierCurves) }
            : {}),
        ...(Object.keys(features).length > 0 ? { features: sortRecordKeys(features) } : {}),
    };

    const json = JSON.stringify(index);
    writeFileSync(outputPath, json);
    console.log(
        `${outputPath}: ${totalMaps} PPv3 maps (reused: ${reused}, fetched: ${fetched}, skipped: ${skipped}), ` +
            `${(json.length / 1024).toFixed(1)} KB`,
    );
}

await main();
