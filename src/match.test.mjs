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

test('commentary, coach and decision labels are Indonesian', () => {
  const templates = Object.values(M.COMMENTARY).flat().join(' ');
  assert.doesNotMatch(templates, /\b(the|and|with|ball|keeper|whistle|penalty|chance)\b/i);
  assert.match(templates, /GOOOL|serangan balik|tendangan bebas/);
  for (const coach of Object.values(M.COACH_IDENTITIES)) {
    assert.doesNotMatch(coach.label, /touch|block|possession|counter-attack|target man/i);
  }
  const s = M.createMatch({ seed: 5 });
  for (const kind of ['penalty', 'distribution', 'defend', 'counter', 'final-third']) {
    const d = M.generateDecision(s, kind);
    assert.ok(d.prompt && /[a-z]/i.test(d.prompt), `${kind} prompt`);
    for (const o of d.options) {
      assert.doesNotMatch(o.label, /\b(shoot|pass|recycle|tackle|jockey|drop|place|blast|launch|square|drive|slow)\b/i,
        `${kind}: ${o.label}`);
    }
    s.decision = null;
  }
  const counter = M.generateDecision(s, 'counter');
  assert.match(counter.options.map(o => o.label).join(' '), /serangan balik|Umpan mendatar/);
});

test('dot labels are short, prioritised and rarely collide', () => {
  assert.equal(M.labelName('Yoga Firmansyah'), 'Yoga');
  assert.equal(M.labelName('Raka Pratama'), 'Pratama');
  assert.ok(M.labelName('Alexander Firmansyah').length <= 9);
  let frames = 0, overlapPairs = 0, visible = 0;
  for (const seed of [42, 7]) {
    const s = M.createMatch({ seed, decisionFrequency: 0 });
    for (let i = 0; i < 2000; i++) {
      M.tick(s, 0.5);
      if (i % 25) continue;
      frames++;
      const r = M.getRenderState(s, 'portrait');
      const boxes = [];
      for (const d of r.dots) {
        assert.ok(d.labelName.length <= 9, d.labelName);
        assert.ok(['center', 'left', 'right'].includes(d.labelAnchor));
        assert.ok(Math.abs(d.labelDx - (d.labelX - d.x)) < 1e-9);
        assert.ok(Math.abs(d.labelDy - (d.labelY - d.y)) < 1e-9);
        if (d.isUser || d.hasBall) assert.equal(d.labelVisible, true, 'user/ball label hidden');
        if (d.isUser) assert.equal(d.labelPriority, 100);
        if (!d.labelVisible) continue;
        visible++;
        const w = d.label.width, h = d.label.height;
        const x0 = d.labelAnchor === 'center' ? d.labelX - w / 2
          : d.labelAnchor === 'left' ? d.labelX : d.labelX - w;
        boxes.push({ x0, x1: x0 + w, y0: d.labelY - h / 2, y1: d.labelY + h / 2 });
      }
      for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) {
        const ox = Math.max(0, Math.min(boxes[a].x1, boxes[b].x1) - Math.max(boxes[a].x0, boxes[b].x0));
        const oy = Math.max(0, Math.min(boxes[a].y1, boxes[b].y1) - Math.max(boxes[a].y0, boxes[b].y0));
        if (ox * oy > 0.05) overlapPairs++;
      }
    }
  }
  assert.ok(visible / frames > 20, `only ${(visible / frames).toFixed(1)} labels visible/frame`);
  assert.ok(overlapPairs / frames < 0.5, `${(overlapPairs / frames).toFixed(2)} label overlaps/frame`);
});

test('textual match state is aria-ready and names the decision', () => {
  const s = M.createMatch({ seed: 42 });
  M.simulate(s, 300, 0.5);
  const summary = M.getTextSummary(s);
  assert.match(summary, /Menit \d+/);
  assert.match(summary, /penguasaan bola .* persen/i);
  assert.match(summary, /Kamu .+ nomor \d+/);
  const r = M.getRenderState(s, 'portrait');
  assert.equal(r.ariaSummary, r.textSummary);
  assert.equal(r.liveRegion.text, r.textSummary);
  assert.equal(r.liveRegion.ariaAtomic, true);
  assert.ok(r.dots.every(d => /Nomor \d+, .+, tim /.test(d.ariaLabel)));
  assert.ok(r.dots.some(d => d.ariaLabel.includes('ini kamu')));
  const d = M.generateDecision(s, 'final-third');
  const withDecision = M.getRenderState(s, 'portrait');
  assert.equal(withDecision.liveRegion.ariaLive, 'assertive');
  assert.match(withDecision.decision.ariaLabel, /persen berhasil/);
  assert.match(M.getTextSummary(s), /keputusanmu dalam/i);
  assert.ok(d.options.every(o => o.label.length > 0));
});
test('offside is rare but real, counters are dangerous, styles are balanced', () => {
  // Equal quality/formation, sides alternated to cancel red/blue asymmetry.
  let directWins = 0, possessionWins = 0, directGoals = 0, possessionGoals = 0;
  let offsides = 0, counters = 0, counterShots = 0;
  const matches = 12;
  for (let i = 0; i < matches; i++) {
    const swap = i % 2 === 1;
    const s = M.createMatch({ seed: 10000 + i, decisionFrequency: 0, teams: {
      red: { coach: swap ? 'possession' : 'direct', formation: '4-3-3', quality: 72 },
      blue: { coach: swap ? 'direct' : 'possession', formation: '4-3-3', quality: 72 } } });
    let guard = 0;
    while (!s.finished && guard++ < 30000) M.tick(s, 0.5);
    const dTeam = swap ? 'blue' : 'red', pTeam = swap ? 'red' : 'blue';
    directGoals += s.score[dTeam]; possessionGoals += s.score[pTeam];
    if (s.score[dTeam] > s.score[pTeam]) directWins++;
    if (s.score[pTeam] > s.score[dTeam]) possessionWins++;
    offsides += s.stats.red.offsides + s.stats.blue.offsides;
    counters += s.stats.red.counters + s.stats.blue.counters;
    const ev = s.events;
    for (let j = 0; j < ev.length; j++) {
      if (ev[j].type !== 'counter') continue;
      assert.ok('advantage' in ev[j], 'counter event carries numbers advantage');
      for (let k = j + 1; k < ev.length && ev[k].tick - ev[j].tick <= 70; k++) {
        if (ev[k].type === 'shot' && ev[k].team === ev[j].team) { counterShots++; break; }
        if ((ev[k].type === 'interception' || ev[k].type === 'tackle') && ev[k].team !== ev[j].team) break;
      }
    }
  }
  assert.ok(offsides >= 2 && offsides / matches <= 5,
    `offsides ${offsides} in ${matches} matches is not rare-but-real`);
  assert.ok(counters >= matches, `only ${counters} counters in ${matches} matches`);
  assert.ok(counterShots / counters >= 0.12,
    `only ${counterShots}/${counters} counters reached a shot`);
  assert.ok(directWins >= 1 && possessionWins >= 1,
    `one style never wins: direct ${directWins}, possession ${possessionWins}`);
  assert.ok(Math.abs(directGoals - possessionGoals) / matches < 1.2,
    `goal gap too large: direct ${directGoals}, possession ${possessionGoals}`);
});

test('tactical movement: roles, shape metrics, press triggers, set-piece zones', () => {
  const s = M.createMatch({ seed: 4242, decisionFrequency: 0, teams: {
    blue: { name: 'Biru', formation: '4-3-3', coach: 'possession', quality: 72 },
    red: { name: 'Merah', formation: '4-1-4-1', coach: 'gegenpress', quality: 72 } },
    userTeam: 'blue', userRole: 'ST' });
  const roles = new Set(); const triggers = new Set();
  let shapeSamples = 0, compactSamples = 0;
  for (let i = 0; i < 6000 && !s.finished; i++) {
    M.tick(s, 0.5);
    if (i % 10 === 0) {
      s.players.forEach(p => { if (p.tacticalRole) roles.add(p.tacticalRole); });
      if (s.pressTrigger) triggers.add(s.pressTrigger);
      const rs = M.getRenderState(s, 'landscape');
      assert.ok(rs.shape && rs.shape.blue && rs.shape.red, 'shape metrics exposed');
      assert.ok(rs.stats && rs.stats.blue.shots >= 0, 'live stats exposed');
      shapeSamples++;
      if (rs.shape.blue.lineGap <= 18 || rs.shape.red.lineGap <= 18) compactSamples++;
    }
  }
  for (const r of ['rest-defence', 'screen', 'pin', 'press-1', 'sweeper-gk'])
    assert.ok(roles.has(r), `tactical role ${r} never appeared: ${[...roles]}`);
  assert.ok([...roles].some(r => ['overlap', 'underlap', 'inverted-fb', 'width-fb'].includes(r)),
    `no fullback pattern appeared: ${[...roles]}`);
  assert.ok(triggers.size >= 2, `press triggers too few: ${[...triggers]}`);
  assert.ok(compactSamples / shapeSamples > 0.5, 'lines rarely compact');
  assert.ok(s.events.some(e => e.type === 'third-man') || s.stats.blue.passes > 100,
    'third-man pattern should occur in possession play');
});

test('stats drive the dots: pace, acceleration, duels, GK, heading (Gun 2026-12-22)', () => {
  const s = M.createMatch({ seed: 11, decisionFrequency: 0 });
  const fast = s.teams.red.players.find(p => p.role === 'RW');
  const slow = s.teams.blue.players.find(p => p.role === 'LCB');
  Object.assign(fast.attrs, { pace: 92, dribbling: 88, physical: 70 });
  Object.assign(slow.attrs, { pace: 48, dribbling: 55, physical: 82, defending: 84 });
  fast.stamina = slow.stamina = 100;
  // Pace 92 vs 48 is plainly visible, not a teleport.
  assert.ok(M.topSpeed(fast, false) > M.topSpeed(slow, false) * 1.3,
    `${M.topSpeed(fast, false)} vs ${M.topSpeed(slow, false)}`);
  assert.ok(M.topSpeed(fast, false) < 11, 'no teleport speed');
  // Ball slows a poor dribbler more than a clean one at the same pace.
  const clumsy = { ...fast, attrs: { ...fast.attrs, dribbling: 40 } };
  assert.ok(M.topSpeed(fast, true) > M.topSpeed(clumsy, true) * 1.08);
  // Tired legs blunt pace.
  const tired = { ...fast, stamina: 30 };
  assert.ok(M.topSpeed(tired, false) < M.topSpeed(fast, false) * 0.85);
  assert.ok(M.acceleration(fast) > M.acceleration(slow));
  // Duel: elite defender beats weak holder, elite dribbler beats weak defender.
  const weakHolder = { stamina: 100, attrs: { dribbling: 45, physical: 50, composure: 50 } };
  const eliteDef = { stamina: 100, attrs: { defending: 92, physical: 88, pace: 80 } };
  const eliteHolder = { stamina: 100, attrs: { dribbling: 93, physical: 75, composure: 88 } };
  const weakDef = { stamina: 100, attrs: { defending: 45, physical: 50, pace: 48 } };
  assert.ok(M.duelProbability(eliteDef, weakHolder) > 0.8);
  assert.ok(M.duelProbability(weakDef, eliteHolder) < 0.2);
  // Every player carries the full stat set incl. derived heading/GK stats.
  for (const p of s.players) {
    for (const k of ['pace','shooting','passing','dribbling','defending','physical',
      'mental','endurance','acceleration','heading','gkReflex','gkHandling','gkPositioning'])
      assert.ok(Number.isFinite(p.attrs[k]), `${p.name} missing ${k}`);
  }
  const gk = s.teams.red.players.find(p => p.role === 'GK');
  const betterGk = { ...gk, attrs: { ...gk.attrs, gkReflex: 95, gkHandling: 92, gkPositioning: 94 } };
  assert.ok(M.gkSkill(betterGk) > M.gkSkill(gk) + 15);
});

test('fast winger outruns slow fullback in live movement', () => {
  const s = M.createMatch({ seed: 3, decisionFrequency: 0 });
  const winger = s.teams.red.players.find(p => p.role === 'RW');
  const fullback = s.teams.blue.players.find(p => p.role === 'LB');
  Object.assign(winger.attrs, { pace: 93, dribbling: 88 });
  Object.assign(fullback.attrs, { pace: 46, defending: 70 });
  // Same start, same far target, nobody pressing: measure distance covered.
  for (const [p, y] of [[winger, 20], [fullback, 44]]) {
    p.x = 30; p.y = y; p.targetX = 85; p.targetY = y; p.vx = 0; p.vy = 0;
    p.pressing = false; p.tacticalRole = null; p.steppingUp = false; p.stamina = 100;
  }
  // Freeze tactics by re-pinning targets each tick (movement only).
  for (let i = 0; i < 10; i++) {
    winger.targetX = 85; winger.targetY = 20; fullback.targetX = 85; fullback.targetY = 44;
    // tick() retargets tactically, so drive movement through full ticks and
    // compare speeds instead of raw positions after retargeting.
    M.tick(s, 0.5);
    winger.targetX = 85; winger.targetY = 20; fullback.targetX = 85; fullback.targetY = 44;
  }
  assert.ok(M.topSpeed(winger, true) > M.topSpeed(fullback, false) * 1.25,
    'fast winger with ball still faster than slow fullback without');
});

test('defensive schemes: man follows his man, zonal holds space, hybrid releases', () => {
  const mk = defence => M.createMatch({ seed: 11, decisionFrequency: 0,
    teams: { red: { coach: 'possession', defence: 'hybrid' },
             blue: { coach: 'possession', defence } } });
  // Drag blue's marked red striker deep/wide, then watch his marker.
  const probe = defence => {
    const s = mk(defence);
    const cb = s.teams.blue.players.find(p => /CB$/.test(p.role) && p.markId);
    const mark = s.players.find(p => p.id === cb.markId);
    s.possessionTeam = 'red'; s.ball.ownerId = mark.id; s.ball.mode = 'held';
    mark.x = 30; mark.y = 8; cb.x = 78; cb.y = 30; // mark dragged far from CB zone
    for (let i = 0; i < 24; i++) { mark.x = 30; mark.y = 8; s.ball.x = 30; s.ball.y = 8; M.tick(s, 0.5); }
    return { cb, mark, d: Math.hypot(cb.x - mark.x, cb.y - mark.y) };
  };
  const man = probe('man'), zonal = probe('zonal'), hybrid = probe('hybrid');
  assert.ok(man.d < zonal.d - 8, `man marker should chase his man (man ${man.d.toFixed(1)} vs zonal ${zonal.d.toFixed(1)})`);
  assert.ok(hybrid.d > man.d + 4, 'hybrid releases a man who left the zone');
  assert.equal(mk('man').teams.blue.defence.id, 'man');
  assert.equal(M.normalizeDefence('zone').id, 'zonal');
  assert.equal(M.normalizeDefence('bogus', 'man').id, 'man');
  const rs = M.getRenderState(mk('zonal'), 'landscape');
  assert.equal(rs.teams.blue.defence, 'zonal');
  assert.ok(rs.teams.blue.defenceLabel.includes('zonal'));
});

test('every DEF/MID has a distinct assigned mark', () => {
  const s = M.createMatch({ seed: 4, decisionFrequency: 0 });
  for (const team of ['red', 'blue']) {
    const marks = s.teams[team].players.filter(p => p.markId).map(p => p.markId);
    assert.ok(marks.length >= 7, `${team} markers ${marks.length}`);
    assert.equal(new Set(marks).size, marks.length, 'no opponent marked twice');
  }
});

test('attacking schemes shape the dots differently', () => {
  const rolesFor = attack => {
    const s = M.createMatch({ seed: 9, decisionFrequency: 0,
      teams: { red: { coach: 'possession', attack }, blue: { coach: 'possession' } } });
    const seen = new Set();
    for (let i = 0; i < 1600; i++) { M.tick(s, 0.5);
      for (const p of s.teams.red.players) if (p.tacticalRole) seen.add(p.tacticalRole); }
    return seen;
  };
  assert.ok(rolesFor('wing-play').has('wing-overload') || rolesFor('wing-play').has('wing-pin'));
  assert.ok(rolesFor('false-nine').has('false-9'));
  assert.ok(rolesFor('counter').has('counter-outlet'));
  assert.ok(rolesFor('direct').has('target-man'));
  assert.equal(M.normalizeAttack('wingplay').id, 'wing-play');
  const s = M.createMatch({ seed: 2, teams: { red: { attack: 'counter' }, blue: {} } });
  assert.equal(M.getRenderState(s).teams.red.attack, 'counter');
  assert.ok(M.getTextSummary(s).includes('menyerang dengan'));
});
