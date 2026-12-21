// Tests for src/life.js — run: node --test src/life.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const L = require('./life.js');

test('11 life stages in order, gradual unlocks accumulate', () => {
  assert.deepEqual(L.STAGES.map(s => s.id),
    ['baby','toddler','primary','junior','senior','academy','debut','pro','peak','veteran','retired']);
  assert.equal(L.isUnlocked('baby', 'transfer'), false);
  assert.equal(L.isUnlocked('pro', 'transfer'), true);
  assert.equal(L.isUnlocked('retired', 'cerita'), true); // early unlocks stay
  assert.ok(L.unlocksForStage('retired').length > L.unlocksForStage('baby').length);
  assert.equal(L.stageForAge(1).id, 'baby');
  assert.equal(L.stageForAge(9).id, 'primary');
  assert.equal(L.stageForAge(41).id, 'veteran'); // no hard 38 cap
});

test('>=80 choice events, every stage covered', () => {
  const c = L.eventCounts();
  assert.ok(c.total >= 80, `total=${c.total}`);
  for (const s of L.STAGES) assert.ok(c.byStage[s.id] >= 5, `${s.id}=${c.byStage[s.id]}`);
  const ids = new Set(L.EVENTS.map(e => e.id));
  assert.equal(ids.size, L.EVENTS.length, 'event ids unique');
});

test('required themes present (sacrifice/school/scout/release/relationship/media/money/injury/rumour/farewell)', () => {
  const cats = L.eventCounts().byCategory;
  for (const k of ['pengorbanan-ortu','sekolah','scout','trial','hubungan','media','uang','cedera','rumor','perpisahan','legacy'])
    assert.ok(cats[k] >= 1, `category ${k}`);
  assert.ok(L.EVENTS.some(e => e.id.includes('release')), 'academy release event');
  assert.ok(L.EVENTS.some(e => e.id.includes('comeback')), 'comeback event');
  const rumours = L.EVENTS.filter(e => e.truth != null);
  assert.ok(rumours.length >= 5, 'rumours with truth levels');
  assert.ok(new Set(rumours.map(e => L.rumourTruthLabel(e.truth).level)).size >= 4, 'varied truth levels');
});

test('every choice has non-empty effects with known stat keys', () => {
  for (const e of L.EVENTS) {
    assert.ok(e.choices.length >= 2, e.id);
    assert.ok(e.title && e.text, e.id);
    for (const ch of e.choices) {
      const keys = Object.keys(ch.fx);
      assert.ok(keys.length >= 1, `${e.id} choice "${ch.label}" has no fx`);
      for (const k of keys) assert.ok(L.STAT_KEYS.includes(k), `${e.id} unknown stat ${k}`);
    }
  }
});

test('no fasting-month reminder strings in life.js or ui.css', () => {
  // Built from parts so this test file itself stays clean of the literals.
  const banned = new RegExp(['ram' + 'adan', 'pua' + 'sa', 'sah' + 'ur', 'ber' + 'buka'].join('|'), 'i');
  for (const f of ['./life.js', './ui.css']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.ok(!banned.test(src), `${f} contains a banned reminder string`);
  }
});

test('applyChoice mutates stats, flags, NPC memory; clamps', () => {
  const state = { stats: L.defaultStats(), flags: {}, npcs: L.createNPCs({ ibu: 'Sari' }), turn: 0 };
  const before = state.stats.teknik;
  const r = L.applyChoice(state, 'baby-first-kick', 'baby-first-kick-1');
  assert.ok(state.stats.teknik > before, 'grows');
  assert.ok(state.stats.teknik <= L.statCapFor('baby', 'teknik'), 'baby cap binds');
  assert.equal(r.fxRaw.teknik, 3);
  assert.ok(r.fx.teknik > 0, 'effective fx applied (growth-scaled, cap-bound)');
  assert.equal(state.flags.sukaBola, true);
  assert.ok(r.reply.includes('nendang'));
  assert.ok(L.npcRemembers(state.npcs.ibu, 'sukaBola'));
  state.stats.teknik = 99; state.turn++;
  L.applyChoice(state, 'baby-first-kick', 'baby-first-kick-1');
  assert.equal(state.stats.teknik, 99, 'above cap: no further gain, not pulled down');
  assert.throws(() => L.applyChoice(state, 'nope', 'x'));
});

test('pickEvent cooldown: fresh first, no immediate repeat', () => {
  const state = { stage: 'primary', flags: {}, seen: {}, turn: 0 };
  const rng = L.mulberry32(42);
  const picked = [];
  for (let i = 0; i < 9; i++) { state.turn = i; picked.push(L.pickEvent(state, 'primary', rng).id); }
  assert.equal(new Set(picked).size, 9, 'all primary events before repeating');
  for (let i = 0; i < 20; i++) {
    state.turn = 9 + i;
    const id = L.pickEvent(state, 'primary', rng).id;
    assert.notEqual(id, picked[picked.length - 1], 'no back-to-back repeat');
    picked.push(id);
  }
});

test('dialogue variation + anti-repetition cooldown', () => {
  const npc = L.createNPCs({ teman: 'Bima', temanPersonality: 'lucu' }).teman;
  const rng = L.mulberry32(7);
  const lines = [];
  for (let i = 0; i < 30; i++) lines.push(L.dialogue(npc, { age: 16, mood: 'senang' }, rng).text);
  assert.ok(new Set(lines).size >= 12, `only ${new Set(lines).size} distinct lines`);
  for (let i = 1; i < lines.length; i++) assert.notEqual(lines[i], lines[i - 1], 'immediate repeat');
  // age bands change voice; every role/mood speaks
  for (const role of L.NPC_ROLES) {
    const n = L.makeNPC(role, role, 'hangat');
    for (const mood of ['senang','sedih','tegang','netral'])
      assert.ok(L.dialogue(n, { age: 25, mood }, L.mulberry32(3)).text.length > 5, `${role}/${mood}`);
  }
  assert.equal(L.ageBand(8), 'anak'); assert.equal(L.ageBand(16), 'remaja');
  assert.equal(L.ageBand(28), 'dewasa'); assert.equal(L.ageBand(40), 'veteran');
});

test('NPCs consistent: partner unmet at start, memory accumulates', () => {
  const npcs = L.createNPCs({ ayah: 'Budi', ibu: 'Sari' });
  assert.equal(npcs.pasangan.met, false);
  assert.equal(npcs.ayah.met, true);
  const aff = npcs.ayah.memory.affection;
  L.remember(npcs.ayah, 'janjiKeAyah', 6);
  assert.ok(npcs.ayah.memory.affection > aff);
  assert.ok(L.npcRemembers(npcs.ayah, 'janjiKeAyah'));
});

test('ancestry naming follows parents + birth country', () => {
  const rng = L.mulberry32(11);
  // Indonesian diaspora in England: surname must stay Indonesian (father),
  // given name may come from any of the three pools.
  for (let i = 0; i < 50; i++) {
    const n = L.ancestryName({ birthCountry: 'England', fatherOrigin: 'Indonesia', motherOrigin: 'Indonesia' }, rng);
    assert.ok(L.NAME_POOLS.Indonesia.family.includes(n.last), `surname ${n.last}`);
    assert.ok(n.full.includes(' '));
  }
  const local = L.ancestryName({ birthCountry: 'Japan', fatherOrigin: 'Japan', motherOrigin: 'Japan' }, L.mulberry32(5));
  assert.ok(L.NAME_POOLS.Japan.family.includes(local.last));
  assert.ok(L.NAME_POOLS.Japan.male.includes(local.first));
});

test('global rating display + league proven cap', () => {
  assert.equal(L.ratingDisplay(90, 93, 95).tier, 'Elite dunia');
  assert.equal(L.ratingDisplay(45, 70, 30).tier, 'Prospek akademi');
  assert.ok(L.provenCap(20) < L.provenCap(90), 'weak league caps lower');
  assert.ok(L.provenCap(20) <= 72, 'small league cannot prove world class');
  assert.ok(L.ratingDisplay(70, 80, 20).note.includes('Skala dunia'));
});

test('retirement projection: GK later, injuries earlier, not capped at 38', () => {
  const gk = L.retirementProjection({ age: 30, position: 'GK', injuries: 0, professionalism: 90, level: 85 });
  const fw = L.retirementProjection({ age: 30, position: 'FW', injuries: 6, professionalism: 40, level: 70 });
  assert.ok(gk.estimatedAge > 38, `GK ${gk.estimatedAge}`);
  assert.ok(fw.estimatedAge < gk.estimatedAge);
  assert.ok(gk.text.includes('bukan batas kaku 38'));
  assert.ok(gk.legacyPaths.length >= 1);
});

test('no 99 at debut: stage caps + diminishing returns across seeds', () => {
  const per = { baby:2, toddler:2, primary:3, junior:3, senior:3, academy:3, debut:2 };
  for (const mode of ['realistic', 'exhaustive']) {
    const teknik = [], mental = [];
    for (let seed = 0; seed < 80; seed++) {
      const st = { stats: L.defaultStats(), flags: {}, seen: {}, turn: 0, npcs: L.createNPCs({}) };
      const rng = L.mulberry32(seed * 7 + 1);
      for (const stage of Object.keys(per)) {
        const n = mode === 'realistic' ? per[stage] : 99;
        for (let i = 0; i < n; i++) {
          const ev = L.pickEvent(st, stage, rng); if (!ev) break;
          const ch = mode === 'realistic'
            ? ev.choices[Math.floor(rng() * ev.choices.length)]
            : ev.choices.slice().sort((a, b) =>
                ((b.fx.teknik||0)+(b.fx.mental||0)) - ((a.fx.teknik||0)+(a.fx.mental||0)))[0];
          st.turn++; L.applyChoice(st, ev.id, ch.id);
          assert.ok(st.stats.teknik <= L.statCapFor(stage, 'teknik') + 0.01,
            `${mode} seed${seed} ${stage} teknik ${st.stats.teknik}`);
        }
      }
      teknik.push(st.stats.teknik); mental.push(st.stats.mental);
    }
    teknik.sort((a,b)=>a-b); mental.sort((a,b)=>a-b);
    assert.ok(Math.max(...teknik) <= 68, `${mode} debut teknik max ${Math.max(...teknik)}`);
    assert.ok(Math.max(...mental) <= 68, `${mode} debut mental max ${Math.max(...mental)}`);
    if (mode === 'realistic') {
      assert.ok(teknik[40] >= 40 && teknik[40] <= 62, `realistic p50 teknik ${teknik[40]}`);
      assert.ok(teknik[76] <= 68, `realistic p95 teknik ${teknik[76]}`);
    }
  }
  // caps rise with stage; speed allowed highest young, mental later
  assert.ok(L.statCapFor('baby','teknik') < L.statCapFor('debut','teknik'));
  assert.ok(L.statCapFor('debut','kecepatan') > L.statCapFor('debut','teknik'));
  assert.ok(L.statCapFor('veteran','mental') >= L.statCapFor('peak','mental'));
  assert.ok(L.statCapFor('veteran','kecepatan') < L.statCapFor('peak','kecepatan'));
  assert.equal(L.diminishingFactor(68, 68), 0);
  assert.ok(L.diminishingFactor(40, 68) > L.diminishingFactor(64, 68));
});

test('unreachable events fixed: partner + comeback carryover, retired gating', () => {
  // Hub that only ever calls debut/pro: meet-partner must appear, then
  // partner events unlock.
  const st = { stats: L.defaultStats(), flags: {}, seen: {}, turn: 0, npcs: L.createNPCs({}) };
  const rng = L.mulberry32(9);
  let met = false, partnerEventAfter = false;
  for (let i = 0; i < 40 && !(met && partnerEventAfter); i++) {
    const ev = L.pickEvent(st, i < 12 ? 'debut' : 'pro', rng);
    assert.ok(ev, 'event available');
    if (ev.npc === 'pasangan' && ev.id !== 'senior-meet-partner') {
      assert.ok(met, 'partner event before meeting partner: ' + ev.id);
      partnerEventAfter = true;
    }
    st.turn++;
    L.applyChoice(st, ev.id, ev.choices[0].id);
    if (L.partnerMet(st)) met = true;
  }
  assert.ok(met, 'partner met via carryover');
  assert.ok(partnerEventAfter, 'partner events reachable after meeting');
  // Academy-only hub: release carries over, then comeback unlocks.
  const st2 = { stats: L.defaultStats(), flags: {}, seen: {}, turn: 0, npcs: L.createNPCs({}) };
  const rng2 = L.mulberry32(4);
  let sawRelease = false, sawComeback = false;
  for (let i = 0; i < 30 && !sawComeback; i++) {
    const ev = L.pickEvent(st2, 'academy', rng2);
    if (ev.id === 'senior-academy-release') sawRelease = true;
    if (ev.id === 'academy-comeback-release') { sawComeback = true; assert.ok(sawRelease); }
    st2.turn++;
    // choose the comeback path on release
    const ch = ev.id === 'senior-academy-release' ? ev.choices[0] : ev.choices[0];
    L.applyChoice(st2, ev.id, ch.id);
  }
  assert.ok(sawRelease && sawComeback, `release=${sawRelease} comeback=${sawComeback}`);
  // Retired state selects retired events regardless of age/stage arg.
  const st3 = { stats: L.defaultStats(), flags: {}, seen: {}, turn: 0, retired: true };
  assert.equal(L.pickEvent(st3, 'veteran', L.mulberry32(1)).stage, 'retired');
  assert.equal(L.stageForState({ retired: true }, 40).id, 'retired');
  assert.equal(L.stageForState({}, 40).id, 'veteran');
  // Age pooling covers overlapping stages.
  const st4 = { stats: L.defaultStats(), flags: {}, seen: {}, turn: 0 };
  const stagesSeen = new Set();
  const rng4 = L.mulberry32(12);
  for (let i = 0; i < 25; i++) { const ev = L.pickEventForAge(st4, 17, rng4); stagesSeen.add(ev.stage); st4.turn++; }
  assert.ok(stagesSeen.size >= 2, `age17 pools stages: ${[...stagesSeen]}`);
  const audit = L.auditReachability();
  assert.ok(audit.every(a => a.reachable), 'every gated event has a flag setter');
});

test('culture context parameterizes Indonesia-only props', () => {
  const id = L.renderText('Di posyandu naik angkot ke warung di gang {city}', { city: 'Bandung', country: 'Indonesia' });
  assert.ok(id.includes('posyandu') && id.includes('angkot'));
  const en = L.renderText('Di posyandu naik angkot ke warung di gang {city}, minum es teh', { city: 'Leeds', country: 'England' });
  assert.ok(!/posyandu|angkot|warung|es teh/.test(en), en);
  assert.ok(en.includes('Leeds'));
  const unknown = L.renderText('naik angkot', { country: 'Atlantis' });
  assert.ok(!unknown.includes('angkot'), 'unknown country is neutral, not Indonesia');
  assert.equal(L.stageLabel('junior', 'Indonesia'), 'SMP');
  assert.equal(L.stageLabel('junior', 'England'), 'Junior High');
  assert.ok(L.NAME_POOLS.Morocco && L.NAME_POOLS.Iceland);
  const n = L.ancestryName({ birthCountry: 'Atlantis' }, L.mulberry32(2));
  assert.ok(L.NAME_POOLS.International.family.includes(n.last));
});
