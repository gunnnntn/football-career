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
  assert.equal(state.stats.teknik, before + 3);
  assert.equal(state.flags.sukaBola, true);
  assert.ok(r.reply.includes('nendang'));
  assert.ok(L.npcRemembers(state.npcs.ibu, 'sukaBola'));
  state.stats.teknik = 99;
  L.applyChoice(state, 'baby-first-kick', 'baby-first-kick-1');
  assert.equal(state.stats.teknik, 100, 'clamped at 100');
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
