// Instant-runoff count. Shared by the admin page, the results page, the vote page and the tests.
//
// choiceIds: array of choice ids, in poll order.
// rankings:  array of ballots. A ballot is an array of choice ids, best first.
//            A ballot can also be { ranking, weight }. A weight below 1 is a part of a vote.
//
// Tie rule: when several choices share the lowest count, the choice with the
// lowest count in the most recent earlier round is eliminated. If all earlier
// rounds are equal, the choice that is last in poll order is eliminated.

const EPSILON = 1e-9;
const near = (a, b) => Math.abs(a - b) < EPSILON;

export function tally(choiceIds, rankings) {
  const ballots = rankings
    .map((r) => (Array.isArray(r) ? { ranking: r, weight: 1 } : r))
    .map((b) => ({ ranking: b.ranking.filter((id) => choiceIds.includes(id)), weight: b.weight }))
    .filter((b) => b.ranking.length > 0 && b.weight > 0);
  const totalWeight = ballots.reduce((sum, b) => sum + b.weight, 0);
  const remaining = [...choiceIds];
  const rounds = [];
  const eliminatedOrder = [];
  let winners = [];

  while (remaining.length > 0) {
    const counts = Object.fromEntries(remaining.map((id) => [id, 0]));
    let exhausted = 0;
    for (const ballot of ballots) {
      const pick = ballot.ranking.find((id) => remaining.includes(id));
      if (pick === undefined) exhausted += ballot.weight;
      else counts[pick] += ballot.weight;
    }
    const active = totalWeight - exhausted;
    const round = { counts, active, exhausted, eliminated: null };
    rounds.push(round);

    if (active < EPSILON) break;
    const top = Math.max(...remaining.map((id) => counts[id]));
    if (top * 2 > active + EPSILON || remaining.length === 1) {
      winners = remaining.filter((id) => near(counts[id], top));
      break;
    }
    const low = Math.min(...remaining.map((id) => counts[id]));
    let candidates = remaining.filter((id) => near(counts[id], low));
    if (candidates.length === remaining.length) {
      winners = [...remaining];
      break;
    }
    for (let i = rounds.length - 2; i >= 0 && candidates.length > 1; i -= 1) {
      const earlier = Math.min(...candidates.map((id) => rounds[i].counts[id]));
      candidates = candidates.filter((id) => near(rounds[i].counts[id], earlier));
    }
    const out = candidates[candidates.length - 1];
    round.eliminated = out;
    eliminatedOrder.push(out);
    remaining.splice(remaining.indexOf(out), 1);
  }

  const last = rounds[rounds.length - 1];
  const runnersUp = remaining
    .filter((id) => !winners.includes(id))
    .sort((a, b) => last.counts[b] - last.counts[a]);
  const finishing = [...winners, ...runnersUp, ...[...eliminatedOrder].reverse()];
  const unplaced = choiceIds.filter((id) => !finishing.includes(id));
  return { rounds, winners, order: [...finishing, ...unplaced], ballotCount: totalWeight };
}
