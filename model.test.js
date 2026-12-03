import assert from 'node:assert/strict';
import test from 'node:test';
import { atPointer, buildCatalog, collectRefs, entries, formatJson, fragment, inOrder, parseFragment, parseSpec, resolveRef, searchCatalog } from './model.js';

const userRef = '#/components/schemas/User';
const fixture = parseSpec(JSON.stringify({
  openapi: '3.1.0',
  info: { title: 'Directory', description: 'Find teammates.' },
  paths: {
    '/users/{id}': {
      parameters: [{ name: 'id', in: 'path', required: true }],
      get: { summary: 'Find a user', operationId: 'findUser', responses: { '200': { schema: { $ref: userRef } } } },
      delete: { summary: 'Remove a user' },
    },
    '/user-alias': { $ref: '#/paths/~1users~1{id}' },
  },
  webhooks: { 'User signed up': { post: { summary: 'Notify clients' } } },
  components: {
    schemas: {
      User: { type: 'object', properties: { emailAddress: { type: 'string' } } },
      Team: { type: 'array', items: { $ref: userRef } },
      'A/B ~ # % café': { enum: [null, 42] },
    },
    responses: { UserResponse: { description: 'Found' } },
  },
}));

test('parses OpenAPI and Swagger JSON without accepting unrelated or malformed inputs', () => {
  assert.equal(parseSpec('\uFEFF{"swagger":"2.0"}').swagger, '2.0');
  assert.equal(parseSpec('{"openapi":"3.0.3"}').openapi, '3.0.3');
  assert.throws(() => parseSpec('{broken'), /Invalid JSON/);
  for (const invalid of ['null', '[]', '{}', '{"openapi":"2.0.0"}']) {
    assert.throws(() => parseSpec(invalid), /Expected an OpenAPI/);
  }
});

test('indexes endpoints, shared settings, reference-only paths, webhooks, and components', () => {
  const catalog = buildCatalog(fixture);
  assert.deepEqual(catalog.counts, { endpoints: 2, webhooks: 1, components: 4 });
  assert.deepEqual(catalog.byPointer.get('/paths/~1users~1{id}/get').tokens, ['paths', '/users/{id}', 'get']);
  assert.equal(catalog.byPointer.get('/paths/~1users~1{id}').subtitle, 'Shared path settings');
  assert.equal(catalog.byPointer.get('/paths/~1user-alias').value.$ref, '#/paths/~1users~1{id}');
  assert.equal(catalog.byPointer.get('/components/schemas').groupHeading, true);
  assert.equal(catalog.byPointer.get('/info').label, 'Info');
});

test('ranks names above references, searches nested fields, and respects section filters', () => {
  const catalog = buildCatalog(fixture);
  const results = (query, filter) => searchCatalog(catalog, query, filter).map(({ label }) => label);
  assert.equal(results('user', 'components')[0], 'User');
  assert.deepEqual(results('emailAddress string', 'components'), ['User']);
  assert.deepEqual(results('GET findUser', 'endpoints'), ['/users/{id}']);
  assert.deepEqual(results('notify', 'webhooks'), ['User signed up']);
  assert.deepEqual(results('notify', 'endpoints'), []);
  assert.deepEqual(results('User nonexistent'), []);
});

test('follows nested JSON pointers with escaped tokens, array indices, and explicit nulls', () => {
  const tokens = ['components', 'schemas', 'A/B ~ # % café', 'enum', '0'];
  assert.deepEqual(parseFragment(fragment(tokens)), tokens);
  assert.equal(atPointer(fixture, tokens), null);
  assert.deepEqual(resolveRef(fixture, fragment(tokens)), tokens);
  assert.deepEqual(resolveRef(fixture, '#'), []);
  assert.deepEqual(resolveRef(fixture, '#/paths/~1users~1%7Bid%7D'), ['paths', '/users/{id}']);
  assert.deepEqual(parseFragment('#/a/~01//'), ['a', '~1', '', '']);
  assert.equal(atPointer(fixture, [...tokens.slice(0, -1), '00']), undefined);
  for (const ref of ['#/components/missing', '#/components/__proto__', '#/a~2', '#/%ZZ', '#anchor', 'other.json#/User']) {
    assert.equal(resolveRef(fixture, ref), null);
  }
});

test('collects unique references from nested objects and arrays without following them', () => {
  const alias = '#/paths/~1users~1{id}';
  assert.deepEqual(collectRefs([{ $ref: alias }, { schema: { $ref: userRef } }, { $ref: alias }]), [alias, userRef]);
});

test('indexes every incoming ref occurrence at its exact containing object', () => {
  const catalog = buildCatalog(fixture);
  assert.deepEqual(catalog.incoming.get('/components/schemas/User'), [
    ['paths', '/users/{id}', 'get', 'responses', '200', 'schema'],
    ['components', 'schemas', 'Team', 'items'],
  ]);
  assert.deepEqual(catalog.incoming.get('/paths/~1users~1{id}'), [['paths', '/user-alias']]);
  assert.equal(catalog.incoming.has('/components/schemas/Team'), false);
  for (const source of catalog.incoming.get('/components/schemas/User')) {
    assert.equal(atPointer(fixture, source).$ref, userRef);
  }
});

test('unifies equivalent pointer spellings and excludes external, missing, and same-object refs', () => {
  const doc = parseSpec(`{
    "openapi": "3.1.0",
    "components": {"schemas": {
      "A/B": {"$ref":"#/components/schemas/A~1B", "properties":{"parent":{"$ref":"#/components/schemas/A~1B"}}},
      "Other": {"oneOf":[{"$ref":"#/components/schemas/%41~1B"},{"$ref":"#/components/schemas/A~1B"}]},
      "Broken": {"$ref":"#/components/schemas/Missing"},
      "External": {"$ref":"other.json#/components/schemas/A~1B"}
    }}
  }`);
  assert.deepEqual([...buildCatalog(doc).incoming], [
    ['/components/schemas/A~1B', [
      ['components', 'schemas', 'A/B', 'properties', 'parent'],
      ['components', 'schemas', 'Other', 'oneOf', '0'],
      ['components', 'schemas', 'Other', 'oneOf', '1'],
    ]],
  ]);
});

test('makes Swagger definitions and their references navigable', () => {
  const doc = parseSpec('{"swagger":"2.0","definitions":{"Pet":{"$ref":"#/definitions/Animal"},"Animal":{"type":"object"}}}');
  const catalog = buildCatalog(doc);
  assert.equal(catalog.counts.components, 2);
  assert.equal(searchCatalog(catalog, 'Pet', 'components')[0].label, 'Pet');
  assert.deepEqual(resolveRef(doc, doc.definitions.Pet.$ref), ['definitions', 'Animal']);
});

test('switches catalog entries between source order and alphabetical order without mutating them', () => {
  const catalog = buildCatalog(parseSpec(`{
    "openapi": "3.1.0",
    "components": {"schemas": {"Zebra": {}, "Albatross": {}}},
    "paths": {"/zebra": {"post": {}, "get": {}}, "/albatross": {"get": {}}}
  }`));
  const schemas = catalog.byPointer.get('/components/schemas').items;
  assert.deepEqual(catalog.groups.map(({ label }) => label), ['Schemas', 'Endpoints']);
  assert.deepEqual(inOrder(schemas, 'alphabetical', ({ label }) => label).map(({ label }) => label), ['Albatross', 'Zebra']);
  assert.deepEqual(inOrder(schemas, 'source', ({ label }) => label).map(({ label }) => label), ['Zebra', 'Albatross']);
  const endpoints = catalog.byPointer.get('/paths').items;
  assert.deepEqual(endpoints.map(({ method, label }) => `${method} ${label}`), ['POST /zebra', 'GET /zebra', 'GET /albatross']);
});

test('preserves relevance while using the selected order for search ties', () => {
  const catalog = buildCatalog(parseSpec(`{
    "openapi": "3.1.0",
    "components": {"schemas": {
      "MatchZ": {}, "MatchA": {}, "Match": {}, "AA": {"description": "A match"}
    }}
  }`));
  for (const [mode, labels] of [
    ['source', ['Match', 'MatchZ', 'MatchA', 'AA']],
    ['alphabetical', ['Match', 'MatchA', 'MatchZ', 'AA']],
  ]) {
    assert.deepEqual(searchCatalog(catalog, 'match', 'components', mode).map(({ label }) => label), labels);
  }
});

test('restores integer-key positions in nested objects and leaves arrays in source order', () => {
  const doc = parseSpec(String.raw`{"openapi":"3.1.0","example":[
    {"default":"[escaped quote: \"]","4\u0030\u0034":"missing","200":"ok"},
    {"z":0,"2":2,"01":1}
  ]}`);
  assert.deepEqual(entries(doc.example[0]).map(([key]) => key), ['default', '404', '200']);
  assert.deepEqual(entries(doc.example[0], 'alphabetical').map(([key]) => key), ['200', '404', 'default']);
  for (const [mode, tokens] of [
    ['source', ['"default":', '"404":', '"200":', '"z":', '"2":', '"01":']],
    ['alphabetical', ['"200":', '"404":', '"default":', '"01":', '"2":', '"z":']],
  ]) {
    const formatted = formatJson(doc, mode);
    let previous = -1;
    for (const token of tokens) {
      assert.ok(formatted.indexOf(token) > previous, `${token} is not in ${mode} order`);
      previous = formatted.indexOf(token);
    }
    assert.deepEqual(JSON.parse(formatted), doc);
  }
});
