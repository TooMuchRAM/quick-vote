// The P-link flow: a voter enters a name and ranks choices; offline votes send later;
// the admin sees, edits and deletes responses; close, reopen, finalise, share.
import { API, CODE, createHarness, sleep } from './helpers.mjs';

const h = createHarness({ configApi: API });
const { openPage, q, qa, t, submit, check, post, get, state } = h;

const created = await post('/api/polls', {
  createCode: CODE,
  title: 'Class party menu',
  maxRanks: 2,
  choices: [{ label: 'Pizza' }, { label: 'Pasta' }, { label: 'Tacos' }, { label: 'Soup' }],
});
const { id, adminKey } = created;
const url = `http://localhost:8000/#/p/${id}`;
const pollInfo = await get(`/api/polls/${id}`);
const [c0, c1] = pollInfo.choices.map((c) => c.id);

// 1. Open the P-link: name field and cast button
const w = openPage(url);
await sleep(700);
check('poll shown', t(w, 'h1') === 'Class party menu', t(w, 'h1'));
check('name field present and required', !!q(w, '#voter-name') && q(w, '#voter-name').required);
check('cast disabled before name and pick', q(w, '#cast').disabled);
check('four choice cards', qa(w, '.choice-card').length === 4);

// 2. The name is mandatory
qa(w, '.choice-card')[0].click();
check('cast still disabled without a name', q(w, '#cast').disabled);
q(w, '#voter-name').value = '   ';
q(w, '#voter-name').dispatchEvent(new w.Event('input', { bubbles: true }));
check('blank name does not enable cast', q(w, '#cast').disabled);
q(w, '#voter-name').value = 'Ada';
q(w, '#voter-name').dispatchEvent(new w.Event('input', { bubbles: true }));
qa(w, '.choice-card')[1].click();
check('cast enabled with name and picks', !q(w, '#cast').disabled);

// 3. Cast a vote
q(w, '#cast').click();
await sleep(300);
check('thanks overlay shown', !!q(w, '.thanks'));
q(w, '.thanks').click();
await sleep(1200);
check('vote sent', t(w, '#status').startsWith('Online'), t(w, '#status'));
const admin1 = await get(`/api/polls/${id}/admin`, adminKey);
check('server has 1 ballot with the name and ranking',
  admin1.total === 1 && admin1.ballots[0].name === 'Ada' && JSON.stringify(admin1.ballots[0].ranking) === JSON.stringify([c0, c1]),
  JSON.stringify(admin1.ballots));

// 4. An offline vote is queued on the device, then sent when back online
state.offline = true;
q(w, '#voter-name').value = 'Bob';
q(w, '#voter-name').dispatchEvent(new w.Event('input', { bubbles: true }));
qa(w, '.choice-card')[2].click();
q(w, '#cast').click();
await sleep(300);
q(w, '.thanks')?.click();
await sleep(800);
check('offline status shows 1 vote saved', t(w, '#status').includes('Offline') && t(w, '#status').includes('1 vote'), t(w, '#status'));
check('server still has 1 ballot', (await get(`/api/polls/${id}/admin`, adminKey)).total === 1);
state.offline = false;
w.dispatchEvent(new w.Event('online'));
await sleep(1200);
check('vote sent after reconnect', t(w, '#status').startsWith('Online'), t(w, '#status'));
const admin2 = await get(`/api/polls/${id}/admin`, adminKey);
check('server has 2 ballots', admin2.total === 2 && admin2.ballots.some((b) => b.name === 'Bob'), JSON.stringify(admin2.ballots.map((b) => b.name)));

// 5. Duplicate names are allowed
q(w, '#voter-name').value = 'Ada';
q(w, '#voter-name').dispatchEvent(new w.Event('input', { bubbles: true }));
qa(w, '.choice-card')[3].click();
q(w, '#cast').click();
await sleep(300);
q(w, '.thanks')?.click();
await sleep(1200);
const admin3 = await get(`/api/polls/${id}/admin`, adminKey);
check('a second vote with the same name is accepted', admin3.total === 3 && admin3.ballots.filter((b) => b.name === 'Ada').length === 2, String(admin3.total));

// 6. The server refuses a blank name (API level)
const noName = await post(`/api/polls/${id}/ballots`, { ballots: [{ clientId: 'noname1', name: '  ', ranking: [1] }] });
check('server refuses a blank name', !!noName.error && noName.error.includes('name'), JSON.stringify(noName));
const noName2 = await post(`/api/polls/${id}/ballots`, { ballots: [{ clientId: 'noname2', ranking: [1] }] });
check('server refuses a missing name', !!noName2.error && noName2.error.includes('name'), JSON.stringify(noName2));

// 7. Admin page: responses with names and rankings; edit and delete
const wa = openPage(`http://localhost:8000/#/admin/${id}/${adminKey}`);
await sleep(1000);
check('admin shows 3 responses', t(wa, '#app').includes('Responses (3)'), t(wa, '#app').slice(0, 200));
check('admin sees the names', qa(wa, 'table tbody tr').length === 3 && t(wa, 'table').includes('Ada') && t(wa, 'table').includes('Bob'));
check('ranking text shown', t(wa, 'table').includes('1. Pizza'), t(wa, 'table').slice(0, 160));
check('results hidden while open', !t(wa, '#app').includes('Round by round'));
check('close button present', !!q(wa, '#close'));

// Edit Bob's vote: change the name and the ranking
const bobRow = qa(wa, 'table tbody tr').find((tr) => tr.textContent.includes('Bob'));
bobRow.querySelector('[data-edit]').click();
await sleep(400);
check('editor shown', t(wa, 'h1').includes('Edit the vote of Bob'), t(wa, 'h1'));
q(wa, '#edit-name').value = 'Bobby';
qa(wa, '.choice-card')[2].click(); // remove the current first pick (Tacos)
qa(wa, '.choice-card')[0].click();
qa(wa, '.choice-card')[1].click();
check('save enabled after change', !q(wa, '#edit-save').disabled);
q(wa, '#edit-save').click();
await sleep(1000);
const admin4 = await get(`/api/polls/${id}/admin`, adminKey);
const bobby = admin4.ballots.find((b) => b.name === 'Bobby');
check('edit saved (name and ranking)', !!bobby && JSON.stringify(bobby.ranking) === JSON.stringify([c0, c1]), JSON.stringify(admin4.ballots));

// Delete Bobby's vote
const wa2 = openPage(`http://localhost:8000/#/admin/${id}/${adminKey}`);
await sleep(1000);
const row = qa(wa2, 'table tbody tr').find((tr) => tr.textContent.includes('Bobby'));
row.querySelector('[data-delete]').click();
await sleep(1000);
const admin5 = await get(`/api/polls/${id}/admin`, adminKey);
check('delete removed the vote', admin5.total === 2 && !admin5.ballots.some((b) => b.name === 'Bobby'), String(admin5.total));

// 8. Close: the P-link shows closed; late ballots follow the close time; reopen works
await post(`/api/polls/${id}/close`, {}, adminKey);
const wc = openPage(url);
await sleep(800);
check('closed poll page has no name field and says closed', !q(wc, '#voter-name') && t(wc, '.card').includes('Voting has closed'), t(wc, '.card').slice(0, 90));
const now = Date.now();
const late = await post(`/api/polls/${id}/ballots`, {
  ballots: [
    { clientId: 'in-time', name: 'Cara', ranking: [c1], castAt: now - 60000 },
    { clientId: 'too-late', name: 'Dan', ranking: [c1], castAt: now + 60000 },
  ],
});
check('ballot cast before the close is accepted', late.accepted.includes('in-time'), JSON.stringify(late));
check('ballot cast after the close is rejected', late.rejected.includes('too-late'), JSON.stringify(late));
const wa3 = openPage(`http://localhost:8000/#/admin/${id}/${adminKey}`);
await sleep(1000);
check('provisional results shown when closed', t(wa3, '#app').includes('Results (provisional)') && t(wa3, '#app').includes('Round by round'));
check('reopen and finalise buttons shown', !!q(wa3, '#reopen') && !!q(wa3, '#finalize'));
q(wa3, '#reopen').click();
await sleep(1000);
check('poll reopened', (await get(`/api/polls/${id}`)).status === 'open');
const wOpen = openPage(url);
await sleep(800);
check('P-link open again after reopen', !!q(wOpen, '#voter-name'));

// 9. Finalise and share: the public results link shows the count, never names
await post(`/api/polls/${id}/close`, {}, adminKey);
await post(`/api/polls/${id}/finalize`, {}, adminKey);
check('final status', (await get(`/api/polls/${id}`)).status === 'final');
const fin = await post(`/api/polls/${id}/ballots`, { ballots: [{ clientId: 'after-final', name: 'Eve', ranking: [c0], castAt: Date.now() }] });
check('final refuses new votes', fin.rejected.includes('after-final'), JSON.stringify(fin));
const editFinal = await post(`/api/polls/${id}/edit-ballot`, { clientId: admin5.ballots[0].clientId, name: 'X', ranking: [c0] }, adminKey);
check('final refuses edits', editFinal.error === 'The poll is final.', JSON.stringify(editFinal));
await post(`/api/polls/${id}/share`, { public: true }, adminKey);
const wr = openPage(`http://localhost:8000/#/results/${id}`);
await sleep(900);
check('public results show the count', t(wr, '.card').includes('Final order') && t(wr, '.card').includes('Round by round'));
check('public results show no names', !t(wr, '.card').includes('Ada') && !t(wr, '.card').includes('Cara'), t(wr, '.card').slice(0, 120));
const wf = openPage(url);
await sleep(900);
check('final poll page shows the shared result', t(wf, '#poll-result').includes('Final order'), t(wf, '#poll-result').slice(0, 80));

// 10. Limits at the API: 100 choices accepted, 101 refused
check('create without the admin password is refused', !!(await post('/api/polls', { title: 'x', choices: [{ label: 'a' }, { label: 'b' }] })).error);
const many = await post('/api/polls', { createCode: CODE, title: 'Many', maxRanks: 100, choices: Array.from({ length: 100 }, (_, i) => ({ label: `Option ${i + 1}` })) });
check('100 choices accepted', !!many.id, JSON.stringify(many).slice(0, 80));
const tooMany = await post('/api/polls', { createCode: CODE, title: 'Too many', choices: Array.from({ length: 101 }, (_, i) => ({ label: `O${i}` })) });
check('101 choices refused', !!tooMany.error && tooMany.error.includes('2 to 100'), JSON.stringify(tooMany));

h.finish();
