import { entries, humanize, isOperation, isRecord, componentLabel, pointer } from './model.js';

const LEGACY_COMPONENTS = new Set(['definitions', 'parameters', 'responses', 'securityDefinitions']);
const keys = (before, after) => new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
const get = (value, key) => value && Object.hasOwn(value, key) ? value[key] : undefined;
const statusOf = (before, after) => before === undefined ? 'added' : after === undefined ? 'removed' : 'modified';

function equal(before, after) {
  if (before === after) return true;
  if (Array.isArray(before) && Array.isArray(after)) {
    return before.length === after.length && before.every((value, i) => equal(value, after[i]));
  }
  if (isRecord(before) && isRecord(after)) {
    const names = Object.keys(before);
    return names.length === Object.keys(after).length && names.every((key) => equal(before[key], get(after, key)));
  }
  return false;
}

function diffFields(before, after, path, changes) {
  if (before === after) return;
  if (isRecord(before) && isRecord(after)) {
    for (const key of keys(before, after)) diffFields(get(before, key), get(after, key), [...path, key], changes);
  } else if (Array.isArray(before) && Array.isArray(after)) {
    let start = 0;
    let endBefore = before.length;
    let endAfter = after.length;
    while (start < endBefore && start < endAfter && equal(before[start], after[start])) start++;
    while (endBefore > start && endAfter > start && equal(before[endBefore - 1], after[endAfter - 1])) {
      endBefore--;
      endAfter--;
    }
    for (let i = start; i < Math.max(endBefore, endAfter); i++) {
      diffFields(i < endBefore ? before[i] : undefined, i < endAfter ? after[i] : undefined, [...path, String(i)], changes);
    }
  } else {
    changes.push({ path, before, after, status: statusOf(before, after) });
  }
}

function splitMap(before, after, visit) {
  if ((before !== undefined && !isRecord(before)) || (after !== undefined && !isRecord(after))) return false;
  const names = keys(before, after);
  for (const key of names) visit(key, get(before, key), get(after, key));
  return names.size > 0;
}

export function compareSpecs(before, after) {
  const changes = [];
  const counts = { added: 0, removed: 0, modified: 0 };
  const add = (path, label, group, oldValue, newValue, method) => {
    const fields = [];
    diffFields(oldValue, newValue, [], fields);
    if (!fields.length) return;
    const status = statusOf(oldValue, newValue);
    counts[status]++;
    changes.push({ path, label, method, group, status, fields });
  };
  const compareComponents = (path, oldValue, newValue) => {
    const section = path.at(-1);
    const group = `Components / ${componentLabel(section)}`;
    if (!splitMap(oldValue, newValue, (name, oldItem, newItem) => add([...path, name], name, group, oldItem, newItem))) {
      add(path, componentLabel(section), group, oldValue, newValue);
    }
  };
  const comparePaths = (root, group, oldValue, newValue) => {
    if (splitMap(oldValue, newValue, (path, oldPath, newPath) => {
      if ((!isRecord(oldPath) && oldPath !== undefined) || (!isRecord(newPath) && newPath !== undefined)) {
        add([root, path], path, group, oldPath, newPath);
        return;
      }
      const operations = [...keys(oldPath, newPath)].filter(isOperation);
      for (const method of operations) {
        add([root, path, method], path, group, get(oldPath, method), get(newPath, method), method.toUpperCase());
      }
      const shared = (value) => {
        if (value === undefined) return undefined;
        const fields = entries(value).filter(([key]) => !isOperation(key));
        return operations.length && !fields.length ? undefined : Object.fromEntries(fields);
      };
      add([root, path], operations.length ? `${path} (shared path settings)` : path, group, shared(oldPath), shared(newPath));
    })) return;
    add([root], group, group, oldValue, newValue);
  };

  for (const key of keys(before, after)) {
    const oldValue = get(before, key);
    const newValue = get(after, key);
    if (key === 'paths' || key === 'webhooks') {
      comparePaths(key, key === 'paths' ? 'Endpoints' : 'Webhooks', oldValue, newValue);
    } else if (key === 'components') {
      if (!splitMap(oldValue, newValue, (section, oldSection, newSection) => {
        if (section.startsWith('x-')) add([key, section], section, 'Components', oldSection, newSection);
        else compareComponents([key, section], oldSection, newSection);
      })) add([key], 'Components', 'Components', oldValue, newValue);
    } else if ((before.swagger === '2.0' || after.swagger === '2.0') && LEGACY_COMPONENTS.has(key)) {
      compareComponents([key], oldValue, newValue);
    } else {
      add([key], humanize(key), 'Document', oldValue, newValue);
    }
  }
  return { changes, counts };
}

export function filterChanges(changes, status, query) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return changes.filter((change) => {
    if (status !== 'all' && change.status !== status) return false;
    if (!terms.length) return true;
    const name = [change.label, change.method, change.group, ...change.path].join(' ').toLowerCase();
    return terms.every((term) => name.includes(term) || change.fields.some(({ path }) => pointer(path).toLowerCase().includes(term)));
  });
}
