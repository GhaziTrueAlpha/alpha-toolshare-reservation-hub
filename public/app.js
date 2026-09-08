'use strict';

const $ = (id) => document.getElementById(id);
const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[ch]));

let state = { tools: [], summary: {} };
let selected = null;
let photoData = null;

function say(message) {
  $('message').textContent = message;
}

function selectedTool() {
  return state.tools.find((tool) => tool.id === selected) || null;
}

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed (' + res.status + ')');
  return data;
}

async function shrinkPhoto(file) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Could not read photo'));
    reader.readAsDataURL(file);
  });
  const img = await new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Photo is not a readable image'));
    image.src = dataUrl;
  });
  const scale = Math.min(1, 480 / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.65);
}

function clearPhoto() {
  photoData = null;
  $('photo').value = '';
}

function renderBoard() {
  const cards = state.tools.map((tool) => {
    const active = selected === tool.id ? ' selected' : '';
    const holder = tool.status === 'on_loan'
      ? 'On loan to ' + esc(tool.loan.borrower) + ' until ' + esc(tool.loan.dueDate)
      : tool.status === 'reserved' && tool.hold
        ? 'Held for ' + esc(tool.hold.borrower) + ' until ' + esc(new Date(tool.hold.expiresAt).toLocaleString())
        : 'On the shelf';
    const wait = tool.waitlist.map((entry, i) => '<li>' + (i + 1) + '. ' + esc(entry.borrower) + ' - ' + esc(entry.contact) + '</li>').join('');
    const last = tool.history[0]
      ? 'Last return: ' + esc(tool.history[0].returnNote || 'no note') + (tool.history[0].changed ? ' (condition updated)' : '')
      : 'No lending history yet';
    const photo = tool.photo ? '<img src="' + tool.photo + '" alt="Condition reference for ' + esc(tool.name) + '">' : '';
    return '<article class="card' + active + '" data-id="' + esc(tool.id) + '">' +
      '<div class="cardhead"><h3>' + esc(tool.name) + '</h3><span class="badge ' + tool.status + '">' + esc(tool.status.replace('_', ' ')) + '</span></div>' +
      photo +
      '<p class="muted">' + esc(tool.category) + ' - $' + tool.deposit + ' deposit - ' + holder + '</p>' +
      '<p>' + esc(tool.condition) + '</p>' +
      '<p class="muted">' + last + '</p>' +
      (wait ? '<ol class="wait">' + wait + '</ol>' : '') +
      '</article>';
  }).join('');
  $('board').innerHTML = cards || '<p class="muted">No tools on the shelf yet. Add one above.</p>';
}

function render() {
  const summary = state.summary || {};
  $('summary').textContent = (summary.available || 0) + ' available - ' + (summary.onLoan || 0) + ' on loan - ' +
    (summary.reserved || 0) + ' reserved - ' + (summary.waiting || 0) + ' waiting';
  const tool = selectedTool();
  $('selected').textContent = tool
    ? 'Selected: ' + tool.name + ' (' + tool.status.replace('_', ' ') + ')'
    : 'Pick a tool card below to reserve, join its waitlist, or record a return.';
  renderBoard();
}

async function load() {
  state = await api('GET', '/api/state');
  if (selected && !selectedTool()) selected = null;
  if (!$('dueDate').value) $('dueDate').value = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  render();
}

function formBody(extra) {
  return Object.assign({
    borrower: $('borrower').value,
    contact: $('contact').value,
    dueDate: $('dueDate').value,
    note: $('note').value,
  }, extra);
}

$('board').addEventListener('click', (event) => {
  const card = event.target.closest('[data-id]');
  if (!card) return;
  selected = card.dataset.id;
  render();
});

$('photo').addEventListener('change', async (event) => {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  try {
    photoData = await shrinkPhoto(file);
    say('Condition photo ready (' + Math.round(photoData.length / 1024) + ' KB).');
  } catch (err) {
    clearPhoto();
    say(err.message);
  }
});

$('reserveBtn').addEventListener('click', async () => {
  const tool = selectedTool();
  if (!tool) return say('Pick a tool card first.');
  try {
    const result = await api('POST', '/api/tools/' + encodeURIComponent(tool.id) + '/reserve',
      formBody({ photos: photoData ? [photoData] : [] }));
    if (result.kind === 'waitlist') say('Added to waitlist at position ' + result.position + '.');
    else say((result.confirmedHold ? 'Confirmed waitlist hold for ' : 'Checked out to ') + result.loan.borrower + ', due ' + result.loan.dueDate + '.');
    clearPhoto();
    $('note').value = '';
    await load();
  } catch (err) {
    say(err.message);
  }
});

$('returnBtn').addEventListener('click', async () => {
  const tool = selectedTool();
  if (!tool) return say('Pick a tool card first.');
  if (!photoData) return say('Add a return condition photo first.');
  try {
    const result = await api('POST', '/api/tools/' + encodeURIComponent(tool.id) + '/return', {
      photos: [photoData],
      note: $('note').value,
      condition: $('condition').value || undefined,
    });
    say('Return recorded.' + (result.promoted ? ' Reserved for waitlist borrower ' + result.promoted.hold.borrower + '.' : ' Back on the shelf.'));
    clearPhoto();
    $('note').value = '';
    await load();
  } catch (err) {
    say(err.message);
  }
});

$('toolForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const result = await api('POST', '/api/tools', {
      name: $('toolName').value,
      category: $('toolCategory').value,
      deposit: Number($('toolDeposit').value),
      condition: $('toolCondition').value,
    });
    selected = result.tool.id;
    event.target.reset();
    $('toolDeposit').value = '20';
    say('Added ' + result.tool.name + ' to the shelf.');
    await load();
  } catch (err) {
    say(err.message);
  }
});

load().catch((err) => say(err.message));
