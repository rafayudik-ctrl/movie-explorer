# QA manual — etapa 4

## Bloqueio de publicação / licenciamento

- [ ] Antes de publicar, obter confirmação escrita de que o uso pretendido dos dados IMDb é autorizado. A orientação pública do IMDb sobre os datasets limita o uso a fins pessoais e não comerciais e proíbe republicação/repurposing para criar uma base de filmes online/offline. A atribuição no rodapé não substitui licença.
- [ ] Confirmar se a utilização do TMDB é não comercial ou coberta por licença comercial apropriada.
- [ ] Confirmar o carregamento do logo aprovado do TMDB no domínio oficial e manter o texto: “This product uses the TMDB API but is not endorsed or certified by TMDB.”

## Teclado e leitor de tela

- [ ] Navegar pelo cabeçalho, campo de busca, filtros, chips, ranges, cards e rodapé usando somente Tab, Shift+Tab, Enter, Espaço e setas dos controles nativos.
- [ ] Verificar foco visível em todos os controles interativos.
- [ ] Confirmar que os chips anunciam `aria-pressed` corretamente.
- [ ] Confirmar que o filtro Anti-comédia fica desabilitado com `aria-disabled="true"` e texto explicativo quando Comédia está selecionada.
- [ ] Confirmar que o contador `role="status"` anuncia atualizações sem interromper a navegação.
- [ ] Confirmar que erros usam `role="alert"` e que o botão “Tentar de novo” é alcançável por teclado.
- [ ] Com leitor de tela, verificar nome e finalidade dos ranges de ano, toggles, classificação etária e cards.

## Responsividade e virtualização

- [ ] Testar em viewport de 360 px de largura sem rolagem horizontal.
- [ ] Verificar pôsteres em proporção 2:3 sem layout shift durante o carregamento.
- [ ] Rolar do topo ao fim do catálogo e confirmar que o número de elementos `.movie-card` permanece estável (exceto mudança de colunas/altura do viewport e linha final parcialmente vazia).
- [ ] Confirmar que imagens dos cards reciclados perdem `src` e `srcset` e que erros de imagem mostram placeholder sem repetir download.
- [ ] Confirmar que somente o viewport e o overscan têm cards no DOM, mesmo com milhares de registros.
- [ ] Verificar que `requestAnimationFrame`, `ResizeObserver`, listeners de scroll/resize e listeners de componentes são limpos ao destruir o runtime.

## Desempenho

- [ ] Aplicar throttling de CPU 4x nas DevTools e observar rolagem, filtros e busca.
- [ ] Verificar que busca aguarda aproximadamente 300 ms antes de filtrar e sliders/toggles aproximadamente 120 ms.
- [ ] Confirmar que a animação inicial usa apenas `transform` e `opacity`, apenas no primeiro lote e somente quando `prefers-reduced-motion` não está ativo.
- [ ] Verificar que `will-change` é removido ao fim da animação.
- [ ] Inspecionar heap durante rolagem extensa e confirmar que o cache LRU não ultrapassa 300 entradas.
- [ ] Confirmar no Network que o catálogo binário é carregado uma vez, que os pôsteres são solicitados somente após o primeiro lote e que cada janela solicita títulos/pôsteres em lote.

## Estados funcionais

- [ ] Com `public/data` disponível, testar carregamento inicial, retry de falha de rede, lista vazia e busca sem resultado.
- [ ] Confirmar que “Limpar filtros” restaura os defaults e sincroniza a busca, URL e localStorage.
- [ ] Confirmar que a ordem original do catálogo não muda ao combinar múltiplos filtros.

## Etapa 5 — PWA, CSP, CI e implantação

### Service worker / cache

- [ ] Em uma primeira visita online, confirmar que `/sw.js` registra após `window.load` e que o site continua funcional se `navigator.serviceWorker` não existir ou o registro falhar.
- [ ] Em **Application → Service Workers**, confirmar que a instalação não chama `skipWaiting` automaticamente.
- [ ] Com o site controlado pelo SW, desligar a rede e navegar/recarregar: a navegação deve usar a resposta do shell em cache depois de no máximo ~3 s.
- [ ] Confirmar que arquivos `/assets/*` e `/data/*.(bin|txt)` content-addressed são cache-first e que `manifest.json` é stale-while-revalidate.
- [ ] Fazer uma nova publicação de catálogo (alterando `manifest.version`) e manter a página antiga aberta. O worker deve enviar `CATALOG_UPDATE_AVAILABLE`; a página deve mostrar “Atualização disponível”.
- [ ] Confirmar que o worker em espera só ativa após o clique em “Recarregar”; sem clique, a versão atual continua ativa.
- [ ] Verificar em DevTools → Network que requests para `https://image.tmdb.org` não são interceptadas pelo service worker.
- [ ] Após várias versões de SW, verificar em Application → Cache Storage que caches antigos `ahme-*` são removidos no `activate` e que os caches ativos respeitam os limites declarados em `public/sw.js`.

### CSP / Cloudflare Pages

- [ ] Conferir os headers reais em uma implantação Cloudflare: CSP deve conter `default-src 'self'; img-src 'self' https://image.tmdb.org data:; script-src 'self'; style-src 'self'; connect-src 'self'; worker-src 'self'`.
- [ ] Confirmar `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` e cache `immutable` nos assets hash.
- [ ] Confirmar `no-cache` em `/`, `/index.html`, `/sw.js`, `/manifest.webmanifest` e `/data/manifest.json`.
- [ ] Abrir Console e confirmar ausência de violações CSP; a grade usa CSSOM em stylesheet same-origin para alterar altura/transform, sem `style` attributes inline.
- [ ] Validar que arquivos do build não contêm `<script>` sem `src`, `<style>` inline ou `style="..."`.
- [ ] Confirmar que o manifesto PWA e os ícones PNG são servidos com MIME types corretos e aceitos pelo navegador.

### CI / publicação segura

- [ ] Abrir um PR e confirmar execução do workflow `CI`: testes, `build:data --fixtures`, `validate --fixtures`, build Vite e `check:budgets`.
- [ ] Confirmar que fixtures nunca criam dados sintéticos em `public/data`.
- [ ] Configurar `TMDB_TOKEN`, `OMDB_KEY`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` e a variável `CLOUDFLARE_PAGES_PROJECT` no repositório GitHub.
- [ ] Verificar que o branch `data-cache` persiste os arquivos incrementais e só recebe commit quando o cache muda.
- [ ] Antes da licença IMDb estar resolvida, manter `DATA_PUBLICATION_AUTHORIZED` ausente ou diferente de `true`; o job inteiro deve ficar skipped (sem consultar providers, persistir o cache remoto ou fazer deploy).
- [ ] Depois da autorização, documentar internamente a permissão e então configurar `DATA_PUBLICATION_AUTHORIZED=true`.
- [ ] Provocar falha antes do passo de deploy e confirmar que a versão anteriormente publicada do Cloudflare Pages continua no ar.

### Visual/performance em dispositivo real

- [ ] Repetir a QA mobile a 360 px, navegação por teclado e leitor de tela descritas acima.
- [ ] Repetir o teste de lista inteira e registrar os nós reais em `docs/PERFORMANCE.md`.
- [ ] Repetir CPU 4× e coleta de heap/DOM com os passos de `docs/PERFORMANCE.md`.
