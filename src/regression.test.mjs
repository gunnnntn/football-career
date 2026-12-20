// Regression tests for the 2026-12-21 deep QA bug-fix pass.
import assert from 'node:assert';
import { createRequire } from 'node:module';
const req = createRequire(import.meta.url);
const db = req('./db.js');
const F = req('./career.js');
const M = req('./match.js');
const L = req('./life.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('ok -', m); };

// Database
const gen = db.players.filter(p => p.generated);
ok(gen.every(p => p.peak <= p.potential), 'generated peak <= potential');
ok(Math.max(...gen.map(p => p.rating)) <= 86, 'generated rating cap 86');
ok(gen.filter(p => p.pos === 'GK').length / gen.length < 0.16, 'GK share sane');
ok(db.nationalPool('ID').slice(0, 5).every(p => !p.generated), 'Indonesia pool top5 real');
ok(db.playersByClub('arsenal-eng1').some(p => !p.generated), 'real players linked by clubId');
ok(db.searchPlayers('Ødegaard', 3)[0].name.includes('Odegaard'), 'search folds ø');
ok(db.searchPlayers('Son', 3)[0].name === 'Son Heung-min', 'search Son relevance');
ok(db.searchPlayers('ID', 3).every(p => p.nationality === 'ID'), 'search ID = nationality');
ok(db.searchPlayers('a', -1).length === 0, 'search limit clamped');
ok(db.competitions.filter(c => c.name === 'UEFA Europa League').length === 1, 'no duplicate Europa League');
ok(db.nationalPool('WAL').length === db.nationalPool('WL').length, 'WAL alias pool');
const persib = db.playersByClub(db.clubs.find(c => c.name === 'Persib Bandung').id).filter(p => p.generated);
const surnames = {}; persib.forEach(p => { const s = p.name.split(' ').at(-1); surnames[s] = (surnames[s] || 0) + 1; });
ok(Math.max(...Object.values(surnames)) <= 2, 'no surname pile-up in a squad');

// Career
const persibId = db.clubs.find(c => c.name === 'Persib Bandung').id;
let c = F.createCareer({ name: 'Tes', age: 20, position: 'ST', country: 'Indonesia', rating: 60, potential: 80, clubId: persibId }, db, { seed: 7, startYear: 2026 });
let contractOk = true;
for (let i = 0; i < 8; i++) { const r = F.simulateSeason(c, { autoAcceptTransfer: true }); if (r.contractYearsLeft < 0) contractOk = false; }
ok(contractOk, 'contract never negative');
assert.throws(() => F.acceptTransfer(c, { id: 'stale-xyz' })); n++; console.log('ok - stale offer throws');
const old = F.deserializeCareer(JSON.stringify({ version:1, player: { name: 'Lama', age: 30, position: 'CM', rating: 60, potential: 70, clubId: persibId }, seasonYear: 2030 }), db);
ok(old && old.player.national && old.player.attributes, 'old save deserialize defaults');

// Match
for (const [role, want] of [['CB', ['LCB', 'RCB']], ['DM', ['LDM', 'RDM', 'CM']], ['AM', ['CAM', 'LAM', 'RAM', 'LCM', 'RCM']]]) {
  const m = M.createMatch({ seed: 1, teams: { blue: { name: 'B', formation: '4-3-3' }, red: { name: 'R', formation: '4-2-3-1' } }, userTeam: 'blue', userRole: role });
  ok(want.includes(m.players.find(p => p.isUser).role), role + ' role mapping');
}
const crash = M.createMatch({ seed: 2689, teams: { blue: { name: 'B', formation: '4-3-3' }, red: { name: 'R', formation: '4-2-3-1' } }, userTeam: 'blue', userRole: 'CB' });
M.simulate(crash, 20000, 0.5);
ok(crash.finished, 'seed 2689 match finishes (no kickoff crash)');

// Life
const npcs = L.createNPCs({ father: 'Bapak Tes', mother: 'Ibu Tes' });
ok(JSON.stringify(npcs).includes('Bapak Tes'), 'NPC father alias wired');
console.log('\n' + n + ' regression tests passed');
