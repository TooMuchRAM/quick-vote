import { tally } from './irv.js';

// The voting-centre address comes from config.js. On the Docker server config.js is
// served with the site's own address, so the app always talks to its own server.
const CONFIG_API = String(window.QUICK_VOTE_API || '').replace(/\/$/, '');
let apiBase = CONFIG_API || location.origin;
const app = document.getElementById('app');
let cleanup = null;

// ---------- helpers ----------

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeImg = (s) => (typeof s === 'string' && s.startsWith('data:image/') ? s : '');
// crypto.randomUUID needs HTTPS. A phone on a plain HTTP test link does not have it.
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''));
const fmt = (n) => (Math.abs(n - Math.round(n)) < 1e-9 ? String(Math.round(n)) : n.toFixed(1));
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const MAX_CHOICES = 100;
const appUrl = (hash) => `${location.origin}${location.pathname}#${hash}`;

function store(key, value) {
  try {
    if (value === undefined) return JSON.parse(localStorage.getItem(key) || 'null');
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Storage can be blocked. The app still works for the open page. */
  }
  return null;
}

async function api(path, { method = 'GET', body, headers = {} } = {}) {
  let res;
  try {
    res = await fetch(apiBase + path, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    const err = new Error(`Cannot reach the server at ${apiBase}. Check that it runs, and that config.js points at it if the site is served as static files.`);
    err.offline = true;
    throw err;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    let message = data.error || `Error ${res.status}`;
    // A static file server (python3 -m http.server, GitHub Pages) answers POST with 501 or HTML.
    if (!data.error) {
      message = `The server at ${apiBase} did not answer the API call (HTTP ${res.status}). `
        + 'If you serve the site as static files, set window.QUICK_VOTE_API in config.js to your API address. '
        + 'Or run one server for both: CREATE_CODE=... npm start (see DOCKER.md / DEVELOPING.md).';
    }
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return data;
}

function show(html) {
  app.innerHTML = html;
}

function copyButtons(root) {
  root.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const input = root.querySelector(btn.dataset.copy);
      try {
        await navigator.clipboard.writeText(input.value);
      } catch {
        input.select();
        document.execCommand('copy');
      }
      btn.textContent = 'Copied';
      setTimeout(() => { btn.textContent = 'Copy'; }, 1500);
    });
  });
}

const linkBox = (id, value) =>
  `<div class="linkbox"><input type="text" id="${id}" readonly value="${esc(value)}"><button class="button secondary" type="button" data-copy="#${id}">Copy</button></div>`;

// Shrink a picture in the browser so that it is small to store.
function shrinkImage(file, maxSide = 480) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file is not a picture.')); };
    img.src = url;
  });
}

// ---------- router ----------

function showFailure(err) {
  console.error(err);
  show(`<section class="card narrow"><h1>Something went wrong</h1>
    <p class="error">${esc(err && err.message ? err.message : err)}</p>
    <p class="muted">Press F12 and read the Console tab for more detail. Check that the server runs and that this site is opened from the server's own address.</p>
    <div class="row"><a class="button" href="#/">Go to the start</a></div></section>`);
}

function route() {
  if (cleanup) cleanup();
  cleanup = null;
  document.body.classList.remove('booth-mode');
  window.scrollTo(0, 0);
  const pathPart = location.hash.replace(/^#\/?/, '').split('?')[0];
  const [view, id, key] = pathPart.split('/').filter(Boolean);
  // The about text on the page shows on the home view only.
  document.body.dataset.view = view || 'home';
  apiBase = CONFIG_API || location.origin;
  try {
    let page;
    if (view === 'p' && id) page = vote(id);
    else if (view === 'admin' && id) page = admin(id, key);
    else if (view === 'results' && id) page = publicResults(id);
    else page = home();
    Promise.resolve(page).catch(showFailure);
  } catch (err) {
    showFailure(err);
  }
}

// ---------- home: admin password, make a poll, list of polls ----------

const adminCode = () => store('qv:admin') || '';
const adminHeaders = () => ({ authorization: `Bearer ${adminCode()}` });
const STATUS_LABEL = { open: 'voting open', closed: 'voting closed', final: 'final' };

function home() {
  show(`
    <section class="card narrow">
      <h1>Ranked-choice votes, made simple.</h1>
      <p>Enter the <b>admin password</b> to make a poll and to see your polls. The admin password is set on the server (the <code>CREATE_CODE</code> in the Docker <code>.env</code> file).</p>
      <form id="admin-form">
        <label for="admin-pass">Admin password</label>
        <input type="password" id="admin-pass" autocomplete="off" required value="${esc(adminCode())}">
        <div id="admin-error"></div>
        <div class="row">
          <button class="button big" type="submit" id="unlock">Unlock</button>
          ${adminCode() ? '<button class="button secondary" type="button" id="lock">Lock</button>' : ''}
        </div>
      </form>
    </section>
    <section class="card narrow" id="admin-area" hidden></section>
    <section class="card narrow">
      <h2>Open a poll</h2>
      <p class="muted">Paste the poll link (P-link) or the poll code that the organiser shared with you.</p>
      <form id="open-form">
        <input type="text" id="poll-ref" aria-label="Poll link or code" autocomplete="off" required>
        <div class="row"><button class="button" type="submit">Open</button></div>
      </form>
    </section>`);

  document.getElementById('admin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = document.getElementById('admin-pass').value;
    const errBox = document.getElementById('admin-error');
    errBox.innerHTML = '';
    try {
      await api('/api/check-code', { method: 'POST', body: { createCode: code } });
      store('qv:admin', code);
      await adminArea();
    } catch (err) {
      errBox.innerHTML = `<p class="error">${esc(err.message)}</p>`;
    }
  });
  const lock = document.getElementById('lock');
  if (lock) lock.addEventListener('click', () => { store('qv:admin', null); home(); });
  document.getElementById('open-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const ref = document.getElementById('poll-ref').value.trim();
    if (ref.includes('#/')) {
      location.hash = ref.slice(ref.indexOf('#'));
      return;
    }
    const m = ref.match(/^([a-z0-9]+)$/);
    if (m) location.hash = `#/p/${m[1]}`;
  });

  // A saved password is tried at once. A wrong saved password just shows the form again.
  if (adminCode()) {
    api('/api/check-code', { method: 'POST', body: { createCode: adminCode() } })
      .then(() => adminArea())
      .catch(() => { store('qv:admin', null); });
  }
}

// The create-poll form and the list of all polls on this server.
async function adminArea() {
  const area = document.getElementById('admin-area');
  if (!area) return;
  let polls = [];
  try {
    ({ polls } = await api('/api/admin/polls', { headers: adminHeaders() }));
  } catch (err) {
    if (err.status === 403) {
      store('qv:admin', null);
      home();
      return;
    }
    polls = [];
  }
  const mine = store('qv:mypolls') || [];
  area.hidden = false;
  area.innerHTML = `
    <h2>Make a poll</h2>
    <form id="poll-form">
      <label for="title">Question</label>
      <input type="text" id="title" maxlength="120" required placeholder="Which game should we play?">
      <label for="description">Notes for voters (optional)</label>
      <textarea id="description" maxlength="500"></textarea>
      <label for="max-ranks">How many choices can each voter rank?</label>
      <input type="number" id="max-ranks" min="1" max="${MAX_CHOICES}" value="3" required>
      <h2>Choices</h2>
      <p class="muted">Add 2 to ${MAX_CHOICES} choices. A picture is optional. There is no limit on the length of a choice name.</p>
      <div id="choices"></div>
      <div class="row"><button class="button secondary" type="button" id="add-choice">Add a choice</button></div>
      <div id="form-error"></div>
      <div class="row"><button class="button big" type="submit" id="create-btn">Create poll</button></div>
    </form>
    <h2>Your polls on this server</h2>
    ${polls.length ? `<ul class="mypolls">
      ${polls.map((p) => {
        const m = mine.find((x) => x.id === p.id);
        const adminHref = m ? `#/admin/${esc(p.id)}/${esc(m.adminKey)}` : `#/admin/${esc(p.id)}`;
        return `<li>
          <a href="${adminHref}"><b>${esc(p.title)}</b></a>
          <span class="muted">· ${esc(STATUS_LABEL[p.status] || p.status)} · ${p.ballots} ${p.ballots === 1 ? 'vote' : 'votes'}</span>
          <span class="row-actions">
            <button class="button secondary small" type="button" data-copy-plink="${esc(p.id)}">Copy P-link</button>
            ${m ? '' : '<span class="muted">admin link saved on the device that made it</span>'}
          </span>
        </li>`;
      }).join('')}
    </ul>` : '<p class="muted">No polls yet. Make one above.</p>'}
    <p class="muted">Anyone with the P-link can vote. The admin page shows the results and every response.</p>`;

  const list = area.querySelector('#choices');
  const addRow = () => {
    if (list.children.length >= MAX_CHOICES) return;
    const row = document.createElement('div');
    row.className = 'choice-row';
    row.innerHTML = `
      <label class="thumb" title="Add a picture">📷<input type="file" accept="image/*"></label>
      <input type="text" placeholder="Choice name" aria-label="Choice name" required>
      <button class="button secondary remove" type="button" aria-label="Remove this choice">Remove</button>`;
    const thumb = row.querySelector('.thumb');
    row.querySelector('input[type=file]').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        row.dataset.image = await shrinkImage(file);
        thumb.style.backgroundImage = `url(${row.dataset.image})`;
        thumb.firstChild.textContent = '';
      } catch (err) {
        area.querySelector('#form-error').innerHTML = `<p class="error">${esc(err.message)}</p>`;
      }
    });
    row.querySelector('.remove').addEventListener('click', () => {
      if (list.children.length > 2) row.remove();
    });
    list.appendChild(row);
  };
  addRow(); addRow(); addRow();
  area.querySelector('#add-choice').addEventListener('click', addRow);

  area.querySelector('#poll-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = area.querySelector('#create-btn');
    const errBox = area.querySelector('#form-error');
    errBox.innerHTML = '';
    btn.disabled = true;
    try {
      const choices = [...list.children].map((row) => ({
        label: row.querySelector('input[type=text]').value,
        image: row.dataset.image || null,
      }));
      const created = await api('/api/polls', {
        method: 'POST',
        body: {
          createCode: adminCode(),
          title: area.querySelector('#title').value,
          description: area.querySelector('#description').value,
          maxRanks: area.querySelector('#max-ranks').value,
          choices,
        },
      });
      created.title = area.querySelector('#title').value;
      // Keep the admin link in this browser. The server stores only a scrambled form of the key.
      store('qv:mypolls', [{ id: created.id, title: created.title, adminKey: created.adminKey, createdAt: Date.now() }, ...(store('qv:mypolls') || [])].slice(0, 50));
      showCreated(created);
    } catch (err) {
      errBox.innerHTML = `<p class="error">${esc(err.message)}</p>`;
      btn.disabled = false;
    }
  });

  area.querySelectorAll('[data-copy-plink]').forEach((btn) => btn.addEventListener('click', async () => {
    const link = appUrl(`/p/${btn.dataset.copyPlink}`);
    try {
      await navigator.clipboard.writeText(link);
      btn.textContent = 'Copied';
    } catch {
      window.prompt('Copy the P-link:', link);
    }
    setTimeout(() => { btn.textContent = 'Copy P-link'; }, 1500);
  }));
}

function showCreated({ id, adminKey, title }) {
  show(`
    <section class="card narrow">
      <h1>Your poll is ready</h1>
      <p><b>${esc(title)}</b></p>
      <h2>P-link</h2>
      <p>Share this link with everyone who should vote. Each voter enters their name and then ranks the choices.</p>
      ${linkBox('plink', appUrl(`/p/${id}`))}
      <h2>Your admin link</h2>
      <p>This browser has saved the admin link, and the home page lists this poll. The server stores only a scrambled form of the key, so it cannot show the link again. Copy the link as a backup, to open the admin page on another device.</p>
      ${linkBox('admin-link', appUrl(`/admin/${id}/${adminKey}`))}
      <div class="row">
        <a class="button" href="#/admin/${esc(id)}/${esc(adminKey)}">Go to the admin page</a>
        <a class="button secondary" href="#/">Back to the start</a>
      </div>
    </section>`);
  copyButtons(app);
}

// ---------- vote: the P-link ----------

const choiceCardHtml = (c) => `
  <button class="choice-card" type="button" data-id="${c.id}">
    ${safeImg(c.image) ? `<img src="${safeImg(c.image)}" alt="">` : ''}
    <span class="label">${esc(c.label)}</span>
    <span class="rank-badge" hidden></span>
  </button>`;

const queueKey = (id) => `qv:${id}:queue`;
const statsKey = (id) => `qv:${id}:stats`;

async function vote(id) {
  let poll;
  try {
    poll = await api(`/api/polls/${id}`);
  } catch (err) {
    if (err.status === 404) return show('<section class="card narrow"><h1>Poll not found</h1><p>Check the link.</p></section>');
    throw err;
  }
  const choices = poll.choices || [];
  if (poll.status !== 'open') {
    show(`
      <section class="card narrow">
        <h1>${esc(poll.title)}</h1>
        ${poll.description ? `<p class="muted">${esc(poll.description)}</p>` : ''}
        ${choices.length ? `<h2>Choices</h2>
        <ul class="poll-choices">${choices.map((c) => `<li>${safeImg(c.image) ? `<img src="${safeImg(c.image)}" alt="">` : ''}<span>${esc(c.label)}</span></li>`).join('')}</ul>` : ''}
        ${poll.status === 'closed' ? '<p class="notice">Voting has closed. The organiser is collecting the last votes.</p>' : '<p class="notice">Voting has closed and the result is final.</p>'}
      </section>
      <section class="card narrow" id="poll-result" hidden></section>`);
    if (poll.status === 'final') {
      const box = document.getElementById('poll-result');
      try {
        const overall = await api(`/api/polls/${id}/results`);
        box.innerHTML = `<h2>Result</h2>${renderResults(overall, overall.ballots)}`;
      } catch (err) {
        box.innerHTML = err.status === 403
          ? '<h2>Result</h2><p class="muted">The organiser has not shared the result yet. Open this page again later.</p>'
          : `<h2>Result</h2><p class="muted">The result could not load. ${err.offline ? 'This device may be offline.' : esc(err.message)}</p>`;
      }
      box.hidden = false;
    }
    return;
  }
  runVoting(id, poll);
}

function runVoting(id, poll) {
  document.body.classList.add('booth-mode');
  let picks = [];
  let syncing = false;
  let online = navigator.onLine !== false;
  let lastError = '';
  let status = poll.status;
  let offset = 0;
  let timer = null;

  const queue = () => store(queueKey(id)) || [];
  const stats = () => store(statsKey(id)) || { cast: 0, sent: 0, discarded: 0 };
  const saveStats = (patch) => store(statsKey(id), { ...stats(), ...patch });
  const waitingVotes = () => queue().length;

  async function sync() {
    if (syncing) return;
    syncing = true;
    updateStatus();
    try {
      let more = true;
      while (more) {
        const batch = queue().slice(0, 50);
        const res = await api(`/api/polls/${id}/ballots`, { method: 'POST', body: { ballots: batch } });
        online = true;
        lastError = '';
        offset = res.now - Date.now();
        const gone = new Set([...res.accepted, ...res.rejected]);
        store(queueKey(id), queue().filter((b) => !gone.has(b.clientId)));
        saveStats({ sent: stats().sent + res.accepted.length, discarded: stats().discarded + res.rejected.length });
        status = res.status;
        more = batch.length > 0 && queue().length > 0 && gone.size > 0;
      }
    } catch (err) {
      if (err.offline) online = false;
      else lastError = err.message;
    }
    syncing = false;
    updateStatus();
    paint();
  }

  function updateStatus() {
    const waiting = waitingVotes();
    const late = stats().discarded;
    let cls = 'ok';
    let short;
    let long;
    if (lastError) {
      cls = 'bad';
      short = 'The server refused the last message';
      long = `The server refused the last message: "${lastError}". Votes on this device are safe. Tell the organiser.`;
    } else if (waiting > 0 && !online) {
      cls = 'warn';
      short = `Offline · ${plural(waiting, 'vote')} saved on this device`;
      long = `⚠ Offline. ${plural(waiting, 'vote')} ${waiting === 1 ? 'is' : 'are'} saved on this device only and ${waiting === 1 ? 'has' : 'have'} not reached the server. They send by themselves when this device is back online.`;
    } else if (waiting > 0) {
      cls = 'warn';
      short = `Sending ${plural(waiting, 'vote')}…`;
      long = `⚠ ${plural(waiting, 'vote')} ${waiting === 1 ? 'has' : 'have'} not reached the server yet. Sending now.`;
    } else if (!online) {
      cls = 'idle';
      short = 'Offline · nothing waiting to send';
      long = stats().cast ? `Offline. All ${plural(stats().sent, 'vote')} reached the server before the signal went.` : 'Offline.';
    } else {
      short = 'Online · all votes sent';
      long = stats().cast ? `✓ All ${plural(stats().sent, 'vote')} reached the server.` : '✓ Online.';
    }
    if (late > 0) long += ` ${plural(late, 'vote')} came after voting closed and ${late === 1 ? 'was' : 'were'} not counted.`;
    if (status !== 'open') long += ' Voting has closed on the server.';
    document.querySelectorAll('.net').forEach((el) => {
      el.className = `net ${cls}`;
      el.textContent = short;
    });
    const box = document.getElementById('sendstate');
    if (box) {
      box.className = `sendstate ${cls}`;
      box.textContent = long;
    }
  }

  function paint() {
    const name = (document.getElementById('voter-name').value || '').trim();
    const castBtn = document.getElementById('cast');
    app.querySelectorAll('.choice-card').forEach((card) => {
      const pos = picks.indexOf(Number(card.dataset.id));
      const badge = card.querySelector('.rank-badge');
      card.classList.toggle('picked', pos >= 0);
      card.setAttribute('aria-pressed', pos >= 0);
      badge.hidden = pos < 0;
      badge.textContent = pos + 1;
      card.disabled = status !== 'open';
    });
    if (castBtn) castBtn.disabled = picks.length === 0 || !name || status !== 'open';
    const nameInput = document.getElementById('voter-name');
    if (nameInput) nameInput.disabled = status !== 'open';
  }

  function render() {
    show(`
      <div class="booth-bar">
        <h1 class="booth-title">${esc(poll.title)}</h1>
        <div class="status-line"><span class="net" id="status"></span></div>
      </div>
      <section class="card">
        ${poll.description ? `<p class="muted instruction">${esc(poll.description)}</p>` : ''}
        <label for="voter-name">Your name</label>
        <input type="text" id="voter-name" maxlength="100" required autocomplete="off" placeholder="First name or nickname">
        <p class="muted">You must enter your name before you can vote. Only the organiser can see it.</p>
        <p class="instruction"><b>Tap your favourite first.</b> Then tap your next choices (up to ${poll.maxRanks}).</p>
        <div class="choice-grid">
          ${poll.choices.map(choiceCardHtml).join('')}
        </div>
        <div class="ballot-actions">
          <button class="button secondary big" type="button" id="reset">Start again</button>
          <button class="button big" type="button" id="cast" disabled>Cast my vote</button>
        </div>
        <p id="sendstate" class="sendstate"></p>
      </section>`);
    updateStatus();
    const nameInput = document.getElementById('voter-name');
    nameInput.addEventListener('input', paint);
    app.querySelectorAll('.choice-card').forEach((card) => card.addEventListener('click', () => {
      const cid = Number(card.dataset.id);
      if (picks.includes(cid)) picks = picks.filter((p) => p !== cid);
      else if (picks.length < poll.maxRanks) picks.push(cid);
      paint();
    }));
    document.getElementById('reset').addEventListener('click', () => { picks = []; paint(); });
    document.getElementById('cast').addEventListener('click', () => {
      const name = (document.getElementById('voter-name').value || '').trim();
      if (!name || picks.length === 0 || status !== 'open') return;
      store(queueKey(id), [...queue(), {
        clientId: uuid(),
        name,
        ranking: picks,
        // The cast time uses the server clock offset from the last contact. The server never stores it.
        castAt: Date.now() + offset,
      }]);
      saveStats({ cast: stats().cast + 1 });
      picks = [];
      document.getElementById('voter-name').value = '';
      const overlay = document.createElement('div');
      overlay.className = 'thanks';
      overlay.innerHTML = '<div class="big-emoji">✅</div><h1>Vote cast!</h1><p>Thank you. The next voter can step up.</p>';
      const close = () => { overlay.remove(); render(); };
      overlay.addEventListener('click', close);
      document.body.appendChild(overlay);
      setTimeout(close, 2500);
      sync();
    });
    paint();
  }

  render();
  sync();
  timer = setInterval(sync, 20000);
  const goOffline = () => { online = false; updateStatus(); };
  window.addEventListener('online', sync);
  window.addEventListener('offline', goOffline);
  cleanup = () => {
    clearInterval(timer);
    window.removeEventListener('online', sync);
    window.removeEventListener('offline', goOffline);
  };
}

// ---------- results ----------

function renderResults(poll, rankings) {
  const byId = Object.fromEntries(poll.choices.map((c) => [c.id, c]));
  const result = tally(poll.choices.map((c) => c.id), rankings);
  const name = (cid) => esc(byId[cid].label);

  if (result.ballotCount === 0) return '<p class="notice">No votes were cast.</p>';

  const top = result.winners.length === 1
    ? `<div class="winner">
         ${safeImg(byId[result.winners[0]].image) ? `<img src="${safeImg(byId[result.winners[0]].image)}" alt="">` : ''}
         <div><div class="muted">Winner</div><h2>${name(result.winners[0])}</h2></div>
       </div>`
    : `<div class="winner"><div><div class="muted">Tie</div><h2>${result.winners.map(name).join(' and ')}</h2></div></div>`;

  const rounds = result.rounds.map((round, i) => {
    const ids = Object.keys(round.counts).map(Number).sort((a, b) => round.counts[b] - round.counts[a]);
    return `
      <div class="round">
        <h3>Round ${i + 1}</h3>
        ${ids.map((cid) => `
          <div class="bar-line ${round.eliminated === cid ? 'out' : ''}">
            <span class="name">${name(cid)}</span>
            <span class="bar-track"><span class="bar" style="display:block;width:${round.active ? (round.counts[cid] / round.active) * 100 : 0}%"></span></span>
            <span class="num">${fmt(round.counts[cid])}</span>
          </div>`).join('')}
        <p class="muted">${fmt(round.active)} counted${round.exhausted > 1e-9 ? `, ${fmt(round.exhausted)} with no choice left` : ''}.
          ${round.eliminated ? `${name(round.eliminated)} is out.` : ''}</p>
      </div>`;
  }).join('');

  const order = result.order.map((cid, i) => `<li>${name(cid)}${i === 0 && result.winners.length > 1 ? ' (tie)' : ''}</li>`).join('');
  return `${top}
    <p>${fmt(result.ballotCount)} ${result.ballotCount === 1 ? 'vote' : 'votes'} counted.</p>
    <h2>Final order</h2><ol>${order}</ol>
    <h2>Round by round</h2>${rounds}`;
}

async function publicResults(id) {
  try {
    const poll = await api(`/api/polls/${id}/results`);
    show(`<section class="card"><h1>${esc(poll.title)}</h1>${renderResults(poll, poll.ballots)}</section>`);
  } catch (err) {
    show(`<section class="card narrow"><h1>Results</h1><p class="error">${esc(err.message)}</p></section>`);
  }
}

// ---------- admin ----------

async function admin(id, key) {
  const code = key || adminCode();
  if (!code) {
    return show(`<section class="card narrow"><h1>Admin</h1>
      <p>Open this page from the home screen after you enter the admin password, or use the admin link of the poll.</p>
      <div class="row"><a class="button" href="#/">Go to the start</a></div></section>`);
  }
  const headers = { authorization: `Bearer ${code}` };
  let timer = null;
  let editing = null; // clientId of the response being edited
  cleanup = () => clearInterval(timer);

  async function load() {
    let poll;
    try {
      poll = await api(`/api/polls/${id}/admin`, { headers });
    } catch (err) {
      clearInterval(timer);
      return show(`<section class="card narrow"><h1>Admin</h1><p class="error">${esc(err.message)}</p>
        <div class="row"><a class="button" href="#/">Go to the start</a></div></section>`);
    }
    draw(poll);
  }

  // The timer must not redraw while the organiser edits a response.
  async function refresh() {
    if (editing) return;
    await load();
  }

  const stateLabel = { open: 'Voting is open', closed: 'Voting is closed. Results are provisional', final: 'Final' };

  const rankingText = (poll, ranking) => {
    const byId = Object.fromEntries(poll.choices.map((c) => [c.id, c]));
    return ranking.map((cid, i) => `${i + 1}. ${esc(byId[cid] ? byId[cid].label : cid)}`).join(', ');
  };

  function draw(poll) {
    if (editing) return drawEditor(poll);
    const resultsLink = appUrl(`/results/${id}`);
    const editable = poll.status !== 'final';
    show(`
      <section class="card">
        <h1>${esc(poll.title)}</h1>
        ${poll.description ? `<p class="muted">${esc(poll.description)}</p>` : ''}
        <p><b>${stateLabel[poll.status]}</b> · ${poll.total} ${poll.total === 1 ? 'vote' : 'votes'} received</p>
        <h2>P-link</h2>
        <p class="muted">Anyone with this link can vote while the poll is open.</p>
        ${linkBox('plink', appUrl(`/p/${id}`))}
        <div class="row">
          ${poll.status === 'open' ? '<button class="button danger" type="button" id="close">Close vote</button>' : ''}
          ${poll.status === 'closed' ? `
            <button class="button secondary" type="button" id="reopen">Reopen voting</button>
            <button class="button danger" type="button" id="finalize">Finalise results</button>` : ''}
        </div>
      </section>
      ${poll.status !== 'open' ? `
        <section class="card">
          <h2>Results${poll.status === 'closed' ? ' (provisional)' : ''}</h2>
          ${renderResults(poll, poll.ballots.map((b) => b.ranking))}
        </section>` : ''}
      <section class="card">
        <h2>Responses (${poll.ballots.length})</h2>
        ${poll.ballots.length ? `<table><thead><tr><th>Name</th><th>Ranking</th><th></th></tr></thead><tbody>
          ${poll.ballots.map((b) => `<tr>
            <td><b>${esc(b.name)}</b></td>
            <td>${rankingText(poll, b.ranking)}</td>
            <td>${editable ? `
              <button class="button secondary small" type="button" data-edit="${esc(b.clientId)}">Edit</button>
              <button class="button danger small" type="button" data-delete="${esc(b.clientId)}">Delete</button>` : ''}</td>
          </tr>`).join('')}
        </tbody></table>` : '<p class="muted">No votes yet.</p>'}
        ${poll.status === 'final' ? '<p class="muted">The poll is final. Responses can no longer be changed.</p>' : ''}
      </section>
      ${poll.status === 'final' ? `
        <section class="card">
          <h2>Share the results</h2>
          <label><input type="checkbox" id="share" ${poll.resultsPublic ? 'checked' : ''}> Anyone with the link can see the results</label>
          <div ${poll.resultsPublic ? '' : 'hidden'} id="share-link">${linkBox('results-link', resultsLink)}</div>
        </section>` : ''}`);
    copyButtons(app);

    const post = async (path, body) => {
      try {
        await api(`/api/polls/${id}/${path}`, { method: 'POST', headers, body });
        load();
      } catch (err) {
        alert(err.message);
      }
    };
    const act = (btnId, path, question) => {
      const btn = document.getElementById(btnId);
      if (!btn) return;
      btn.addEventListener('click', () => {
        if (!confirm(question)) return;
        post(path, {});
      });
    };
    act('close', 'close', 'Close the vote? No new votes are accepted. Votes cast before now still count when they arrive.');
    act('reopen', 'reopen', 'Reopen voting? The poll accepts new votes again. The votes so far stay.');
    act('finalize', 'finalize', 'Finalise the results? The poll is locked: no new votes, and responses can no longer be changed.');

    document.querySelectorAll('[data-edit]').forEach((btn) => btn.addEventListener('click', () => {
      editing = btn.dataset.edit;
      load();
    }));
    document.querySelectorAll('[data-delete]').forEach((btn) => btn.addEventListener('click', async () => {
      const ballot = poll.ballots.find((b) => b.clientId === btn.dataset.delete);
      if (!ballot) return;
      if (!confirm(`Delete the vote of ${ballot.name}?`)) return;
      await post('delete-ballot', { clientId: ballot.clientId });
    }));

    if (poll.status === 'final') {
      clearInterval(timer);
      document.getElementById('share').addEventListener('change', async (e) => {
        await api(`/api/polls/${id}/share`, { method: 'POST', headers, body: { public: e.target.checked } });
        document.getElementById('share-link').hidden = !e.target.checked;
      });
    }
  }

  // Edit one response: the voter's name and the ranking.
  function drawEditor(poll) {
    const ballot = poll.ballots.find((b) => b.clientId === editing);
    if (!ballot) {
      editing = null;
      return draw(poll);
    }
    let picks = [...ballot.ranking];
    show(`
      <section class="card">
        <h1>Edit the vote of ${esc(ballot.name)}</h1>
        <label for="edit-name">Name</label>
        <input type="text" id="edit-name" maxlength="100" required autocomplete="off" value="${esc(ballot.name)}">
        <p class="instruction"><b>Tap the choices in order.</b> Tap a picked choice to remove it.</p>
        <div class="choice-grid">
          ${poll.choices.map(choiceCardHtml).join('')}
        </div>
        <div class="ballot-actions">
          <button class="button secondary big" type="button" id="edit-cancel">Cancel</button>
          <button class="button big" type="button" id="edit-save" disabled>Save</button>
        </div>
        <div id="edit-error"></div>
      </section>`);
    const paint = () => {
      app.querySelectorAll('.choice-card').forEach((card) => {
        const pos = picks.indexOf(Number(card.dataset.id));
        const badge = card.querySelector('.rank-badge');
        card.classList.toggle('picked', pos >= 0);
        card.setAttribute('aria-pressed', pos >= 0);
        badge.hidden = pos < 0;
        badge.textContent = pos + 1;
      });
      document.getElementById('edit-save').disabled = picks.length === 0 || !(document.getElementById('edit-name').value || '').trim();
    };
    app.querySelectorAll('.choice-card').forEach((card) => card.addEventListener('click', () => {
      const cid = Number(card.dataset.id);
      if (picks.includes(cid)) picks = picks.filter((p) => p !== cid);
      else if (picks.length < poll.maxRanks) picks.push(cid);
      paint();
    }));
    document.getElementById('edit-name').addEventListener('input', paint);
    document.getElementById('edit-cancel').addEventListener('click', () => { editing = null; load(); });
    document.getElementById('edit-save').addEventListener('click', async () => {
      try {
        await api(`/api/polls/${id}/edit-ballot`, {
          method: 'POST',
          headers,
          body: { clientId: editing, name: document.getElementById('edit-name').value, ranking: picks },
        });
        editing = null;
        load();
      } catch (err) {
        document.getElementById('edit-error').innerHTML = `<p class="error">${esc(err.message)}</p>`;
      }
    });
    paint();
  }

  timer = setInterval(refresh, 15000);
  await load();
}

// ---------- start ----------
// This must stay last. The views above use constants that are set up in file order.

window.addEventListener('hashchange', route);
route();

// Cache the site files, so the site also opens when the device has no network.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
