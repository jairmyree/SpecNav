import { compareSpecs, filterChanges } from './diff.js';
import { formatJson, humanize, inOrder, pointer, text } from './model.js';
import { appendPaged, el, methodBadge } from './view.js';

const STATUSES = ['added', 'removed', 'modified'];
const plural = (count, noun, multiple = `${noun}s`) => `${count.toLocaleString()} ${count === 1 ? noun : multiple}`;
const specName = (doc) => [
  text(doc.info?.title) || 'Untitled specification',
  text(doc.info?.version) && `v${doc.info.version}`,
  doc.openapi ? `OpenAPI ${doc.openapi}` : `Swagger ${doc.swagger}`,
].filter(Boolean).join(' / ');

function valuePanel(value, label, side, color) {
  const pane = el('div', `diff-value${color ? ` diff-value-${side}` : ''}`,
    el('div', 'diff-value-label', label));
  if (value === undefined) {
    pane.append(el('p', 'diff-missing', `Not present ${label.toLowerCase()}`));
  } else {
    try {
      const code = el('pre', '', formatJson(value, 'alphabetical'));
      code.tabIndex = 0;
      code.setAttribute('aria-label', `${label} JSON value`);
      pane.append(code);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      pane.append(el('p', 'diff-missing', 'This JSON value is too large to format as one block.'));
    }
  }
  return pane;
}

function fieldRow(field, entryPath) {
  const path = pointer([...entryPath, ...field.path]);
  return el('div', 'diff-field',
    el('header', 'diff-field-label', el('code', '', path), el('span', `diff-status ${field.status}`, humanize(field.status))),
    el('div', 'diff-pair',
      valuePanel(field.before, 'Before', 'before', field.before !== undefined),
      valuePanel(field.after, 'After', 'after', field.after !== undefined)));
}

function changeCard(change) {
  const label = el('span', 'diff-entry-label', change.label);
  if (change.method) label.prepend(methodBadge(change.method));
  const details = el('details', 'diff-entry',
    el('summary', '', el('span', 'diff-entry-summary',
      label, el('span', `diff-status ${change.status}`, humanize(change.status)),
      el('span', 'diff-entry-meta', plural(change.fields.length, 'change')))));
  const show = () => {
    if (!details.open) return;
    details.append(appendPaged(el('div', 'diff-fields'), change.fields, (field) => fieldRow(field, change.path), 20));
    details.removeEventListener('toggle', show);
  };
  details.addEventListener('toggle', show);
  return details;
}

export function mountSpecDiff(page, mountImport) {
  const compare = page.querySelector('#run-diff');
  const report = page.querySelector('#diff-report');
  const summary = page.querySelector('#diff-summary');
  const list = page.querySelector('#diff-changes');
  const query = page.querySelector('#diff-search');
  const status = page.querySelector('#diff-status');
  const resultCount = page.querySelector('#diff-result-count');
  const filters = page.querySelector('#diff-filters');
  const docs = {};
  const pending = new Set();
  let result;
  const updateCompare = () => { compare.disabled = !docs.before || !docs.after || pending.size > 0; };
  for (const side of ['before', 'after']) {
    mountImport(page.querySelector(`#diff-${side}-import`), {
      submitLabel: `Load ${side} spec`,
      onLoad(doc) {
        docs[side] = doc;
        const loaded = page.querySelector(`#diff-${side}-name`);
        loaded.textContent = `Loaded: ${specName(doc)}`;
        loaded.classList.add('loaded');
        result = undefined;
        report.hidden = true;
        list.replaceChildren();
        updateCompare();
      },
      onBusy(busy) {
        if (busy) pending.add(side);
        else pending.delete(side);
        updateCompare();
      },
    });
  }

  const renderChanges = () => {
    if (!result) return;
    const matches = filterChanges(result.changes, status.value, query.value);
    resultCount.textContent = result.changes.length
      ? `Showing ${plural(matches.length, 'entry', 'entries')} of ${result.changes.length.toLocaleString()}`
      : 'No differences found. The two specs contain the same JSON values.';
    const groups = new Map();
    for (const change of matches) {
      if (!groups.has(change.group)) groups.set(change.group, []);
      groups.get(change.group).push(change);
    }
    list.replaceChildren();
    if (!groups.size && result.changes.length) {
      list.append(el('p', 'muted', 'No changed entries match these filters.'));
    }
    for (const [label, changes] of inOrder([...groups], 'alphabetical', ([label]) => label)) {
      const group = el('section', 'diff-group',
        el('h3', '', label, el('small', '', changes.length.toLocaleString())));
      group.append(appendPaged(el('div', 'diff-entries'), inOrder(changes, 'alphabetical', ({ label }) => label), changeCard, 20));
      list.append(group);
    }
  };
  compare.addEventListener('click', () => {
    result = compareSpecs(docs.before, docs.after);
    query.value = '';
    status.value = 'all';
    summary.replaceChildren(...STATUSES.map((kind) =>
      el('div', `diff-total ${kind}`, el('strong', '', result.counts[kind].toLocaleString()), el('span', '', humanize(kind)))));
    filters.hidden = !result.changes.length;
    report.hidden = false;
    renderChanges();
    page.querySelector('#diff-report-title').focus();
  });
  query.addEventListener('input', renderChanges);
  status.addEventListener('change', renderChanges);
}
