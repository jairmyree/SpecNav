export const EXAMPLE = 'https://raw.githubusercontent.com/openai/openai-openapi/refs/heads/main/openapi.json';
const METHODS = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace', 'query']);
const COMPONENTS = {
  schemas: 'Schemas',
  responses: 'Responses',
  parameters: 'Parameters',
  examples: 'Examples',
  requestBodies: 'Request bodies',
  headers: 'Headers',
  securitySchemes: 'Security schemes',
  links: 'Links',
  callbacks: 'Callbacks',
  pathItems: 'Path items',
  definitions: 'Schemas',
  securityDefinitions: 'Security schemes',
};

export const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
export const text = (value) => typeof value === 'string' ? value : '';
export const humanize = (value) => value.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^\w/, (c) => c.toUpperCase());
export const isOperation = (key) => METHODS.has(key);
export const componentLabel = (key) => Object.hasOwn(COMPONENTS, key) ? COMPONENTS[key] : humanize(key);
const sourceKeys = new WeakMap();
const collator = new Intl.Collator();

export function inOrder(items, order, name) {
  return order === 'alphabetical' ? [...items].sort((a, b) => collator.compare(name(a), name(b))) : items;
}

export function entries(value, order = 'source') {
  if (!isRecord(value)) return [];
  const keys = sourceKeys.get(value);
  const rows = keys ? keys.map((key) => [key, value[key]]) : Object.entries(value);
  return inOrder(rows, order, ([key]) => key);
}

function captureSourceKeys(source, doc) {
  // JavaScript enumerates integer keys first, even when the JSON lists them later.
  const stack = [];
  for (const [token] of source.matchAll(/"[^"\\]*(?:\\.[^"\\]*)*"|[{}\[\],]/g)) {
    const frame = stack.at(-1);
    if (token === '{' || token === '[') {
      const value = !frame ? doc : frame.value && Object.hasOwn(frame.value, frame.key) ? frame.value[frame.key] : undefined;
      const array = token === '[';
      const object = !array && isRecord(value);
      const first = object && Object.keys(value)[0];
      const integerKeys = first && /^(0|[1-9]\d*)$/.test(first) && Number(first) < 4294967295;
      stack.push({
        value: object || (array && Array.isArray(value)) ? value : undefined,
        key: array ? 0 : null,
        array,
        keys: integerKeys ? new Set() : null,
      });
    } else if (token === '}' || token === ']') {
      if (frame.keys) sourceKeys.set(frame.value, [...frame.keys]);
      stack.pop();
    } else if (token === ',') {
      frame.key = frame.array ? frame.key + 1 : null;
    } else if (frame.key === null) {
      frame.key = JSON.parse(token);
      if (frame.keys && Object.hasOwn(frame.value, frame.key)) frame.keys.add(frame.key);
    }
  }
}

export function formatJson(value, order) {
  return JSON.stringify(value, (_key, node) => {
    if (!isRecord(node) || (order !== 'alphabetical' && !sourceKeys.has(node))) return node;
    // Let JSON.stringify handle indentation and arrays, but supply the object's key order.
    return new Proxy(node, { ownKeys: () => inOrder(sourceKeys.get(node) ?? Object.keys(node), order, (key) => key) });
  }, 2);
}

export function parseSpec(source) {
  const json = source.replace(/^\uFEFF/, '');
  let doc;
  try {
    doc = JSON.parse(json);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new Error('Invalid JSON. Check your source and try again.');
  }
  if (!isRecord(doc) || (!/^3\.\d+\.\d+(?:[-+].+)?$/.test(text(doc.openapi)) && doc.swagger !== '2.0')) {
    throw new Error('Expected an OpenAPI 3.x or Swagger 2.0 JSON document with an openapi or swagger version field.');
  }
  captureSourceKeys(json, doc);
  return doc;
}

export function pointer(tokens) {
  return tokens.map((token) => '/' + String(token).replaceAll('~', '~0').replaceAll('/', '~1')).join('');
}

export function fragment(tokens) {
  return '#' + encodeURIComponent(pointer(tokens)).replaceAll('%2F', '/');
}

export function parseFragment(hash) {
  if (!hash.startsWith('#')) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(hash.slice(1));
  } catch (error) {
    if (!(error instanceof URIError)) throw error;
    return null;
  }
  if (!decoded) return [];
  if (!decoded.startsWith('/') || /~(?![01])/.test(decoded)) return null;
  return decoded.slice(1).split('/').map((token) => token.replaceAll('~1', '/').replaceAll('~0', '~'));
}

export function atPointer(doc, tokens) {
  return tokens.reduce((value, token) => {
    if (value === null || typeof value !== 'object') return undefined;
    if (Array.isArray(value) && !/^(?:0|[1-9]\d*)$/.test(token)) return undefined;
    return Object.hasOwn(value, token) ? value[token] : undefined;
  }, doc);
}

export function resolveRef(doc, ref) {
  const tokens = parseFragment(ref);
  return tokens && atPointer(doc, tokens) !== undefined ? tokens : null;
}

function* referenceOccurrences(value) {
  const children = (node) => (Array.isArray(node) ? Object.entries(node) : entries(node))[Symbol.iterator]();
  const stack = [children(value)];
  const path = [];
  while (stack.length) {
    const next = stack.at(-1).next();
    if (next.done) {
      stack.pop();
      path.pop();
      continue;
    }
    const [key, node] = next.value;
    if (key === '$ref' && typeof node === 'string') yield { ref: node, source: [...path] };
    if (node !== null && typeof node === 'object') {
      path.push(key);
      stack.push(children(node));
    }
  }
}

export function collectRefs(value) {
  const refs = new Set();
  for (const { ref } of referenceOccurrences(value)) refs.add(ref);
  return [...refs];
}

function incomingReferences(doc) {
  const incoming = new Map();
  const targets = new Map();
  for (const { ref, source } of referenceOccurrences(doc)) {
    if (!targets.has(ref)) {
      const target = resolveRef(doc, ref);
      targets.set(ref, target ? pointer(target) : null);
    }
    const target = targets.get(ref);
    if (target === null || target === pointer(source)) continue;
    if (!incoming.has(target)) incoming.set(target, []);
    incoming.get(target).push(source);
  }
  return incoming;
}

function searchContent(value) {
  const words = [];
  const stack = [value];
  while (stack.length) {
    const item = stack.pop();
    if (item !== null && typeof item === 'object') {
      for (const [key, child] of Object.entries(item)) {
        words.push(key);
        stack.push(child);
      }
    } else if (item !== null) {
      words.push(String(item));
    }
  }
  return words.join('\n').toLowerCase();
}

export function buildCatalog(doc) {
  const groups = [];
  const byPointer = new Map();
  const counts = { endpoints: 0, webhooks: 0, components: 0 };
  const addGroup = (tokens, label, kind, value, items) => {
    if (!items.length) return;
    const group = { tokens, label, kind, value, items };
    groups.push(group);
    if (kind !== 'document') byPointer.set(pointer(tokens), { ...group, groupHeading: true });
    for (const item of items) {
      item.group = group;
      item.nameIndex = [item.method, item.label, item.subtitle].filter(Boolean).join(' ').toLowerCase();
      item.bodyIndex = searchContent(item.searchValue ?? item.value);
      byPointer.set(pointer(item.tokens), item);
    }
    if (kind !== 'document') counts[kind] += items.length;
  };
  for (const [key, label, kind] of [['paths', 'Endpoints', 'endpoints'], ['webhooks', 'Webhooks', 'webhooks']]) {
    const items = [];
    for (const [path, pathItem] of entries(doc[key])) {
      const operations = entries(pathItem).filter(([method, value]) => isOperation(method) && isRecord(value));
      const metadata = entries(pathItem).filter(([method]) => !isOperation(method));
      for (const [method, value] of operations) {
        items.push({
          tokens: [key, path, method], kind, label: path, method: method.toUpperCase(), value,
          subtitle: text(value.summary) || text(value.operationId),
          sharedFields: metadata,
        });
      }
      if (!operations.length || metadata.length) {
        items.push({
          tokens: [key, path], kind, label: path, value: pathItem,
          subtitle: operations.length ? 'Shared path settings' : (text(pathItem?.summary) || 'Path item'),
          searchValue: operations.length ? Object.fromEntries(metadata) : pathItem,
        });
      }
    }
    addGroup([key], label, kind, doc[key], items);
    counts[kind] = items.filter((item) => item.method).length;
  }

  const addComponents = (tokens, value) => {
    const section = tokens.at(-1);
    addGroup(tokens, componentLabel(section), 'components', value,
      entries(value).map(([name, value]) => ({
        tokens: [...tokens, name], kind: 'components', label: name, subtitle: text(value?.title), value,
      })));
  };
  if (doc.swagger === '2.0') {
    for (const key of ['definitions', 'parameters', 'responses', 'securityDefinitions']) addComponents([key], doc[key]);
  } else {
    for (const [key, value] of entries(doc.components)) {
      if (!key.startsWith('x-')) addComponents(['components', key], value);
    }
  }

  const covered = new Set(groups.filter((group) => group.tokens.length === 1).map((group) => group.tokens[0]));
  covered.add('openapi');
  covered.add('swagger');
  covered.add('components');
  addGroup([], 'Document', 'document', null,
    entries(doc).filter(([key]) => !covered.has(key)).map(([key, value]) => ({
      tokens: [key], kind: 'document', label: humanize(key), value,
    })));

  const roots = new Map(entries(doc).map(([key], index) => [key, index]));
  const position = (group) => roots.get((group.kind === 'document' ? group.items[0].tokens : group.tokens)[0]);
  return { doc, groups: groups.sort((a, b) => position(a) - position(b)), byPointer, counts, incoming: incomingReferences(doc) };
}

export function searchCatalog(catalog, query, kind = 'all', order = 'alphabetical') {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const hits = [];
  for (const group of catalog.groups) {
    if (kind !== 'all' && kind !== group.kind) continue;
    for (const item of group.items) {
      let score = 0;
      const label = item.label.toLowerCase();
      for (const term of terms) {
        if (label === term) score += 12;
        else if (item.nameIndex.startsWith(term)) score += 8;
        else if (item.nameIndex.includes(term)) score += 5;
        else if (item.bodyIndex.includes(term)) score += 1;
        else {
          score = 0;
          break;
        }
      }
      if (score) hits.push({ item, score });
    }
  }
  return inOrder(hits, order, ({ item }) => item.label).sort((a, b) => b.score - a.score).map(({ item }) => item);
}
