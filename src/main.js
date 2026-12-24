import { assemble, buildSections, choosePart, groupRows, lineCount, mergedFileName, rowsFromSections, unresolvedCount } from './diff-logic.js';
import './style.css';

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;
const encoder = new TextEncoder();
const state = {
  sections: [], decisions: [], hunks: [], groups: [], history: [], activeHunk: 0,
  mode: 'split', showAll: false, autoAdvance: true, openFolds: new Set(),
  leftName: '', rightName: '',
  shownNames: { left: '', right: '' }, compared: false,
};

const REPOSITORY = 'https://github.com/CornFlaekk/diff-studio';
const inputCard = (side, title, placeholder) => `
      <article class="input-card ${side}">
        <div class="card-head"><label for="${side}-text">${title}</label><span class="file-badge" id="${side}-file-label"></span><span class="input-count" id="${side}-count"></span><label class="file-button" for="${side}-file">Abrir archivo<input id="${side}-file" type="file" /></label></div>
        <textarea id="${side}-text" spellcheck="false" placeholder="${placeholder}"></textarea>
      </article>`;

const swatch = (palette) => `<span class="swatch" data-palette="${palette}" aria-hidden="true"></span>`;
const appearanceOptions = (key, title, options) => `<fieldset><legend>${title}</legend>${Object.entries(options).map(([value, label]) => `<label><input type="radio" name="${key}" value="${value}" ${document.documentElement.dataset[key] === value ? 'checked' : ''} />${label}${key === 'palette' ? swatch(value) : ''}</label>`).join('')}</fieldset>`;

document.querySelector('#app').innerHTML = `
  <header class="topbar">
    <a class="brand" href="#"><svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><rect class="brand-left" x="1" y="1" width="9" height="16" rx="2"/><rect class="brand-right" x="12" y="5" width="9" height="16" rx="2"/></svg>Diff Studio</a>
    <a class="version" href="${REPOSITORY}/releases/tag/v${__APP_VERSION__}" target="_blank" rel="noreferrer" title="Novedades de esta versión">v${__APP_VERSION__}</a>
    <details class="appearance" id="appearance"><summary>Apariencia</summary><div class="appearance-panel">${appearanceOptions('style', 'Estilo', { halves: 'Dos mitades', marker: 'Rotulador' })}${appearanceOptions('palette', 'Colores', { coral: 'Coral y menta', plum: 'Ciruela y turquesa', violet: 'Gris y violeta' })}</div></details>
    <button class="theme-button" id="theme-button"></button>
  </header>
  <main>
    <h1 class="visually-hidden">Comparar dos textos</h1>
    <section class="input-grid" aria-label="Textos para comparar">${inputCard('left', 'Original', 'Pega o arrastra aquí el texto original')}${inputCard('right', 'Nueva', 'Pega o arrastra aquí la versión nueva')}
    </section>
    <div class="action-row"><p class="local-note">Tus textos no salen de este dispositivo.</p><button class="primary-button" id="compare-button">Comparar</button></div>
    <p id="error-message" class="error-message" role="alert" hidden></p>
    <section id="results" hidden></section>
    <footer><a href="${REPOSITORY}" target="_blank" rel="noreferrer">Código en GitHub</a></footer>
  </main>`;

const el = (id) => document.getElementById(id);
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

const systemDark = matchMedia('(prefers-color-scheme: dark)');
const THEME_ICONS = {
  light: '<circle cx="8" cy="8" r="3"/><path d="M8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3 3l1.1 1.1M11.9 11.9 13 13M3 13l1.1-1.1M11.9 4.1 13 3"/>',
  dark: '<path d="M13.5 9.6A6 6 0 0 1 6.4 2.5a6 6 0 1 0 7.1 7.1Z"/>',
};

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  const other = theme === 'dark' ? 'light' : 'dark';
  el('theme-button').innerHTML = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${THEME_ICONS[other]}</svg><span>${other === 'dark' ? 'Modo oscuro' : 'Modo claro'}</span>`;
}

/** Storage can be blocked by the browser; the choice then lasts until the page is closed. */
function store(key, value) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch { /* The page works the same without it. */ }
}

let followsSystem = !('themeChosen' in document.documentElement.dataset);
const systemTheme = () => (systemDark.matches ? 'dark' : 'light');
applyTheme(document.documentElement.dataset.theme);
el('theme-button').addEventListener('click', () => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  // Going back to the system's theme also goes back to following it.
  followsSystem = theme === systemTheme();
  store('theme', followsSystem ? null : theme);
  applyTheme(theme);
});
systemDark.addEventListener('change', () => { if (followsSystem) applyTheme(systemTheme()); });

const appearance = el('appearance');
appearance.addEventListener('change', ({ target }) => {
  document.documentElement.dataset[target.name] = target.value;
  store(target.name, target.value);
  applyTheme(document.documentElement.dataset.theme);
});
document.addEventListener('pointerdown', (event) => { if (!appearance.contains(event.target)) appearance.open = false; });
appearance.addEventListener('keydown', (event) => {
  // The arrows move between the options here; they must not reach the review shortcuts.
  event.stopPropagation();
  if (event.key !== 'Escape') return;
  appearance.open = false;
  appearance.querySelector('summary').focus();
});

const leftInput = el('left-text');
const rightInput = el('right-text');

const countLabel = (count, one, many) => `${count.toLocaleString('es')} ${count === 1 ? one : many}`;

function updateCounts() {
  for (const [side, input] of [['left', leftInput], ['right', rightInput]]) {
    el(`${side}-count`).textContent = input.value ? countLabel(lineCount(input.value), 'línea', 'líneas') : '';
  }
}
leftInput.addEventListener('input', updateCounts);
rightInput.addEventListener('input', updateCounts);

async function loadFile(side, file) {
  if (!file) return;
  setError('');
  if (file.size > MAX_FILE_BYTES) {
    setError(`«${file.name}» supera el límite de 2 MB por archivo.`);
    return;
  }
  try {
    const bytes = await file.arrayBuffer();
    if (new Uint8Array(bytes).includes(0)) throw new Error('Parece ser un archivo binario. Solo se admiten archivos de texto.');
    const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const other = side === 'left' ? rightInput.value : leftInput.value;
    if (bytes.byteLength + encoder.encode(other).byteLength > MAX_TOTAL_BYTES) {
      throw new Error('El tamaño combinado supera el límite de 4 MB.');
    }
    (side === 'left' ? leftInput : rightInput).value = content;
    state[`${side}Name`] = file.name;
    el(`${side}-file-label`).textContent = file.name;
    updateCounts();
  } catch (error) {
    setError(error instanceof TypeError ? 'No se pudo leer el archivo como UTF-8 válido.' : error.message);
  }
}

for (const side of ['left', 'right']) {
  const input = el(`${side}-file`);
  input.addEventListener('change', async () => {
    await loadFile(side, input.files?.[0]);
    input.value = '';
  });
  const card = input.closest('.input-card');
  const hasFiles = (event) => event.dataTransfer?.types.includes('Files');
  card.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    card.classList.add('dropping');
  });
  card.addEventListener('dragleave', (event) => {
    if (!card.contains(event.relatedTarget)) card.classList.remove('dropping');
  });
  card.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    card.classList.remove('dropping');
    loadFile(side, event.dataTransfer.files[0]);
  });
}

function setError(message) {
  const target = el('error-message');
  target.textContent = message;
  target.hidden = !message;
}

function safeText(text) {
  return escapeHtml(text).replace(/\n/g, '<span class="line-break" aria-hidden="true">↵</span>\n');
}

const isPending = (hunkId) => !state.decisions[state.hunks[hunkId]];
const SIDE_NAME = { left: 'original', right: 'nueva' };

function hunkMarkerContent(hunkId) {
  const choice = state.decisions[state.hunks[hunkId]];
  const number = hunkId + 1;
  const status = !choice ? 'Sin decidir' : Array.isArray(choice) ? 'Mezcla de las dos' : choice === 'left' ? 'Original elegida' : 'Nueva elegida';
  const button = (side, label) => `<button class="choice-button ${choice === side ? 'selected' : ''}" data-choice="${side}" aria-pressed="${choice === side}" aria-label="En el cambio ${number}: conservar la versión ${SIDE_NAME[side]}">${label}</button>`;
  return `<div class="diff-hunk-title"><strong>Cambio ${number}</strong><span class="hunk-state">${status}</span></div>
    <div class="diff-hunk-options">${button('left', '← Original')}${button('right', 'Nueva →')}</div>${choice ? `<button class="clear-choice" data-choice="clear" aria-label="Quitar la elección del cambio ${number}">Quitar</button>` : ''}`;
}

/** One side of a modified line, with every changed part as a clickable fragment. */
function renderParts(row, side) {
  return row.parts.map((part) => {
    const text = part[side];
    if (!text || (text === '\n' && part.id === null)) return '';
    if (part.id === null) return escapeHtml(text.replace(/\n$/, ''));
    const shown = text === '\n' ? '↵' : text.replace(/\n$/, '');
    if (!shown) return '';
    return `<span class="frag${row.parts.length === 1 ? ' whole' : ''}" role="button" data-part="${part.id}" data-side="${side}" title="Conservar este fragmento de la versión ${SIDE_NAME[side]}">${escapeHtml(shown)}</span>`;
  }).join('');
}

const renderLine = (row, side) => (row.parts ? renderParts(row, side) : escapeHtml(row[side].replace(/\n$/, ''))) || '&nbsp;';

function renderSplitRows(rows) {
  return rows.map((row) => {
    const cell = (side) => {
      const tone = row.type === 'equal' || row[side] === null ? '' : side === 'left' ? ' removed' : ' added';
      return `<div class="diff-cell ${side}${tone}"><span class="line-number">${row[`${side}No`] ?? ''}</span><code>${row[side] === null ? '' : renderLine(row, side)}</code></div>`;
    };
    return `<div class="diff-row ${row.type}">${cell('left')}${cell('right')}</div>`;
  }).join('');
}

function renderUnifiedRows(rows) {
  const line = (row, side, sign, tone) => `<div class="unified-line ${tone}"><span class="unified-sign">${sign}</span><code>${renderLine(row, side)}</code></div>`;
  if (rows[0].type === 'equal') return rows.map((row) => line(row, 'left', '', '')).join('');
  return rows.filter((row) => row.left !== null).map((row) => line(row, 'left', '−', 'removed')).join('')
    + rows.filter((row) => row.right !== null).map((row) => line(row, 'right', '+', 'added')).join('');
}

function renderGroups() {
  const renderRows = state.mode === 'split' ? renderSplitRows : renderUnifiedRows;
  return state.groups.map((group, index) => {
    if (group.type === 'hunk') {
      return `<div class="diff-hunk" data-hunk-id="${group.hunkId}">${renderRows(group.rows)}<div class="diff-hunk-marker">${hunkMarkerContent(group.hunkId)}</div></div>`;
    }
    if (group.type === 'fold' && !state.showAll && !state.openFolds.has(index)) {
      return `<button class="diff-fold" data-fold="${index}">Mostrar ${countLabel(group.rows.length, 'línea', 'líneas')} sin cambios</button>`;
    }
    return renderRows(group.rows);
  }).join('');
}

function renderDiff() {
  const names = state.shownNames;
  const nameCell = (side, title) => `<div class="${side}"><strong>${title}</strong>${escapeHtml(names[side])}</div>`;
  const head = state.mode === 'split' ? `<div class="diff-file-head">${nameCell('left', 'Original')}${nameCell('right', 'Nueva')}</div>` : '';
  const markers = state.hunks.map((_, hunkId) => `<button class="diff-overview-marker" data-nav-hunk="${hunkId}" tabindex="-1" aria-label="Ir al cambio ${hunkId + 1}" title="Cambio ${hunkId + 1}"></button>`).join('');
  return `<div class="file-diff">${head}<div class="diff-viewport"><div class="diff-file-body ${state.mode}" tabindex="0" aria-label="Diferencias entre los textos"><div class="diff-content">${renderGroups()}</div></div><div class="diff-overview" aria-label="Ubicación de los cambios en el fichero"><div class="diff-overview-window"></div>${markers}</div></div></div>`;
}

const diffBody = () => el('results').querySelector('.diff-file-body');
const hunkNode = (hunkId) => el('results').querySelector(`.diff-hunk[data-hunk-id="${hunkId}"]`);

function renderResult() {
  const target = el('results');
  target.hidden = !state.compared;
  if (!state.compared) return;
  const changes = state.hunks.length;
  const modeButton = (mode, label) => `<button data-mode="${mode}" class="${state.mode === mode ? 'active' : ''}" aria-pressed="${state.mode === mode}">${label}</button>`;
  target.innerHTML = `
    <div class="results-heading"><h2>Diferencias</h2><span class="summary-badge" id="summary-text"></span></div>
    ${changes ? `<div class="toolbar">
      <div class="toolbar-group"><div class="mode-switch" role="group" aria-label="Modo de visualización">${modeButton('split', 'Lado a lado')}${modeButton('unified', 'Unificado')}</div><label class="toolbar-check"><input type="checkbox" id="show-all" ${state.showAll ? 'checked' : ''} />Ver todo el texto</label></div>
      <div class="change-navigation"><button id="previous-change" title="Cambio anterior (K)">↑ Anterior</button><span id="change-position" aria-live="polite"></span><button id="next-change" title="Cambio siguiente (J)">Siguiente ↓</button><button id="next-pending" title="Siguiente cambio sin resolver (N)">Pendiente ↓</button></div>
      <div class="toolbar-group"><span class="toolbar-hint">Lo pendiente</span><button class="choice-button" data-rest="left" title="Conservar la versión original en todos los cambios pendientes">Todo original</button><button class="choice-button" data-rest="right" title="Conservar la versión nueva en todos los cambios pendientes">Todo nuevo</button><button class="choice-button" id="undo-button" title="Deshacer la última elección (U)">Deshacer</button></div>
    </div>
    ${renderDiff()}
    <div class="diff-help"><span><kbd>J</kbd> <kbd>K</kbd> siguiente / anterior</span><span><kbd>N</kbd> siguiente pendiente</span><span><kbd>←</kbd> <kbd>→</kbd> original / nueva</span><span><kbd>U</kbd> deshacer</span><span>Haz clic en un fragmento resaltado para conservar solo esa parte</span><label class="toolbar-check"><input type="checkbox" id="auto-advance" ${state.autoAdvance ? 'checked' : ''} />Avanzar al elegir</label></div>` : '<div class="identical-card"><strong>No hay diferencias</strong><p>Las dos versiones contienen exactamente el mismo texto.</p></div>'}
    <section class="merge-card"><div class="merge-heading"><h2>Texto final</h2><div class="merge-actions"><button class="copy-button" id="copy-button">Copiar texto</button><button class="download-button" id="download-button">Descargar ${mergedFileName(state.shownNames.left, state.shownNames.right).match(/\.[^.]+$/)[0]}</button></div></div><div class="unresolved-note" id="unresolved-note"></div><pre class="merged-preview" tabindex="0" aria-label="Vista previa del texto combinado"></pre><div class="merge-foot"><span id="merged-count"></span><span id="copy-status" aria-live="polite"></span></div></section>`;

  el('download-button').addEventListener('click', downloadMerge);
  el('copy-button').addEventListener('click', copyMerge);
  if (changes) {
    bindDiff(target);
    state.hunks.forEach((_, hunkId) => refreshHunk(hunkId));
    layoutOverview();
    setActiveHunk(state.activeHunk);
  }
  refreshSummary();
  refreshPreview();
}

function bindDiff(target) {
  target.querySelectorAll('[data-mode]').forEach((button) => button.addEventListener('click', () => {
    state.mode = button.dataset.mode;
    renderResult();
    goToHunk(state.activeHunk);
    target.querySelector(`[data-mode="${state.mode}"]`).focus({ preventScroll: true });
  }));
  el('show-all').addEventListener('change', (event) => {
    state.showAll = event.target.checked;
    state.openFolds.clear();
    renderResult();
    goToHunk(state.activeHunk);
    el('show-all').focus({ preventScroll: true });
  });
  el('auto-advance').addEventListener('change', (event) => { state.autoAdvance = event.target.checked; });
  el('previous-change').addEventListener('click', () => step(-1));
  el('next-change').addEventListener('click', () => step(1));
  el('next-pending').addEventListener('click', goToNextPending);
  el('undo-button').addEventListener('click', undo);
  target.querySelectorAll('[data-rest]').forEach((button) => button.addEventListener('click', () => chooseRest(button.dataset.rest)));

  const body = diffBody();
  body.addEventListener('click', onDiffClick);
  // Only scrolling done by the person moves the current change; jumps set it themselves.
  for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown']) {
    body.addEventListener(type, () => { userScrolling = true; }, { passive: true });
  }
  body.addEventListener('scroll', onDiffScroll, { passive: true });
  target.querySelector('.diff-overview').addEventListener('click', (event) => {
    const marker = event.target.closest('[data-nav-hunk]');
    if (marker) { goToHunk(Number(marker.dataset.navHunk)); return; }
    const track = event.currentTarget.getBoundingClientRect();
    userScrolling = true;
    body.scrollTop = ((event.clientY - track.top) / track.height) * body.scrollHeight - body.clientHeight / 2;
  });
  overviewObserver.disconnect();
  overviewObserver.observe(body);
  overviewObserver.observe(body.querySelector('.diff-content'));
}

function onDiffClick(event) {
  const fold = event.target.closest('[data-fold]');
  if (fold) {
    const index = Number(fold.dataset.fold);
    state.openFolds.add(index);
    const rows = state.groups[index].rows;
    fold.insertAdjacentHTML('afterend', state.mode === 'split' ? renderSplitRows(rows) : renderUnifiedRows(rows));
    fold.remove();
    diffBody().focus({ preventScroll: true });
    return;
  }
  const hunk = event.target.closest('.diff-hunk');
  if (!hunk) return;
  const hunkId = Number(hunk.dataset.hunkId);
  const choice = event.target.closest('[data-choice]')?.dataset.choice;
  if (choice) {
    choose(hunkId, choice === 'clear' ? null : choice);
    return;
  }
  const fragment = event.target.closest('.frag');
  if (fragment && getSelection().isCollapsed) chooseFragment(hunkId, fragment);
  else setActiveHunk(hunkId);
}

function chooseFragment(hunkId, fragment) {
  const index = state.hunks[hunkId];
  const partCount = state.sections[index].partCount;
  setActiveHunk(hunkId);
  commit(() => {
    state.decisions[index] = choosePart(state.decisions[index], partCount, Number(fragment.dataset.part), fragment.dataset.side);
  });
}

/** Run a change to the decisions, remember how to undo it and refresh only the hunks it touched. */
function commit(change) {
  const before = [...state.decisions];
  change();
  if (applyDecisions(before)) state.history.push({ decisions: before, activeHunk: state.activeHunk });
  refreshSummary();
}

function applyDecisions(before) {
  let changed = false;
  state.hunks.forEach((index, hunkId) => {
    if (String(before[index] ?? '') === String(state.decisions[index] ?? '')) return;
    changed = true;
    refreshHunk(hunkId);
  });
  if (changed) schedulePreview();
  return changed;
}

function choose(hunkId, choice) {
  const wasPending = isPending(hunkId);
  setActiveHunk(hunkId);
  commit(() => { state.decisions[state.hunks[hunkId]] = choice; });
  if (choice && wasPending && state.autoAdvance && unresolvedCount(state.sections, state.decisions)) goToNextPending();
}

function chooseRest(side) {
  commit(() => {
    state.hunks.forEach((index) => { state.decisions[index] ??= side; });
  });
}

function undo() {
  const previous = state.history.pop();
  if (!previous) return;
  const before = state.decisions;
  state.decisions = previous.decisions;
  applyDecisions(before);
  refreshSummary();
  goToHunk(previous.activeHunk);
}

function refreshHunk(hunkId) {
  const node = hunkNode(hunkId);
  const decision = state.decisions[state.hunks[hunkId]];
  const marker = node.querySelector('.diff-hunk-marker');
  const focused = marker.contains(document.activeElement) ? document.activeElement.dataset.choice : null;
  marker.innerHTML = hunkMarkerContent(hunkId);
  if (focused) (marker.querySelector(`[data-choice="${focused}"]`) ?? marker.querySelector('[data-choice]')).focus({ preventScroll: true });
  const outcome = Array.isArray(decision) ? 'mix' : decision ?? '';
  node.dataset.decision = outcome;
  node.querySelectorAll('.frag').forEach((fragment) => {
    const side = Array.isArray(decision) ? decision[fragment.dataset.part] : decision;
    fragment.classList.toggle('kept', side === fragment.dataset.side);
    fragment.classList.toggle('dropped', Boolean(side) && side !== fragment.dataset.side);
    if (side) fragment.setAttribute('aria-pressed', String(side === fragment.dataset.side));
    else fragment.removeAttribute('aria-pressed');
  });
  el('results').querySelector(`[data-nav-hunk="${hunkId}"]`).dataset.decision = outcome;
}

function refreshSummary() {
  const changes = state.hunks.length;
  const unresolved = unresolvedCount(state.sections, state.decisions);
  el('summary-text').textContent = !changes ? '' : unresolved ? `${changes - unresolved} de ${countLabel(changes, 'cambio resuelto', 'cambios resueltos')}` : 'Todo resuelto';
  const note = el('unresolved-note');
  note.hidden = !unresolved;
  note.textContent = `${unresolved} ${unresolved === 1 ? 'cambio está' : 'cambios están'} sin decidir y ${unresolved === 1 ? 'no aparece' : 'no aparecen'} aquí todavía.`;
  for (const [id, action] of [['copy-button', 'copiar'], ['download-button', 'descargar']]) {
    el(id).disabled = unresolved > 0;
    el(id).title = unresolved ? `Resuelve todos los cambios antes de ${action}` : '';
  }
  if (!changes) return;
  el('next-pending').disabled = !unresolved;
  el('undo-button').disabled = !state.history.length;
  el('results').querySelectorAll('[data-rest]').forEach((button) => { button.disabled = !unresolved; });
}

let previewTimer = 0;
/** The preview rebuilds the whole text, so wait for a pause between decisions. */
function schedulePreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(refreshPreview, 250);
}

function refreshPreview() {
  clearTimeout(previewTimer);
  const merged = assemble(state.sections, state.decisions);
  const preview = el('results').querySelector('.merged-preview');
  const scrollTop = preview.scrollTop;
  preview.innerHTML = merged ? safeText(merged) : '<span class="preview-placeholder">La vista previa aparecerá aquí.</span>';
  preview.scrollTop = scrollTop;
  el('merged-count').textContent = countLabel(lineCount(merged), 'línea', 'líneas');
}

function setActiveHunk(hunkId) {
  state.activeHunk = hunkId;
  const results = el('results');
  results.querySelectorAll('.diff-hunk.active, .diff-overview-marker.active').forEach((node) => node.classList.remove('active'));
  results.querySelectorAll('.frag[tabindex]').forEach((node) => node.removeAttribute('tabindex'));
  const node = hunkNode(hunkId);
  node.classList.add('active');
  // Fragments join the tab order only in the current change, or long files would be unusable by keyboard.
  node.querySelectorAll('.frag').forEach((fragment) => { fragment.tabIndex = 0; });
  results.querySelector(`[data-nav-hunk="${hunkId}"]`).classList.add('active');
  el('change-position').textContent = `Cambio ${hunkId + 1} de ${state.hunks.length}`;
  refreshNavigation();
}

/** Where the current change is: -1 above the visible area, 1 below it, 0 in view. */
function activeOffset() {
  const body = diffBody();
  const node = hunkNode(state.activeHunk);
  if (node.offsetTop + node.offsetHeight <= body.scrollTop) return -1;
  return node.offsetTop >= body.scrollTop + body.clientHeight ? 1 : 0;
}

/** Move one change up or down, without skipping the current one when it is out of view in that direction. */
function step(direction) {
  goToHunk(activeOffset() === direction ? state.activeHunk : state.activeHunk + direction);
}

function refreshNavigation() {
  const offset = activeOffset();
  el('previous-change').disabled = state.activeHunk === 0 && offset !== -1;
  el('next-change').disabled = state.activeHunk === state.hunks.length - 1 && offset !== 1;
}

/** Shortcuts never decide on a change that is out of view: they show it first. */
function chooseActive(side) {
  if (activeOffset()) goToHunk(state.activeHunk);
  else choose(state.activeHunk, side);
}

let userScrolling = false;

function goToHunk(hunkId) {
  if (hunkId < 0 || hunkId >= state.hunks.length) return;
  userScrolling = false;
  setActiveHunk(hunkId);
  const body = diffBody();
  const node = hunkNode(hunkId);
  // Center the change when it fits; otherwise start reading it from the top.
  const spare = body.clientHeight - node.offsetHeight;
  body.scrollTop = node.offsetTop - Math.max(spare / 2, 24);
  refreshNavigation();
  const toolbar = el('results').querySelector('.toolbar');
  const frame = el('results').querySelector('.file-diff').getBoundingClientRect();
  if (frame.top < toolbar.offsetHeight || frame.bottom > innerHeight) {
    scrollTo({ top: scrollY + frame.top - toolbar.offsetHeight - 8 });
  }
}

function goToNextPending() {
  const total = state.hunks.length;
  const first = activeOffset() === 1 ? 0 : 1;
  for (let ahead = first; ahead <= total; ahead += 1) {
    const hunkId = (state.activeHunk + ahead) % total;
    if (isPending(hunkId)) { goToHunk(hunkId); return; }
  }
}

let hunkBottoms = [];

function layoutOverview() {
  const body = diffBody();
  if (!body) return;
  const height = body.scrollHeight;
  const nodes = [...body.querySelectorAll('.diff-hunk')];
  const boxes = nodes.map((node) => ({ top: node.offsetTop, height: node.offsetHeight }));
  hunkBottoms = boxes.map((box) => box.top + box.height);
  el('results').querySelectorAll('.diff-overview-marker').forEach((marker, hunkId) => {
    marker.style.top = `${(boxes[hunkId].top / height) * 100}%`;
    marker.style.height = `${(boxes[hunkId].height / height) * 100}%`;
  });
  moveOverviewWindow(body);
}

const overviewObserver = new ResizeObserver(layoutOverview);

function moveOverviewWindow(body) {
  const pane = el('results').querySelector('.diff-overview-window');
  pane.style.top = `${(body.scrollTop / body.scrollHeight) * 100}%`;
  pane.style.height = `${(body.clientHeight / body.scrollHeight) * 100}%`;
}

function onDiffScroll(event) {
  const body = event.currentTarget;
  moveOverviewWindow(body);
  if (!userScrolling) return;
  // The reading line slides from top to bottom with the scroll, so the first and last changes are reachable.
  const range = body.scrollHeight - body.clientHeight;
  const line = body.scrollTop + body.clientHeight * (range > 0 ? body.scrollTop / range : 0);
  const found = hunkBottoms.findIndex((bottom) => bottom >= line);
  const hunkId = found === -1 ? state.hunks.length - 1 : found;
  if (hunkId !== state.activeHunk) setActiveHunk(hunkId);
  else refreshNavigation();
}

const SHORTCUTS = {
  j: () => step(1),
  k: () => step(-1),
  n: goToNextPending,
  u: undo,
  arrowleft: () => chooseActive('left'),
  arrowright: () => chooseActive('right'),
};

document.addEventListener('keydown', (event) => {
  if (!state.compared || !state.hunks.length || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  if (event.target.closest('textarea, input:not([type="checkbox"]), .merged-preview')) return;
  if (event.target.matches('.frag') && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    chooseFragment(Number(event.target.closest('.diff-hunk').dataset.hunkId), event.target);
    return;
  }
  const action = SHORTCUTS[event.key.toLowerCase()];
  if (!action) return;
  event.preventDefault();
  action();
});

function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadMerge() {
  if (unresolvedCount(state.sections, state.decisions)) return;
  download(mergedFileName(state.shownNames.left, state.shownNames.right), assemble(state.sections, state.decisions), 'text/plain;charset=utf-8');
}

async function copyMerge() {
  if (unresolvedCount(state.sections, state.decisions)) return;
  const content = assemble(state.sections, state.decisions);
  try {
    await navigator.clipboard.writeText(content);
    el('copy-status').textContent = 'Texto copiado al portapapeles';
  } catch {
    const temporary = document.createElement('textarea');
    temporary.value = content;
    temporary.style.position = 'fixed'; temporary.style.opacity = '0';
    document.body.append(temporary); temporary.select();
    const copied = document.execCommand('copy'); temporary.remove();
    el('copy-status').textContent = copied ? 'Texto copiado al portapapeles' : 'No se pudo copiar el texto';
  }
}

el('compare-button').addEventListener('click', () => {
  setError('');
  const left = leftInput.value;
  const right = rightInput.value;
  if (encoder.encode(left).byteLength + encoder.encode(right).byteLength > MAX_TOTAL_BYTES) {
    setError('El texto combinado supera el límite de 4 MB. Reduce el contenido e inténtalo de nuevo.');
    return;
  }
  state.sections = buildSections(left, right);
  state.groups = groupRows(rowsFromSections(state.sections));
  state.hunks = state.sections.flatMap((section, index) => section.type === 'hunk' ? [index] : []);
  state.decisions = [];
  state.history = [];
  state.openFolds = new Set();
  state.shownNames = { left: state.leftName, right: state.rightName };
  state.activeHunk = 0;
  state.compared = true;
  renderResult();
  el('results').scrollIntoView({ behavior: 'smooth', block: 'start' });
});

updateCounts();
