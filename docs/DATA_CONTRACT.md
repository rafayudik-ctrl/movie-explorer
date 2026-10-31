# Data contract

This document defines the static files consumed by the browser. No movie records are bundled in this stage.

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
- Bits 5–7: reserved; currently zero.

`encode(columns)` receives the seven columns as equally sized arrays or typed arrays and returns a `Uint8Array`. Domain helpers such as `isVisible()` and `getBorderTier()` use IMDb ratings on a 0–10 scale; divide the stored `ratings` value by ten before passing it to those helpers. The values are already in storage units; in particular, `ratings` must already be multiplied by ten. It rejects values that do not fit their integer storage type.

`decode(buffer)` validates magic, version, reserved header field and exact file length. It returns metadata plus typed-array views over the original input buffer; column data is not copied. For zero-copy typed views, the input byte offset must satisfy four-byte alignment and the host must be little-endian.

## `titles.txt`

UTF-8 text, one title per record, in precisely the same order as every catalog column. Titles must have embedded line breaks removed before writing. LF is the line separator; a final LF is optional. An empty catalog has an empty title file.

## `posters.bin`

Fixed records of 27 bytes, aligned by record order with the catalog. Each populated record contains the 27-byte ASCII TMDB poster hash only: no leading slash and no `.jpg` extension. A record with no poster is 27 zero bytes. The file size is exactly `count × 27` bytes.

## `manifest.json`

Required fields:

```json
{
  "formatVersion": 1,
  "version": "<64-character SHA-256>",
  "generatedAt": "<ISO-8601 UTC timestamp>",
  "count": 0,
  "topPopularIds": [],
  "genres": ["Action", "Adventure", "Animation", "Biography", "Comedy", "Crime", "Documentary", "Drama", "Family", "Fantasy", "Film-Noir", "Game-Show", "History", "Horror", "Music", "Musical", "Mystery", "News", "Reality-TV", "Romance", "Sci-Fi", "Short", "Sport", "Talk-Show", "Thriller", "War", "Western"],
  "files": {
    "catalog": "catalog.<64-character SHA-256>.bin",
    "titles": "titles.<64-character SHA-256>.txt",
    "posters": "posters.<64-character SHA-256>.bin"
  },
  "assignments": {
    "genreBits": ["Action", "Adventure", "Animation", "Biography", "Comedy", "Crime", "Documentary", "Drama", "Family", "Fantasy", "Film-Noir", "Game-Show", "History", "Horror", "Music", "Musical", "Mystery", "News", "Reality-TV", "Romance", "Sci-Fi", "Short", "Sport", "Talk-Show", "Thriller", "War", "Western"],
    "flags": {
      "border": { "none": 0, "white-gray": 1, "purple": 2, "golden": 3 },
      "sequelBit": 2,
      "ageGroupShift": 3,
      "ageGroups": { "free": 0, "teen": 1, "adult": 2 }
    }
  }
}
```

The example is a schema illustration, not an actual movie catalog or generated manifest. `genres` is the canonical alphabetic genre list; its array index is the bit index. `assignments` makes the genre and flag encodings explicit for consumers.

Each asset filename embeds the full SHA-256 digest of that asset's exact bytes. `version` is the SHA-256 of the labeled concatenation in this fixed order: UTF-8 bytes of `catalog` followed by a NUL byte, catalog bytes; then `titles` plus NUL, title bytes; then `posters` plus NUL, poster bytes. `scripts/validate.js` verifies these conventions, record counts, line count, poster records, ordering, visibility and the compressed-size budget.

The build manifest also includes `topPopularIds`, the numeric IMDb ids classified as popular for this build. This lets the offline validator reapply the visibility precedence exactly, including the positive top-popular rule, without storing another per-record flag in the compact binary layout.
