'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ToolStore, ValidationError, ConflictError, NotFoundError, MAX_WAITLIST } = require('../src/store');

const PHOTO = 'data:image/jpeg;base64,AA==';
const NOW = Date.UTC(2026, 0, 10, 12, 0, 0);
const DAY = 86400000;

function shelf() {
  const store = new ToolStore();
  const drill = store.addTool({ name: 'Drill', category: 'Power', deposit: 25, condition: 'good' });
  return { store, drill };
}

function checkout(store, toolId, contact, now, dueDate) {
  return store.reserveTool(toolId, { borrower: contact.split('@')[0], contact, dueDate, photos: [PHOTO] }, { now });
}

test('adds tools and rejects invalid deposits or photos', () => {
  const { store, drill } = shelf();
  assert.equal(drill.id, 'tool-1');
  assert.equal(drill.status, 'available');
  assert.equal(drill.loan, null);
  assert.throws(() => store.addTool({ name: 'Bad', deposit: -1 }), ValidationError);
  assert.throws(() => store.addTool({ name: 'Bad', deposit: 5, photo: 'javascript:alert(1)' }), ValidationError);
  assert.throws(() => store.addTool({ name: '' }), ValidationError);
});

test('checks out an available tool and rejects a past due date', () => {
  const { store, drill } = shelf();
  assert.throws(() => store.reserveTool(drill.id, { borrower: 'NoPhoto', contact: 'n@x.org', dueDate: '2026-01-12' }, { now: NOW }), ValidationError);
  assert.throws(() => checkout(store, drill.id, 'a@x.org', NOW, '2026-01-09'), ValidationError);
  const result = checkout(store, drill.id, 'A@X.org', NOW, '2026-01-12');
  assert.equal(result.kind, 'loan');
  assert.equal(result.loan.contact, 'a@x.org');
  assert.equal(result.loan.checkoutPhotos.length, 1);
  assert.equal(result.tool.status, 'on_loan');
});

test('waitlists duplicates and promotes in FIFO order on return', () => {
  const { store, drill } = shelf();
  const first = checkout(store, drill.id, 'a@x.org', NOW, '2026-01-12');
  const b = store.reserveTool(drill.id, { borrower: 'Bea', contact: 'b@x.org' }, { now: NOW });
  const c = store.reserveTool(drill.id, { borrower: 'Cy', contact: 'c@x.org' }, { now: NOW });
  assert.equal(b.kind, 'waitlist');
  assert.equal(b.position, 1);
  assert.equal(c.position, 2);
  assert.throws(() => store.reserveTool(drill.id, { borrower: 'Bea', contact: 'B@X.org' }, { now: NOW }), ConflictError);

  const returned = store.returnTool(drill.id, { photos: [PHOTO], note: 'clean', condition: 'worn' }, { now: NOW + 2 * DAY });
  assert.equal(returned.tool.status, 'reserved');
  assert.equal(returned.promoted.entry.contact, 'b@x.org');
  assert.equal(returned.promoted.hold.expiresAt, new Date(NOW + 3 * DAY).toISOString());
  assert.equal(returned.historyEntry.loanId, first.loan.id);
  assert.equal(returned.historyEntry.changed, true);
  assert.equal(returned.tool.waitlist.length, 1);

  const d = store.reserveTool(drill.id, { borrower: 'Dee', contact: 'd@x.org' }, { now: NOW + 2 * DAY });
  assert.equal(d.position, 2);
  const confirmed = checkout(store, drill.id, 'b@x.org', NOW + 2 * DAY, '2026-01-14');
  assert.equal(confirmed.confirmedHold, returned.promoted.hold.id);
  assert.equal(confirmed.tool.hold, null);
  assert.equal(confirmed.tool.waitlist.length, 2);
});

test('releases an expired hold at the boundary for the next waiter', () => {
  const { store, drill } = shelf();
  checkout(store, drill.id, 'a@x.org', NOW, '2026-01-12');
  store.reserveTool(drill.id, { borrower: 'Bea', contact: 'b@x.org' }, { now: NOW });
  store.reserveTool(drill.id, { borrower: 'Cy', contact: 'c@x.org' }, { now: NOW });
  const returned = store.returnTool(drill.id, { photos: [PHOTO], note: 'ok' }, { now: NOW + DAY });
  assert.equal(returned.promoted.hold.expiresAt, new Date(NOW + 2 * DAY).toISOString());
  const taken = checkout(store, drill.id, 'c@x.org', NOW + 2 * DAY, '2026-01-14');
  assert.equal(taken.loan.contact, 'c@x.org');
  assert.ok(taken.confirmedHold);
  assert.equal(taken.tool.waitlist.length, 0);
});

test('requires photos on return and computes overdue history', () => {
  const { store, drill } = shelf();
  checkout(store, drill.id, 'a@x.org', NOW, '2026-01-11');
  assert.throws(() => store.returnTool(drill.id, { note: 'missing photo' }, { now: NOW + 3 * DAY }), ValidationError);
  const result = store.returnTool(drill.id, { photos: [PHOTO], note: 'chuck worn', condition: 'worn' }, { now: NOW + 3 * DAY });
  assert.equal(result.historyEntry.overdueDays, 2);
  assert.equal(result.tool.status, 'available');
  assert.equal(result.tool.condition, 'worn');
  assert.equal(result.promoted, null);
  assert.throws(() => store.returnTool(drill.id, { photos: [PHOTO] }, { now: NOW + 4 * DAY }), ConflictError);
  assert.throws(() => store.find('tool-999'), NotFoundError);
});

test('caps the waitlist and rejects malformed photo batches', () => {
  const { store, drill } = shelf();
  checkout(store, drill.id, 'owner@x.org', NOW, '2026-01-12');
  for (let i = 0; i < MAX_WAITLIST; i += 1) {
    const queued = store.reserveTool(drill.id, { borrower: 'W' + i, contact: 'w' + i + '@x.org' }, { now: NOW });
    assert.equal(queued.position, i + 1);
  }
  assert.throws(() => store.reserveTool(drill.id, { borrower: 'Overflow', contact: 'over@x.org' }, { now: NOW }), ConflictError);
  const saw = store.addTool({ name: 'Saw', deposit: 10 });
  const base = { borrower: 'A', contact: 'a@x.org', dueDate: '2026-01-12' };
  const tooMany = [PHOTO, PHOTO, PHOTO, PHOTO];
  assert.throws(() => store.reserveTool(saw.id, Object.assign({}, base, { photos: tooMany }), { now: NOW }), ValidationError);
  assert.throws(() => store.reserveTool(saw.id, Object.assign({}, base, { photos: ['data:image/svg+xml;base64,PHN2Zz4='] }), { now: NOW }), ValidationError);
  assert.throws(() => store.reserveTool(saw.id, Object.assign({}, base, { photos: ['data:image/jpeg;base64,'] }), { now: NOW }), ValidationError);
  const out = store.snapshot();
  out.tools[0].name = 'Mutated';
  assert.equal(store.listTools()[0].name, 'Drill');
});
