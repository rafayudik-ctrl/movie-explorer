# Acceptance audit — business rules and tests

This table maps the implemented rules to the automated tests that protect them. Test names are the exact `node:test` descriptions in `tests/unit/` unless otherwise stated.

| Rule / contract | Expected behavior | Automated coverage |
|---|---|---|
| Genre table | Alphabetical, stable bit assignment; bit 31 supported; more than 32 genres rejected | `genres-age-sequel.test.js`: “genre table is alphabetic and masks use OR semantics”; “genre mask supports bit 31 and rejects more than 32 genres” |
| User genre filter | OR semantics: any selected genre matches; empty selection includes all | `client-filters.test.js`: “genres uses OR semantics and empty selection means every movie” |
| Sequel filter | Sequences hidden by default; shown when enabled | `client-filters.test.js`: “sequels are hidden by default and shown when explicitly enabled” |
| Anti-comedy | Default on; excludes Comedy only when Comedy is not selected; selecting Comedy disables its effect | `client-filters.test.js`: “anti-comedy excludes Comedy only when Comedy is not selected” |
| Year filter | Lower endpoint 1965 means no lower bound; a higher minimum applies a lower bound; max is inclusive | `client-filters.test.js`: “year lower endpoint (1965) means no lower bound; higher endpoint applies a lower bound” |
| Age filter | Only enabled free/teen/adult groups remain; all enabled means no restriction | `client-filters.test.js`: “age filter includes only enabled age groups” |
| Search | Substring search, case- and accent-insensitive | `client-filters.test.js`: “search is case- and accent-insensitive substring matching” |
| Filter order | Filter engine preserves incoming catalog indices and does not sort; active predicates are ordered by declared cost | `client-filters.test.js`: “engine retains the incoming catalog index order and never sorts”; “filter compilation sorts active predicates from cheaper to more expensive” |
| Golden border | Golden at inclusive rating 7.5 and Metascore 75; higher tier wins over lower tiers | `borders.test.js`: “golden threshold is inclusive” |
| Purple border | Purple is selected below the golden Metascore boundary when its own lower bounds are met | `borders.test.js`: “purple is selected immediately below the golden metascore boundary” |
| White-gray border | Inclusive lower limits; applies until a higher tier is met; a better score never gets a lower tier | `borders.test.js`: “white-gray threshold is inclusive and applies until a higher tier is met”; “a better score never receives a lower border tier than a worse one” |
| Films before 1965 | Never fetched nor listed | `imdb-datasets.test.js`: “IMDb provider drops films released before 1965…” |
| Hindi films | TMDB original language `hi` is excluded without a details or OMDb call, also when cached | `tmdb.test.js`: “TMDB skips the details call and flags Hindi originals”; `build-pipeline.test.js`: “Hindi originals are excluded before OMDb is called, even when cached” |
| Anti-animation | Default on; hides Animation unless Animation is selected | `client-filters.test.js`: “anti-animation hides Animation unless Animation is selected” |
| Excluded genres | Movies with any excluded genre are hidden; an included genre is never excluded; URL round trip | `client-filters.test.js`: “excluded genres hide every movie that has any of them”; `url-state.test.js`: “excluded genres and anti-animation round-trip…” |
| Popular border | Top-popular bit gives `tier-popular` and wins over rating tiers | `grid-flags.test.js`: “the top-popular bit wins over the rating tier…” |
| Indian languages | All listed Indian original languages are excluded without a details call | `tmdb.test.js`: “every Indian-language original is excluded without a details call” |
| Series dataset | Series use the IMDb tv types, TMDB tv endpoints, own manifest/cache, same visibility rules, no home-availability or collection step | `imdb-datasets.test.js`: “…series mode keeps tvSeries and tvMiniSeries only”; `tmdb.test.js`: “TMDB series mode…”; `build-pipeline.test.js`: “series build publishes its own dataset…” |
| Series tab state | The selected kind is kept in the URL (`t=s`); series manifest is cached and served with `no-cache` | `url-state.test.js`: “the selected kind (series)…”; `service-worker.test.js`: “the series manifest is cached…”; `deployment-config.test.js` |
| Stale cache fallback | Exhausted refresh budget does not drop cached titles | `build-pipeline.test.js`: “an exhausted refresh budget keeps serving cached enrichment…” |
| Search performance/correctness | Linear scan; same result as per-title substring test | `client-filters.test.js`: “search matches the naive per-title substring test…” |
| Missing Metascore | No border is assigned without a Metascore | `borders.test.js`: “missing metascore and insufficient scores produce no border” |
| Flag-to-class mapping | Bits 0–1 map to `tier-1`, `tier-2`, `tier-3`; sequel/age bits cannot affect border class | `grid-flags.test.js`: “border flag codes map to the matching CSS tier classes”; “border tier ignores sequel and age bits but preserves border bits”; “invalid flag values do not create a CSS class” |
| Always-show precedence | `votes >= 25,000` wins over all hidden rules | `visibility.test.js`: “always-show votes wins over all hidden rules” |
| Top-popular positive precedence | Top popular with rating `>=6.5` is shown even when another hidden rule would otherwise match | `visibility.test.js`: “top popular rating threshold wins over very low metascore” |
| Missing-Metascore hidden rule | Votes `<6,000` without Metascore are hidden; a healthy present Metascore avoids this specific rule | `visibility.test.js`: “hides low-vote movies without a metascore”; “does not hide low-vote movies when metascore exists and is healthy”; “missing metascore is not evaluated by metascore-specific rules” |
| Low-rating + low-Metascore hidden rule | Metascore `<=50` together with IMDb rating `<=5.0` is hidden | `visibility.test.js`: “hides low metascore combined with low rating at inclusive limits” |
| Top-popular low-rating hidden rule | Top popular with rating `<=5.0` and votes `<15,000` is hidden unless rescued by earlier precedence | `visibility.test.js`: “hides low-rated top-popular candidates below the vote threshold” |
| Very-low-Metascore hidden rule | Metascore `<=45` is hidden unless rescued by earlier precedence | `visibility.test.js`: “hides very low metascore regardless of rating when not rescued by precedence” |
| Visibility precedence | Always-show, top-popular positive condition, then hidden rules, then default visible | Combined cases in `visibility.test.js`, especially the two precedence tests above and all individual hidden-rule tests |
| Ranking | Rating descending, votes descending, Metascore descending (missing = -1), numeric IMDb id ascending | `ranking.test.js`: “ranking orders by rating, votes, metascore, then ascending id”; “missing metascore sorts below a present metascore after rating and votes tie” |
| Collection sequel detection | Earliest release is not a sequel; ties use lower TMDB id | `genres-age-sequel.test.js`: “collection sequence detection uses oldest date and id tie-break” |
| Sequel fallback/override | Conservative title heuristic recognizes supported sequel suffixes; explicit override wins when collection is not authoritative | `genres-age-sequel.test.js`: “sequel title heuristic is conservative and id overrides win”; `build-pipeline.test.js`: “fixture pipeline filters, enriches, publishes, and validates sorted output” |
| Age-rating mapping | Configured G/PG/TV-G, PG-13/TV-14 and adult ratings map correctly; unknown fallback is configurable | `genres-age-sequel.test.js`: “age ratings map to free, teen, adult and configurable unknown fallback” |
| Home availability | Digital/physical/TV releases in home regions count; future/out-of-region dates do not; fallback is strictly after configured days | `home-availability.test.js`: all four availability tests |
| Binary contract | Little-endian round-trip, zero-copy decode views, empty catalog, magic/version/reserved/size validation and range checks | `catalog-format.test.js`: all eight codec tests |
| Pipeline publication guard | Provider failure threshold or exhausted OMDb budget does not replace an earlier manifest | `build-pipeline.test.js`: “provider failure-rate guard keeps the previous published manifest untouched”; “an exhausted OMDb budget does not replace the catalog with an empty build” |
| Cache and HTTP behavior | Provider TTLs, call budgets, 429/Retry-After, concurrency cap | `cache-and-http.test.js`: all six tests |
| Client data lifecycle | Loader priority/deferred posters, typed errors, retry, abort, store/unsubscribe, debounce cancellation | `client-core.test.js`: all nine tests |
| URL state security | Round trip, malicious URL values fall back to defaults, unsafe storage is validated, listeners are removed | `url-state.test.js`: all five tests |
| Virtualized grid geometry | Column count, visible/overscan range, exact total height, end-of-list clamp, bounded node pool | `grid-geometry.test.js`: all six tests |
| Poster LRU | Combined cache stays at or below 300 and evicts least recently used values | `grid-flags.test.js`: “LRU cache enforces a maximum of 300 combined entries and evicts least-recently-used values” |
| Service worker update/cache policy | Foreign origins are not intercepted; hashed assets are cache-first; manifest is stale-while-revalidate and announces version changes; navigation falls back offline; `skipWaiting` requires explicit message | `service-worker.test.js`: all eight tests |
| Static deployment security | Strict same-origin script/style CSP, TMDB poster origin allowlist, cache header override for mutable manifest, generated same-origin app icons and no inline source HTML | `deployment-config.test.js`: all three tests |

## Coverage boundaries

- These tests exercise the domain/filter engine and build pipeline in Node, including synthetic fixtures. They do not grant rights to publish IMDb-derived data.
- `public/sw.js`, Cloudflare `_headers`, and GitHub workflow execution are subject to deployment/browser validation; local static checks cannot emulate a deployed Cloudflare Pages edge.
- Keyboard-only use, assistive technology, 360 px rendering, real poster loading, browser Worker timings, DOM pool count while scrolling and heap retention are manual QA tasks listed in `docs/QA.md` and `docs/PERFORMANCE.md`.
