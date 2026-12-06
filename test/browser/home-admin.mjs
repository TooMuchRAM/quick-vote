// The home screen: the admin password gates poll creation and the poll list.
// Creating a poll gives a P-link and an admin link. Limits: 100 choices, no label length limit.
import { API, CODE, createHarness, sleep } from './helpers.mjs';

const h = createHarness({ configApi: API });
const { openPage, q, qa, t, submit, check, post, get, storageOf } = h;

// 1. Home without a password: password form shown, no create form
const w = openPage('http://localhost:8000/');
await sleep(300);
check('home asks for the admin password', !!q(w, '#admin-form') && !!q(w, '#admin-pass'));
check('no create form before unlock', !q(w, '#poll-form') && q(w, '#admin-area').hidden);

// 2. Wrong password
q(w, '#admin-pass').value = 'wrong';
submit(w, '#admin-form');
await sleep(600);
check('wrong password refused', t(w, '#admin-error').includes('admin password is wrong'), t(w, '#admin-error'));
check('still locked', !q(w, '#poll-form'));
check('password not saved', w.localStorage.getItem('qv:admin') === null);

// 3. Right password unlocks the create form and the poll list
q(w, '#admin-pass').value = CODE;
submit(w, '#admin-form');
await sleep(800);
check('create form shown', !!q(w, '#poll-form'));
check('admin area shown', !q(w, '#admin-area').hidden);
check('password saved', JSON.parse(w.localStorage.getItem('qv:admin')) === CODE);
check('empty poll list', t(w, '#admin-area').includes('No polls yet'));

// 4. Limits: 100 choice rows max, no maxlength on labels, max-ranks max 100
check('max-ranks max is 100', q(w, '#max-ranks').max === '100', String(q(w, '#max-ranks').max));
check('choice label has no character limit', q(w, '.choice-row input[type=text]').maxLength === -1);
for (let i = 0; i < 120; i += 1) q(w, '#add-choice').click();
check('choice rows capped at 100', qa(w, '.choice-row').length === 100, String(qa(w, '.choice-row').length));

// 5. Create a poll with a very long choice label
q(w, '#title').value = 'Class party menu';
q(w, '#max-ranks').value = '2';
const rows = qa(w, '.choice-row');
const longLabel = 'A very long choice name, well beyond sixty characters, '.repeat(4).trim();
['Pizza', 'Pasta', longLabel].forEach((label, i) => { rows[i].querySelector('input[type=text]').value = label; });
for (let i = rows.length - 1; i >= 3; i -= 1) rows[i].querySelector('.remove').click();
submit(w, '#poll-form');
await sleep(1200);
check('created page shown', t(w, 'h1') === 'Your poll is ready', t(w, 'h1'));
const plink = q(w, '#plink').value;
const adminLink = q(w, '#admin-link').value;
check('P-link is #/p/<id>', /#\/p\/[a-z0-9]+$/.test(plink), plink);
check('admin link is #/admin/<id>/<key>', /#\/admin\/[a-z0-9]+\/[A-Za-z0-9_-]+$/.test(adminLink), adminLink);
const id = plink.split('/p/')[1];
const adminKey = adminLink.split(`/admin/${id}/`)[1];
check('poll saved in this browser', JSON.parse(w.localStorage.getItem('qv:mypolls'))[0].id === id);
check('server accepted the long label', (await get(`/api/polls/${id}`)).choices[2].label === longLabel);

// 6. Home lists the poll after unlock (new page, saved password)
const w2 = openPage('http://localhost:8000/', storageOf(w));
await sleep(1000);
check('poll listed', t(w2, '.mypolls').includes('Class party menu'), t(w2, '.mypolls'));
check('list shows open status', t(w2, '.mypolls').includes('voting open'), t(w2, '.mypolls'));
check('admin link in list uses the saved key', q(w2, '.mypolls a').getAttribute('href') === `#/admin/${id}/${adminKey}`);
check('P-link copy button present', !!q(w2, '[data-copy-plink]'));

// 7. The admin page opens with the saved admin password (no key in the URL)
const w3 = openPage(`http://localhost:8000/#/admin/${id}`, storageOf(w));
await sleep(900);
check('admin page opens with the server admin password', t(w3, 'h1') === 'Class party menu', t(w3, 'h1'));
check('P-link box on admin page', q(w3, '#plink').value.endsWith(`/p/${id}`));
check('responses section present', t(w3, '#app').includes('Responses (0)'), t(w3, '#app').slice(-120));

// 8. The admin page also opens with the per-poll admin key on a fresh device
const w4 = openPage(`http://localhost:8000/#/admin/${id}/${adminKey}`);
await sleep(900);
check('admin page opens with the poll admin key', t(w4, 'h1') === 'Class party menu', t(w4, 'h1'));

// 9. A wrong admin key is refused
const w5 = openPage(`http://localhost:8000/#/admin/${id}/wrongkey`);
await sleep(900);
check('wrong admin key refused', t(w5, '.error').includes('Wrong admin key'), t(w5, '.error'));

// 10. The "open a poll" box accepts a bare code
const w6 = openPage('http://localhost:8000/');
await sleep(200);
q(w6, '#poll-ref').value = id;
submit(w6, '#open-form');
await sleep(300);
check('bare poll code opens the P-link', w6.location.hash === `#/p/${id}`, w6.location.hash);

// 11. Lock clears the saved password
const w7 = openPage('http://localhost:8000/', storageOf(w));
await sleep(300);
q(w7, '#lock').click();
await sleep(200);
check('lock clears the saved password', w7.localStorage.getItem('qv:admin') === null);

// 12. The server-wide admin password lists all polls
const listed = await get('/api/admin/polls', CODE);
check('admin password lists polls', listed.polls.some((p) => p.id === id && p.status === 'open'), JSON.stringify(listed).slice(0, 120));
const listedWrong = await get('/api/admin/polls', 'nope');
check('wrong password cannot list polls', listedWrong.error === 'The admin password is wrong.', JSON.stringify(listedWrong));

h.finish();
