// Football Career engine tests. Run: node src/career.test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const F = createRequire(import.meta.url)('./career.js');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('ok -', name);
}

function league(id, name, country, strength, tier = 1, extra = {}) {
  return { id, name, country, tier, strength, ...extra };
}
function clubs(prefix, leagueId, country, base, n) {
  return Array.from({ length: n }, (_, i) => ({
    id: prefix + i, name: prefix.toUpperCase() + ' ' + i, leagueId, country,
    strength: base + ((i * 7) % 11) - 5,
  }));
}
function worldDb() {
  return {
    countries: [
      { id: 'indonesia', name: 'Indonesia', strength: 66 },
      { id: 'netherlands', name: 'Netherlands', strength: 84 },
      { id: 'england', name: 'England', strength: 90 },
    ],
    leagues: [
      league('id1', 'Liga 1', 'Indonesia', 58),
      league('nl1', 'Eredivisie', 'Netherlands', 78),
      league('en1', 'Premier League', 'England', 90),
    ],
    clubs: [
      ...clubs('id', 'id1', 'Indonesia', 58, 12),
      ...clubs('nl', 'nl1', 'Netherlands', 78, 12),
      ...clubs('en', 'en1', 'England', 90, 12),
    ],
  };
}
const prospect = (extra = {}) => ({
  name: 'Tes Pemain', age: 17, position: 'ST', country: 'Indonesia',
  clubId: 'id0', rating: 58, potential: 92, professionalism: 80, durability: 80, ...extra,
});

test('standings points math + tiebreaks', () => {
  const table = F.createStandings(['a', 'b', 'c']);
  F.applyResult(table, { homeId: 'a', awayId: 'b', homeGoals: 2, awayGoals: 0 });
  F.applyResult(table, { homeId: 'b', awayId: 'c', homeGoals: 1, awayGoals: 1 });
  F.applyResult(table, { homeId: 'c', awayId: 'a', homeGoals: 0, awayGoals: 3 });
  const byId = Object.fromEntries(table.map((t) => [t.clubId, t]));
  assert.equal(byId.a.points, 6); assert.equal(byId.a.won, 2);
  assert.equal(byId.a.gf, 5); assert.equal(byId.a.ga, 0); assert.equal(byId.a.gd, 5);
  assert.equal(byId.b.points, 1); assert.equal(byId.c.points, 1);
  assert.equal(byId.b.gd, -2); assert.equal(byId.c.gd, -3);
  assert.deepEqual(F.sortStandings(table).map((t) => t.clubId), ['a', 'b', 'c']); // GD breaks b/c tie
  assert.equal(table.reduce((s, t) => s + t.points, 0), 8); // 3+1+1+3
  assert.throws(() => F.applyResult(table, { homeId: 'x', awayId: 'a', homeGoals: 0, awayGoals: 0 }));
});

test('fixtures: double round robin, byes for odd counts', () => {
  const rounds = F.generateFixtures(['a', 'b', 'c', 'd']);
  assert.equal(rounds.length, 6);
  const seen = new Set();
  for (const r of rounds) for (const m of r.matches) {
    assert.notEqual(m.homeId, m.awayId);
    seen.add(m.homeId + '>' + m.awayId);
  }
  assert.equal(seen.size, 12); // every ordered pair exactly once
  const odd = F.generateFixtures(['a', 'b', 'c', 'd', 'e'], { double: false });
  assert.equal(odd.length, 5);
  assert.ok(odd.every((r) => r.matches.length === 2));
});

test('match sim: deterministic, strength + home advantage matter', () => {
  const strong = { id: 's', strength: 88, form: ['W', 'W', 'D'] };
  const weak = { id: 'w', strength: 58, form: ['L', 'L', 'D'] };
  assert.deepEqual(F.simulateMatch(strong, weak, 42), F.simulateMatch(strong, weak, 42));
  const rng = F.createRng(7);
  let strongWins = 0, weakWins = 0, homeGoals = 0, awayGoals = 0;
  for (let i = 0; i < 400; i++) {
    const r = F.simulateMatch(strong, weak, rng);
    if (r.homeGoals > r.awayGoals) strongWins++;
    if (r.awayGoals > r.homeGoals) weakWins++;
    homeGoals += r.homeGoals; awayGoals += r.awayGoals;
  }
  assert.ok(strongWins > weakWins * 3, `${strongWins} vs ${weakWins}`);
  assert.ok(homeGoals > awayGoals);
});

test('league proof cap anchors (Indonesia 72, England 93)', () => {
  assert.equal(F.leagueProofCap(58), 72);
  assert.equal(F.leagueProofCap(90), 93);
  assert.ok(F.leagueProofCap(45) < F.leagueProofCap(58));
});

test('rating cannot inflate in a small league', () => {
  const db = {
    countries: [{ id: 'tiny', name: 'Tiny', strength: 50 }],
    leagues: [league('t1', 'Tiny League', 'Tiny', 45)],
    clubs: clubs('t', 't1', 'Tiny', 45, 10),
  };
  const c = F.createCareer(
    prospect({ country: 'Tiny', clubId: 't0', rating: 58, potential: 96 }),
    db, { seed: 11, startYear: 2025 });
  for (let i = 0; i < 8; i++) F.simulateSeason(c, { autoAcceptTransfer: false });
  assert.ok(c.player.rating > 58, 'grew: ' + c.player.rating);
  // cap 63 + max proof bonus 2, despite potential 96 and dominating
  assert.ok(c.player.rating <= F.leagueProofCap(45) + 2.01, 'capped: ' + c.player.rating);
});

test('transfer upward only with proof', () => {
  const c = F.createCareer(prospect({ age: 22, rating: 70, potential: 85 }),
    worldDb(), { seed: 3, startYear: 2025 });
  // No senior proof yet: nobody far above Liga 1 (58) may bid.
  let offers = F.generateTransferOffers(c);
  assert.ok(offers.length > 0);
  assert.ok(offers.every((o) => o.clubStrength <= 58 + 4), JSON.stringify(offers.map((o) => o.clubStrength)));
  assert.ok(offers.every((o) => o.leagueStrength < 78), 'no Eredivisie bid without proof');
  // A poor, low-minutes season proves even less.
  c.lastSeason = { apps: 12, minutes: 400, avgRating: 6.3 };
  offers = F.generateTransferOffers(c);
  assert.ok(offers.every((o) => o.clubStrength <= 58 + 2));
  // Dominating with real minutes unlocks the step up.
  c.lastSeason = { apps: 22, minutes: 1900, avgRating: 7.6 };
  offers = F.generateTransferOffers(c);
  assert.ok(offers.some((o) => o.leagueStrength >= 78),
    'step-up offer after proof: ' + JSON.stringify(offers.map((o) => o.toClubName)));
  assert.ok(offers.every((o) => o.feeEUR >= 0 && o.wageWeeklyEUR > 0 && o.contractYears >= 1));
});

test('negotiation accept / counter / reject, then accept + release', () => {
  const c = F.createCareer(prospect({ age: 23, rating: 70, potential: 82 }),
    worldDb(), { seed: 5, startYear: 2025 });
  c.player.agent.quality = 45;
  c.lastSeason = { apps: 22, minutes: 1900, avgRating: 7.5 };
  const offer = F.generateTransferOffers(c)[0];
  const max = offer.negotiation.maxWageWeeklyEUR;
  assert.equal(F.negotiate(c, offer, { wageWeeklyEUR: max }).status, 'accepted');
  assert.equal(F.negotiate(c, offer, { wageWeeklyEUR: Math.round(max * 1.1) }).status, 'counter');
  const greedy = F.negotiate(c, offer, { wageWeeklyEUR: max * 3 });
  assert.equal(greedy.status, 'rejected');
  assert.equal(offer.status, 'rejected');

  const c2 = F.createCareer(prospect({ age: 23, rating: 70, potential: 82 }),
    worldDb(), { seed: 5, startYear: 2025 });
  c2.lastSeason = { apps: 22, minutes: 1900, avgRating: 7.5 };
  const offer2 = F.generateTransferOffers(c2).find((o) => o.type === 'permanent');
  const rec = F.acceptTransfer(c2, offer2);
  assert.equal(c2.player.clubId, offer2.toClubId);
  assert.equal(c2.player.contract.yearsLeft, offer2.contractYears);
  assert.equal(rec.toClubId, offer2.toClubId);
  F.releasePlayer(c2, 'test');
  assert.equal(c2.player.status, 'free-agent');
  assert.equal(c2.player.clubId, null);
  const freeOffers = F.generateTransferOffers(c2);
  assert.ok(freeOffers.length > 0 && freeOffers.every((o) => o.type === 'free' && o.feeEUR === 0));
});

test('era inflation: 2000 money << 2026 << 2040', () => {
  assert.equal(F.eraInflation(2026), 1);
  assert.ok(F.eraInflation(2000) < 0.35);
  assert.ok(F.eraInflation(2040) > 1.5);
  assert.ok(F.wageForRating(85, 90, 2040) > F.wageForRating(85, 90, 2026) * 1.5);
  assert.ok(F.wageForRating(85, 90, 2000) < F.wageForRating(85, 90, 2026) * 0.35);
  const prime = { rating: 85, potential: 88, age: 26 };
  const veteran = { rating: 85, potential: 85, age: 34 };
  assert.ok(F.marketValueEUR(prime, 2026) > F.marketValueEUR(veteran, 2026) * 2);
});

test('training, energy, injury fields', () => {
  const c = F.createCareer(prospect(), worldDb(), { seed: 9, startYear: 2025 });
  const before = c.player.attributes.shooting;
  const out = F.train(c, { focus: 'finishing', intensity: 0.8, weeks: 4 });
  assert.ok(out.trainingPoints > 0);
  assert.ok(c.player.attributes.shooting >= before);
  assert.ok(out.energy >= 5 && out.energy <= 100);
  assert.ok(Array.isArray(c.player.injuryHistory));
});

test('retirement not capped at 38 (elite GK projects past 40)', () => {
  const gk = F.createCareer(
    prospect({ position: 'GK', age: 24, rating: 86, potential: 90, professionalism: 92, durability: 94 }),
    worldDb(), { seed: 1, startYear: 2025 });
  gk.player.peakRating = 88;
  assert.ok(F.projectRetirement(gk) > 38, 'GK projection ' + F.projectRetirement(gk));
  const fragile = F.createCareer(
    prospect({ position: 'ST', age: 24, rating: 62, potential: 64, professionalism: 30, durability: 30 }),
    worldDb(), { seed: 1, startYear: 2025 });
  assert.ok(F.projectRetirement(fragile) < F.projectRetirement(gk));
});

test('25 seasons simulate fast and end in retirement', () => {
  const c = F.createCareer(prospect(), worldDb(), { seed: 3, startYear: 2025 });
  const t0 = Date.now();
  const result = F.simulateCareer(c, { maxSeasons: 25 });
  const ms = Date.now() - t0;
  console.log(`   (${result.seasons} seasons in ${ms}ms, retired age ${result.retirementAge}, ` +
    `peak ${c.player.peakRating}, apps ${c.totals.apps}, goals ${c.totals.goals}, caps ${c.player.national.caps})`);
  assert.ok(ms < 5000, 'fast enough: ' + ms + 'ms');
  assert.equal(result.retired, true);
  assert.ok(result.seasons <= 25);
  assert.ok(c.totals.apps > 150);
  assert.ok(c.player.national.caps > 10, 'national team path happened');
  assert.ok(c.records.bestSeasonGoals > 0);
  assert.ok(result.legacy.tier && result.legacy.summary.includes('Tes Pemain'));
  assert.ok(c.history.length === result.seasons);
});

test('deterministic: same seed, same career', () => {
  const run = (seed) => {
    const c = F.createCareer(prospect(), worldDb(), { seed, startYear: 2025 });
    for (let i = 0; i < 6; i++) F.simulateSeason(c, { autoAcceptTransfer: true });
    return c;
  };
  assert.deepEqual(run(21).history, run(21).history);
  assert.notDeepEqual(run(21).history, run(22).history);
});

test('autosave serialize/deserialize continues identically', () => {
  const c = F.createCareer(prospect(), worldDb(), { seed: 8, startYear: 2025 });
  for (let i = 0; i < 3; i++) F.simulateSeason(c, { autoAcceptTransfer: true });
  const save = F.serializeCareer(c);
  const parsed = JSON.parse(save);
  assert.equal(parsed.saveVersion, F.SAVE_VERSION);
  const restored = F.deserializeCareer(save);
  assert.deepEqual(restored.player, c.player);
  for (let i = 0; i < 2; i++) {
    F.simulateSeason(c, { autoAcceptTransfer: true });
    F.simulateSeason(restored, { autoAcceptTransfer: true });
  }
  assert.deepEqual(restored.history, c.history);
  assert.equal(restored.rngState, c.rngState);
  const autosave = F.createAutosave(c, '2025-01-01');
  assert.equal(F.restoreAutosave(autosave).player.name, 'Tes Pemain');
  assert.throws(() => F.deserializeCareer({ saveVersion: 99, career: c }), /newer/);
});

test('promotion/relegation swaps divisions when db has them', () => {
  const db = {
    countries: [{ id: 'indonesia', name: 'Indonesia', strength: 66 }],
    leagues: [
      league('id1', 'Liga 1', 'Indonesia', 62, 1, { relegationSpots: 2 }),
      league('id2', 'Liga 2', 'Indonesia', 50, 2, { promotionSpots: 2 }),
    ],
    clubs: [
      { id: 'weak', name: 'Weak FC', leagueId: 'id1', country: 'Indonesia', strength: 38 },
      ...clubs('top', 'id1', 'Indonesia', 68, 9),
      ...clubs('low', 'id2', 'Indonesia', 50, 10),
    ],
  };
  const c = F.createCareer(prospect({ clubId: 'weak', rating: 50, potential: 60 }),
    db, { seed: 4, startYear: 2025 });
  const report = F.simulateSeason(c, { autoAcceptTransfer: false });
  assert.equal(report.relegated, true);
  assert.equal(F.currentLeague(c).id, 'id2');
});

test('6-hour pacing estimator matches blueprint budget', () => {
  const pacing = F.estimatePacing();
  assert.equal(pacing.totalMinutes, 360);
  assert.equal(pacing.totalHours, 6);
  const byId = Object.fromEntries(pacing.stages.map((s) => [s.id, s]));
  assert.equal(byId['baby-primary'].minutes, 45);
  assert.equal(byId['junior-academy'].minutes, 75);
  assert.equal(byId['debut-peak'].minutes, 180);
  assert.equal(byId['veteran-retirement'].minutes, 45);
  assert.ok(pacing.totalEvents > 200);
  assert.ok(byId['debut-peak'].eventsPerSeason > 0);
  assert.ok(F.estimatePacing({ fromAge: 20 }).remainingMinutes < 360);
});

test('fallback db + prototype-shaped player still work', () => {
  const c = F.createCareer(
    { name: 'Anak', birthYear: 2008, position: 'CM', country: 'Indonesia',
      club: ['Persija Jakarta', 'PSJ', '#e8641c'], league: 'Liga 1 Indonesia', leagueStrength: 58 },
    null, { seed: 2 });
  assert.equal(c.player.age, 17);
  assert.equal(c.seasonYear, 2025);
  const report = F.simulateSeason(c, { autoAcceptTransfer: true });
  assert.ok(report.standings.length >= 8);
  assert.ok(report.stats.apps >= 0);
});



test('OVR position weights: ST finishing-led, CB defending-led, GK specialised', () => {
  for (const pos of ['GK','CB','LB','DM','CM','CAM','LW','ST']) {
    const w = F.positionWeights(pos);
    const sum = Object.values(w).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-9, `${pos} weights sum ${sum}`);
  }
  assert.ok(F.positionWeights('ST').shooting >= 0.3);
  assert.ok(F.positionWeights('CB').defending >= 0.4);
  assert.ok(F.positionWeights('CB').physical >= 0.26);
  assert.ok(F.positionWeights('LW').pace > F.positionWeights('CB').pace);
  assert.ok(F.positionWeights('CAM').passing >= 0.3);
  const attrs = { pace: 80, shooting: 40, passing: 60, dribbling: 60, defending: 90, physical: 85, mental: 70 };
  assert.ok(F.overallFromAttributes(attrs, 'CB') > F.overallFromAttributes(attrs, 'ST'),
    'same attributes, different position OVR');
  assert.equal(F.positionPeakAge('ST'), 25);
  assert.ok(F.positionPeakAge('GK') > F.positionPeakAge('CB'));
  assert.ok(F.positionPeakAge('CB') > F.positionPeakAge('LW'));
  assert.ok(F.declineRate(36, 'GK', 80, 80) < F.declineRate(36, 'ST', 80, 80));
});

test('no 99 at debut: age caps bind creation, training, development', () => {
  for (const age of [15, 17, 18, 20]) {
    const c = F.createCareer(prospect({ age, rating: 99, potential: 97,
      attributes: { pace:99, shooting:99, passing:99, dribbling:99, defending:99, physical:99, mental:99 } }),
      worldDb(), { seed: 1, startYear: 2025 });
    assert.ok(c.player.rating <= F.ratingCapForAge(age, 97), `age${age} rating ${c.player.rating}`);
    assert.ok(c.player.rating < 80, `age${age} debut rating ${c.player.rating}`);
    for (const [k, v] of Object.entries(c.player.attributes))
      assert.ok(v <= F.attributeCapForAge(age, k, 97), `age${age} ${k}=${v}`);
    assert.ok(c.player.attributes.mental < 80, 'mental not maxed young');
  }
  assert.ok(F.ratingCapForAge(17, 97) > F.ratingCapForAge(17, 70), 'wonderkid lift');
  assert.ok(F.ratingCapForAge(17, 97) <= 66, 'even generational 17yo capped');
  assert.ok(F.attributeCapForAge(20, 'pace', 90) > F.attributeCapForAge(20, 'mental', 90),
    'speed matures before mental');
  assert.ok(F.attributeCapForAge(34, 'pace', 90) < F.attributeCapForAge(24, 'pace', 90));
  assert.ok(F.attributeCapForAge(32, 'mental', 90) >= F.attributeCapForAge(27, 'mental', 90));
  // training grind cannot break the cap
  const c = F.createCareer(prospect({ age: 18, rating: 60, potential: 95 }), worldDb(), { seed: 2, startYear: 2025 });
  for (let i = 0; i < 12; i++) F.train(c, { focus: 'technical', intensity: 1, weeks: 8 });
  assert.ok(c.player.attributes.shooting <= F.attributeCapForAge(18, 'shooting', 95),
    'shooting ' + c.player.attributes.shooting);
});

test('simulation evidence: debut-age percentiles across seeds, league proof scaling', () => {
  const at20 = [], peaks = [];
  for (let seed = 0; seed < 60; seed++) {
    const c = F.createCareer(prospect({ age: 17, rating: 56, potential: 90 }), worldDb(),
      { seed, startYear: 2026 });
    for (let i = 0; i < 3; i++) F.simulateSeason(c, { autoAcceptTransfer: true });
    at20.push(c.player.rating);
    F.simulateCareer(c, { maxSeasons: 30 });
    peaks.push(c.player.peakRating);
  }
  at20.sort((a, b) => a - b); peaks.sort((a, b) => a - b);
  console.log(`   (rating@20 p50=${at20[30]} p95=${at20[57]} max=${at20[59]}; peak p50=${peaks[30]} p95=${peaks[57]} max=${peaks[59]})`);
  assert.ok(at20[59] <= F.ratingCapForAge(20, 90) + 0.01, 'max@20 ' + at20[59]);
  assert.ok(at20[30] >= 55 && at20[30] <= 72, 'p50@20 ' + at20[30]);
  assert.ok(peaks[59] <= 93, 'peak max ' + peaks[59]);
  assert.ok(peaks[30] > at20[30], 'careers still grow after debut');
});

test('match-by-match season: starter known before result, DOT result recorded, resume mid-season', () => {
  const c = F.createCareer(prospect({ age: 24, rating: 72, potential: 85 }), worldDb(),
    { seed: 99, startYear: 2026 });
  c.player.coachTrust = 95; // regular starter
  const run = F.startSeason(c, { trainingFocus: 'balanced', offerCount: 2 });
  assert.ok(run && run.totalRounds === 22, '12 clubs double round robin = 22 rounds');
  let starters = 0, dotGoals = 0, guard = 0, resumed = false;
  while (guard++ < 100) {
    const nxt = F.nextSeasonMatch(c);
    if (nxt.done) break;
    assert.ok(['starter','sub','unused','injured'].includes(nxt.status), nxt.status);
    assert.ok(nxt.homeName && nxt.awayName && nxt.round >= 1);
    if (!resumed && nxt.round >= 5) {
      // save/resume mid-season must keep the exact pending match
      const restored = F.deserializeCareer(F.serializeCareer(c), worldDb());
      const again = F.nextSeasonMatch(restored);
      assert.equal(again.round, nxt.round);
      assert.equal(again.homeId, nxt.homeId);
      assert.equal(again.status, nxt.status);
      resumed = true;
    }
    if (nxt.started) {
      starters++;
      const entry = F.resolveSeasonMatch(c, nxt.isHome
        ? { homeGoals: 2, awayGoals: 0, player: { minutes: 90, goals: 1, assists: 1 } }
        : { homeGoals: 0, awayGoals: 2, player: { minutes: 90, goals: 1, assists: 1 } });
      assert.equal(entry.source, 'dot');
      assert.equal(entry.goals, 1); assert.equal(entry.assists, 1);
      dotGoals++;
    } else {
      const entry = F.resolveSeasonMatch(c, null);
      assert.equal(entry.source, 'sim');
      assert.equal(entry.started, false);
    }
  }
  const rep = F.finishSeason(c);
  assert.ok(starters >= 10, 'starters ' + starters);
  assert.equal(rep.stats.starts, starters);
  assert.ok(rep.stats.goals >= dotGoals, 'dot goals in season stats');
  assert.equal(rep.log.length, 22);
  assert.equal(c.seasonRun, null);
  assert.equal(c.history.length, 1);
});

test('injured/unused/sub handling in match-by-match flow', () => {
  const c = F.createCareer(prospect({ age: 24, rating: 60, potential: 75 }), worldDb(),
    { seed: 5, startYear: 2026 });
  c.player.injuredWeeks = 3;
  F.startSeason(c, {});
  const first = F.nextSeasonMatch(c);
  assert.equal(first.status, 'injured');
  const entry = F.resolveSeasonMatch(c, null);
  assert.equal(entry.minutes, 0);
  assert.equal(c.seasonRun.stats.missedInjured, 1);
  // finish the rest by sim; apps+unused+missed must account for every round
  let guard = 0;
  while (guard++ < 100) { const n = F.nextSeasonMatch(c); if (n.done) break; F.resolveSeasonMatch(c, null); }
  const rep = F.finishSeason(c);
  assert.equal(rep.stats.apps + rep.stats.unused + rep.stats.missedInjured, 22);
  assert.ok(rep.stats.starts <= rep.stats.apps);
});


console.log(`\n${passed} tests passed`);
