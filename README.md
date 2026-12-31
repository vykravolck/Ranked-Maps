# Ranked-Maps

Automated publisher for Beat Saber ranked map indexes (**ScoreSaber PPv2**, **ScoreSaber PPv3**, and **BeatLeader**), maintained by **Vykra Volck**.

A GitHub Actions workflow refreshes both JSON indexes every 6 hours and publishes them to the orphan [`ranked-index`](https://github.com/vykravolck/Ranked-Maps/tree/ranked-index) branch so Beat Saber mods can fetch them directly with zero CORS restrictions.

## Published Indexes

| File | Public URL | Contents |
|---|---|---|
| `ranked-index.json` | `https://raw.githubusercontent.com/vykravolck/Ranked-Maps/ranked-index/ranked-index.json` | ScoreSaber stars (from SongDetailsCache) + BeatLeader ranked ratings, modifier profiles, and speed ratings |
| `ppv3-index.json` | `https://raw.githubusercontent.com/vykravolck/Ranked-Maps/ranked-index/ppv3-index.json` | ScoreSaber PPv3 (Realm 2) per-map simplified curves (`<= 0.25 PP` error) + BeatLeader 3-axis features (`[acc, pass, tech, nps]`) |

## Project Structure

```text
.github/workflows/ranked-index.yml   Scheduled + manual GitHub Actions publisher
scripts/
  build-ranked-index.ts              Generates ranked-index.json (schema v2)
  build-ppv3-index.ts                Generates ppv3-index.json (schema v1, incremental)
  lib/
    types.ts                         Shared TypeScript domain & index types
    mapKey.ts                        Canonical difficulty key normalization
    curves.ts                        Curve interpolation, Douglas-Peucker simplification & rounding
    http.ts                          Resilient HTTP JSON client (timeouts, retries, Retry-After)
    songDetailsDump.ts               Minimal protobuf reader for SongDetailsCache dumps
    beatleader.ts                    BeatLeader defaults, API parser & star fallback estimator
    rankedIndex.ts                   Ranked index v2 encoding/decoding & validation
    ppv3Index.ts                     PPv3 index v1 encoding/decoding & validation
    tests/                           Vitest unit test suite
```

## Local Commands

Requires **Node.js >= 22**.

```bash
npm ci

# Build indexes locally
npm run build:index                     # -> ranked-index.json
npm run build:ppv3-index                # -> ppv3-index.json
npm run build:ppv3-index -- --limit 25  # Quick smoke test on 25 maps

# Quality checks
npm run typecheck
npm run lint
npm test
```

Optional environment variables for incremental local builds:

- `PREVIOUS_INDEX_URL`: existing `ranked-index.json` URL used as BeatLeader fallback if the API is unreachable.
- `PREVIOUS_PPV3_INDEX_URL`: existing `ppv3-index.json` URL to reuse unchanged PPv3 curves and BeatLeader features.
