'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { ToolStore, ValidationError, ConflictError, NotFoundError } = require('./store');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const FILES = { '/': 'index.html', '/index.html': 'index.html', '/app.js': 'app.js' };
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store'
  });
  res.end(body);
}

function serveStatic(res, pathname, dir) {
  const name = FILES[pathname];
  if (!name) return false;
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) return false;
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  res.end(fs.readFileSync(file));
  return true;
}

async function readJson(req, limit = 1500000) {
  const chunks = [];
  let size = 0;
  let tooLarge = false;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) tooLarge = true;
    else chunks.push(chunk);
  }
  if (tooLarge) {
    const err = new Error('payload too large');
    err.status = 413;
    throw err;
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('invalid JSON body');
    err.status = 400;
    throw err;
  }
}

function summarize(tools) {
  return {
    tools: tools.length,
    available: tools.filter((tool) => tool.status === 'available').length,
    onLoan: tools.filter((tool) => tool.status === 'on_loan').length,
    reserved: tools.filter((tool) => tool.status === 'reserved').length,
    waiting: tools.reduce((total, tool) => total + tool.waitlist.length, 0)
  };
}

function createApp(store, { publicDir = PUBLIC_DIR } = {}) {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && !url.pathname.startsWith('/api/')) {
        if (serveStatic(res, url.pathname, publicDir)) return;
      }
      if (req.method === 'GET' && url.pathname === '/api/state') {
        const tools = store.listTools();
        return sendJson(res, 200, { tools, summary: summarize(tools) });
      }
      if (req.method === 'GET' && url.pathname === '/api/tools') {
        return sendJson(res, 200, { tools: store.listTools() });
      }
      if (req.method === 'POST' && url.pathname === '/api/tools') {
        const tool = store.addTool(await readJson(req));
        return sendJson(res, 201, { tool });
      }
      const reserveMatch = url.pathname.match(/^\/api\/tools\/([^/]+)\/reserve$/);
      if (req.method === 'POST' && reserveMatch) {
        const result = store.reserveTool(decodeURIComponent(reserveMatch[1]), await readJson(req));
        return sendJson(res, result.kind === 'waitlist' ? 202 : 201, result);
      }
      const returnMatch = url.pathname.match(/^\/api\/tools\/([^/]+)\/return$/);
      if (req.method === 'POST' && returnMatch) {
        const result = store.returnTool(decodeURIComponent(returnMatch[1]), await readJson(req));
        return sendJson(res, 200, result);
      }
      return sendJson(res, 404, { error: 'not found' });
    } catch (err) {
      if (err.status) return sendJson(res, err.status, { error: err.message });
      if (err instanceof ValidationError) return sendJson(res, 400, { error: err.message });
      if (err instanceof ConflictError) return sendJson(res, 409, { error: err.message });
      if (err instanceof NotFoundError) return sendJson(res, 404, { error: err.message });
      console.error(err);
      return sendJson(res, 500, { error: 'internal server error' });
    }
  });
}

function start() {
  const dataFile = process.env.DATA_FILE || path.join(__dirname, '..', 'data', 'state.json');
  const seed = require('../data/seed.json');
  const store = new ToolStore({ file: dataFile, seed });
  const port = Number(process.env.PORT) || 4173;
  const server = createApp(store);
  server.listen(port, () => console.log('ToolShelf lending desk: http://localhost:' + port));
  return server;
}

if (require.main === module) start();

module.exports = { createApp, readJson, summarize, start };
