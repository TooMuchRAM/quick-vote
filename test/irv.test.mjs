import test from 'node:test';
import assert from 'node:assert/strict';
import { tally } from '../js/irv.js';

test('majority in round 1 wins at once', () => {
  const r = tally([1, 2, 3], [[1], [1, 2], [1, 3], [2], [3]]);
  assert.deepEqual(r.winners, [1]);
  assert.equal(r.rounds.length, 1);
});

test('transfers decide the winner', () => {
  const ballots = [
    ...Array(4).fill([1, 3]),
    ...Array(3).fill([2, 3]),
    ...Array(2).fill([3, 2]),
  ];
  const r = tally([1, 2, 3], ballots);
  assert.equal(r.rounds[0].eliminated, 3);
  assert.deepEqual(r.winners, [2]);
  assert.deepEqual(r.order, [2, 1, 3]);
});

test('exhausted ballots leave the count', () => {
  const r = tally([1, 2, 3], [[1], [1], [2], [3], [3]]);
  assert.equal(r.rounds[0].eliminated, 2);
  assert.equal(r.rounds[1].exhausted, 1);
});

test('tie break uses an earlier round', () => {
  const ballots = [[1], [1], [1], [2], [2], [3, 2], [4, 3], [4, 3]];
  const r = tally([1, 2, 3, 4], ballots);
  assert.equal(r.rounds[0].eliminated, 3);
});

test('a full tie gives joint winners', () => {
  const r = tally([1, 2], [[1], [2]]);
  assert.deepEqual(r.winners, [1, 2]);
});

test('no ballots gives no winner', () => {
  const r = tally([1, 2], []);
  assert.deepEqual(r.winners, []);
});

test('weighted ballots count as parts of a vote', () => {
  const r = tally([1, 2], [{ ranking: [1], weight: 0.5 }, { ranking: [2], weight: 0.25 }]);
  assert.deepEqual(r.winners, [1]);
  assert.equal(r.ballotCount, 0.75);
});
