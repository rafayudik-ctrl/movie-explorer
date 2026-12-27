# Data contract

This document defines the static files consumed by the browser and by external consumers such as the Kodi add-on. No movie records are bundled in this stage.

## `catalog.bin`

All integers are little-endian. The file begins with a fixed 32-byte header:

| Byte offset | Type | Meaning |
| ---: | --- | --- |
| 0 | 4 ASCII bytes | Magic `AHME` |
| 4 | u16 | `formatVersion` (currently `1`) |
| 6 | u16 | Reserved; must be zero |
| 8 | u32 | Record count |
| 12–31 | bytes | Reserved; zero-filled |

After the header come columnar arrays in this exact order: `ids` (u32), `votes` (u32), `genres` (u32), `years` (u16), `ratings` (u8), `metascores` (u8), `flags` (u8). Each column **starts** at an offset aligned to four bytes. Padding bytes between columns are zero-filled. There is no required padding after the final `flags` column.

| Column | Storage | Meaning |
| --- | --- | --- |
| `ids` | u32 | Numeric IMDb id with the `tt` prefix and leading zeros removed (`tt0111161` becomes `111161`) |
| `votes` | u32 | IMDb vote count |
| `genres` | u32 | Genre bitmask; bit positions follow `manifest.genres` |
| `years` | u16 | Release year |
| `ratings` | u8 | IMDb rating multiplied by ten (`6.5` is stored as `65`) |
| `metascores` | u8 | Metascore; `0` means absent |
| `flags` | u8 | Packed border, sequel and age-group fields |

Flag byte layout:

- Bits 0–1: border (`0` none, `1` white-gray, `2` purple, `3` golden).
- Bit 2: sequel (`0` no, `1` yes).
- Bits 3–4: age group (`0` free, `1` teen, `2` adult).
- Bit 5: top-popular (`1` when the title is in the TMDB most-popular top 100 of the build; red border, wins over the border tiers).
- Bits 6–7: reserved; currently zero.

`encode(columns)` receives the seven columns as equally sized arrays or typed arrays and returns a `Uint8Array`. Domain helpers such as `isVisible()` and `getBorderTier()` use IMDb ratings on a 0–10 scale; divide the stored `ratings` value by ten before passing it to those helpers. The values are already in storage units; in particular, `ratings` must already be multiplied by ten. It rejects values that do not fit their integer storage type.

`decode(buffer)` validates magic, version, reserved header field and exact file length. It returns metadata plus typed-array views over the original input buffer; column data is not copied. For zero-copy typed views, the input byte offset must satisfy four-byte alignment and the host must be little-endian.

## `titles.txt`

UTF-8 text, one title per record, in precisely the same order as every catalog column. Titles must have embedded line breaks removed before writing. LF is the line separator; a final LF is optional. An empty catalog has an empty title file.

## `posters.bin`

Fixed records of 27 bytes, aligned by record order with the catalog. Each populated record contains the 27-byte ASCII TMDB poster hash only: no leading slash and no `.jpg` extension. A record with no poster is 27 zero bytes. The file size is exactly `count × 27` bytes.

## `tmdb-ids.bin` (sidecar)

One little-endian u32 TMDB id per record, in catalog order; `0` means unknown. File size is exactly `count × 4` bytes. The browser ignores it; the Kodi add-on uses it to open the title in Elementum, which is keyed by TMDB id while the catalog is keyed by IMDb id.

## `synopses-NNNN.bin` (sidecar shards)

Synopses (TMDB `overview`, pt-BR with en-US fallback, whitespace collapsed, capped at 700 characters) in shards of `synopsisShardSize` (512) records in catalog order, so a hover or a 50-item page fetches one small file instead of every synopsis. Shard `i` covers records `[i × 512, min(count, (i + 1) × 512))`. Layout, little-endian: u32 record count, then `count + 1` u32 byte offsets into the UTF-8 text block that follows; equal adjacent offsets mean no synopsis. `src/shared/synopses-format.js` is the reference encoder/decoder.

## `manifest.json`

Required fields:

```json
{
  "formatVersion": 1,
  "kind": "movie",
  "version": "<64-character SHA-256>",
  "generatedAt": "<ISO-8601 UTC timestamp>",
  "count": 0,
  "synopsisShardSize": 512,
  "topPopularIds": [],
  "genres": ["Action", "Adventure", "Animation", "Biography", "Comedy", "Crime", "Documentary", "Drama", "Family", "Fantasy", "Film-Noir", "Game-Show", "History", "Horror", "Music", "Musical", "Mystery", "News", "Reality-TV", "Romance", "Sci-Fi", "Short", "Sport", "Talk-Show", "Thriller", "War", "Western"],
  "files": {
    "catalog": "catalog.<64-character SHA-256>.bin",
    "titles": "titles.<64-character SHA-256>.txt",
    "posters": "posters.<64-character SHA-256>.bin",
    "tmdbIds": "tmdb-ids.<64-character SHA-256>.bin",
    "synopses": ["synopses-0000.<64-character SHA-256>.bin"]
  },
  "assignments": {
    "genreBits": ["Action", "Adventure", "Animation", "Biography", "Comedy", "Crime", "Documentary", "Drama", "Family", "Fantasy", "Film-Noir", "Game-Show", "History", "Horror", "Music", "Musical", "Mystery", "News", "Reality-TV", "Romance", "Sci-Fi", "Short", "Sport", "Talk-Show", "Thriller", "War", "Western"],
    "flags": {
      "border": { "none": 0, "white-gray": 1, "purple": 2, "golden": 3 },
      "sequelBit": 2,
      "popularBit": 5,
      "ageGroupShift": 3,
      "ageGroups": { "free": 0, "teen": 1, "adult": 2 }
    }
  }
}
```

The example is a schema illustration, not an actual movie catalog or generated manifest. `genres` is the canonical alphabetic genre list; its array index is the bit index. `assignments` makes the genre and flag encodings explicit for consumers.

Each asset filename embeds the full SHA-256 digest of that asset's exact bytes. `version` is the SHA-256 of the labeled concatenation in this fixed order: UTF-8 bytes of `catalog` followed by a NUL byte, catalog bytes; then `titles` plus NUL, title bytes; then `posters` plus NUL, poster bytes; then `tmdb-ids` plus NUL, tmdb-ids bytes; then, per synopsis shard in order, `synopses` plus NUL, shard bytes. Sidecars are optional in the validator and in the browser loader so manifests published before them keep working; when present they are validated strictly (hashes, counts, duplicate TMDB ids, shard offsets and synopsis length). `scripts/validate.js` verifies these conventions, record counts, line count, poster records, ordering, visibility and the compressed-size budget.

The build manifest also includes `kind` (`"movie"` or `"series"`; movies live in `public/data/`, series in `public/data/series/`, same format) and `topPopularIds`, the numeric IMDb ids classified as popular for this build. The per-record popular flag (bit 5) drives the red border; `topPopularIds` lets the offline validator reapply the visibility precedence exactly, including the positive top-popular rule.
