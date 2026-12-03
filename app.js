import { EXAMPLE, atPointer, buildCatalog, fragment, inOrder, parseFragment, parseSpec, searchCatalog, text } from './model.js';
import { appendPaged, el, itemLink, renderPage, route } from './view.js';
import { mountSpecDiff } from './diff-view.js';

const $ = (id) => document.getElementById(id);
const main = $('main');
const reader = $('reader');
const search = $('search');
const entryOrder = $('entry-order');
const navigation = $('navigation');
const sidebar = $('sidebar');
const navToggle = $('nav-toggle');
const dialog = $('import-dialog');
const diffPage = $('spec-diff');
const diffToggle = $('open-diff');
let catalog;
let filter = 'all';
let searchTimer;

function showRoute({ reordering = false } = {}) {
  if (!catalog) return;
  const tokens = parseFragment(location.hash || '#');
  const state = reordering ? {
    jsonOpen: Boolean(reader.querySelector('.raw-json[open]')),
    openFields: new Set(Array.from(reader.querySelectorAll('.tree-detail[open]'), (field) => field.dataset.fieldPath)),
  } : undefined;
  reader.replaceChildren(renderPage(catalog, tokens, entryOrder.value, state));
  syncActiveLink();
  if (!reordering && diffPage.hidden) {
    main.scrollTop = 0;
    if (getComputedStyle(navToggle).display !== 'none') window.scrollTo(0, 0);
    reader.querySelector('h1')?.focus({ preventScroll: true });
  }
}

function syncActiveLink() {
  const tokens = parseFragment(location.hash || '#');
  const current = tokens ? fragment(tokens) : null;
  for (const link of navigation.querySelectorAll('a[data-route]')) {
    if (link.getAttribute('href') === current) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}

function setFilter(next) {
  filter = next;
  for (const button of sidebar.querySelectorAll('[data-filter]')) {
    button.setAttribute('aria-pressed', String(button.dataset.filter === filter));
  }
  updateNavigation();
}

function updateNavigation({ reordering = false } = {}) {
  clearTimeout(searchTimer);
  const query = search.value.trim();
  const order = entryOrder.value;
  const closedGroups = reordering
    ? new Set(Array.from(navigation.querySelectorAll('.nav-group:not([open])'), (group) => group.dataset.group))
    : null;
  const node = document.createDocumentFragment();
  const navItem = (item, showGroup = false) => {
    const link = itemLink(item, 'nav-item', showGroup);
    const tokens = parseFragment(location.hash || '#');
    if (tokens && link.getAttribute('href') === fragment(tokens)) link.setAttribute('aria-current', 'page');
    return link;
  };
  if (query) {
    const hits = searchCatalog(catalog, query, filter, order);
    const count = el('p', 'result-label', `${hits.length.toLocaleString()} ${hits.length === 1 ? 'result' : 'results'}`);
    count.setAttribute('role', 'status');
    node.append(count);
    if (hits.length) node.append(appendPaged(el('div', 'nav-items'), hits, (item) => navItem(item, true), 40));
    else node.append(el('p', 'nav-empty', 'Try an endpoint path, operation ID, schema name, or field name.'));
  } else {
    node.append(route([], 'Overview', 'overview-link'));
    const groups = inOrder(catalog.groups.filter((group) => filter === 'all' || group.kind === filter), order, ({ label }) => label);
    for (const group of groups) {
      const handle = el('span', 'nav-group-label', group.label, el('span', 'group-count', group.items.length.toLocaleString()));
      const details = el('details', 'nav-group', el('summary', '', handle));
      details.dataset.group = fragment(group.tokens);
      details.open = !closedGroups?.has(details.dataset.group);
      details.append(appendPaged(el('div', 'nav-items'), inOrder(group.items, order, ({ label }) => label), navItem, 10));
      node.append(details);
    }
    if (!groups.length) node.append(el('p', 'nav-empty', 'There are no entries in this section.'));
  }
  navigation.replaceChildren(node);
  syncActiveLink();
}

function toggleNavigation(open) {
  sidebar.classList.toggle('sidebar-open', open);
  navToggle.setAttribute('aria-expanded', String(open));
}

function toggleDiff(open) {
  toggleNavigation(false);
  $('workspace').classList.toggle('diff-mode', open);
  diffPage.hidden = !open;
  $('open-import').hidden = navToggle.hidden = open || !catalog;
  diffToggle.setAttribute('aria-expanded', String(open));
  diffToggle.textContent = open ? 'Back to viewer' : 'Spec Diff';
  main.scrollTop = 0;
  if (getComputedStyle(navToggle).display === 'none') window.scrollTo(0, 0);
  if (open) $('diff-title').focus({ preventScroll: true });
  else diffToggle.focus({ preventScroll: true });
}

function openDocument(doc) {
  const replacement = Boolean(catalog);
  catalog = buildCatalog(doc);
  const target = parseFragment(location.hash || '#');
  if (replacement || !target || atPointer(doc, target) === undefined) history.replaceState(null, '', location.pathname + location.search);
  $('welcome').hidden = true;
  $('empty-sidebar').hidden = true;
  $('browse').hidden = false;
  $('open-import').hidden = navToggle.hidden = !diffPage.hidden;
  reader.hidden = false;
  $('doc-title').textContent = text(doc.info?.title) || 'API overview';
  $('doc-version').textContent = doc.openapi ? `OpenAPI ${doc.openapi}` : `Swagger ${doc.swagger}`;
  document.title = `${$('doc-title').textContent} | Spec Navigator`;
  sidebar.querySelector('[data-filter="webhooks"]').hidden = !catalog.groups.some(({ kind }) => kind === 'webhooks');
  search.value = '';
  toggleNavigation(false);
  setFilter('all');
  showRoute();
}

async function fetchSpec(value, signal) {
  let url;
  try {
    url = new URL(value);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new Error('Enter a complete HTTP or HTTPS URL for the JSON document.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Use an HTTP or HTTPS URL without embedded credentials.');
  }
  let response;
  try {
    response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new Error('Could not fetch the spec. Check the URL and its CORS settings, or download the JSON and open it as a file.');
  }
  if (!response.ok) throw new Error(`The URL returned HTTP ${response.status}.`);
  return response.text();
}

function mountImport(container, { inDialog = false, onLoad = openDocument, onBusy, submitLabel } = {}) {
  const form = $('import-template').content.firstElementChild.cloneNode(true);
  const options = [...form.querySelectorAll('[data-source]')];
  const panels = [...form.querySelectorAll('[data-panel]')];
  const example = form.querySelector('.example');
  const submit = form.querySelector('.import-submit');
  const message = form.querySelector('.import-message');
  if (submitLabel) submit.textContent = submitLabel;
  const { json, file, url } = form.elements;
  let source = 'paste';
  let pending;
  const notice = (value, failed = false) => {
    message.hidden = !value;
    message.textContent = value;
    message.classList.toggle('error', failed);
  };
  const select = (name) => {
    source = name;
    for (const button of options) button.setAttribute('aria-pressed', String(button.dataset.source === name));
    for (const panel of panels) panel.hidden = panel.dataset.panel !== name;
    notice('');
  };
  const busy = (isBusy) => {
    for (const control of [...options, example, submit, json, file, url]) control.disabled = isBusy;
    onBusy?.(isBusy);
  };
  const load = async () => {
    if (pending) return;
    const request = new AbortController();
    pending = request;
    busy(true);
    notice('Loading specification...');
    let doc;
    try {
      let raw;
      if (source === 'file') {
        if (!file.files.length) throw new Error('Choose a JSON file first.');
        raw = await file.files[0].text();
      } else if (source === 'url') {
        raw = await fetchSpec(url.value.trim(), request.signal);
      } else {
        raw = json.value;
        if (!raw.trim()) throw new Error('Paste your OpenAPI JSON first.');
      }
      if (!request.signal.aborted) doc = parseSpec(raw);
    } catch (error) {
      if (!request.signal.aborted) notice(error.message || 'Could not open this document.', true);
    } finally {
      if (pending === request) {
        pending = null;
        busy(false);
      }
    }
    if (doc) {
      notice('');
      form.reset();
      select('paste');
      if (inDialog) dialog.close();
      onLoad(doc);
    }
  };
  for (const button of options) button.addEventListener('click', () => select(button.dataset.source));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    load();
  });
  example.addEventListener('click', () => {
    select('url');
    url.value = EXAMPLE;
    load();
  });
  if (inDialog) {
    dialog.addEventListener('close', () => {
      pending?.abort();
      pending = null;
      busy(false);
      notice('');
    });
  }
  container.append(form);
}

mountImport($('welcome-import'));
mountImport($('dialog-import'), { inDialog: true });
mountSpecDiff(diffPage, mountImport);
diffToggle.addEventListener('click', () => toggleDiff(diffPage.hidden));
$('open-import').addEventListener('click', () => dialog.showModal());
$('close-import').addEventListener('click', () => dialog.close());
navToggle.addEventListener('click', () => toggleNavigation(navToggle.getAttribute('aria-expanded') !== 'true'));
for (const button of sidebar.querySelectorAll('[data-filter]')) {
  button.addEventListener('click', () => setFilter(button.dataset.filter));
}
search.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(updateNavigation, 100);
});
entryOrder.addEventListener('change', () => {
  updateNavigation({ reordering: true });
  showRoute({ reordering: true });
});
search.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && search.value) {
    event.preventDefault();
    search.value = '';
    updateNavigation();
  }
});
document.addEventListener('keydown', (event) => {
  if (!catalog || !diffPage.hidden || dialog.open || event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey
    || event.target.closest('input, textarea, select, [contenteditable]')) return;
  event.preventDefault();
  if (getComputedStyle(navToggle).display !== 'none') toggleNavigation(true);
  search.focus();
});
document.querySelector('.skip').addEventListener('click', (event) => {
  event.preventDefault();
  toggleNavigation(false);
  main.focus();
});
document.addEventListener('click', (event) => {
  const link = event.target.closest('a[data-route]');
  if (!link || event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  if (!diffPage.hidden) toggleDiff(false);
  toggleNavigation(false);
  if (catalog && link.getAttribute('href') === (location.hash || '#')) showRoute();
});
window.addEventListener('hashchange', () => showRoute());
