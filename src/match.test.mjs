import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const M = require('./match.js');

test('22 named/numbered red vs blue dots in formations', () => {
  const s = M.createMatch({ seed: 42 });
  assert.equal(s.players.length, 22);
  for (const team of ['red', 'blue']) {
    const squad = s.teams[team].players;
    assert.equal(squad.length, 11);
    assert.equal(new Set(squad.map(p => p.number)).size, 11, 'unique shirt numbers');
    assert.ok(squad.every(p => p.name && p.shortName && p.role && p.team === team));
    assert.equal(squad.filter(p => p.role === 'GK').length, 1);
  }
  const render = M.getRenderState(s, 'portrait');
  assert.equal(render.dots.length, 22);
  assert.ok(render.dots.every(d => d.number && d.shortName && (d.color === 'red' || d.color === 'blue')));
  assert.equal(render.dots.filter(d => d.isUser).length, 1);
  // Portrait is a pure mapping of the same simulation coordinates.
  const land = M.getRenderState(s, 'landscape');
  assert.equal(land.dots[0].rawX, render.dots[0].rawX);
});

test('goalkeepers stay in their box over thousands of ticks', () => {
  const s = M.createMatch({ seed: 7 });
  for (let i = 0; i < 3000; i++) {
    M.tick(s, 0.5);
    for (const gk of s.players.filter(p => p.role === 'GK' && p.onPitch)) {
      const z = M.roleZone(gk, false);
      assert.ok(gk.x >= z.xMin && gk.x <= z.xMax, `${gk.team} GK x=${gk.x} outside box`);
      assert.ok(gk.y >= z.yMin && gk.y <= z.yMax, `${gk.team} GK y=${gk.y} outside box`);
      if (gk.team === 'red') assert.ok(gk.x <= 16);
      else assert.ok(gk.x >= 84);
    }
  }
});

test('dots respect tactical zones most of the time', () => {
  const s = M.createMatch({ seed: 99 });
  let inside = 0, total = 0;
  const phases = new Set();
  for (let i = 0; i < 3000; i++) {
    M.tick(s, 0.5);
    phases.add(s.phase);
    for (const p of s.players.filter(p => p.onPitch)) {
      total++;
      if (M.inZone(p, true)) inside++;
    }
  }
  assert.ok(inside / total > 0.75, `only ${(inside / total * 100).toFixed(1)}% in expanded zone`);
  for (const phase of phases) assert.ok(M.PHASES.includes(phase), `unknown phase ${phase}`);
  assert.ok(phases.size >= 3, 'match should move through several phases');
});

test('interceptions launch fast counters in simulation', () => {
  let interceptions = 0, counters = 0, counterAfterInterception = 0;
  for (const seed of [42, 7, 99]) {
    const s = M.createMatch({ seed });
    M.simulate(s, 6000, 0.5);
    interceptions += s.stats.red.interceptions + s.stats.blue.interceptions;
    counters += s.stats.red.counters + s.stats.blue.counters;
    // A counter event shares its tick with the turnover that launched it.
    const turnoverTicks = new Set(s.events
      .filter(e => e.type === 'interception' || e.type === 'tackle')
      .map(e => `${e.tick}:${e.team}`));
    counterAfterInterception += s.events
      .filter(e => e.type === 'counter' && turnoverTicks.has(`${e.tick}:${e.team}`)).length;
  }
  assert.ok(interceptions > 0, 'opponents must intercept');
  assert.ok(counters > 0, 'turnovers must produce counters');
  assert.ok(counterAfterInterception > 0, 'counters must follow turnovers');
});

test('3-second timeout choice is personality-weighted (selfish shoots)', () => {
  const options = [
    { id: 'shoot', label: 'Shoot', type: 'shoot', risk: 0.6, success: 40 },
    { id: 'pass', label: 'Pass', type: 'pass', risk: 0.3, success: 70 },
    { id: 'recycle', label: 'Recycle', type: 'recycle', risk: 0.1, success: 85 },
  ];
  const selfish = { selfish: 95, brave: 70, teamwork: 10, discipline: 20, flair: 80 };
  const teamPlayer = { selfish: 10, brave: 40, teamwork: 95, discipline: 90, flair: 20 };
  const count = (personality) => {
    const rng = M.createRNG(1234);
    const tally = { shoot: 0, pass: 0, recycle: 0 };
    for (let i = 0; i < 2000; i++) tally[M.chooseTimeoutOption(options, personality, rng).id]++;
    return tally;
  };
  const a = count(selfish), b = count(teamPlayer);
  assert.ok(a.shoot / 2000 > 0.5, `selfish player shot only ${a.shoot}/2000`);
  assert.ok(a.shoot > b.shoot * 2, 'selfish player must shoot far more than team player');
  assert.ok(b.pass + b.recycle > b.shoot * 3, 'team player must mostly pass/recycle');
});

test('decision moments carry success % and time out after 3 seconds', () => {
  const s = M.createMatch({ seed: 42 });
  const decision = M.generateDecision(s, 'final-third');
  assert.equal(decision.timeLimit, 3);
  assert.ok(decision.options.length >= 3);
  for (const o of decision.options) {
    assert.ok(o.success >= 4 && o.success <= 96, `success ${o.success} out of range`);
    assert.ok(o.label.length > 0);
  }
  M.tick(s, 1); M.tick(s, 1);
  assert.ok(s.decision, 'decision still open before 3s');
  M.tick(s, 1);
  assert.equal(s.decision, null, 'decision auto-resolved at 3s');
  const resolved = s.events.find(e => e.type === 'decision-resolved');
  assert.equal(resolved.source, 'timeout');
});

test('penalty hierarchy: non-striker can take it, low-confidence striker refuses', () => {
  const s = M.createMatch({ seed: 42 });
  s.minute = 88; s.clock = 88 * 60; s.score = { red: 1, blue: 1 };
  const reds = s.teams.red.players;
  // Everyone ordinary, then: striker is the best technician but mentally gone,
  // a midfielder is nearly as good and ice-cold.
  for (const p of reds) Object.assign(p.attrs, { penalty: 55, composure: 60, confidence: 60, seniority: 50, form: 60 });
  const striker = reds.find(p => p.role === 'ST');
  const midfielder = reds.find(p => p.role === 'CM');
  Object.assign(striker.attrs, { penalty: 96, composure: 55, confidence: 14, seniority: 90, form: 50 });
  Object.assign(midfielder.attrs, { penalty: 92, composure: 94, confidence: 92, seniority: 70, form: 80 });

  const choice = M.choosePenaltyTaker(s, 'red');
  assert.equal(choice.player.id, midfielder.id, 'non-striker should take the penalty');
  assert.ok(choice.refused.some(r => r.playerId === striker.id), 'striker refusal must be recorded');

  // Same striker with confidence restored retakes the job.
  striker.attrs.confidence = 88; striker.attrs.composure = 85; striker.attrs.form = 88;
  const choice2 = M.choosePenaltyTaker(s, 'red');
  assert.equal(choice2.player.id, striker.id);
  assert.ok(choice2.ranking.length === 10, 'GK excluded from hierarchy');
});

test('coach identities change hold time and pressing', () => {
  const oneTwo = M.normalizeCoach('one-two-touch');
  const possession = M.normalizeCoach('possession');
  const gegen = M.normalizeCoach('gegenpress');
  const lowBlock = M.normalizeCoach('low-block');
  assert.ok(oneTwo.holdTime < possession.holdTime, 'one/two-touch releases faster');
  assert.ok(oneTwo.maxHold < possession.maxHold);
  assert.ok(gegen.pressIntensity > lowBlock.pressIntensity);
  assert.ok(gegen.pressHeight > lowBlock.pressHeight);
  assert.ok(M.normalizeCoach('long-ball').longBall > M.normalizeCoach('direct').longBall);
  assert.equal(M.normalizeCoach('counter').id, 'direct', 'aliases resolve');
});

test('deterministic: same seed, same match', () => {
  const run = () => {
    const s = M.createMatch({ seed: 2026 });
    M.simulate(s, 1500, 0.5);
    return {
      score: s.score, events: s.events.length,
      commentary: s.commentary.map(c => c.text),
      positions: s.players.map(p => [Math.round(p.x * 100), Math.round(p.y * 100)]),
    };
  };
  assert.deepEqual(run(), run());
});

test('commentary is named/tactical and audio cues are valid', () => {
  const s = M.createMatch({ seed: 42 });
  M.simulate(s, 4000, 0.5);
  assert.ok(s.commentary.length > 5);
  const names = new Set(s.players.map(p => p.shortName));
  assert.ok(s.commentary.some(c => [...names].some(n => c.text.includes(n))),
    'commentary must name players');
  const cues = M.drainAudioCues(s);
  assert.ok(cues.length > 0);
  assert.ok(cues.every(c => M.AUDIO_CUES.includes(c.type) && c.intensity >= 0 && c.intensity <= 1));
  assert.ok(cues.some(c => c.type === 'kick') && cues.some(c => c.type === 'whistle'));
  assert.equal(s.audioCues.length, 0, 'drain empties the queue');
});

test('substitutions and offside line work', () => {
  const s = M.createMatch({ seed: 42 });
  const tired = s.teams.red.players.find(p => p.role === 'LW');
  const record = M.makeSubstitution(s, 'red', tired.id);
  assert.ok(record && record.outId === tired.id);
  assert.equal(tired.onPitch, false);
  assert.equal(s.players.filter(p => p.onPitch).length, 22);

  // Push a striker beyond the second-last defender: offside.
  const striker = s.teams.red.players.find(p => p.role === 'ST');
  striker.x = 97; striker.y = 32;
  assert.equal(M.checkOffside(s, striker), true);
  striker.x = 40;
  assert.equal(M.checkOffside(s, striker), false);
});
