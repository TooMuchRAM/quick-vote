# Developing Quick Vote

Thank you for your interest. This guide explains how the code works, how to run it, and how to send a change. For a user guide, read [README.md](README.md). For a Cloudflare setup, read [INSTALLING.md](INSTALLING.md).

## Principles

- **No build step, no browser dependencies.** The site is plain HTML, CSS and JavaScript (ES modules). A person can read the source in the browser and host the files anywhere.
- **Few moving parts.** One Worker, one database, one JavaScript file for the pages.
- **Voters may be children and non-experts.** Screens use short, plain sentences. Buttons say what they do. A screen must say clearly when something has not been saved or sent.
- **Privacy by default.** Store only what the count needs.
- **Fail visibly.** An error shows a message. It does not leave a blank page.

## Layout

```
index.html          the page shell, the search-engine tags and the about text
ranked-choice-voting.html  a static guide page (for search engines and teachers)
styles.css          all styles
config.js           the default server address (empty by default; the Docker server serves its own address)
sw.js               a service worker: keeps a copy of the site for offline use (network first)
favicon.svg, assets/og-image.*  the icon and the social preview image
robots.txt, sitemap.xml  for search engines
scripts/            set-site-url.mjs (change the site address), make-og-image.mjs
js/irv.js           the counting code (pure functions; also used by the tests)
js/app.js           the pages: routing, home (admin password, make a poll, poll list), vote (P-link), admin, results
worker/src/index.js the Cloudflare Worker (the API)
server/             a Node server that runs the same API code with SQLite (used by the Docker image)
Dockerfile, compose.yaml  the container build (see DOCKER.md)
worker/schema.sql   the D1 database schema
worker/wrangler.toml the Worker configuration
test/irv.test.mjs   unit tests for the count
test/browser/       browser-flow tests (jsdom) and a runner
```

## Run it on your computer

You need Node.js 22 or newer.

```sh
npm install
npm run db:local       # first time only: makes the local database
npm run dev:worker     # terminal 1: Worker on http://localhost:8787
npm run dev:site       # terminal 2: site on http://localhost:8000
```

Open `http://localhost:8000`. For local runs, set the Worker address in `config.js` (`window.QUICK_VOTE_API = 'http://localhost:8787'`), because the site and the Worker are on different addresses. The Docker server does this for you: it serves `config.js` with its own address.

**Set the admin password (`CREATE_CODE`) for local runs:**

| How you run the server | Where to set the admin password |
|---|---|
| `npm run dev:worker` (local Worker via wrangler) | Make `worker/.dev.vars` with one line: `CREATE_CODE=your-password`. Wrangler reads it automatically on `wrangler dev`. Git ignores `.dev.vars`. |
| `npm start` (the Node server that Docker uses) | In the environment: `CREATE_CODE=your-password npm start` |
| Docker / Podman | In the `.env` file next to `compose.yaml`: `CREATE_CODE=your-password` (see [DOCKER.md](DOCKER.md)) |

With no `CREATE_CODE`, the server runs with no admin password: anyone who can reach it can make polls and open every admin page.

Notes:
- `wrangler.toml` may allow only your real site (`ALLOWED_ORIGIN`). For local runs, add `ALLOWED_ORIGIN=*` to `worker/.dev.vars` too. Wrangler uses `.dev.vars` for `wrangler dev` only. Git ignores it.
- The local database is in `worker/.wrangler/`. To reset it: `rm -rf worker/.wrangler && npm run db:local`.
- `npm run dev:worker` listens on all network interfaces, so that a phone on your Wi-Fi can reach it. To test on a phone, open `http://<your-computer-ip>:8000` on the phone, with `config.js` pointing at `http://<your-computer-ip>:8787`.
- The site registers a service worker. It tries the network first, so a changed file is never hidden. If a page looks stale, do a hard refresh (Ctrl+Shift+R).
- `worker/.env` (see `worker/.env.example`) holds your Cloudflare token for `wrangler deploy`. Never commit it. The admin password for the *deployed* Worker is set with `npx wrangler secret put CREATE_CODE` (see [INSTALLING.md](INSTALLING.md)).

## Tests

```sh
npm test               # unit tests for the count and the search-engine tags (fast)
npm run test:browser   # browser-flow tests: starts a local Worker and a temporary database
npm run test:browser:node  # the same tests against the Node server that the Docker image uses
npm run test:all       # all of them
```

**Unit tests** (`test/irv.test.mjs`) cover the instant-runoff count, ties and parts of a vote.

**Search-engine tests** (`test/seo.test.mjs`) check the title and description lengths, the canonical and social tags, the structured data, that links point to real files, and that `sitemap.xml` and `robots.txt` use the same site address.

**Browser-flow tests** (`test/browser/`) run the real page code in [jsdom](https://github.com/jsdom/jsdom) against a real local server. The runner (`run-all.mjs`) makes a temporary database, starts the backend on port 8788 with the admin password `abc123`, runs each suite, and stops it. You can change the port with `QUICK_VOTE_TEST_PORT`.

| Suite | What it checks |
|---|---|
| `home-admin.mjs` | The admin password gate on the home page, making a poll (100 choices max, no label length limit), the P-link and admin link, the poll list, the lock button, the server-wide poll list |
| `vote-flow.mjs` | The P-link: required name, casting, offline queue, duplicate names; the admin page: responses with names, edit and delete; close (late ballots), reopen, finalise (locked), share; the public results page shows no names; the 100-choice limit at the API |

Limits: jsdom has no layout engine, so these tests do not check how a page *looks* or whether a screen fits on a phone. They also do not run a real browser. Tests in a real browser (for example with Playwright) would be a useful contribution. The runner needs Linux, macOS or WSL (it uses `pgrep`).

If a test run leaves a Worker behind ("Address already in use"), find it with `ss -ltnp | grep 8788` and stop that process.

## How it works

### Pages and routing

`js/app.js` is one file. The address after `#` selects the page:

| Route | Page |
|---|---|
| `#/` | Home: the admin password, the create-poll form, the list of all polls on the server, "Open a poll" |
| `#/p/<id>` | The vote page (the P-link): name, then tap-to-rank |
| `#/admin/<id>` | The admin page, opened with the saved admin password |
| `#/admin/<id>/<key>` | The admin page, opened with the poll's own admin key (works on any device) |
| `#/results/<id>` | The public results |

The server address comes from `config.js` (`window.QUICK_VOTE_API`), or falls back to the site's own origin. The Docker server serves `config.js` with its own address, so no setup is needed there.

**`route()` and the start call must stay at the end of `app.js`.** The pages use `const` values that the file sets up in order. A start call that runs earlier fails on a page that is opened directly from a link.

### Browser storage

| Key | Content |
|---|---|
| `qv:admin` | The admin password for this browser |
| `qv:mypolls` | Polls that this browser made, with their admin keys (a backup: the server stores only hashes) |
| `qv:<pollId>:queue` | Votes that have not reached the server yet |
| `qv:<pollId>:stats` | How many votes the device cast, sent and lost as late |

Storage can be blocked. `store()` ignores errors, and the pages still work for the open page.

### The API

All calls are JSON. An admin sends the key as `authorization: Bearer <key>`. The key is either the poll's own admin key or the server-wide admin password (`CREATE_CODE`).

| Call | Who | What |
|---|---|---|
| `GET /api/ping` | anyone | Says whether an admin password is required |
| `POST /api/check-code` | anyone | Tests the admin password |
| `GET /api/admin/polls` | admin password | Lists all polls on the server, with their state and vote count |
| `POST /api/polls` | admin password | Makes a poll (2–100 choices, labels of any length). Returns the ID and the admin key |
| `GET /api/polls/:id` | anyone | The poll: title, description, choices, max ranks, state |
| `POST /api/polls/:id/ballots` | anyone | Sends votes `{clientId, name, ranking, castAt}`. Returns which were accepted and which were late |
| `GET /api/polls/:id/admin` | admin key or password | The poll, plus every response (client ID, name, ranking) at any time |
| `POST /api/polls/:id/close` | admin key or password | open → closed. Votes cast before this time still count |
| `POST /api/polls/:id/reopen` | admin key or password | closed → open |
| `POST /api/polls/:id/finalize` | admin key or password | closed → final. Locks the poll |
| `POST /api/polls/:id/share` | admin key or password | Turns the public results on or off (after finalise) |
| `POST /api/polls/:id/edit-ballot` | admin key or password | Changes one response `{clientId, name, ranking}` (not when final) |
| `POST /api/polls/:id/delete-ballot` | admin key or password | Deletes one response `{clientId}` (not when final) |
| `GET /api/polls/:id/results` | anyone, if shared | The choices and rankings of a final poll. Never the names |

### Two backends, one API

The API code in `worker/src/index.js` runs in two places: on Cloudflare Workers with D1, and on Node with SQLite (`server/index.mjs`). `server/d1-sqlite.mjs` is a small stand-in for the D1 calls that the code uses (`prepare`, `bind`, `first`, `all`, `run`, `batch`). If you use another D1 feature in the Worker, add it to the stand-in too, and run both browser-test commands. Both backends must pass every suite.

### Data

`worker/schema.sql` has three tables: `polls`, `choices` and `ballots`. A poll is `open`, then `closed` (no new votes; late votes still count), then `final` (locked). Reopening a closed poll sets it back to `open`.

A ballot has the voter's name, the ranking and a client ID. The client ID makes a re-sent ballot harmless (`INSERT OR IGNORE` on a unique key). **The server never stores the cast time.**

### Offline voting and late ballots

- A device keeps every vote in `localStorage` first, then sends it. It sends again every 20 seconds and when the browser goes online.
- After each send the device learns the server time and keeps the difference from its own clock. Each vote gets a cast time on the server's clock.
- After a close, the server accepts a vote only if its cast time is not later than the close time. The server uses the time once and does not store it.

### The count (`js/irv.js`)

`tally(choiceIds, rankings)` runs instant runoff. A ballot can be a list of choice IDs, or `{ ranking, weight }`. A weight below 1 is a part of a vote.

- Each round counts the first remaining choice on every ballot. A choice with more than half of the counted votes wins.
- Otherwise the choice with the fewest votes is out.
- **Tie rule:** several choices at the lowest count are compared in the most recent earlier round where they differ. The one with the lowest count there is out. If all earlier rounds are equal, the choice that is last in the poll list is out. If every remaining choice has the same count, they are joint winners.

Every ballot is one vote. The result pages call `tally(choiceIds, rankings)` with all the rankings.

### Search engines

Search engines do not read the `#/...` addresses of the app. They read `index.html` and `ranked-choice-voting.html`. So the real page text (the intro, the explanation and the questions) is in the HTML, and not only made by JavaScript. The `about` section shows on the home view only: `route()` sets `data-view` on `<body>`, and the CSS hides the section on other views. Keep one `<h1>` on each page. When you change a title or a description, run `npm test`: it checks the lengths.

## Conventions

- Escape every piece of user text with `esc()`. Accept pictures only through `safeImg()` (data URLs that start with `data:image/`).
- Keep screens short. Use plain words. Say what happened and what the person can do.
- Do not add a build step or a browser dependency without a strong reason. Tell us in the issue first.
- Store only the voter's name and the ranking. Do not store the cast time of a ballot. Show names only to the admin, never on the public results page.
- Server code must check every input. Return a clear error message with the right status code.
- Add or update a test for each change in behaviour. Update the docs.

## Send a change

1. Open an issue for a large change, so that we can agree on the idea first.
2. Fork the repository and make a branch.
3. Make the change. Run `npm run test:all`. All tests must pass.
4. Update `README.md`, `INSTALLING.md` or this file if the change needs it.
5. Open a pull request. Say what changed and why. Say how you tested it, and on which devices or browsers if the change affects the pages.

By sending a change, you agree that your work is under the [MIT licence](LICENSE), like the rest of the project.

Never commit `.env`, `.dev.vars`, a token or a password. To report a security problem, use GitHub's private security advisory for the repository. Do not post it in a public issue.

## Ideas for contributions

- Translations (all text is in `js/app.js` and `index.html`).
- An accessibility review: screen readers, keyboard use, colour contrast, large text.
- A test run in a real browser (Playwright), including phone-sized screens.
- A QR code for the P-link, so that the organiser can show it on a screen.
- Migration files for schema changes, and a note for each release.
- A "delete poll" action, and automatic deletion of old polls.
- Printable results.
- Other voting methods (for example Borda or Condorcet) as a comparison view.
- Per-person organiser codes.
