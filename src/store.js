'use strict';
const fs = require('node:fs');
const path = require('node:path');

class ValidationError extends Error {}
class ConflictError extends Error {}
class NotFoundError extends Error {}

const HOLD_MS = 24 * 60 * 60 * 1000;
const MAX_WAITLIST = 50;
const nowIso = (now) => new Date(now || Date.now()).toISOString();

function text(value, field, max = 120) {
  if (typeof value !== 'string') throw new ValidationError(field + ' must be text');
  const out = value.trim();
  if (!out) throw new ValidationError(field + ' is required');
  if (out.length > max) throw new ValidationError(field + ' exceeds ' + max + ' characters');
  return out;
}

function photoList(value, field = 'photos', required = false) {
  if (value === undefined || value === null) value = [];
  if (!Array.isArray(value)) throw new ValidationError(field + ' must be an array');
  if (required && value.length === 0) throw new ValidationError(field + ' needs at least one condition photo');
  if (value.length > 3) throw new ValidationError(field + ' allows at most 3 photos');
  return value.map((item, i) => {
    const photo = text(item, field + '[' + i + ']', 180000);
    if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(photo)) {
      throw new ValidationError(field + '[' + i + '] must be a PNG, JPEG or WebP data URL');
    }
    return photo;
  });
}

const clone = (value) => JSON.parse(JSON.stringify(value));

class ToolStore {
  constructor({ file = null, seed = null } = {}) {
    this.file = file;
    this.state = { tools: [], counter: 0 };
    if (file && fs.existsSync(file)) this.state = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!this.state.tools.length && seed) {
      this.state = { counter: seed.counter || 0, tools: clone(seed.tools) };
      this.persist();
    }
    for (const tool of this.state.tools) {
      tool.status = tool.status || 'available';
      tool.loan = tool.loan || null;
      tool.hold = tool.hold || null;
      tool.waitlist = tool.waitlist || [];
      tool.history = tool.history || [];
    }
  }

  persist() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2));
    fs.renameSync(tmp, this.file);
  }

  snapshot() {
    return clone(this.state);
  }

  find(id) {
    const tool = this.state.tools.find((item) => item.id === id);
    if (!tool) throw new NotFoundError('tool not found: ' + id);
    return tool;
  }

  listTools() {
    return clone(this.state.tools);
  }

  addTool(input = {}) {
    const deposit = Number(input.deposit);
    if (!Number.isFinite(deposit) || deposit < 0) throw new ValidationError('deposit must be a non-negative number');
    const tool = {
      id: 'tool-' + (++this.state.counter),
      name: text(input.name, 'name', 80),
      category: text(input.category || 'General', 'category', 40),
      deposit: Math.round(deposit * 100) / 100,
      condition: text(input.condition || 'good', 'condition', 240),
      photo: input.photo ? photoList([input.photo], 'photo')[0] : null,
      status: 'available',
      loan: null,
      hold: null,
      waitlist: [],
      history: [],
    };
    this.state.tools.push(tool);
    this.persist();
    return clone(tool);
  }

  _promote(tool, now) {
    const next = tool.waitlist.shift();
    if (!next) {
      tool.status = 'available';
      tool.hold = null;
      return null;
    }
    tool.status = 'reserved';
    tool.hold = {
      id: 'hold-' + (++this.state.counter),
      borrower: next.borrower,
      contact: next.contact,
      promotedAt: nowIso(now),
      expiresAt: new Date(now + HOLD_MS).toISOString(),
    };
    return { hold: clone(tool.hold), entry: clone(next) };
  }

  reserveTool(id, input = {}, { now = Date.now() } = {}) {
    const tool = this.find(id);
    const stamp = nowIso(now);
    if (tool.status === 'reserved' && tool.hold && Date.parse(tool.hold.expiresAt) <= now) {
      tool.hold = null;
      tool.status = 'available';
      this._promote(tool, now);
      this.persist();
    }
    const borrower = text(input.borrower, 'borrower', 80);
    const contact = text(input.contact, 'contact', 120).toLowerCase();
    const confirming = tool.status === 'reserved' && tool.hold && tool.hold.contact === contact;
    if (tool.status === 'available' || confirming) {
      const dueDate = text(input.dueDate, 'dueDate', 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || Number.isNaN(Date.parse(dueDate + 'T00:00:00Z'))) {
        throw new ValidationError('dueDate must be YYYY-MM-DD');
      }
      if (dueDate < stamp.slice(0, 10)) throw new ValidationError('dueDate cannot be in the past');
      const loan = {
        id: 'loan-' + (++this.state.counter),
        borrower,
        contact,
        dueDate,
        checkoutPhotos: photoList(input.photos, 'photos', true),
        checkoutNote: input.note ? text(input.note, 'note', 240) : '',
        startedAt: stamp,
      };
      const confirmedHold = confirming ? tool.hold.id : null;
      tool.hold = null;
      tool.loan = loan;
      tool.status = 'on_loan';
      this.persist();
      return clone({ kind: 'loan', loan, confirmedHold, tool });
    }
    if (tool.loan && tool.loan.contact === contact) throw new ConflictError('this borrower already has the tool');
    if (tool.waitlist.some((entry) => entry.contact.toLowerCase() === contact)) {
      throw new ConflictError('contact is already on the waitlist');
    }
    if (tool.waitlist.length >= MAX_WAITLIST) throw new ConflictError('waitlist is full');
    const entry = {
      id: 'wait-' + (++this.state.counter),
      borrower,
      contact,
      note: input.note ? text(input.note, 'note', 240) : '',
      requestedAt: stamp,
    };
    tool.waitlist.push(entry);
    this.persist();
    return clone({ kind: 'waitlist', entry, position: tool.waitlist.length, tool });
  }

  returnTool(id, input = {}, { now = Date.now() } = {}) {
    const tool = this.find(id);
    if (tool.status !== 'on_loan' || !tool.loan) throw new ConflictError('tool is not currently on loan');
    const photos = photoList(input.photos, 'photos', true);
    const note = input.note ? text(input.note, 'note', 300) : '';
    const condition = input.condition ? text(input.condition, 'condition', 240) : tool.condition;
    const stamp = nowIso(now);
    const entry = {
      loanId: tool.loan.id,
      borrower: tool.loan.borrower,
      dueDate: tool.loan.dueDate,
      startedAt: tool.loan.startedAt,
      returnedAt: stamp,
      overdueDays: Math.max(0, Math.round((Date.parse(stamp.slice(0, 10)) - Date.parse(tool.loan.dueDate)) / 86400000)),
      returnNote: note,
      returnPhotos: photos,
      conditionBefore: tool.condition,
      conditionAfter: condition,
      changed: condition !== tool.condition,
    };
    tool.history.unshift(entry);
    tool.condition = condition;
    const returnedLoan = tool.loan;
    tool.loan = null;
    const promoted = this._promote(tool, now);
    this.persist();
    return clone({ tool, returnedLoan, historyEntry: entry, promoted });
  }
}

module.exports = { ToolStore, ValidationError, ConflictError, NotFoundError, text, photoList, nowIso, HOLD_MS, MAX_WAITLIST };
