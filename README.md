# At Home Movie Explorer

Catálogo estático de filmes disponíveis para assistir em casa. O navegador não possui backend, login, banco de dados ou chaves privadas: recebe arquivos estáticos versionados, decodifica o catálogo em um Web Worker e filtra os índices sem reordenar os registros.

## Arquitetura

```text
BUILD / Node.js 20+
IMDb datasets (TSV.GZ, streaming) ─┐
TMDB API (Bearer token) ────────────┼─> providers isolados
OMDb API (API key) ─────────────────┘
       │
       v
scripts/build-catalog.js
  ├─ data-cache/enrichment.json + collections.json (retomada incremental)
  ├─ regras src/domain + overrides opcionais
  ├─ encode() + hashes SHA-256
  └─ public/data/{catalog.<hash>.bin,titles.<hash>.txt,posters.<hash>.bin,manifest.json}
       │
       v
Vite build ──> dist/ ──> Cloudflare Pages
       │
       v
BROWSER / sem API keys
index.html + CSS próprio + manifest.webmanifest
       │
       ├─ catalog-loader -> ArrayBuffer transferido
       ├─ catalog.worker -> decode zero-copy + filtros em um laço
       ├─ store <-> URL/localStorage
       ├─ filtros nativos + grade virtualizada/LRU
       └─ service worker -> shell offline, assets imutáveis e aviso de catálogo novo
```

`public/data/` contém os dados publicados, não os fontes. A criação desses arquivos continua centralizada em `scripts/build-catalog.js`; não existe segundo pipeline para duplicar o cruzamento IMDb/OMDb/TMDB.

## Requisitos e comandos

- Node.js 20 ou superior (o pipeline de dados usa `fetch` nativo).
- npm.
- Vite é dependência exclusiva de desenvolvimento/build; a aplicação não carrega bibliotecas de runtime.

Primeira instalação neste checkout, enquanto `package-lock.json` ainda não existe:

```sh
npm install
```

Depois de versionar o `package-lock.json`, instalações limpas e CI devem usar:

```sh
npm ci
npm run dev
npm test
npm run build
npm run check:budgets
# Requer catálogo real previamente gerado em public/data:
npm run validate
```

**Reprodutibilidade de dependências:** este pacote ainda não contém `package-lock.json`. A tentativa de gerar o lockfile nesta sessão não conseguiu acessar o registry npm; por isso, faça `npm install` em um ambiente com acesso ao npm, versione o `package-lock.json` gerado e use `npm ci` nas instalações seguintes. Os workflows têm um bootstrap temporário que gera o lockfile antes de `npm ci` quando ele ainda não está no repositório; o cache npm do `setup-node` só deve ser habilitado depois que o lockfile for commitado.

Pipeline e validação sem rede, usando apenas fixtures:

```sh
npm run build:data -- --fixtures
npm run validate -- --fixtures
```

Build de dados real:

```sh
TMDB_TOKEN=... OMDB_KEY=... npm run build:data
TMDB_TOKEN=... OMDB_KEY=... npm run build:data -- --max-omdb=1000 --max-tmdb=20000
TMDB_TOKEN=... OMDB_KEY=... npm run build:data -- --kind=series --max-omdb=400   # catálogo de séries (public/data/series/)
npm run validate
```

`npm run build` executa `vite build`. Os ícones (`public/favicon.svg` e os PNGs em `public/` e `public/icons/`, filme 8mm em estilo "adolescente") ficam versionados no repositório e não são regenerados no build. Não há scripts inline no HTML produzido. `npm run measure:worker` executa a medição sintética de 30 mil registros descrita em `docs/PERFORMANCE.md`.

### Dados, cache e backfill inicial

O pipeline existente em `scripts/build-catalog.js` faz o download em streaming de `title.basics.tsv.gz` e `title.ratings.tsv.gz`, mantém candidatos `movie` não adultos, cruza TMDB e OMDb, aplica as regras da etapa 1 e grava `catalog.bin`, `titles.txt`, `posters.bin` e `manifest.json` com nomes content-addressed. O relatório lista o funil, registros sem enriquecimento, falhas por provider e tamanhos dos arquivos. Falhas acima da taxa configurada abortam a publicação, preservando o catálogo anterior.

O plano gratuito do OMDb permite aproximadamente **1.000 chamadas por dia**. Cada candidato que ainda precisa de dados OMDb pode consumir uma chamada; por isso, o backfill completo inicial pode levar vários dias ou exigir um plano/chave paga. A fila começa pelos filmes com mais votos e o cache `data-cache/enrichment.json` retoma os itens já enriquecidos. `data-cache/collections.json` mantém as coleções TMDB. TTL: 7 dias para filmes com lançamento há menos de um ano e 180 dias para os mais antigos. O limite é configurável por execução com `--max-omdb=N` e `--max-tmdb=N`. **Séries** usam o mesmo pipeline com `--kind=series` (cache `data-cache/enrichment-series.json`, saída em `public/data/series/`). A chave gratuita do OMDb é compartilhada entre filmes e séries: o workflow divide a cota em `omdb_budget` (filmes, padrão 600) e `omdb_budget_series` (séries, padrão 400); o passo das séries não bloqueia o dos filmes.

O workflow `Update movie catalog` tem execução semanal e `workflow_dispatch` com os dois orçamentos. O job fica **ignorado** enquanto `DATA_PUBLICATION_AUTHORIZED` não for exatamente `true`; portanto, não consome as cotas nem persiste dados antes da autorização. Depois de regularizar a licença e habilitar a variável, faça o backfill disparando o workflow manualmente várias vezes, aumentando os orçamentos conforme a cota disponível; alternativamente, altere temporariamente o cron para diário e retorne-o ao semanal quando o cache estiver completo. O estado incremental fica no branch Git dedicado `data-cache`, não em `actions/cache` (que expira após períodos sem uso). O workflow cria esse branch no primeiro uso e só commita quando os JSONs mudam.

O workflow gera e valida os dados, cria o site e só então publica no Cloudflare Pages. Ele só executa na branch `main`, pois recebe secrets de providers e deploy. É necessário configurar `TMDB_TOKEN` e `OMDB_KEY` como GitHub Secrets; `CLOUDFLARE_API_TOKEN` e `CLOUDFLARE_ACCOUNT_ID` como secrets; e `CLOUDFLARE_PAGES_PROJECT` como repository variable. Para impedir publicação antes da regularização da licença, também é obrigatório configurar `DATA_PUBLICATION_AUTHORIZED=true` como repository variable **somente após a autorização estar resolvida**. Sem esse valor, o job fica `skipped`: não consulta providers, não commita o cache no branch remoto e não executa o deploy; a implantação anterior permanece ativa. Há ainda uma verificação explícita imediatamente antes de persistir o cache e liberar o deploy. O cache incremental é guardado no branch dedicado `data-cache`; os arquivos dessa pasta são adicionados explicitamente nesse branch mesmo que `.gitignore` os exclua no branch da aplicação.

### Overrides

`data/overrides.json` é opcional:

```json
{
  "sequel": {
    "tt1234567": true,
    "tt7654321": false
  },
  "exclude": ["tt1111111"]
}
```

A coleção TMDB completa é autoritativa; quando não permite concluir a ordem, o override precede a heurística conservadora de título.

## Cliente e filtros plugáveis

O `catalog.bin` já chega ordenado pelo pipeline. O cliente **nunca reordena**; filtra `Uint32Array` de índices e preserva a ordem de origem. `catalog.worker.js` usa `decode()` zero-copy; as colunas binárias ficam no worker, os títulos ficam em uma string plana com offsets e os pôsteres são transferidos depois do primeiro render. A grade virtualizada recicla um pool limitado pelo viewport e usa LRU combinado de até 300 itens.

### Adicionar ou remover um filtro

1. Crie `src/domain/filters/<id>.js` exportando o contrato `id`, `defaults`, `normalize(state)`, `isActive(state)` e `compile(state, columns)`. `compile` deve devolver `null` quando inativo ou um predicado `(index) => boolean` quando ativo.
2. Adicione uma linha em `src/domain/filters/registry.js`. O motor compila somente filtros ativos, ordena por `cost` e executa um único `for`, sem reordenar índices.
3. Para um controle visual, atualize `src/components/filters/index.js`; valide estado da URL em `src/core/url-state.js` se o filtro exigir serialização própria. Adicione testes em `tests/unit/`.

Para remover, retire o controle e a entrada do registry e decida explicitamente como tratar parâmetros antigos da URL.

### Trocar um provider

Providers de build vivem em `scripts/providers/` e não contêm regras de negócio. Mantenha a interface usada por `scripts/build-catalog.js`: IMDb `getCandidates()`; TMDB `getMostPopularImdbIds()`, `getMovieByImdbId(imdbId)` e `getCollection(collectionId)`; OMDb `getMovieByImdbId(imdbId)`. Substitua a fábrica correspondente em `createProductionProviders()` e mantenha métricas de `stats`, limites de chamadas, timeout/retry e cache por provider. Regras de visibilidade, classificação, disponibilidade e flags continuam em `src/domain/` e não devem ser copiadas para o provider.

## Service worker e hospedagem

Cloudflare Pages publica `dist/` e aplica `public/_headers`. O service worker não intercepta requests de outras origens: pôsteres TMDB usam o cache HTTP normal do navegador. Navegação é network-first com timeout de 3 segundos; assets content-addressed são cache-first; `manifest.json` é stale-while-revalidate. Quando a versão do catálogo muda, a página mostra “Atualização disponível”; o worker só recebe `SKIP_WAITING` depois que a pessoa pressiona “Recarregar”. Cache names e limites ficam em `public/sw.js`; incremente `CACHE_VERSION` ao alterar regras de cache. O browser pode não oferecer suporte ao service worker; nesse caso a aplicação segue sem a melhoria offline.

`public/_headers` define CSP estrita (`script-src 'self'`, `style-src 'self'`, `connect-src 'self'`, `worker-src 'self'`), tipos de conteúdo, política de referência e cache dos recursos. A grade altera coordenadas por CSSOM em uma folha externa same-origin, evitando style attributes inline sob essa CSP.

## CI, limites e implantação

- `.github/workflows/ci.yml`: PR e push, `npm ci`, suíte completa, pipeline e validação com fixtures, build do site e limites de transferência.
- `.github/workflows/update-catalog.yml`: cron semanal/manual, cache no branch `data-cache`, providers reais, validação e Cloudflare Pages. O job é restrito a `main` para não entregar secrets a código disparado de outra branch.
- `scripts/check-budgets.js`: JS inicial até 25 KiB gzip; CSS até 10 KiB gzip; `catalog + titles` aviso acima de 300 KiB gzip e falha acima de 500 KiB gzip. Em builds sem catálogo de produção, informa que essa parcela não foi medida (fixtures não substituem os dados reais).
- A implantação do Cloudflare Pages só é executada depois que os passos anteriores terminam com sucesso e após o gate explícito de autorização de publicação.

## Limitações conhecidas e atribuições

- O OMDb gratuito tem limite diário aproximado de 1.000 chamadas; backfill grande exige várias execuções ou plano adequado.
- A lista de populares é um **substituto**: os 100 populares são estimados por páginas de filmes populares do TMDB e mapeados para IMDb, não representam o top 100 oficial do IMDb.
- Os datasets IMDb têm limitações de uso/republicação e não concedem automaticamente direito de publicar um catálogo online. A publicação deve aguardar uma autorização/licença apropriada. O gate `DATA_PUBLICATION_AUTHORIZED` evita um deploy acidental até essa resolução.
- Atribuição IMDb a ser usada conforme autorização: “Information courtesy of IMDb (https://www.imdb.com). Used with permission.” Não afirmar “Used with permission” enquanto a permissão não existir.
- O rodapé mantém o aviso TMDB: “This product uses the TMDB API but is not endorsed or certified by TMDB.” A atribuição não significa endosso/certificação do TMDB.
- O projeto não inclui dados de filmes sintéticos em `public/data`; fixtures são exclusivas de testes/CI.

Consulte `docs/DATA_CONTRACT.md`, `docs/DECISIONS.md`, `docs/QA.md`, `docs/PERFORMANCE.md` e `docs/ACCEPTANCE.md` para os contratos, decisões, QA e auditoria detalhada.
