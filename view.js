import { atPointer, collectRefs, entries, formatJson, fragment, humanize, inOrder, isRecord, pointer, resolveRef, text } from './model.js';

export function el(tag, className = '', ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

export function route(tokens, label, className = '') {
  const link = el('a', className, label);
  link.href = fragment(tokens);
  link.dataset.route = '';
  return link;
}

export function methodBadge(method) {
  return el('span', `method method-${method.toLowerCase()}`, method);
}

export function itemLink(item, className, showGroup = false) {
  const link = route(item.tokens, el('span', 'item-label', item.label), className);
  if (item.method) link.prepend(methodBadge(item.method));
  if (showGroup || item.subtitle) {
    link.append(el('span', 'item-subtitle', showGroup
      ? [item.group.label, item.subtitle].filter(Boolean).join(' / ')
      : item.subtitle));
  }
  return link;
}

// Use DOM text nodes, not HTML, so a description can never inject app markup.
function inline(target, value, doc) {
  const tokens = /(`[^`\n]+`|\*\*[^*\n]+\*\*|!?\[[^\]\n]{1,500}\]\([^\s)\n]{1,2000}\))/g;
  let start = 0;
  for (const match of value.matchAll(tokens)) {
    const piece = match[0];
    target.append(value.slice(start, match.index));
    if (piece.startsWith('`')) {
      target.append(el('code', '', piece.slice(1, -1)));
    } else if (piece.startsWith('**')) {
      target.append(el('strong', '', piece.slice(2, -2)));
    } else if (piece.startsWith('!')) {
      target.append(piece.slice(2, piece.indexOf('](')));
    } else {
      const end = piece.indexOf('](');
      const label = piece.slice(1, end);
      const url = piece.slice(end + 2, -1);
      const local = resolveRef(doc, url);
      if (local) {
        target.append(route(local, label));
      } else if (/^https?:\/\//i.test(url)) {
        const link = el('a', '', label);
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        target.append(link);
      } else {
        target.append(label);
      }
    }
    start = match.index + piece.length;
  }
  target.append(value.slice(start));
  return target;
}

function description(source, doc) {
  const node = el('div', 'prose');
  let paragraph = [];
  let code = null;
  let list = null;
  const flush = () => {
    if (paragraph.length) node.append(inline(el('p'), paragraph.join('\n'), doc));
    paragraph = [];
  };
  for (const line of source.split(/\r?\n/)) {
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    const bullet = /^\s*([-*]|\d+\.)\s+(.+)$/.exec(line);
    if (/^\s*```/.test(line)) {
      flush();
      list = null;
      if (code) {
        node.append(el('pre', '', el('code', '', code.join('\n'))));
        code = null;
      } else {
        code = [];
      }
    } else if (code) {
      code.push(line);
    } else if (heading) {
      flush();
      list = null;
      node.append(inline(el(`h${Math.min(heading[1].length + 2, 6)}`), heading[2], doc));
    } else if (bullet) {
      flush();
      const tag = bullet[1].endsWith('.') ? 'ol' : 'ul';
      if (!list || list.localName !== tag) {
        list = el(tag);
        node.append(list);
      }
      list.append(inline(el('li'), bullet[2], doc));
    } else {
      list = null;
      if (line.trim()) paragraph.push(line);
      else flush();
    }
  }
  flush();
  if (code) node.append(el('pre', '', el('code', '', code.join('\n'))));
  return node;
}

const isContainer = (value) => value !== null && typeof value === 'object';
const own = (value, key) => isRecord(value) && Object.hasOwn(value, key);
const partNames = {
  requestBody: 'Request body', operationId: 'Operation ID', externalDocs: 'External docs',
  allOf: 'All of', anyOf: 'Any of', oneOf: 'One of', $ref: 'Reference',
};
const sectionName = (key) => Object.hasOwn(partNames, key) ? partNames[key] : humanize(key);

function preview(value) {
  if (Array.isArray(value)) return `${value.length.toLocaleString()} ${value.length === 1 ? 'item' : 'items'}`;
  if (text(value.$ref)) return 'Reference';
  return [text(value.in), typeof value.type === 'string' ? value.type : '', text(value.format)]
    .filter(Boolean).join(' / ') || `${Object.keys(value).length.toLocaleString()} fields`;
}

function reference(value, doc) {
  const tokens = resolveRef(doc, value);
  const ref = el('div', 'reference');
  if (tokens) {
    ref.append(route(tokens, el('code', '', value), 'reference-link'));
  } else {
    ref.append(el('code', '', value));
    const reason = value.startsWith('#')
      ? (value.startsWith('#/') || value.startsWith('#%') ? 'Unresolved pointer' : 'Unsupported anchor')
      : 'External reference';
    ref.append(el('span', 'pill', reason));
  }
  return ref;
}

function appendIncomingReferences(page, catalog, tokens, order) {
  const sources = catalog.incoming.get(pointer(tokens));
  if (!sources?.length) return;
  const label = (source) => source.map((key) => key || '""').join(' / ') || 'Document root';
  const links = appendPaged(el('div', 'reference-list'), inOrder(sources, order, label),
    (source) => el('div', 'reference', route(source, el('code', '', label(source)), 'reference-link')), 12);
  page.append(el('section', 'content-card', el('h2', '', 'Referenced From'), links));
}

export function appendPaged(target, items, render, limit = 50) {
  let shown = 0;
  const more = el('button', 'button more');
  const all = el('button', 'button more', 'Show all');
  const controls = el('div', 'page-controls', more, all);
  more.type = all.type = 'button';
  const advance = (count, focus) => {
    const page = document.createDocumentFragment();
    let first;
    for (let i = shown; i < count; i++) {
      const next = render(items[i]);
      first ??= next;
      page.append(next);
    }
    controls.before(page);
    shown = count;
    if (focus && first) {
      const recipient = first.matches('a, button, summary') ? first : first.querySelector('a, button, summary') || first;
      if (!recipient.matches('a, button, summary')) recipient.tabIndex = -1;
      recipient.focus();
    }
    if (shown === items.length) controls.remove();
    else more.textContent = `Show ${Math.min(limit, items.length - shown).toLocaleString()} more (${(items.length - shown).toLocaleString()} left)`;
  };
  more.addEventListener('click', () => advance(Math.min(shown + limit, items.length), true));
  all.addEventListener('click', () => advance(items.length, true));
  target.append(controls);
  advance(Math.min(limit, items.length), false);
  return target;
}

function fieldValue(tokens, value, view, expand = false, required = null) {
  const { doc, openFields } = view;
  const key = tokens.at(-1);
  if (key === '$ref' && typeof value === 'string') return reference(value, doc);
  if (typeof value === 'string' && ['description', 'summary'].includes(key) && value.trim()) return description(value, doc);
  if (!isContainer(value)) return el('code', `literal literal-${value === null ? 'null' : typeof value}`, JSON.stringify(value));
  const children = () => tree(tokens, value, view, key === 'properties' ? required : null);
  if (expand) return children();
  const detail = el('details', 'tree-detail', el('summary', '', el('span', 'tree-preview', preview(value))));
  detail.dataset.fieldPath = pointer(tokens);
  if (openFields?.has(detail.dataset.fieldPath)) {
    detail.open = true;
    detail.append(children());
  } else {
    const load = () => {
      if (!detail.open) return;
      detail.append(children());
      detail.removeEventListener('toggle', load);
    };
    detail.addEventListener('toggle', load);
  }
  return detail;
}

function tree(tokens, value, view, required) {
  const rows = Array.isArray(value) ? Object.entries(value) : entries(value, view.order);
  if (!rows.length) return el('code', 'literal empty-value', Array.isArray(value) ? '[]' : '{}');
  const childRequired = isRecord(value) && Array.isArray(value.required) ? new Set(value.required) : null;
  const node = el('div', 'data-tree');
  return appendPaged(node, rows, ([key, child]) => {
    const label = el('div', 'field-label', el('code', '', Array.isArray(value) ? `[${key}]` : key || '""'));
    if ((isRecord(child) && child.required === true) || required?.has(key)) label.append(el('span', 'pill required', 'required'));
    return el('div', 'field-row', label, fieldValue([...tokens, key], child, view, false, childRequired));
  });
}

function rawJson(value, { order, jsonOpen }) {
  const details = el('details', 'raw-json', el('summary', '', 'Raw JSON'));
  details.open = Boolean(jsonOpen);
  const show = () => {
    if (!details.open) return;
    try {
      details.append(el('pre', '', formatJson(value, order)));
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      details.append(el('p', 'muted', 'This value is too large to format as one block. Use the structured view to browse it.'));
    }
    details.removeEventListener('toggle', show);
  };
  details.addEventListener('toggle', show);
  return details;
}

function heading(kicker, title, lead, method) {
  const h1 = el('h1', '', title);
  h1.tabIndex = -1;
  const node = el('header', 'reader-header', el('p', 'eyebrow', kicker));
  const line = el('div', `heading-line${method ? ' operation-heading' : ''}`, h1);
  if (method) line.prepend(methodBadge(method));
  node.append(line);
  if (lead && lead !== title) node.append(el('p', 'reader-lead', lead));
  return node;
}

function breadcrumbs(tokens, catalog) {
  const nav = el('nav', 'breadcrumbs');
  nav.setAttribute('aria-label', 'Breadcrumb');
  const list = el('ol', '', el('li', '', route([], 'Overview')));
  for (let i = 1; i <= tokens.length; i++) {
    const part = tokens.slice(0, i);
    const item = catalog.byPointer.get(pointer(part));
    const label = item?.method || item?.label || part.at(-1);
    if (i === tokens.length) {
      const current = el('span', '', label || '""');
      current.setAttribute('aria-current', 'page');
      list.append(el('li', '', current));
    } else {
      list.append(el('li', '', route(part, label || '""')));
    }
  }
  nav.append(list);
  return nav;
}

function groupCards(groups, order) {
  const contents = el('div', 'group-grid');
  const cards = groups.flatMap((group) => group.kind === 'document' ? group.items : [group]);
  for (const group of inOrder(cards, order, ({ label }) => label)) {
    if (group.kind !== 'document') {
      contents.append(route(group.tokens, el('span', '', group.label, el('small', '', group.items.length.toLocaleString())), 'group-card'));
    } else {
      contents.append(route(group.tokens, group.label, 'group-card'));
    }
  }
  return contents;
}

function overview(catalog, view) {
  const { doc, counts, groups } = catalog;
  const version = text(doc.openapi) ? `OpenAPI ${doc.openapi}` : `Swagger ${doc.swagger}`;
  const title = text(doc.info?.title) || 'API overview';
  const header = heading('Specification overview', title, '');
  const labels = el('div', 'header-tags', el('span', 'pill accent', version));
  if (text(doc.info?.version)) labels.append(el('span', 'pill', `API version ${doc.info.version}`));
  header.append(labels);
  const stats = el('div', 'stats');
  for (const [label, count, tokens, exists] of [
    ['Endpoints', counts.endpoints, ['paths'], own(doc, 'paths')],
    ['Components', counts.components, doc.swagger ? ['definitions'] : ['components'], own(doc, doc.swagger ? 'definitions' : 'components')],
    ['Webhooks', counts.webhooks, ['webhooks'], own(doc, 'webhooks')],
  ]) {
    if (label === 'Webhooks' && !exists) continue;
    const children = el('span', 'stat-content', el('strong', '', count.toLocaleString()), el('span', '', label));
    stats.append(exists ? route(tokens, children, 'stat') : el('div', 'stat', children));
  }
  const page = el('article', 'page', header, stats);
  appendIncomingReferences(page, catalog, [], view.order);
  if (text(doc.info?.description)) {
    page.append(el('section', 'content-card', el('h2', '', 'About this API'), description(doc.info.description, doc)));
  }
  const contents = groupCards(groups, view.order);
  if (contents.hasChildNodes()) page.append(el('section', 'content-card', el('h2', '', 'Browse the specification'), contents));
  page.append(rawJson(doc, view));
  return page;
}

export function renderPage(catalog, tokens, order, state) {
  const { doc, byPointer } = catalog;
  const view = { doc, order, ...state };
  if (tokens?.length === 0) return overview(catalog, view);
  const value = tokens && atPointer(doc, tokens);
  if (!tokens || value === undefined) {
    return el('article', 'page', heading('Navigation', 'Location not found', 'This link does not point to an entry in the loaded document.'), route([], 'Return to overview', 'button secondary'));
  }
  if (tokens.length === 1 && tokens[0] === 'components' && catalog.counts.components) {
    const page = el('article', 'page', breadcrumbs(tokens, catalog),
      heading('Browse specification', 'Components', `${catalog.counts.components.toLocaleString()} reusable definitions`));
    appendIncomingReferences(page, catalog, tokens, order);
    page.append(groupCards(catalog.groups.filter(({ kind }) => kind === 'components'), order), rawJson(value, view));
    return page;
  }
  const current = byPointer.get(pointer(tokens));
  const name = current?.label || tokens.at(-1) || '""';
  const kicker = current?.groupHeading ? 'Browse specification'
    : current?.method ? (current.kind === 'webhooks' ? 'Webhook' : 'Endpoint')
    : current?.group.label || 'Document location';
  const summary = current?.groupHeading ? `${current.items.length.toLocaleString()} entries` : text(value?.summary);
  const page = el('article', 'page', breadcrumbs(tokens, catalog), heading(kicker, name, summary, current?.method));
  appendIncomingReferences(page, catalog, tokens, order);
  if (current?.groupHeading) {
    const box = el('div', 'group-list');
    page.append(appendPaged(box, inOrder(current.items, order, ({ label }) => label), (item) => itemLink(item, 'group-entry')));
    page.append(rawJson(value, view));
    return page;
  }
  if (current?.method && current.sharedFields.length) {
    page.append(el('p', 'shared-note', 'This operation has ', route(tokens.slice(0, -1), 'shared path settings'), '.'));
  }
  const refs = collectRefs(value);
  if (refs.length) {
    page.append(el('section', 'content-card', el('h2', '', 'References in this entry'),
      appendPaged(el('div', 'reference-list'), inOrder(refs, order, (ref) => ref), (ref) => reference(ref, doc), 12)));
  }
  if (isRecord(value)) {
    if (text(value.description)) page.append(el('section', 'content-card description-card', description(value.description, doc)));
    const fields = entries(value, order).filter(([key, child]) =>
      !(key === 'description' && text(child)) && !(key === 'summary' && text(child)));
    const root = el('div', 'sections');
    const required = new Set(Array.isArray(value.required) ? value.required : []);
    const grouped = new Set([
      'properties', 'parameters', 'requestBody', 'responses', 'headers', 'servers', 'security',
      'allOf', 'oneOf', 'anyOf', 'content', 'items', 'additionalProperties', 'examples', 'enum', 'callbacks', 'links',
    ]);
    appendPaged(root, fields, ([key, child]) => el('section', 'content-card',
      el('h2', '', sectionName(key)), fieldValue([...tokens, key], child, view, grouped.has(key), required)));
    page.append(root);
  } else {
    page.append(el('section', 'content-card', fieldValue(tokens, value, view, true)));
  }
  page.append(rawJson(value, view));
  return page;
}
