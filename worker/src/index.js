const MAX_CHOICES = 100;
const MAX_IMAGE_CHARS = 150_000;
const MAX_BATCH = 50;
const MAX_NAME = 100;
const ID_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const cors = (env) => ({
  'access-control-allow-origin': env.ALLOWED_ORIGIN || '*',
  'access-control-allow-headers': 'content-type, authorization',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-max-age': '86400',
});

const reply = (env, data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...cors(env) },
  });

// ---------- crypto helpers ----------

const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

function newPollId() {
  return Array.from(randomBytes(10), (b) => ID_ALPHABET[b % ID_ALPHABET.length]).join('');
}

async function sha256(text) {
  return b64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
}

function same(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------- data helpers ----------

async function getPoll(env, id) {
  const poll = await env.DB.prepare('SELECT * FROM polls WHERE id = ?').bind(id).first();
  if (!poll) throw new HttpError(404, 'Poll not found.');
  return poll;
}

async function getChoices(env, id) {
  const { results } = await env.DB.prepare(
    'SELECT id, label, image FROM choices WHERE poll_id = ? ORDER BY position',
  ).bind(id).all();
  return results;
}

const publicPoll = (poll, choices) => ({
  id: poll.id,
  title: poll.title,
  description: poll.description,
  maxRanks: poll.max_ranks,
  status: poll.status,
  choices,
});

// Two keys open the admin page: the poll's own admin key, and the server-wide
// admin password (CREATE_CODE, the one from the Docker .env file).
async function isAdmin(env, request, poll) {
  const key = (request.headers.get('authorization') || '').replace(/^Bearer /, '');
  if (!key) return false;
  if (same(await sha256(key), poll.admin_hash)) return true;
  return !!env.CREATE_CODE && same(key, env.CREATE_CODE);
}

async function requireAdmin(env, request, poll) {
  if (!(await isAdmin(env, request, poll))) throw new HttpError(401, 'Wrong admin key or password.');
}

async function readBody(request) {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, 'The request body is not valid JSON.');
  }
}

const text = (value, max, name) => {
  const out = typeof value === 'string' ? value.trim() : '';
  if (out.length > max) throw new HttpError(400, `${name} is too long.`);
  return out;
};

// A choice label has no character limit. It only has to be non-empty.
const label = (value) => {
  const out = typeof value === 'string' ? value.trim() : '';
  if (!out) throw new HttpError(400, 'Each choice needs a label.');
  return out;
};

const voterName = (value) => {
  const out = text(value, MAX_NAME, 'The voter name');
  if (!out) throw new HttpError(400, 'Every vote needs a name.');
  return out;
};

function cleanRanking(raw, poll, validIds) {
  const ranking = Array.isArray(raw) ? raw : [];
  const unique = new Set(ranking);
  if (ranking.length < 1 || ranking.length > poll.max_ranks || unique.size !== ranking.length
    || !ranking.every((r) => validIds.has(r))) {
    throw new HttpError(400, 'A ballot is not valid.');
  }
  return ranking;
}

async function allBallots(env, id) {
  const { results } = await env.DB.prepare(
    'SELECT client_id, voter_name, ranking FROM ballots WHERE poll_id = ? ORDER BY id',
  ).bind(id).all();
  return results.map((row) => ({ clientId: row.client_id, name: row.voter_name, ranking: JSON.parse(row.ranking) }));
}

// ---------- routes ----------

async function createPoll(env, request) {
  const body = await readBody(request);
  if (env.CREATE_CODE && !same(String(body.createCode || ''), env.CREATE_CODE)) {
    throw new HttpError(403, 'The admin password is wrong.');
  }
  const title = text(body.title, 120, 'The title');
  if (!title) throw new HttpError(400, 'The poll needs a title.');
  const description = text(body.description, 500, 'The description');
  const choices = Array.isArray(body.choices) ? body.choices : [];
  if (choices.length < 2 || choices.length > MAX_CHOICES) {
    throw new HttpError(400, `A poll needs 2 to ${MAX_CHOICES} choices.`);
  }
  const clean = choices.map((c) => {
    const cleanLabel = label(c && c.label);
    const image = c.image ? String(c.image) : null;
    if (image && (!image.startsWith('data:image/') || image.length > MAX_IMAGE_CHARS)) {
      throw new HttpError(400, 'A choice picture is not valid or is too large.');
    }
    return { label: cleanLabel, image };
  });
  const maxRanks = Math.min(Math.max(parseInt(body.maxRanks, 10) || 3, 1), clean.length);

  const id = newPollId();
  const adminKey = b64(randomBytes(24));
  const statements = [
    env.DB.prepare(
      `INSERT INTO polls (id, title, description, max_ranks, admin_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(id, title, description, maxRanks, await sha256(adminKey), Date.now()),
    ...clean.map((c, i) =>
      env.DB.prepare('INSERT INTO choices (poll_id, position, label, image) VALUES (?, ?, ?, ?)').bind(id, i, c.label, c.image),
    ),
  ];
  await env.DB.batch(statements);
  return reply(env, { id, adminKey }, 201);
}

// The admin password on the server opens the admin page of every poll.
async function listPolls(env, request) {
  const key = (request.headers.get('authorization') || '').replace(/^Bearer /, '');
  if (!env.CREATE_CODE || !same(key, env.CREATE_CODE)) {
    throw new HttpError(403, 'The admin password is wrong.');
  }
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.title, p.status, p.created_at AS createdAt, COUNT(b.id) AS ballots
     FROM polls p LEFT JOIN ballots b ON b.poll_id = p.id
     GROUP BY p.id ORDER BY p.created_at DESC`,
  ).all();
  return reply(env, { polls: results });
}

async function submitBallots(env, request, id) {
  const poll = await getPoll(env, id);
  const body = await readBody(request);
  const ballots = Array.isArray(body.ballots) ? body.ballots : [];
  if (ballots.length > MAX_BATCH) throw new HttpError(400, `Send at most ${MAX_BATCH} ballots.`);
  const now = Date.now();
  const valid = new Set((await getChoices(env, id)).map((c) => c.id));

  const statements = [];
  for (const b of ballots) {
    const clientId = typeof b.clientId === 'string' ? b.clientId.slice(0, 64) : '';
    if (!clientId) throw new HttpError(400, 'A ballot is not valid.');
    const name = voterName(b.name);
    const ranking = cleanRanking(b.ranking, poll, valid);
    // The client sends a cast time that it corrects with the server clock. A time in the future is not trusted.
    const castAt = Math.min(Number.isFinite(b.castAt) ? b.castAt : now, now);
    // Open: accept. Closed: accept only a ballot cast before the poll closed. Final: refuse.
    statements.push(env.DB.prepare(
      `INSERT OR IGNORE INTO ballots (poll_id, client_id, voter_name, ranking)
       SELECT ?, ?, ?, ? WHERE EXISTS (
         SELECT 1 FROM polls WHERE id = ? AND (status = 'open' OR (status = 'closed' AND closed_at >= ?)))`,
    ).bind(id, clientId, name, JSON.stringify(ranking), id, castAt));
  }
  await env.DB.batch(statements);

  // A ballot that is now in the table is accepted. All other ballots were refused as late.
  const ids = ballots.map((b) => String(b.clientId).slice(0, 64));
  let stored = new Set();
  if (ids.length > 0) {
    const { results } = await env.DB.prepare(
      `SELECT client_id FROM ballots WHERE poll_id = ? AND client_id IN (${ids.map(() => '?').join(',')})`,
    ).bind(id, ...ids).all();
    stored = new Set(results.map((r) => r.client_id));
  }
  const fresh = await getPoll(env, id);
  return reply(env, {
    accepted: ids.filter((c) => stored.has(c)),
    rejected: ids.filter((c) => !stored.has(c)),
    status: fresh.status,
    now: Date.now(),
  });
}

async function adminView(env, request, id) {
  const poll = await getPoll(env, id);
  await requireAdmin(env, request, poll);
  const choices = await getChoices(env, id);
  const ballots = await allBallots(env, id);
  return reply(env, {
    ...publicPoll(poll, choices),
    resultsPublic: !!poll.results_public,
    total: ballots.length,
    ballots,
  });
}

async function closePoll(env, request, id) {
  const poll = await getPoll(env, id);
  await requireAdmin(env, request, poll);
  await env.DB.prepare("UPDATE polls SET status = 'closed', closed_at = ? WHERE id = ? AND status = 'open'")
    .bind(Date.now(), id).run();
  return reply(env, { status: (await getPoll(env, id)).status });
}

async function reopenPoll(env, request, id) {
  const poll = await getPoll(env, id);
  await requireAdmin(env, request, poll);
  await env.DB.prepare("UPDATE polls SET status = 'open', closed_at = NULL WHERE id = ? AND status = 'closed'")
    .bind(id).run();
  return reply(env, { status: (await getPoll(env, id)).status });
}

async function finalizePoll(env, request, id) {
  const poll = await getPoll(env, id);
  await requireAdmin(env, request, poll);
  if (poll.status === 'open') throw new HttpError(409, 'Close voting first.');
  await env.DB.prepare("UPDATE polls SET status = 'final' WHERE id = ?").bind(id).run();
  return reply(env, { status: 'final' });
}

async function shareResults(env, request, id) {
  const poll = await getPoll(env, id);
  await requireAdmin(env, request, poll);
  if (poll.status !== 'final') throw new HttpError(409, 'Finalise the poll before you share the results.');
  const body = await readBody(request);
  await env.DB.prepare('UPDATE polls SET results_public = ? WHERE id = ?').bind(body.public ? 1 : 0, id).run();
  return reply(env, { resultsPublic: !!body.public });
}

// The admin can change a response (name and ranking) while the poll is not final.
async function editBallot(env, request, id) {
  const poll = await getPoll(env, id);
  await requireAdmin(env, request, poll);
  if (poll.status === 'final') throw new HttpError(409, 'The poll is final.');
  const body = await readBody(request);
  const clientId = typeof body.clientId === 'string' ? body.clientId.slice(0, 64) : '';
  const valid = new Set((await getChoices(env, id)).map((c) => c.id));
  const name = voterName(body.name);
  const ranking = cleanRanking(body.ranking, poll, valid);
  const existing = await env.DB.prepare('SELECT id FROM ballots WHERE poll_id = ? AND client_id = ?').bind(id, clientId).first();
  if (!existing) throw new HttpError(404, 'Vote not found.');
  await env.DB.prepare('UPDATE ballots SET voter_name = ?, ranking = ? WHERE poll_id = ? AND client_id = ?')
    .bind(name, JSON.stringify(ranking), id, clientId).run();
  return reply(env, { ballots: await allBallots(env, id) });
}

async function deleteBallot(env, request, id) {
  const poll = await getPoll(env, id);
  await requireAdmin(env, request, poll);
  if (poll.status === 'final') throw new HttpError(409, 'The poll is final.');
  const body = await readBody(request);
  const clientId = typeof body.clientId === 'string' ? body.clientId.slice(0, 64) : '';
  const res = await env.DB.prepare('DELETE FROM ballots WHERE poll_id = ? AND client_id = ?').bind(id, clientId).run();
  if (!res.meta.changes) throw new HttpError(404, 'Vote not found.');
  return reply(env, { ballots: await allBallots(env, id) });
}

async function publicResults(env, id) {
  const poll = await getPoll(env, id);
  if (poll.status !== 'final' || !poll.results_public) {
    throw new HttpError(403, 'The results are not shared.');
  }
  const { results } = await env.DB.prepare('SELECT ranking FROM ballots WHERE poll_id = ? ORDER BY RANDOM()').bind(id).all();
  return reply(env, {
    ...publicPoll(poll, await getChoices(env, id)),
    // The public result holds no voter names.
    ballots: results.map((row) => JSON.parse(row.ranking)),
  });
}

async function publicInfo(env, id) {
  const poll = await getPoll(env, id);
  return reply(env, publicPoll(poll, await getChoices(env, id)));
}

// Lets the home page test the admin password before it saves it.
async function checkCode(env, request) {
  const body = await readBody(request);
  if (env.CREATE_CODE && !same(String(body.createCode || ''), env.CREATE_CODE)) {
    throw new HttpError(403, 'The admin password is wrong.');
  }
  return reply(env, { ok: true });
}

async function route(request, env) {
  const { pathname } = new URL(request.url);
  const method = request.method;
  if (method === 'GET' && pathname === '/api/ping') return reply(env, { ok: true, adminPasswordRequired: !!env.CREATE_CODE });
  if (method === 'POST' && pathname === '/api/check-code') return checkCode(env, request);
  if (method === 'GET' && pathname === '/api/admin/polls') return listPolls(env, request);
  if (method === 'POST' && pathname === '/api/polls') return createPoll(env, request);
  const m = pathname.match(/^\/api\/polls\/([a-z0-9]+)(?:\/([a-z-]+))?$/);
  if (!m) throw new HttpError(404, 'Not found.');
  const [, id, action] = m;
  if (method === 'GET' && !action) return publicInfo(env, id);
  if (method === 'GET' && action === 'admin') return adminView(env, request, id);
  if (method === 'GET' && action === 'results') return publicResults(env, id);
  if (method === 'POST' && action === 'ballots') return submitBallots(env, request, id);
  if (method === 'POST' && action === 'close') return closePoll(env, request, id);
  if (method === 'POST' && action === 'reopen') return reopenPoll(env, request, id);
  if (method === 'POST' && action === 'finalize') return finalizePoll(env, request, id);
  if (method === 'POST' && action === 'share') return shareResults(env, request, id);
  if (method === 'POST' && action === 'edit-ballot') return editBallot(env, request, id);
  if (method === 'POST' && action === 'delete-ballot') return deleteBallot(env, request, id);
  throw new HttpError(404, 'Not found.');
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(env) });
    try {
      return await route(request, env);
    } catch (err) {
      if (err instanceof HttpError) return reply(env, { error: err.message }, err.status);
      console.error(err);
      return reply(env, { error: 'Server error.' }, 500);
    }
  },
};
