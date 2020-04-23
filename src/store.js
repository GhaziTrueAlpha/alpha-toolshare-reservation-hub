'use strict';
const fs = require('node:fs');
const path = require('node:path');

class ValidationError extends Error {}
class ConflictError extends Error {}
class NotFoundError extends Error {}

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
    if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(photo)) {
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

  reserveTool(id, input = {}, { now = Date.now() } = {}) {
    const tool = this.find(id);
    if (tool.status !== 'available') throw new ConflictError('tool is not available');
    const borrower = text(input.borrower, 'borrower', 80);
    const contact = text(input.contact, 'contact', 120).toLowerCase();
    const dueDate = text(input.dueDate, 'dueDate', 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || Number.isNaN(Date.parse(dueDate + 'T00:00:00Z'))) {
      throw new ValidationError('dueDate must be YYYY-MM-DD');
    }
    if (dueDate < nowIso(now).slice(0, 10)) throw new ValidationError('dueDate cannot be in the past');
    const loan = {
      id: 'loan-' + (++this.state.counter),
      borrower,
      contact,
      dueDate,
      checkoutPhotos: photoList(input.photos, 'photos', true),
      checkoutNote: input.note ? text(input.note, 'note', 240) : '',
      startedAt: nowIso(now),
    };
    tool.loan = loan;
    tool.status = 'on_loan';
    this.persist();
    return clone({ kind: 'loan', loan, tool });
  }
}

module.exports = { ToolStore, ValidationError, ConflictError, NotFoundError, text, photoList, nowIso };
