import { GENRE_NAMES, MIN_RELEASE_YEAR } from '../../config/app.config.js';
import { getGenreLabelPtBr } from '../../config/i18n-pt-br.js';
import { createDefaultFilterState } from '../../domain/filters/engine.js';

function currentYear() { return new Date().getFullYear(); }

function labelForRange(value, type) {
  if (type === 'min') return value <= MIN_RELEASE_YEAR ? String(MIN_RELEASE_YEAR) : `A partir de ${value}`;
  return value >= currentYear() ? 'Qualquer ano' : `Até ${value}`;
}

/**
 * Native, delegated and keyboard-accessible filter controls.
 * `root` (sidebar) holds the genres; `topRoot` (below the movie count) holds
 * year, preferences, age rating and the clear button.
 */
export function createFiltersPanel(root, store, { topRoot, onGenreChange = null, windowRef = globalThis.window } = {}) {
  if (!root || !topRoot || !store) throw new TypeError('Filters panel requires a sidebar root, a top root and a store.');
  const roots = [root, topRoot];
  const find = (selector) => topRoot.querySelector(selector) ?? root.querySelector(selector);
  const genreButtons = GENRE_NAMES.map((genre) => (
    `<button class="genre-chip" type="button" data-genre="${genre}" data-state="off" aria-pressed="false">${getGenreLabelPtBr(genre)}</button>`
  )).join('');
  const yearMax = currentYear();

  root.innerHTML = `
    <details class="filters-details">
      <summary class="filters-summary">Gêneros</summary>
      <div class="filters-panel">
        <fieldset class="filter-group filter-group--genres">
          <legend>Gêneros <span class="filter-hint">(clique: incluir · 2 cliques: excluir · 3: limpar)</span></legend>
          <div class="genre-chips">${genreButtons}</div>
        </fieldset>
      </div>
    </details>
  `;

  topRoot.innerHTML = `
    <details class="filters-details">
      <summary class="filters-summary">Filtros</summary>
      <div class="filters-panel filters-panel--top">
        <fieldset class="filter-group filter-group--year">
          <legend>Ano de lançamento</legend>
          <label for="filter-year-min">A partir de</label>
          <output class="range-output" data-year-min-label>${MIN_RELEASE_YEAR}</output>
          <input id="filter-year-min" data-year-min type="range" min="${MIN_RELEASE_YEAR}" max="${yearMax}" step="1" value="${MIN_RELEASE_YEAR}" />
          <label for="filter-year-max">Até</label>
          <output class="range-output" data-year-max-label>Qualquer ano</output>
          <input id="filter-year-max" data-year-max type="range" min="${MIN_RELEASE_YEAR}" max="${yearMax}" step="1" value="${yearMax}" />
        </fieldset>

        <fieldset class="filter-group">
          <legend>Preferências</legend>
          <label class="switch-row" for="filter-sequels">
            <input id="filter-sequels" type="checkbox" data-filter="sequels" />
            <span class="switch-control" aria-hidden="true"></span>
            <span>Mostrar sequências</span>
          </label>
          <label class="switch-row" for="filter-anti-comedy">
            <input id="filter-anti-comedy" type="checkbox" data-filter="antiComedy" checked />
            <span class="switch-control" aria-hidden="true"></span>
            <span>Anti-comédia</span>
          </label>
          <p class="filter-explanation" data-anti-comedy-note hidden>Desativada enquanto Comédia estiver selecionada.</p>
          <label class="switch-row" for="filter-anti-animation">
            <input id="filter-anti-animation" type="checkbox" data-filter="antiAnimation" checked />
            <span class="switch-control" aria-hidden="true"></span>
            <span>Anti-animação</span>
          </label>
          <p class="filter-explanation" data-anti-animation-note hidden>Desativada enquanto Animação estiver selecionada.</p>
        </fieldset>

        <fieldset class="filter-group">
          <legend>Classificação etária</legend>
          <label class="checkbox-row" for="filter-age-free"><input id="filter-age-free" type="checkbox" data-age="free" checked /> Livre</label>
          <label class="checkbox-row" for="filter-age-teen"><input id="filter-age-teen" type="checkbox" data-age="teen" checked /> Adolescente</label>
          <label class="checkbox-row" for="filter-age-adult"><input id="filter-age-adult" type="checkbox" data-age="adult" checked /> Adulto</label>
        </fieldset>

        <button class="clear-filters" type="button" data-clear-filters>Limpar filtros</button>
      </div>
    </details>
  `;

  const detailsList = roots.map((element) => element.querySelector('.filters-details'));
  const searchMedia = windowRef?.matchMedia?.('(min-width: 760px)') ?? null;
  function applyDetailsMode() {
    if (!searchMedia) return;
    for (const details of detailsList) details.open = searchMedia.matches;
  }
  applyDetailsMode();
  searchMedia?.addEventListener?.('change', applyDetailsMode);

  function update(patch) {
    const previous = store.get();
    store.set({ ...previous, ...patch });
  }

  function onClick(event) {
    const genreButton = event.target.closest?.('[data-genre]');
    if (genreButton && root.contains(genreButton)) {
      // 1 click: include · 2 clicks: exclude (STOP red) · 3 clicks: back to off.
      const genre = genreButton.dataset.genre;
      const current = store.get();
      const included = new Set(current.genres);
      const excluded = new Set(current.excludedGenres ?? []);
      if (included.has(genre)) {
        included.delete(genre);
        excluded.add(genre);
      } else if (excluded.has(genre)) {
        excluded.delete(genre);
      } else {
        included.add(genre);
      }
      update({
        genres: GENRE_NAMES.filter((name) => included.has(name)),
        excludedGenres: GENRE_NAMES.filter((name) => excluded.has(name)),
      });
      onGenreChange?.();
      return;
    }
    if (event.target.closest?.('[data-clear-filters]')) {
      store.set(createDefaultFilterState());
    }
  }

  function onChange(event) {
    const target = event.target;
    if (target.matches?.('[data-filter="sequels"]')) {
      update({ sequels: target.checked });
    } else if (target.matches?.('[data-filter="antiComedy"]')) {
      update({ antiComedy: target.checked });
    } else if (target.matches?.('[data-filter="antiAnimation"]')) {
      update({ antiAnimation: target.checked });
    } else if (target.matches?.('[data-age]')) {
      const age = { ...store.get().age, [target.dataset.age]: target.checked };
      update({ age });
    }
  }

  function onInput(event) {
    const target = event.target;
    if (!target.matches?.('[data-year-min], [data-year-max]')) return;
    const year = { ...store.get().year };
    const value = Number(target.value);
    if (target.matches('[data-year-min]')) {
      year.min = value;
      if (year.max !== null && year.min > year.max) year.max = year.min;
    } else {
      year.max = value >= yearMax ? null : value;
      if (year.max !== null && year.max < year.min) year.min = year.max;
    }
    update({ year });
  }

  function render(state) {
    for (const button of root.querySelectorAll('[data-genre]')) {
      const genre = button.dataset.genre;
      const selected = state.genres.includes(genre);
      const excluded = (state.excludedGenres ?? []).includes(genre);
      button.setAttribute('aria-pressed', excluded ? 'mixed' : String(selected));
      button.dataset.state = excluded ? 'exclude' : selected ? 'include' : 'off';
      button.classList.toggle('is-selected', selected);
      button.classList.toggle('is-excluded', excluded);
      const label = getGenreLabelPtBr(genre);
      button.setAttribute('aria-label', excluded ? `${label}: excluído` : selected ? `${label}: incluído` : label);
    }
    const sequels = find('[data-filter="sequels"]');
    sequels.checked = state.sequels;
    for (const [selector, noteSelector, value, genre] of [
      ['[data-filter="antiComedy"]', '[data-anti-comedy-note]', state.antiComedy, 'Comedy'],
      ['[data-filter="antiAnimation"]', '[data-anti-animation-note]', state.antiAnimation, 'Animation'],
    ]) {
      const input = find(selector);
      input.checked = value;
      const disabled = state.genres.includes(genre);
      input.disabled = disabled;
      input.setAttribute('aria-disabled', String(disabled));
      input.closest('.switch-row')?.classList.toggle('is-disabled', disabled);
      find(noteSelector).hidden = !disabled;
    }
    for (const group of ['free', 'teen', 'adult']) {
      find(`[data-age="${group}"]`).checked = state.age[group];
    }
    const minInput = find('[data-year-min]');
    const maxInput = find('[data-year-max]');
    minInput.value = String(state.year.min);
    maxInput.value = String(state.year.max ?? yearMax);
    find('[data-year-min-label]').textContent = labelForRange(state.year.min, 'min');
    find('[data-year-max-label]').textContent = labelForRange(state.year.max ?? yearMax, 'max');
  }

  for (const element of roots) {
    element.addEventListener('click', onClick);
    element.addEventListener('change', onChange);
    element.addEventListener('input', onInput);
  }
  const unsubscribe = store.subscribe(render);
  render(store.get());

  function destroy() {
    unsubscribe();
    for (const element of roots) {
      element.removeEventListener('click', onClick);
      element.removeEventListener('change', onChange);
      element.removeEventListener('input', onInput);
      element.replaceChildren();
    }
    searchMedia?.removeEventListener?.('change', applyDetailsMode);
  }

  return Object.freeze({ render, destroy });
}
