import assert from 'node:assert/strict';
import test from 'node:test';
import { compareSpecs, filterChanges } from './diff.js';
import { parseSpec } from './model.js';

const spec = (fields) => parseSpec(JSON.stringify({ openapi: '3.1.0', ...fields }));

test('reports additions, removals, and changes by operation, shared path settings, and schema', () => {
  const before = spec({
    info: { title: 'API', version: '1' },
    paths: {
      '/pets': { get: { description: 'List pets', responses: { '200': { description: 'OK' } } }, parameters: [{ name: 'q' }] },
      '/old': { delete: { summary: 'Remove old data' } },
    },
    components: { schemas: { Pet: { type: 'string' } } },
  });
  const after = spec({
    info: { title: 'API', version: '2' },
    paths: {
      '/pets': {
        get: { responses: { '200': { description: 'Found' } }, description: 'List pets' },
        post: { summary: 'Create a pet' },
        parameters: [{ name: 'name' }],
      },
    },
    components: { schemas: { Pet: { type: 'object' }, Owner: { type: 'object' } } },
  });
  const { counts, changes } = compareSpecs(before, after);
  assert.deepEqual(counts, { added: 2, removed: 1, modified: 4 });
  const operation = changes.find(({ method }) => method === 'GET');
  assert.deepEqual(operation.fields, [{
    path: ['responses', '200', 'description'], before: 'OK', after: 'Found', status: 'modified',
  }]);
  assert.deepEqual(filterChanges(changes, 'modified', 'get responses description'), [operation]);
  assert.deepEqual(filterChanges(changes, 'added', 'components').map(({ label }) => label), ['Owner']);
  const shared = changes.find(({ label }) => label.includes('shared path settings'));
  assert.deepEqual(shared.fields[0].path, ['parameters', '0', 'name']);
  assert.equal(changes.find(({ status }) => status === 'removed').method, 'DELETE');
});

test('ignores reordered object keys and reports array insertions without shifting unchanged items', () => {
  const before = spec({ components: { schemas: { Model: { type: 'object', required: ['name', 'id'], properties: { a: {}, b: {} } } } } });
  const reordered = spec({ components: { schemas: { Model: { properties: { b: {}, a: {} }, required: ['name', 'id'], type: 'object' } } } });
  assert.deepEqual(compareSpecs(before, reordered).changes, []);
  reordered.components.schemas.Model.required.splice(1, 0, 'email');
  assert.deepEqual(compareSpecs(before, reordered).changes[0].fields, [
    { path: ['required', '1'], before: undefined, after: 'email', status: 'added' },
  ]);
  reordered.components.schemas.Model.required = ['id', 'name'];
  assert.equal(compareSpecs(before, reordered).changes.length, 1);
});

test('distinguishes null from a missing field and compares webhook operations and Swagger definitions', () => {
  const before = parseSpec('{"swagger":"2.0","definitions":{"Pet":{"type":"object","example":null}}}');
  const after = parseSpec('{"swagger":"2.0","definitions":{"Pet":{"type":"object"}}}');
  assert.deepEqual(compareSpecs(before, after).changes[0].fields, [
    { path: ['example'], before: null, after: undefined, status: 'removed' },
  ]);
  const result = compareSpecs(spec({}), spec({ webhooks: { 'Pet deleted': { post: {} } } }));
  assert.deepEqual(result.changes.map(({ group, path, status }) => ({ group, path, status })), [
    { group: 'Webhooks', path: ['webhooks', 'Pet deleted', 'post'], status: 'added' },
  ]);
});
