# Decisions and interpretations

## Filter behavior

- The year slider's lower endpoint is the bucket `≤1975`, including every year before 1975; its upper endpoint resolves to the current calendar year. `CLIENT_DEFAULT_FILTERS.year.max = null` means there is no upper restriction, so the full year range is included by default.
- “Ratings” means the IMDb rating (0–10), not Metascore. “Qtd” means the number of IMDb votes. The client never sorts: its filter engine retains the catalog's published order.
- Genre selection uses OR semantics: a movie matches when it has at least one selected genre.
- The anti-comedy exclusion is enabled by default and applied only while Comedy is not selected. Selecting Comedy disables that exclusion so the two controls cannot contradict each other.
- Sequel entries are hidden by default; the age filter starts with all three groups enabled. Empty genre selection means all genres.

## Visibility precedence

- `votes >= ALWAYS_SHOW_VOTES` always makes a record eligible for display.
- A top-popular record with an IMDb rating at or above the configured rating threshold is also eligible before hidden rules are considered.
- “Always show” bypasses only the internal hidden rules. It does not bypass user-selected filters such as year, genre, rating, votes or age group.
- A missing Metascore is represented by zero in `catalog.bin`; `null` and `undefined` are also treated as absent by the domain helper.

## Border bands

- Golden is checked first, then purple. The explicit boundary case `7.5 / 74` is purple because it meets the purple minimum but not the golden conjunction.
- Tiers cascade: the highest tier whose rating AND Metascore minimums are both met wins (golden 7.5/75, purple 6.5/65, white-gray 5.5/55). So `6.4 / 90` and `8.0 / 60` are white-gray. An earlier revision treated white-gray as a closed band (`[5.5, 6.5)` × `[55, 65)`), which left such films without any border while worse films had one; to restore it, add `maxRatingExclusive`/`maxMetascoreExclusive` back to the white-gray entry in `BORDER_TIERS` and a matching check in `getBorderTier`.
- A missing Metascore never produces a border.

## Age groups

- `G`, `PG`, `TV-G` and the `TV-Y*` family are free.
- `PG-13` and `TV-14` are teen.
- `R`, `NC-17` and `TV-MA` are adult.
- Unknown, `Not Rated`, `N/A`, and equivalent unknown markers resolve to adult by default. The fallback group is configurable in `app.config.js`.

## Home availability

- Types 4 (digital), 5 (physical) and 6 (TV) in US or BR count as direct home availability when their release date is not later than `today`.
- If none is found, a record is treated as available only when its earliest known release date is strictly more than the configured fallback period (180 days) in the past.
- Date-only values are compared by their calendar date, converted to a UTC day ordinal; a JavaScript `Date` uses its local calendar date. This avoids local daylight-saving changes altering a release-day comparison.

## Sequel detection

- When collection data is complete and contains the target, the earliest release is the first entry; equal dates are broken by ascending TMDB id.
- Missing dates, invalid ids or an absent target make collection ordering uncertain and trigger the conservative title fallback.
- Title fallback recognizes a terminal digit 2–9, Roman numeral II–IX, or a `Part`/`Chapter` number greater than one, always after a non-empty base title. `X` is excluded ("Malcolm X", "Project X"). The heuristic still misjudges some standalone titles ending in a digit (e.g. "District 9"); correct those with `sequel` entries in `data/overrides.json`. Per-id boolean overrides take precedence.

## Catalog years and refresh budgets

- The catalog contains films of every year (`MIN_CATALOG_YEAR`, 1870, only rejects invalid data); 1975 is just the lower end of the slider, whose first position is the `≤1975` bucket.
- When a provider's call budget runs out or a refresh fails, entries already cached are still published even if past their TTL (counted as `staleEnrichment` in the build report). Only titles never enriched are left out.


## Interface da etapa 4

- A grade usa dimensões fixas vindas de variáveis CSS e geometria pura em `src/components/movie-grid/geometry.js`. O pool é dimensionado pelo viewport e overscan, não pelo total do catálogo; células sem item na última linha ficam ocultas, mantendo a contagem de nós estável durante a rolagem.
- A lista mantém os índices na ordem do catálogo. Não há `sort()` no cliente.
- O Worker mantém a API de faixa existente e aceita também listas esparsas de índices em `getTitles`/`getPosters`, reduzindo a transferência quando filtros deixam grandes lacunas entre os registros visíveis.
- O cache LRU único comporta no máximo 300 entradas combinadas de títulos e hashes de pôster.
- O thread principal conserva cópias apenas de `votes`, `years`, `ratings`, `metascores` e `flags` para a camada visual; o buffer binário original é transferido ao Worker.
- A borda é renderizada diretamente dos bits 0–1 das flags; a UI não recalcula rating/Metascore.
- O TMDB é atribuído no rodapé com seu aviso de não endosso e logo oficial servido pelo domínio oficial. A atribuição deve permanecer em uma seção de créditos.
- O rodapé mostra a origem IMDb, mas não afirma “Used with permission” sem que exista autorização efetiva. A forma completa do crédito exigido/orientado pelo IMDb é documentada no README para aplicação depois da concessão de permissão. A atribuição não elimina as restrições de republicação/uso para bases online/offline; a publicação do catálogo requer validação jurídica/licença apropriada.
