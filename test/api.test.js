'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ToolStore } = require('../src/store');
const { createApp } = require('../src/server');

const PHOTO = 'data:image/jpeg;base64,AA==';

async function boot() {
  const store = new ToolStore();
  const server = createApp(store);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  return { store, server, base };
}

async function call(base, method, route, body, raw) {
  const res = await fetch(base + route, {
    method,
    headers: body || raw ? { 'content-type': 'application/json' } : {},
    body: raw !== undefined ? raw : body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, headers: res.headers };
}

test('runs the full lending lifecycle over HTTP', async (t) => {
  const { server, base } = await boot();
  t.after(() => server.close());
  const due = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);

  const created = await call(base, 'POST', '/api/tools', { name: 'Tile Saw', category: 'Power', deposit: 35 });
  assert.equal(created.status, 201);
  const id = created.data.tool.id;

  const loan = await call(base, 'POST', '/api/tools/' + id + '/reserve', { borrower: 'Ana', contact: 'ana@x.org', dueDate: due, photos: [PHOTO] });
  assert.equal(loan.status, 201);
  assert.equal(loan.data.kind, 'loan');

  const wait = await call(base, 'POST', '/api/tools/' + id + '/reserve', { borrower: 'Ben', contact: 'ben@x.org' });
  assert.equal(wait.status, 202);
  assert.equal(wait.data.position, 1);

  const state = await call(base, 'GET', '/api/state');
  assert.equal(state.status, 200);
  assert.equal(state.data.summary.onLoan, 1);
  assert.equal(state.data.summary.waiting, 1);

  const returned = await call(base, 'POST', '/api/tools/' + id + '/return', { photos: [PHOTO], note: 'fine', condition: 'good' });
  assert.equal(returned.status, 200);
  assert.equal(returned.data.promoted.hold.contact, 'ben@x.org');
  assert.equal(returned.data.tool.status, 'reserved');

  const denied = await call(base, 'POST', '/api/tools/missing/reserve', { borrower: 'X', contact: 'x@x.org' });
  assert.equal(denied.status, 404);
  const bad = await call(base, 'POST', '/api/tools', { name: 'Bad', deposit: -5 });
  assert.equal(bad.status, 400);
});

test('rejects malformed bodies, oversized payloads and unknown files safely', async (t) => {
  const { server, base } = await boot();
  t.after(() => server.close());

  const malformed = await call(base, 'POST', '/api/tools', null, '{"name":');
  assert.equal(malformed.status, 400);
  const arrayBody = await call(base, 'POST', '/api/tools', null, '[]');
  assert.equal(arrayBody.status, 400);
  const huge = await call(base, 'POST', '/api/tools', { name: 'x', padding: 'a'.repeat(1600000) });
  assert.equal(huge.status, 413);
  const missing = await call(base, 'GET', '/api/nope');
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('x-content-type-options'), 'nosniff');
  const html = await fetch(base + '/');
  assert.equal(html.status, 200);
  assert.equal(html.headers.get('x-frame-options'), 'DENY');
  assert.match(await html.text(), /ToolShelf/);
  const leak = await fetch(base + '/package.json');
  assert.equal(leak.status, 404);
});
