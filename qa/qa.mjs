#!/usr/bin/env node
/**
 * Football Career — QA / balance harness (child 5/5).
 *
 * Loads src/db.js, src/career.js, src/match.js, src/life.js in Node via vm
 * (browser globals, CommonJS and simple ESM syntax are all tolerated),
 * then runs database, naming, 100-career balance, match, life-event,
 * pacing, save-roundtrip and static index.html checks.
 *
 * Degrades gracefully: a missing/broken module is a clear FAIL entry,
 * every other section still runs. Exit code 1 if any FAIL, else 0.
 *
 * Usage: node qa/qa.mjs [--careers 100] [--seed 12345] [--json]
 * Env:   QA_KEY_MATCHES_PER_SEASON, QA_DECISIONS_PER_MATCH (pacing model)
 *
 * The preferred module API contract is documented in qa/README-QA.md.
 * Where the real API differs, this harness discovers functions/arrays by
 * name pattern instead of hard-coding one shape, and prints what it found
 * so the coordinator can wire an adapter if a section cannot run.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const argVal = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const N_CAREERS = Math.max(1, parseInt(argVal('--careers', '100'), 10) || 100);
const BASE_SEED = parseInt(argVal('--seed', '20261221'), 10) || 20261221;
const JSON_OUT = argv.includes('--json');
const N_MATCHES = Math.max(1, parseInt(argVal('--matches', '30'), 10) || 30);

/* ---------------- result bookkeeping ---------------- */
const results = [];
function record(status, section, name, detail = '') {
  results.push({ status, section, name, detail: String(detail) });
  if (!JSON_OUT) {
    const tag = { PASS: 'PASS', WARN: 'WARN', FAIL: 'FAIL', SKIP: 'SKIP', INFO: 'INFO' }[status];
    console.log(`[${tag}] ${section} :: ${name}${detail ? ' — ' + detail : ''}`);
  }
}
const pass = (s, n, d) => record('PASS', s, n, d);
const warn = (s, n, d) => record('WARN', s, n, d);
const fail = (s, n, d) => record('FAIL', s, n, d);
const skip = (s, n, d) => record('SKIP', s, n, d);
const info = (s, n, d) => record('INFO', s, n, d);
function section(title) { if (!JSON_OUT) console.log(`\n=== ${title} ===`); }
async function guard(sec, name, fn) {
  try { return await fn(); }
  catch (e) { fail(sec, name, `threw: ${e && e.message ? e.message : e}`); return undefined; }
}

/* ---------------- small stats helpers ---------------- */
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const nums = (a) => a.filter(isNum).sort((x, y) => x - y);
function pct(a, p) {
  const s = nums(a); if (!s.length) return null;
  const i = Math.min(s.length - 1, Math.max(0, Math.floor((p / 100) * s.length)));
  return s[i];
}
const median = (a) => pct(a, 50);
const mean = (a) => { const s = nums(a); return s.length ? s.reduce((x, y) => x + y, 0) / s.length : null; };
const fmt = (v, d = 1) => (v === null || v === undefined || Number.isNaN(v) ? 'n/a' : Number(v).toFixed(d));
function distLine(label, a, d = 1) {
  const s = nums(a);
  if (!s.length) return `${label}: no data`;
  return `${label}: n=${s.length} min=${fmt(s[0], d)} p10=${fmt(pct(s, 10), d)} ` +
    `median=${fmt(median(s), d)} p90=${fmt(pct(s, 90), d)} max=${fmt(s[s.length - 1], d)} mean=${fmt(mean(s), d)}`;
}
function groupBy(items, keyFn) {
  const m = new Map();
  for (const it of items) { const k = keyFn(it); if (k === null || k === undefined) continue;
    if (!m.has(k)) m.set(k, []); m.get(k).push(it); }
  return m;
}

/* ---------------- seeded RNG (injected as sandbox Math.random) ---------------- */
let rngState = BASE_SEED >>> 0;
function setSeed(n) { rngState = (n >>> 0) || 1; }
function seededRandom() { // mulberry32
  rngState = (rngState + 0x6D2B79F5) >>> 0;
  let t = rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/* ---------------- module loading (vm, tolerant) ---------------- */
const MODULE_FILES = ['db', 'life', 'match', 'career']; // dependency order
const registry = {};   // basename -> merged exports/globals object
const moduleText = {}; // basename -> source text (for static greps)
const moduleState = {}; // basename -> 'ok' | 'missing' | 'error'

function stubElement() {
  const el = {
    style: {}, dataset: {}, children: [], classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener() {}, removeEventListener() {}, appendChild() {}, remove() {},
    setAttribute() {}, getAttribute: () => null, querySelector: () => stubElement(),
    querySelectorAll: () => [], getContext: () => new Proxy({}, { get: () => () => {} }),
    textContent: '', innerHTML: '', value: '', width: 360, height: 640,
  };
  return el;
}
function makeSandbox() {
  const store = new Map();
  const sandbox = {
    console, setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {},
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    navigator: { userAgent: 'football-career-qa', language: 'id' },
    location: { href: 'file:///qa/index.html', search: '', hash: '' },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(String(k), String(v)),
      removeItem: (k) => store.delete(k), clear: () => store.clear(),
      key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; },
      _store: store,
    },
    document: {
      getElementById: () => stubElement(), querySelector: () => stubElement(),
      querySelectorAll: () => [], createElement: () => stubElement(),
      body: stubElement(), head: stubElement(), documentElement: stubElement(),
      addEventListener() {}, title: '',
    },
    fetch: () => Promise.reject(new Error('offline: fetch disabled in QA')),
    AudioContext: undefined, webkitAudioContext: undefined,
    __sibling: (name) => registry[name] || {},
    require: (p) => registry[path.basename(String(p)).replace(/\.m?js$/, '')] || {},
  };
  const seededMath = {};
  for (const k of Object.getOwnPropertyNames(Math)) seededMath[k] = Math[k];
  seededMath.random = seededRandom;
  sandbox.Math = seededMath;
  sandbox.window = sandbox; sandbox.self = sandbox; sandbox.globalThis = sandbox;
  sandbox.addEventListener = () => {}; sandbox.removeEventListener = () => {};
  return sandbox;
}

/** Crude ESM -> CJS transform so plain `export` modules load under vm. */
function transformEsm(code) {
  const exported = [];
  code = code.replace(/^\s*import\s+([A-Za-z_$][\w$]*)\s*,\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"];?/gm,
    (_, def, names, src) => `const ${def}=__sibling('${path.basename(src).replace(/\.m?js$/, '')}').default||__sibling('${path.basename(src).replace(/\.m?js$/, '')}');` +
      `const {${names.replace(/(\w+)\s+as\s+(\w+)/g, '$1:$2')}}=__sibling('${path.basename(src).replace(/\.m?js$/, '')}');`);
  code = code.replace(/^\s*import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"];?/gm,
    (_, names, src) => `const {${names.replace(/(\w+)\s+as\s+(\w+)/g, '$1:$2')}}=__sibling('${path.basename(src).replace(/\.m?js$/, '')}');`);
  code = code.replace(/^\s*import\s*\*\s*as\s+([A-Za-z_$][\w$]*)\s*from\s*['"]([^'"]+)['"];?/gm,
    (_, ns, src) => `const ${ns}=__sibling('${path.basename(src).replace(/\.m?js$/, '')}');`);
  code = code.replace(/^\s*import\s+([A-Za-z_$][\w$]*)\s+from\s*['"]([^'"]+)['"];?/gm,
    (_, def, src) => `const ${def}=__sibling('${path.basename(src).replace(/\.m?js$/, '')}').default||__sibling('${path.basename(src).replace(/\.m?js$/, '')}');`);
  code = code.replace(/^\s*import\s*['"][^'"]+['"];?/gm, '');
  code = code.replace(/^\s*export\s+default\s+/gm, 'module.exports.default = ');
  code = code.replace(/^\s*export\s*\{([^}]*)\};?/gm, (_, names) =>
    names.split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
      const m = s.match(/^(\w+)\s+as\s+(\w+)$/);
      return m ? `module.exports.${m[2]}=${m[1]};` : `module.exports.${s}=${s};`;
    }).join('\n'));
  code = code.replace(/^\s*export\s+(async\s+function|function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/gm,
    (_, kind, name) => { exported.push(name); return `${kind} ${name}`; });
  code = code.replace(/^\s*export\s*\*\s*from\s*['"][^'"]+['"];?/gm, '');
  if (exported.length) {
    code += '\n' + exported.map((n) => `try{module.exports.${n}=${n};}catch(e){}`).join('\n');
  }
  return code;
}

function loadModule(name) {
  const file = path.join(ROOT, 'src', `${name}.js`);
  if (!fs.existsSync(file)) {
    moduleState[name] = 'missing'; registry[name] = {};
    fail('modules', `src/${name}.js exists`, 'MISSING — section(s) depending on it will FAIL/SKIP');
    return null;
  }
  const raw = fs.readFileSync(file, 'utf8');
  moduleText[name] = raw;
  const sandbox = makeSandbox();
  sandbox.module = { exports: {} };
  sandbox.exports = sandbox.module.exports;
  const before = new Set(Object.keys(sandbox));
  try {
    vm.createContext(sandbox);
    vm.runInContext(transformEsm(raw), sandbox, { filename: `src/${name}.js`, timeout: 10000 });
  } catch (e) {
    moduleState[name] = 'error'; registry[name] = {};
    fail('modules', `src/${name}.js loads in Node vm`, `threw: ${e.message}`);
    return null;
  }
  const merged = {};
  for (const k of Object.keys(sandbox)) {
    if (!before.has(k) && !['module', 'exports'].includes(k)) merged[k] = sandbox[k];
  }
  Object.assign(merged, sandbox.module.exports || {});
  if (merged.default && typeof merged.default === 'object') Object.assign(merged, merged.default);
  // Common namespace globals: FC, FootballCareer, Game, DB, Career, Match, Life…
  for (const ns of ['FC', 'FootballCareer', 'Game', 'DB', 'Career', 'Match', 'Life', 'FCDB', 'FCCareer', 'FCMatch', 'FCLife']) {
    if (merged[ns] && typeof merged[ns] === 'object') Object.assign(merged, merged[ns]);
  }
  if (raw.trim().length < 50 || Object.keys(merged).length === 0) {
    moduleState[name] = 'error'; registry[name] = {};
    fail('modules', `src/${name}.js loads in Node vm`, `file present but effectively empty (${raw.length} bytes, no exports) — still being written?`);
    return null;
  }
  merged.__sandbox = sandbox;
  registry[name] = merged;
  moduleState[name] = 'ok';
  const keys = Object.keys(merged).filter((k) => !k.startsWith('__'));
  pass('modules', `src/${name}.js loads in Node vm`,
    `${(raw.length / 1024).toFixed(1)} KB, ${keys.length} exported/global names: ${keys.slice(0, 24).join(', ')}${keys.length > 24 ? ', …' : ''}`);
  return merged;
}

/* ---------------- generic API discovery ---------------- */
function walk(root, maxDepth = 4) {
  const out = []; const seen = new WeakSet();
  (function rec(obj, p, depth) {
    if (!obj || typeof obj !== 'object' || seen.has(obj) || depth > maxDepth) return;
    seen.add(obj); out.push({ path: p, obj });
    for (const k of Object.keys(obj)) {
      if (k.startsWith('__')) continue;
      try { rec(obj[k], p ? `${p}.${k}` : k, depth + 1); } catch { /* getter threw */ }
    }
  })(root, '', 0);
  return out;
}
function findFns(roots, pattern) {
  const found = [];
  for (const [label, root] of Object.entries(roots)) {
    if (!root) continue;
    for (const { path: p, obj } of walk(root, 3)) {
      for (const k of Object.keys(obj)) {
        if (k.startsWith('__')) continue;
        let v; try { v = obj[k]; } catch { continue; }
        if (typeof v === 'function' && pattern.test(k)) found.push({ label, path: p ? `${p}.${k}` : k, name: k, fn: v, owner: obj });
      }
    }
  }
  // De-duplicate identical function references, prefer shortest path.
  const byFn = new Map();
  for (const f of found) if (!byFn.has(f.fn) || f.path.length < byFn.get(f.fn).path.length) byFn.set(f.fn, f);
  return [...byFn.values()];
}
function findCollections(roots, pattern) {
  const found = [];
  for (const [label, root] of Object.entries(roots)) {
    if (!root) continue;
    for (const { path: p, obj } of walk(root, 4)) {
      for (const k of Object.keys(obj)) {
        if (k.startsWith('__') || !pattern.test(k)) continue;
        let v; try { v = obj[k]; } catch { continue; }
        if (Array.isArray(v)) found.push({ label, path: p ? `${p}.${k}` : k, name: k, items: v });
        else if (v && typeof v === 'object') {
          const vals = Object.values(v);
          if (vals.length && vals.every((x) => x && typeof x === 'object'))
            found.push({ label, path: p ? `${p}.${k}` : k, name: k, items: vals, keyed: true });
        }
      }
    }
  }
  return found.sort((a, b) => b.items.length - a.items.length);
}
/** Case-insensitive shallow pick, also looking one level into player/character/summary/state. */
function pick(obj, keys) {
  if (!obj || typeof obj !== 'object') return undefined;
  const scopes = [obj, obj.player, obj.character, obj.summary, obj.state, obj.career, obj.profile, obj.totals, obj.records, obj.current]
    .filter((s) => s && typeof s === 'object');
  const lowers = scopes.map((scope) => {
    const lower = {};
    for (const k of Object.keys(scope)) lower[k.toLowerCase()] = scope[k];
    return lower;
  });
  for (const k of keys) for (const lower of lowers)
    if (lower[k.toLowerCase()] !== undefined) return lower[k.toLowerCase()];
  return undefined;
}
function tryCalls(fn, owner, argVariants) {
  let lastErr = null;
  for (const args of argVariants) {
    try {
      const r = fn.apply(owner, args);
      if (r !== undefined && r !== null) return { ok: true, value: r, args };
    } catch (e) { lastErr = e; }
  }
  return { ok: false, error: lastErr };
}
const nameOf = (x) => {
  if (!x) return null;
  if (typeof x === 'string') return x;
  const direct = pick(x, ['fullName', 'name', 'displayName']);
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  const first = pick(x, ['firstName', 'givenName', 'first']);
  const last = pick(x, ['lastName', 'surname', 'familyName', 'last']);
  if (first || last) return [first, last].filter(Boolean).join(' ').trim();
  return null;
};

/* ---------------- 1. database counts / sanity ---------------- */
const dbCollections = {};
function checkDatabase() {
  section('DATABASE');
  if (moduleState.db !== 'ok') { fail('database', 'database checks', 'src/db.js unavailable'); return; }
  const roots = { db: registry.db };
  const specs = [
    ['countries', /^(countries|country|nations)$/i, 10, 30],
    ['leagues', /^(leagues|league|divisions|competitions|tournaments)$/i, 5, 20],
    ['clubs', /^(clubs|club|teams)$/i, 20, 100],
    ['players', /^(players|playerPool|realPlayers|footballers)$/i, 0, 200],
    ['stadiums', /^(stadiums|stadium|venues)$/i, 0, 50],
    ['coaches', /^(coaches|coach|managers)$/i, 0, 50],
    ['nationalTeams', /^(nationalTeams|national_teams|nt)$/i, 0, 20],
    ['competitions', /^(competitions|competition|cups)$/i, 0, 10],
    ['academies', /^(academies|academy|youth|prospects|wonderkids|academyProspects|starChildren)$/i, 0, 50],
  ];
  for (const [label, pattern, failBelow, warnBelow] of specs) {
    const found = findCollections(roots, pattern);
    const best = found[0];
    dbCollections[label] = best || null;
    if (!best || best.items.length === 0) {
      (failBelow > 0 ? fail : warn)('database', `${label} present`, 'no non-empty collection found by name');
      continue;
    }
    const n = best.items.length;
    if (n < failBelow) fail('database', `${label} count`, `${n} at db.${best.path} (< ${failBelow})`);
    else if (n < warnBelow) warn('database', `${label} count`, `${n} at db.${best.path} (tiered-depth target >= ${warnBelow})`);
    else pass('database', `${label} count`, `${n} at db.${best.path}`);
    sanityCollection(label, best.items);
  }
  // Referential integrity: club -> league / country, when refs are present.
  refCheck('clubs->leagues', dbCollections.clubs, dbCollections.leagues, ['leagueId', 'league', 'divisionId', 'division', 'competitionId']);
  refCheck('clubs->countries', dbCollections.clubs, dbCollections.countries, ['countryId', 'country', 'nationId', 'nation']);
  refCheck('leagues->countries', dbCollections.leagues, dbCollections.countries, ['countryId', 'country', 'nationId', 'nation']);
  refCheck('players->clubs', dbCollections.players, dbCollections.clubs, ['clubId', 'club', 'teamId', 'team']);
}
function sanityCollection(label, items) {
  const objs = items.filter((x) => x && typeof x === 'object');
  if (objs.length !== items.length) { warn('database', `${label} entries are objects`, `${items.length - objs.length} non-object entries`); }
  if (!objs.length) return;
  const named = objs.filter((o) => nameOf(o)).length;
  if (named / objs.length < 0.9) warn('database', `${label} have names`, `${named}/${objs.length} named`);
  const ids = objs.map((o) => pick(o, ['id', 'code', 'slug'])).filter((v) => v !== undefined);
  if (ids.length) {
    const dup = ids.length - new Set(ids.map(String)).size;
    if (dup) fail('database', `${label} ids unique`, `${dup} duplicate id values`);
    else pass('database', `${label} ids unique`, `${ids.length} ids`);
  }
  const bad = (keys, lo, hi, what) => {
    const vals = objs.map((o) => pick(o, keys)).filter(isNum);
    if (!vals.length) return;
    const out = vals.filter((v) => v < lo || v > hi).length;
    if (out) warn('database', `${label} ${what} in [${lo},${hi}]`, `${out}/${vals.length} out of range (min ${fmt(Math.min(...vals))}, max ${fmt(Math.max(...vals))})`);
  };
  bad(['rating', 'overall', 'ovr', 'strength', 'quality', 'reputation'], 0, 100, 'rating/strength');
  bad(['age'], 8, 55, 'age');
  bad(['height', 'heightCm'], 130, 220, 'height(cm)');
  bad(['potential', 'pot'], 0, 100, 'potential');
  if (label === 'players' || label === 'academies') {
    const valid = /^(GK|DF|MF|FW|CB|LB|RB|LWB|RWB|WB|SW|CDM|DM|CM|CAM|AM|LM|RM|LW|RW|ST|CF|SS|goalkeeper|defender|midfielder|forward|striker|winger|fullback|centre-back|center-back)$/i;
    const pos = objs.map((o) => pick(o, ['position', 'pos', 'role'])).filter((v) => typeof v === 'string');
    const invalid = pos.filter((v) => !valid.test(v.trim()));
    if (pos.length && invalid.length) warn('database', `${label} positions valid`, `${invalid.length}/${pos.length} unrecognised, e.g. ${[...new Set(invalid)].slice(0, 5).join(', ')}`);
    else if (pos.length) pass('database', `${label} positions valid`, `${pos.length} checked`);
  }
  if (label === 'countries') {
    const withProfile = objs.filter((o) => pick(o, ['heightMean', 'avgHeight', 'height', 'skinTones', 'skinTone', 'names', 'namePool', 'firstNames', 'surnames', 'physical', 'profile', 'cities', 'capital']) !== undefined).length;
    if (withProfile / objs.length < 0.8)
      warn('database', 'countries carry physical/name profile', `only ${withProfile}/${objs.length} expose height/skin/name/city data (blueprint: every country needs a generation profile)`);
    else pass('database', 'countries carry physical/name profile', `${withProfile}/${objs.length}`);
  }
}
function refCheck(label, from, to, keys) {
  if (!from || !to) return;
  const targetIds = new Set();
  for (const t of to.items) {
    for (const v of [pick(t, ['id', 'code', 'slug']), nameOf(t)]) if (v !== undefined && v !== null) targetIds.add(String(v).toLowerCase());
  }
  let checked = 0, unresolved = 0; const examples = [];
  for (const item of from.items) {
    const ref = pick(item, keys);
    if (ref === undefined || ref === null) continue;
    const refVal = typeof ref === 'object' ? (pick(ref, ['id', 'code']) ?? nameOf(ref)) : ref;
    if (refVal === undefined || refVal === null) continue;
    checked++;
    if (!targetIds.has(String(refVal).toLowerCase())) { unresolved++; if (examples.length < 5) examples.push(String(refVal)); }
  }
  if (!checked) { info('database', label, 'no reference fields present to check'); return; }
  if (unresolved / checked > 0.2) fail('database', label, `${unresolved}/${checked} unresolved, e.g. ${examples.join(', ')}`);
  else if (unresolved) warn('database', label, `${unresolved}/${checked} unresolved, e.g. ${examples.join(', ')}`);
  else pass('database', label, `${checked} references resolve`);
}

/* ---------------- 2. ancestry naming sample ---------------- */
function countryNames() {
  const c = dbCollections.countries;
  if (c && c.items.length) {
    const names = c.items.map((o) => nameOf(o) || pick(o, ['code', 'id'])).filter(Boolean);
    if (names.length) return names;
  }
  return ['Indonesia', 'England', 'Brazil', 'Japan', 'Nigeria', 'Netherlands'];
}
function checkNaming() {
  section('ANCESTRY NAMING');
  const roots = { db: registry.db, career: registry.career, life: registry.life };
  const PRIORITY = ['ancestryName', 'generateName', 'childName', 'nameFrom', 'genParent',
    'generateParent', 'generateFamily', 'rollCharacter', 'createCharacter', 'npcName',
    'makeNPC', 'randomName', 'createPlayer', 'createCareer', 'newCareer', 'startCareer'];
  const candidates = findFns(roots,
    /^(ancestryName|genParent|generateParent|rollCharacter|createCharacter|generateCharacter|newCharacter|generateFamily|genFamily|childName|nameFrom|generateName|genName|npcName|makeNPC|randomName|createPlayer|newCareer|createCareer|startCareer|rollStart)$/i)
    .sort((a, b) => PRIORITY.indexOf(a.name) - PRIORITY.indexOf(b.name));
  if (!candidates.length) {
    fail('naming', 'naming/character generator found',
      'no genParent/rollCharacter/createCharacter/generateName-like function in db/career/life exports');
    return;
  }
  const countries = countryNames();
  const pickCountries = [...new Set([countries[0], 'Indonesia', 'England', countries[Math.floor(countries.length / 2)], countries[countries.length - 1]])]
    .filter((c) => countries.includes(c) || c === 'Indonesia' || c === 'England').slice(0, 4);
  let used = null; const samples = [];
  for (const cand of candidates) {
    samples.length = 0;
    setSeed(BASE_SEED + 12345); // one stream; reseeding per sample clusters first draws
    for (const country of pickCountries) {
      for (let i = 0; i < 8; i++) {
        const r = tryCalls(cand.fn, cand.owner, [
          [{ country, birthCountry: country, fatherOrigin: country, motherOrigin: country, seed: BASE_SEED + i }],
          [{ country, birthCountry: country, seed: BASE_SEED + i }],
          [country], [{ countryId: country }], [],
        ]);
        if (!r.ok) break;
        const nm = nameOf(r.value) || nameOf(pick(r.value, ['player', 'character', 'child']) || {});
        if (nm) samples.push({ country, name: nm, raw: r.value });
      }
      if (samples.length) { /* keep going across countries */ }
    }
    if (samples.length >= 8) { used = cand; break; }
  }
  if (!used) {
    fail('naming', 'generator returns named people',
      `tried ${candidates.map((c) => `${c.label}.${c.path}`).join(', ')} — none returned a name-shaped value`);
    return;
  }
  pass('naming', 'generator used', `${used.label}.${used.path}`);
  for (const s of samples.slice(0, 16)) {
    const father = pick(s.raw, ['father', 'dad']); const mother = pick(s.raw, ['mother', 'mom', 'mum']);
    const extra = [father && `father=${nameOf(father) || '?'}`, mother && `mother=${nameOf(mother) || '?'}`].filter(Boolean).join(' ');
    info('naming', `sample [${s.country}]`, `${s.name}${extra ? ' | ' + extra : ''}  <-- eyeball: does it fit birth country + parents' origins?`);
  }
  const names = samples.map((s) => s.name);
  const junk = names.filter((n) => /undefined|NaN|\[object|null/i.test(n) || n.trim().length < 2);
  if (junk.length) fail('naming', 'no junk names', junk.slice(0, 5).join(' | '));
  else pass('naming', 'no junk names', `${names.length} samples clean`);
  const uniqueRatio = new Set(names.map((n) => n.toLowerCase())).size / names.length;
  if (uniqueRatio < 0.6) warn('naming', 'name diversity', `unique ratio ${fmt(uniqueRatio, 2)} over ${names.length} samples (name pool too small / RNG not seeded per call?)`);
  else pass('naming', 'name diversity', `unique ratio ${fmt(uniqueRatio, 2)} over ${names.length} samples`);
  const byCountry = groupBy(samples, (s) => s.country);
  if (byCountry.size < 2) warn('naming', 'country actually changes names', 'only one country produced samples — generator may ignore country');
  // Diaspora probe: Indonesian parent, born in England (blueprint example).
  const probe = tryCalls(used.fn, used.owner, [
    [{ country: 'England', birthCountry: 'England', fatherOrigin: 'Indonesia', motherOrigin: 'England', fatherCountry: 'Indonesia', motherCountry: 'England' }],
    [{ country: 'England', parents: [{ origin: 'Indonesia' }, { origin: 'England' }] }],
  ]);
  if (probe.ok) {
    const nm = nameOf(probe.value) || nameOf(pick(probe.value, ['player', 'character', 'child']) || {});
    info('naming', 'diaspora probe (born England, Indonesian father)', nm ? `${nm}  <-- eyeball plausibility` : 'returned value without a readable name');
  } else {
    info('naming', 'diaspora probe', 'generator does not accept parent-origin arguments (fine if parents are generated internally — verify by eyeballing samples above)');
  }
}

/* ---------------- 3. 100 simulated careers: balance ---------------- */
function normalisePosition(raw) {
  if (!raw) return 'UNK';
  const s = String(raw).toUpperCase();
  if (/\bGK\b|GOALKEEPER|KEEPER/.test(s)) return 'GK';
  if (/\b(CB|LB|RB|LWB|RWB|DF|DEF)/.test(s)) return 'DF';
  if (/\b(CDM|DM|CM|CAM|AM|LM|RM|MF|MID)/.test(s)) return 'MF';
  if (/\b(ST|CF|SS|LW|RW|FW|FORWARD|STRIKER|WINGER)/.test(s)) return 'FW';
  return s.slice(0, 12);
}
function snapshot(state, acc) {
  if (!state || typeof state !== 'object') return;
  const rating = pick(state, ['ratingAfter', 'rating', 'overall', 'ovr', 'ability']);
  if (isNum(rating)) acc.ratings.push(rating);
  const age = pick(state, ['age']);
  if (isNum(age)) acc.ages.push(age);
  const league = pick(state, ['leagueName', 'league', 'division', 'competition']);
  const leagueId = pick(state, ['leagueId']);
  if (leagueId !== undefined && leagueId !== null) acc.leagueIds.push(String(leagueId));
  const tier = pick(state, ['leagueTier', 'tier', 'divisionTier', 'level']);
  if (league !== undefined && league !== null) acc.leagues.push(typeof league === 'object' ? (nameOf(league) || '?') : String(league));
  if (isNum(tier)) acc.tiers.push(tier);
  const club = pick(state, ['club', 'clubName', 'team', 'teamName']);
  if (club !== undefined && club !== null) {
    const c = typeof club === 'object' ? (nameOf(club) || '?') : String(club);
    if (acc.clubs[acc.clubs.length - 1] !== c) acc.clubs.push(c);
  }
  const cumGoals = pick(state, ['careerGoals', 'totalGoals', 'goalsTotal']);
  if (isNum(cumGoals)) acc.cumGoals = Math.max(acc.cumGoals, cumGoals);
  const seasonGoals = pick(state, ['seasonGoals', 'goalsThisSeason']);
  if (isNum(seasonGoals)) acc.seasonGoalsSum += seasonGoals;
  else if (isNum(pick(state, ['seasonYear'])) && isNum(pick(state, ['goals'])))
    acc.seasonGoalsSum += pick(state, ['goals']); // history row: goals = that season
  const transfers = pick(state, ['transfers', 'transferHistory', 'moves']);
  if (Array.isArray(transfers)) acc.transferListLen = Math.max(acc.transferListLen, transfers.length);
  const apps = pick(state, ['apps', 'appearances', 'careerApps', 'totalApps']);
  if (isNum(apps)) acc.apps = Math.max(acc.apps, apps);
}
function finaliseCareer(state, acc, seasonsRun) {
  const s = state && typeof state === 'object' ? state : {};
  if (s.db && Array.isArray(s.db.leagues)) {
    const byId = new Map(s.db.leagues.map((l) => [String(pick(l, ['id', 'slug'])), l]));
    const byName = new Map(s.db.leagues.map((l) => [String(nameOf(l)), l]));
    if (!acc.tiers.length) {
      for (const id of acc.leagueIds) { const l = byId.get(id); if (l && isNum(pick(l, ['tier', 'level']))) acc.tiers.push(pick(l, ['tier', 'level'])); }
      if (!acc.tiers.length) for (const nm of acc.leagues) { const l = byName.get(nm); if (l && isNum(pick(l, ['tier', 'level']))) acc.tiers.push(pick(l, ['tier', 'level'])); }
    }
    acc.leagues = acc.leagues.map((nm) => { const l = byId.get(nm); return l ? (nameOf(l) || nm) : nm; });
  }
  const seasonsArr = [s.history, s.seasonHistory, s.seasons, s.years].find(Array.isArray);
  if (Array.isArray(seasonsArr)) for (const row of seasonsArr) snapshot(row, acc);
  const peak = pick(s, ['peakRating', 'maxRating', 'bestRating', 'peakOvr']);
  const retireAge = pick(s, ['retirementAge', 'retiredAge', 'ageAtRetirement']);
  const goals = pick(s, ['careerGoals', 'totalGoals']) ?? (s.totals && isNum(s.totals.goals) ? s.totals.goals : undefined);
  return {
    position: normalisePosition(pick(s, ['position', 'pos', 'role']) || acc.position),
    peakRating: isNum(peak) ? peak : (acc.ratings.length ? Math.max(...acc.ratings) : null),
    finalRating: acc.ratings.length ? acc.ratings[acc.ratings.length - 1] : pick(s, ['rating', 'overall', 'ovr']) ?? null,
    retirementAge: isNum(retireAge) ? retireAge : (acc.ages.length ? Math.max(...acc.ages) : null),
    retired: Boolean(pick(s, ['retired', 'isRetired']) || isNum(retireAge) ||
      /retir/i.test(String(pick(s, ['status', 'stage', 'phase']) || ''))),
    goals: isNum(goals) ? goals : Math.max(acc.cumGoals, acc.seasonGoalsSum),
    apps: (s.totals && isNum(s.totals.apps) ? s.totals.apps : acc.apps) || null,
    transfers: Math.max(acc.transferListLen, Math.max(0, acc.clubs.length - 1)),
    clubs: acc.clubs,
    leagues: acc.leagues,
    finalLeague: acc.leagues.length ? acc.leagues[acc.leagues.length - 1] : null,
    bestTier: acc.tiers.length ? Math.min(...acc.tiers) : null,
    finalTier: acc.tiers.length ? acc.tiers[acc.tiers.length - 1] : null,
    firstTier: acc.tiers.length ? acc.tiers[0] : null,
    tiers: acc.tiers,
    seasons: Array.isArray(seasonsArr) ? seasonsArr.length : seasonsRun,
    eventsSeen: (() => { const e = pick(s, ['eventHistory', 'eventsSeen', 'log', 'memories']);
      return Array.isArray(e) ? e.length : null; })(),
  };
}
function simulateCareers() {
  section(`CAREER BALANCE (${N_CAREERS} careers)`);
  if (moduleState.career !== 'ok') { fail('balance', 'career simulation', 'src/career.js unavailable'); return []; }
  const roots = { career: registry.career, db: registry.db, life: registry.life, match: registry.match };
  const countries = countryNames();
  const oneShot = findFns(roots, /^(simulateCareer|runCareer|simCareer|simulateFullCareer|autoCareer)$/i)[0];
  const creators = findFns(roots, /^(createCareer|newCareer|startCareer|createPlayer|newGame|createGame|rollCharacter|createCharacter)$/i);
  const advancers = findFns(roots, /^(advanceSeason|simulateSeason|simSeason|playSeason|nextSeason|advanceYear|simulateYear|stepSeason|advance|step|next)$/i);
  const choosers = findFns(roots, /^(choose|applyChoice|resolveDecision|chooseDecision|makeChoice|answerEvent|resolveEvent)$/i);
  if (moduleState.db !== 'ok') warn('balance', 'careers run without real database',
    'src/db.js unavailable — createCareer fallback league/clubs used; rerun after db integration before trusting league balance');
  info('balance', 'career API discovered',
    `oneShot=${oneShot ? oneShot.path : 'none'} creators=[${creators.map((c) => c.path).join(', ')}] ` +
    `advancers=[${advancers.map((c) => c.path).join(', ')}] choosers=[${choosers.map((c) => c.path).join(', ')}]`);
  if (!oneShot && !(creators.length && advancers.length)) {
    fail('balance', 'career simulation entry point',
      'need simulateCareer(opts) OR createCareer()+advanceSeason(state); see README-QA.md API contract');
    return [];
  }
  // Representative creation input: a debut-age prospect at a real local club.
  // createCareer({country}) alone falls back to a synthetic "Home League"
  // (probed below), which would make league/transfer balance meaningless.
  const clubPoolByCountry = new Map();
  if (dbCollections.clubs && dbCollections.leagues && dbCollections.countries) {
    const leagueCountry = new Map(dbCollections.leagues.items.map((l) =>
      [String(pick(l, ['id', 'slug'])), String(pick(l, ['countryId', 'country']) || '')]));
    const countryKey = new Map();
    for (const c of dbCollections.countries.items) {
      for (const v of [pick(c, ['id', 'code', 'slug']), nameOf(c)])
        if (v) countryKey.set(String(v).toLowerCase(), nameOf(c) || String(v));
    }
    for (const club of dbCollections.clubs.items) {
      const raw = String(pick(club, ['countryId', 'country']) ||
        leagueCountry.get(String(pick(club, ['leagueId', 'league']))) || '');
      const countryName = countryKey.get(raw.toLowerCase());
      if (!countryName) continue;
      if (!clubPoolByCountry.has(countryName)) clubPoolByCountry.set(countryName, []);
      clubPoolByCountry.get(countryName).push(club);
    }
    for (const pool of clubPoolByCountry.values())
      pool.sort((a, b) => (pick(a, ['strength', 'rating']) || 50) - (pick(b, ['strength', 'rating']) || 50));
  }
  info('balance', 'creation input model',
    clubPoolByCountry.size
      ? `starting club = real db club from birth country (weaker-half/mid quantile, ${clubPoolByCountry.size} countries with clubs); ` +
        'age-17 rating ~48-68, potential = rating+4..30 skewed low (rare wonderkid tail). ' +
        'If the integrated creation flow feeds different rating/potential/club, align this model with it.'
      : 'no db club pool — createCareer defaults used');
  if (creators.length && moduleState.db === 'ok') {
    setSeed(BASE_SEED + 5150);
    const probe = tryCalls(creators[0].fn, creators[0].owner, [
      [{ name: 'QA Probe', country: 'Indonesia', position: 'ST', seed: BASE_SEED }, registry.db, { seed: BASE_SEED }],
    ]);
    if (probe.ok) {
      const leagueName = (() => { const st = probe.value;
        const clubId = st.player && st.player.clubId;
        const club = st.db && st.db.clubs.find((c) => String(c.id) === String(clubId));
        const league = club && st.db.leagues.find((l) => String(l.id) === String(club.leagueId));
        return league ? league.name : null; })();
      if (leagueName && /home league/i.test(leagueName))
        warn('balance', 'createCareer({country}) picks a local club',
          'defaults to synthetic "Home League" even with db supplied — integrated creation must pass clubId/leagueId, or career.js should resolve country -> local club');
      else if (leagueName) pass('balance', 'createCareer({country}) picks a local club', leagueName);
    }
  }
  const careers = []; let errors = 0; const errorSamples = [];
  const t0 = Date.now();
  for (let i = 0; i < N_CAREERS; i++) {
    const seed = BASE_SEED + i * 104729;
    const country = countries[i % countries.length];
    setSeed(seed);
    const acc = { ratings: [], ages: [], leagues: [], leagueIds: [], tiers: [], clubs: [], cumGoals: 0,
      seasonGoalsSum: 0, transferListLen: 0, apps: 0, position: null };
    try {
      let state = null; let seasonsRun = 0; let summary = null;
      const POS_CYCLE = ['GK', 'CB', 'CM', 'ST', 'LB', 'CDM', 'LW', 'RB', 'CAM', 'ST'];
      const position = POS_CYCLE[i % POS_CYCLE.length]; // stratified: every line gets coverage
      const pool = clubPoolByCountry.get(country) || [];
      const startClub = pool.length
        ? pool[Math.min(pool.length - 1, Math.floor(pool.length * (0.15 + seededRandom() * 0.55)))]
        : null;
      const talentU = (seededRandom() + seededRandom() + seededRandom()) / 3;
      const startRating = Math.round((48 + talentU * 20) * 10) / 10;
      const startPotential = Math.min(97, Math.round((startRating + 4 + Math.pow(seededRandom(), 2) * 26) * 10) / 10);
      const playerArg = { seed, country, birthCountry: country, nationality: country,
        name: 'QA Player ' + i, position, naturalPosition: position,
        rating: startRating, potential: startPotential,
        ...(startClub ? { clubId: pick(startClub, ['id', 'slug']), club: nameOf(startClub),
          leagueId: pick(startClub, ['leagueId', 'league']) } : {}) };
      const dbArg = moduleState.db === 'ok' ? registry.db : undefined;
      if (creators.length) {
        const cr = tryCalls(creators[0].fn, creators[0].owner, [
          [playerArg, dbArg, { seed }], [playerArg, dbArg], [playerArg], [{ country }], [country], [],
        ]);
        if (!cr.ok) throw cr.error || new Error('creator returned nothing');
        state = cr.value;
        acc.position = pick(state, ['position', 'pos', 'role']) || position;
        snapshot(state, acc);
        if (oneShot) {
          const r = tryCalls(oneShot.fn, oneShot.owner, [
            [state, { autoAcceptTransfer: true, maxSeasons: 45 }], [state], [state, {}],
          ]);
          if (!r.ok) throw r.error || new Error('simulateCareer returned nothing');
          summary = r.value; // career object itself is mutated; summary is a report
          if (summary && Array.isArray(summary.reports)) for (const row of summary.reports) snapshot(row, acc);
          seasonsRun = summary && isNum(summary.seasons) ? summary.seasons : 0;
        }
      } else if (oneShot) {
        const r = tryCalls(oneShot.fn, oneShot.owner, [
          [{ seed, country, birthCountry: country, name: 'QA Player', position, auto: true }],
          [{ seed, country }], [seed], [],
        ]);
        if (!r.ok) throw r.error || new Error('simulateCareer returned nothing');
        state = r.value; snapshot(state, acc);
      }
      if (creators.length && !oneShot) {
        for (let step = 0; step < 80; step++) {
          const age = pick(state, ['age']);
          const done = pick(state, ['retired', 'isRetired']) ||
            /retir|legacy|ended|finished/i.test(String(pick(state, ['status', 'stage', 'phase']) || '')) ||
            (isNum(age) && age >= 52);
          if (done) break;
          // Resolve a pending decision/event with the first/default choice.
          const pending = pick(state, ['pendingDecision', 'decision', 'pendingEvent', 'event', 'currentEvent']);
          if (pending && choosers.length) {
            const ch = tryCalls(choosers[0].fn, choosers[0].owner,
              [[state, 0], [state, pending, 0], [0], [state, 'a']]);
            if (ch.ok && ch.value && typeof ch.value === 'object' && (ch.value.player || ch.value.db)) state = ch.value;
          }
          const adv = advancers[0];
          const r = tryCalls(adv.fn, adv.owner, [[state], [state, { auto: true, autoAcceptTransfer: true }], []]);
          if (!r.ok) throw r.error || new Error('advancer returned nothing');
          if (r.value && typeof r.value === 'object' && (r.value.player || r.value.db || r.value.totals)) state = r.value;
          else if (r.value && typeof r.value === 'object') snapshot(r.value, acc); // season report; state mutated in place
          seasonsRun++;
          snapshot(state, acc);
        }
      }
      const fin = finaliseCareer(state, acc, seasonsRun);
      if (summary) {
        if (isNum(summary.retirementAge)) fin.retirementAge = summary.retirementAge;
        if (summary.retired !== undefined) fin.retired = Boolean(summary.retired);
        if (isNum(summary.seasons)) fin.seasons = summary.seasons;
      }
      careers.push(fin);
      if (!JSON_OUT && (i + 1) % 25 === 0) console.log(`  …${i + 1}/${N_CAREERS} careers`);
    } catch (e) {
      errors++;
      if (errorSamples.length < 3) errorSamples.push(`#${i} (${country}): ${e.message}`);
    }
  }
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  if (errors) (errors === N_CAREERS ? fail : warn)('balance', 'careers complete without throwing',
    `${errors}/${N_CAREERS} threw, e.g. ${errorSamples.join(' | ')}`);
  else pass('balance', 'careers complete without throwing', `${N_CAREERS}/${N_CAREERS} in ${secs}s`);
  if (!careers.length) return careers;
  reportBalance(careers);
  return careers;
}
function reportBalance(careers) {
  // Rating scale normalisation (0-10 scale -> 0-100) so thresholds hold.
  let peaks = careers.map((c) => c.peakRating).filter(isNum);
  let scaleNote = '';
  if (peaks.length && median(peaks) <= 10) { careers.forEach((c) => { if (isNum(c.peakRating)) c.peakRating *= 10; if (isNum(c.finalRating)) c.finalRating *= 10; }); peaks = careers.map((c) => c.peakRating).filter(isNum); scaleNote = ' (0-10 scale normalised x10)'; }
  if (!peaks.length) fail('balance', 'peak rating recorded', 'no career exposed rating/overall/peakRating');
  else {
    info('balance', 'peak rating distribution', distLine('peak', peaks) + scaleNote);
    const elite = peaks.filter((p) => p >= 90).length / peaks.length;
    const veryGood = peaks.filter((p) => p >= 85).length / peaks.length;
    if (elite > 0.15) warn('balance', 'not everyone becomes world-class', `${fmt(elite * 100, 0)}% peak >=90 (global scale: elite must stay rare)`);
    else pass('balance', 'not everyone becomes world-class', `${fmt(elite * 100, 0)}% peak >=90, ${fmt(veryGood * 100, 0)}% >=85`);
    if (median(peaks) > 85) warn('balance', 'median peak sane', `median peak ${fmt(median(peaks))} — average career should not peak as a star`);
    else if (median(peaks) < 55) warn('balance', 'median peak sane', `median peak ${fmt(median(peaks))} — careers may feel hopeless; check growth/proven-cap`);
    else pass('balance', 'median peak sane', `median peak ${fmt(median(peaks))}`);
    if (Math.max(...peaks) > 99) warn('balance', 'rating ceiling', `max peak ${fmt(Math.max(...peaks))} exceeds a 99-style global scale`);
    if (Math.max(...peaks) < 82) warn('balance', 'elite ceiling reachable',
      `best peak in ${peaks.length} careers is only ${fmt(Math.max(...peaks))} — nobody ever becomes world-class; check potential tail vs growth/proof-cap/minutes`);
  }
  // Rating by league (final league name, and by tier when present).
  const byLeague = groupBy(careers.filter((c) => c.finalLeague && isNum(c.peakRating)), (c) => c.finalLeague);
  if (byLeague.size) {
    for (const [league, cs] of [...byLeague.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 12))
      info('balance', `peak rating in final league "${league}"`, distLine('peak', cs.map((c) => c.peakRating)));
  } else warn('balance', 'rating distribution by league', 'careers expose no league name — cannot verify small-league inflation guard');
  const byTier = groupBy(careers.filter((c) => isNum(c.finalTier) && isNum(c.peakRating)), (c) => c.finalTier);
  if (byTier.size >= 2) {
    const tiers = [...byTier.keys()].sort((a, b) => a - b);
    for (const t of tiers) info('balance', `peak rating at final tier ${t}`, distLine('peak', byTier.get(t).map((c) => c.peakRating)));
    const top = byTier.get(tiers[0]), bottom = byTier.get(tiers[tiers.length - 1]);
    if (top.length >= 5 && bottom.length >= 5) {
      const gap = median(top.map((c) => c.peakRating)) - median(bottom.map((c) => c.peakRating));
      if (gap < 2) fail('balance', 'small leagues do not inflate rating',
        `median peak gap top-vs-bottom tier only ${fmt(gap)} (proven-cap not biting)`);
      else pass('balance', 'small leagues do not inflate rating', `median peak gap top-vs-bottom tier ${fmt(gap)}`);
    }
  }
  // Retirement ages: not capped at 38, GKs last longer, nobody plays to 55.
  const retire = careers.map((c) => c.retirementAge).filter(isNum);
  if (!retire.length) fail('balance', 'retirement age recorded', 'no career exposed retirementAge/final age');
  else {
    info('balance', 'retirement age distribution', distLine('age', retire, 0));
    const over50 = retire.filter((a) => a > 50).length;
    const exactly38 = retire.filter((a) => a === 38).length / retire.length;
    const early = retire.filter((a) => a < 24).length / retire.length;
    if (over50) fail('balance', 'nobody plays past 50', `${over50} careers retired after 50`);
    else pass('balance', 'nobody plays past 50', `max retirement age ${Math.max(...retire)}`);
    if (Math.max(...retire) <= 38) warn('balance', 'longevity tail exists',
      `oldest retirement in ${retire.length} careers is ${Math.max(...retire)} — blueprint allows durable elite/GK careers past 40`);
    if (exactly38 > 0.3) warn('balance', 'retirement not hard-capped at 38', `${fmt(exactly38 * 100, 0)}% retire at exactly 38 (blueprint: depends on position/body/injuries)`);
    else pass('balance', 'retirement not hard-capped at 38', `${fmt(exactly38 * 100, 0)}% at exactly 38, max ${Math.max(...retire)}`);
    if (median(retire) < 29 || median(retire) > 39) warn('balance', 'median retirement age sane', `median ${fmt(median(retire), 0)}`);
    else pass('balance', 'median retirement age sane', `median ${fmt(median(retire), 0)}, ${fmt(early * 100, 0)}% end before 24 (failure careers should exist but stay a minority)`);
    const gkRetire = careers.filter((c) => c.position === 'GK').map((c) => c.retirementAge).filter(isNum);
    const fwRetire = careers.filter((c) => c.position === 'FW').map((c) => c.retirementAge).filter(isNum);
    if (gkRetire.length >= 3 && fwRetire.length >= 3)
      info('balance', 'GK vs FW longevity', `GK median retire ${fmt(median(gkRetire), 0)} (n=${gkRetire.length}), FW median ${fmt(median(fwRetire), 0)} (n=${fwRetire.length}) — GK should usually last longer`);
  }
  const notRetired = careers.filter((c) => !c.retired).length;
  if (notRetired / careers.length > 0.2) warn('balance', 'careers reach an ending', `${notRetired}/${careers.length} never flagged retired (sim cap or missing ending)`);
  // Transfers / progression.
  const transfers = careers.map((c) => c.transfers);
  info('balance', 'transfers per career', distLine('transfers', transfers, 0));
  const moved = transfers.filter((t) => t >= 1).length / transfers.length;
  if (moved === 0) fail('balance', 'transfer progression exists', 'no career ever changed club');
  else if (moved < 0.3) warn('balance', 'transfer progression exists', `only ${fmt(moved * 100, 0)}% ever move club`);
  else pass('balance', 'transfer progression exists', `${fmt(moved * 100, 0)}% move at least once, median ${fmt(median(transfers), 0)} moves`);
  const tiered = careers.filter((c) => c.tiers.length >= 2);
  if (tiered.length >= 10) {
    const climbed = tiered.filter((c) => c.bestTier < c.firstTier).length / tiered.length;
    const dropped = tiered.filter((c) => c.finalTier > c.bestTier).length / tiered.length;
    info('balance', 'tier progression', `${fmt(climbed * 100, 0)}% climb above their starting tier, ${fmt(dropped * 100, 0)}% end below their best tier (non-linear careers / late decline)`);
    if (climbed === 0) warn('balance', 'upward mobility possible', 'nobody ever climbs a tier');
  }
  // Goals by position.
  const byPos = groupBy(careers, (c) => c.position);
  info('balance', 'position mix', [...byPos.entries()].map(([p, cs]) => `${p}=${cs.length}`).join(' '));
  const goalMedian = {};
  for (const [pos, cs] of byPos) {
    goalMedian[pos] = median(cs.map((c) => c.goals));
    info('balance', `career goals [${pos}]`, distLine('goals', cs.map((c) => c.goals), 0));
  }
  if (isNum(goalMedian.GK) && goalMedian.GK > 5) fail('balance', 'GKs do not score like strikers', `GK median career goals ${fmt(goalMedian.GK, 0)}`);
  else if (isNum(goalMedian.GK)) pass('balance', 'GKs do not score like strikers', `GK median career goals ${fmt(goalMedian.GK, 0)}`);
  if (isNum(goalMedian.FW) && isNum(goalMedian.DF) && goalMedian.FW <= goalMedian.DF)
    warn('balance', 'forwards outscore defenders', `FW median ${fmt(goalMedian.FW, 0)} vs DF median ${fmt(goalMedian.DF, 0)}`);
  else if (isNum(goalMedian.FW)) pass('balance', 'forwards outscore defenders', `FW median ${fmt(goalMedian.FW, 0)} career goals`);
  if (isNum(goalMedian.FW) && goalMedian.FW < 25)
    warn('balance', 'striker output believable', `FW median only ${fmt(goalMedian.FW, 0)} career goals — check minutes/goals model (or goals field is per-season)`);
  const seasons = careers.map((c) => c.seasons).filter((s) => isNum(s) && s > 0);
  if (seasons.length) info('balance', 'seasons per career', distLine('seasons', seasons, 0));
}

/* ---------------- 4. match sims: GK zone, counters, timeout ---------------- */
function collectEvents(state, acc, depth = 0, seen = new WeakSet()) {
  if (!state || typeof state !== 'object' || depth > 4 || seen.has(state)) return;
  seen.add(state);
  for (const [k, v] of Object.entries(state)) {
    if (/^(counters|counterAttacks|counter_attacks|counterCount)$/i.test(k) && isNum(v)) acc.counterCount += v;
    if (Array.isArray(v) && /event|moment|log|commentary|chance/i.test(k)) {
      if (seen.has(v)) continue; seen.add(v);
      for (const e of v) {
        const text = typeof e === 'string' ? e : JSON.stringify(e || {});
        acc.events.push(text);
        if (/counter|transition|breakaway|serangan balik/i.test(text)) acc.counterEvents++;
      }
    } else if (v && typeof v === 'object') collectEvents(v, acc, depth + 1, seen);
  }
}
function checkMatch() {
  section('MATCH SIMS');
  if (moduleState.match !== 'ok') { fail('match', 'match checks', 'src/match.js unavailable'); return; }
  const roots = { match: registry.match, career: registry.career };
  const sims = findFns(roots, /^(simulateMatch|runMatch|simMatch|playMatch|simulateGame|simulate)$/i);
  const creators = findFns(roots, /^(createMatch|newMatch|initMatch|startMatch|buildMatch)$/i);
  const steppers = findFns(roots, /^(stepMatch|tickMatch|advanceMatch|updateMatch|step|tick|advance|update|simulateMinute|nextMoment)$/i);
  const timeoutFns = findFns(roots, /^(chooseTimeoutOption|timeoutDecision|onDecisionTimeout|decisionTimeout|autoChoose|randomChoice|pickRandomChoice|resolveTimeout)$/i);
  info('match', 'match API discovered',
    `sim=[${sims.map((f) => f.path).join(', ')}] create=[${creators.map((f) => f.path).join(', ')}] ` +
    `step=[${steppers.map((f) => f.path).join(', ')}] timeout=[${timeoutFns.map((f) => f.path).join(', ')}]`);
  const text = moduleText.match || '';

  // --- 3-second decision timer: constant in source + timeout behaviour ---
  if (/\b3_?000\b|TIMER\w*\s*=\s*3\b|decisionSeconds\s*[:=]\s*3\b|timeLimit\s*[:=]\s*3\b/.test(text))
    pass('match', '3-second decision timer present in src/match.js', 'found 3000ms / 3s constant');
  else warn('match', '3-second decision timer present in src/match.js', 'no 3000/3s constant found by grep (may live in career.js or index.html)');
  if (timeoutFns.length) {
    const decision = { options: [
        { id: 'a', label: 'Shoot', type: 'shoot', success: 0.35, risk: 0.7 },
        { id: 'b', label: 'Pass', type: 'pass', success: 0.8, risk: 0.25 },
        { id: 'c', label: 'Dribble', type: 'dribble', success: 0.55, risk: 0.5 }],
      choices: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] };
    const outcomes = new Map(); let okCalls = 0;
    setSeed(BASE_SEED + 31337); // one stream, not reseeded per call
    for (let i = 0; i < 60; i++) {
      const r = tryCalls(timeoutFns[0].fn, timeoutFns[0].owner,
        [[decision.options, { selfish: 50, brave: 50, flair: 50, teamwork: 50, discipline: 50, composure: 60, confidence: 50 }, seededRandom],
         [decision.options], [decision], [{ decision }], []]);
      if (!r.ok) break;
      okCalls++;
      const v = r.value;
      const key = String(typeof v === 'object' ? (pick(v, ['id', 'choice', 'index', 'option']) ?? JSON.stringify(v)) : v);
      outcomes.set(key, (outcomes.get(key) || 0) + 1);
    }
    if (!okCalls) warn('match', 'timeout picks a decision', `${timeoutFns[0].path} not callable with a sample decision — verify manually in browser`);
    else if (outcomes.size === 1 && okCalls >= 20)
      warn('match', 'timeout choice is random', `same outcome ${okCalls}/${okCalls} times (${[...outcomes.keys()][0]}); blueprint: randomly select one presented decision`);
    else pass('match', 'timeout picks a decision (randomly)', `${okCalls} calls -> ${[...outcomes.entries()].map(([k, v]) => `${k}:${v}`).join(' ')}`);
  } else {
    warn('match', 'timeout handler exposed', 'no timeoutDecision/autoChoose-like function; timer may be UI-only — verify in screenshot pass');
  }

  // --- full-match sims: scorelines + counters ---
  const acc = { events: [], counterEvents: 0, counterCount: 0 };
  const totalGoals = []; let matchesRun = 0;
  if (sims.length) {
    for (let i = 0; i < N_MATCHES; i++) {
      setSeed(BASE_SEED + i * 15485863);
      let r;
      if (sims[0].name === 'simulate' && creators.length) {
        // Stateful API: createMatch(opts) -> simulate(state, ticks, dt)
        const cr = tryCalls(creators[0].fn, creators[0].owner,
          [[{ seed: BASE_SEED + i * 97 }], [{}], []]);
        if (!cr.ok) { if (i === 0) warn('match', 'createMatch callable', cr.error ? cr.error.message : 'no value'); break; }
        const st = cr.value;
        r = tryCalls(sims[0].fn, sims[0].owner, [[st, 9000, 1]]); // dt=1s: full 90min in ~5.4k ticks + decision pauses
        if (r.ok) r = { ok: true, value: st }; // score/events live on mutated state
      } else {
        r = tryCalls(sims[0].fn, sims[0].owner, [
          [{ seed: BASE_SEED + i, position: 'ST', homeStrength: 75, awayStrength: 75 }],
          [{ seed: BASE_SEED + i }], [{}], [],
        ]);
      }
      if (!r.ok) { if (i === 0) warn('match', 'match sim callable', `threw/empty: ${r.error ? r.error.message : 'no value'}`); break; }
      matchesRun++;
      let hg = pick(r.value, ['homeGoals', 'homeScore', 'scoreHome', 'gf']);
      let ag = pick(r.value, ['awayGoals', 'awayScore', 'scoreAway', 'ga']);
      const scoreObj = r.value && r.value.score;
      if (!isNum(hg) && scoreObj && typeof scoreObj === 'object') {
        const vals = Object.values(scoreObj).filter(isNum);
        if (vals.length >= 2) { hg = vals[0]; ag = vals[1]; }
      }
      const score = pick(r.value, ['score', 'result', 'scoreline']);
      if (isNum(hg) && isNum(ag)) totalGoals.push(hg + ag);
      else if (typeof score === 'string') { const m = score.match(/(\d+)\s*[-:]\s*(\d+)/); if (m) totalGoals.push(+m[1] + +m[2]); }
      collectEvents(r.value, acc);
    }
  }
  if (matchesRun) {
    pass('match', 'match sim runs', `${matchesRun} matches via ${sims[0].path}`);
    if (totalGoals.length) {
      info('match', 'total goals per match', distLine('goals', totalGoals));
      const avg = mean(totalGoals);
      if (avg > 6 || avg < 0.8) fail('match', 'scorelines believable', `avg ${fmt(avg)} total goals/match (real football ~2.6) — chance conversion / GK / defensive block needs tuning`);
      else if (avg < 1.2 || avg > 5) warn('match', 'scorelines believable', `avg ${fmt(avg)} total goals/match (real football ~2.6)`);
      else pass('match', 'scorelines believable', `avg ${fmt(avg)} total goals/match`);
      if (Math.max(...totalGoals) >= 12) warn('match', 'no absurd scorelines', `max ${Math.max(...totalGoals)} total goals in one match`);
    } else warn('match', 'scoreline exposed', 'match result has no readable home/away goals');
    const counters = acc.counterCount > 0 ? acc.counterCount : acc.counterEvents; // stats counter preferred; events would double-count
    if (acc.events.length && counters === 0)
      fail('match', 'counter-attacks happen', `0 counter/transition events in ${acc.events.length} events over ${matchesRun} matches (blueprint: opponents launch fast counters)`);
    else if (counters > 0) {
      const perMatch = counters / matchesRun;
      if (perMatch > 25) warn('match', 'counter-attacks happen', `${fmt(perMatch, 1)}/match — counters occur but look over-frequent (counted per tick/phase rather than per attack?)`);
      else pass('match', 'counter-attacks happen', `${counters} counters over ${matchesRun} matches (${fmt(perMatch, 2)}/match)`);
    }
    else warn('match', 'counter-attacks happen', 'match result exposes no events/counter count to verify — expose events[] or stats.counters');
  } else if (!sims.length) {
    warn('match', 'match sim entry point', 'no simulateMatch-like function; relying on create+step below');
  }

  // --- dt sensitivity: same seeds at dt=0.5 vs dt=1 must not change football ---
  if (sims.length && sims[0].name === 'simulate' && creators.length) {
    const goalsAt = (dt) => {
      const out = [];
      for (let i = 0; i < 4; i++) {
        const cr = tryCalls(creators[0].fn, creators[0].owner, [[{ seed: BASE_SEED + i * 97 }], [{}], []]);
        if (!cr.ok) break;
        const st = cr.value;
        const r = tryCalls(sims[0].fn, sims[0].owner, [[st, Math.ceil(9000 / dt), dt]]);
        if (!r.ok) break;
        const vals = st.score ? Object.values(st.score).filter(isNum) : [];
        if (vals.length >= 2) out.push(vals[0] + vals[1]);
      }
      return out;
    };
    const g1 = goalsAt(1), g05 = goalsAt(0.5);
    if (g1.length && g05.length) {
      info('match', 'dt sensitivity (same seeds)', `avg total goals dt=1: ${fmt(mean(g1))}, dt=0.5: ${fmt(mean(g05))}`);
      const ratio = mean(g05) / Math.max(0.1, mean(g1));
      if (ratio > 1.6 || ratio < 0.6)
        fail('match', 'match outcome independent of tick dt',
          `dt=0.5 produces ${fmt(ratio, 1)}x the goals of dt=1 — per-tick probabilities are not dt-scaled, so animation speed changes results`);
      else pass('match', 'match outcome independent of tick dt', `goal ratio dt0.5/dt1 = ${fmt(ratio, 2)}`);
    }
  }

  // --- GK zone: step a match as GK, sample dot positions ---
  let gkChecked = false;
  if (creators.length && steppers.length) {
    setSeed(BASE_SEED + 777);
    const cr = tryCalls(creators[0].fn, creators[0].owner, [
      [{ seed: BASE_SEED, position: 'GK', playerPosition: 'GK' }], [{ position: 'GK' }], [{}], [],
    ]);
    if (cr.ok) {
      let state = cr.value; const dists = []; let deepest = 0, samples = 0;
      for (let i = 0; i < 300; i++) {
        const r = tryCalls(steppers[0].fn, steppers[0].owner, [[state], [state, 1], []]);
        if (!r.ok) break;
        if (r.value && typeof r.value === 'object') state = r.value;
        const players = pick(state, ['players', 'dots', 'entities', 'actors']) ||
          (state && state.teams ? [].concat(...[].concat(state.teams).map((t) => t.players || [])) : null);
        if (!Array.isArray(players) || !players.length) continue;
        const norm = players.map((p) => ({
          x: pick(p, ['x']), y: pick(p, ['y']),
          role: normalisePosition(pick(p, ['position', 'pos', 'role'])),
          isPlayer: Boolean(pick(p, ['isPlayer', 'isYou', 'you', 'controlled'])),
          team: pick(p, ['team', 'side']),
        })).filter((p) => isNum(p.x) && isNum(p.y));
        if (norm.length < 5) continue;
        const gk = norm.find((p) => p.isPlayer) || norm.find((p) => p.role === 'GK');
        if (!gk) continue;
        const maxX = Math.max(...norm.map((p) => p.x), 1), maxY = Math.max(...norm.map((p) => p.y), 1);
        const scale = Math.max(maxX, maxY) > 1.5 ? Math.max(maxX, maxY) : 1; // pixels/percent -> 0..1-ish
        const gx = gk.x / scale, gy = gk.y / scale;
        const goals = [[0.5, 0], [0.5, 1], [0, 0.5], [1, 0.5]];
        dists.push(Math.min(...goals.map(([a, b]) => Math.hypot(gx - a, gy - b))));
        const teammates = norm.filter((p) => p.team === gk.team);
        if (teammates.length >= 5) {
          samples++;
          const axis = Math.abs(gy - 0.5) >= Math.abs(gx - 0.5) ? 'y' : 'x';
          const vals = teammates.map((p) => p[axis]).sort((a, b) => a - b);
          const gkVal = gk[axis];
          if (gkVal <= vals[1] || gkVal >= vals[vals.length - 2]) deepest++;
        }
      }
      if (dists.length >= 10) {
        gkChecked = true;
        info('match', 'GK distance from nearest goal (normalised pitch)', distLine('dist', dists, 2));
        if (median(dists) > 0.3 || pct(dists, 90) > 0.45)
          fail('match', 'GK stays in goal/box zone', `median dist ${fmt(median(dists), 2)}, p90 ${fmt(pct(dists, 90), 2)} of pitch length`);
        else pass('match', 'GK stays in goal/box zone', `median dist ${fmt(median(dists), 2)}, p90 ${fmt(pct(dists, 90), 2)}`);
        if (samples) info('match', 'GK is (near-)deepest teammate', `${fmt((deepest / samples) * 100, 0)}% of ${samples} samples`);
      }
    }
  }
  if (!gkChecked) {
    if (/GK|goalkeeper/i.test(text) && /box|zone|clamp|area/i.test(text))
      warn('match', 'GK zone (static only)', 'match.js mentions GK + box/zone/clamp, but no steppable dot positions exposed to verify behaviour — expose createMatch()+stepMatch() state.players[{x,y,position,isPlayer}]');
    else
      warn('match', 'GK zone', 'could not verify: no steppable match state with dot positions, and no GK zone logic found by grep');
  }
  // Opponent pressure / adaptation keywords (static smell test only).
  const tactics = ['press', 'counter', 'intercept', 'tackle', 'low block', 'gegenpress', 'overlap', 'offside', 'formation']
    .filter((k) => new RegExp(k, 'i').test(text));
  info('match', 'tactical vocabulary in match.js', tactics.length ? tactics.join(', ') : 'none found — dots may wander randomly');
  if (tactics.length < 3) warn('match', 'tactical depth', `only ${tactics.length} tactical concepts in source; blueprint demands pressing triggers, compactness, transitions, adaptation`);
}

/* ---------------- 5. life events coverage ---------------- */
let lifeEventCount = 0;
function checkLife() {
  section('LIFE EVENTS');
  if (moduleState.life !== 'ok') { fail('life', 'life-event checks', 'src/life.js unavailable'); return; }
  const roots = { life: registry.life, career: registry.career };
  const collections = findCollections(roots, /^(events|lifeEvents|eventPool|scenes|moments|storyEvents|lifeScenes)$/i)
    .concat(findCollections(roots, /events$/i));
  const seen = new Set(); const uniq = collections.filter((c) => !seen.has(c.items) && seen.add(c.items));
  const all = [];
  for (const c of uniq) { info('life', `event collection life.${c.path}`, `${c.items.length} events`); all.push(...c.items); }
  // Also: stage-keyed object of arrays, e.g. STAGES = {baby:[...], school:[...]}
  if (!all.length) {
    for (const { path: p, obj } of walk(registry.life, 3)) {
      for (const [k, v] of Object.entries(obj)) {
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          const arrays = Object.values(v).filter(Array.isArray);
          const flat = arrays.flat().filter((e) => e && typeof e === 'object' && (pick(e, ['text', 'title', 'choices', 'options']) !== undefined));
          if (flat.length >= 5) { info('life', `stage-keyed events at life.${p ? p + '.' : ''}${k}`, `${flat.length} events across ${arrays.length} groups`); all.push(...flat); }
        }
      }
    }
  }
  lifeEventCount = all.length;
  if (!all.length) { fail('life', 'life events exist', 'no events/lifeEvents collection found in life.js exports'); return; }
  if (all.length < 60) warn('life', 'event volume for 6h pacing', `${all.length} unique events (see pacing section; repetition/cooldowns will be heavy)`);
  else pass('life', 'event volume', `${all.length} unique events`);
  const ids = all.map((e) => pick(e, ['id', 'key', 'slug'])).filter((v) => v !== undefined);
  if (ids.length) {
    const dup = ids.length - new Set(ids.map(String)).size;
    if (dup) fail('life', 'event ids unique', `${dup} duplicates`);
    else pass('life', 'event ids unique', `${ids.length} ids`);
  }
  const noText = all.filter((e) => !pick(e, ['text', 'title', 'body', 'prompt', 'description'])).length;
  if (noText / all.length > 0.1) warn('life', 'events have text', `${noText}/${all.length} without text/title`);
  const withChoices = all.filter((e) => { const c = pick(e, ['choices', 'options', 'actions']); return Array.isArray(c) && c.length >= 2; }).length;
  info('life', 'events with >=2 choices', `${withChoices}/${all.length} (${fmt((withChoices / all.length) * 100, 0)}%)`);
  if (withChoices / all.length < 0.4) warn('life', 'choices drive the life sim', 'most events are passive text; blueprint wants remembered choices');
  const stages = ['baby', 'child', 'school', 'academy', 'debut', 'peak', 'veteran', 'retir',
    'bayi', 'anak', 'sekolah', 'akademi', 'debut', 'puncak', 'veteran', 'pensiun',
    'family', 'keluarga', 'relationship', 'partner', 'marriage', 'nikah', 'injury', 'cedera',
    'transfer', 'contract', 'kontrak', 'national', 'timnas', 'scout', 'trial'];
  const blob = all.map((e) => JSON.stringify(e).toLowerCase());
  const missingStages = [];
  for (const s of ['baby|bayi', 'school|sekolah', 'academy|akademi', 'debut', 'veteran', 'retir|pensiun',
    'family|keluarga|orang tua', 'partner|pacar|nikah|marriage', 'injur|cedera', 'scout|trial|seleksi']) {
    const re = new RegExp(s, 'i');
    const n = blob.filter((b) => re.test(b)).length;
    info('life', `coverage /${s}/`, `${n} events mention it`);
    if (!n) missingStages.push(s);
  }
  if (missingStages.length) warn('life', 'life-stage coverage', `no events mention: ${missingStages.join(', ')}`);
  else pass('life', 'life-stage coverage', 'baby->retirement, family, partner, injury, scout/trial all represented');
  void stages;
  // Age coverage, when events carry age bounds.
  const bounded = all.filter((e) => isNum(pick(e, ['minAge', 'ageMin', 'fromAge'])) || isNum(pick(e, ['age'])));
  if (bounded.length >= 10) {
    const covered = new Set();
    for (const e of bounded) {
      const lo = pick(e, ['minAge', 'ageMin', 'fromAge', 'age']) ?? 0;
      const hi = pick(e, ['maxAge', 'ageMax', 'toAge', 'age']) ?? lo;
      for (let a = Math.max(0, lo); a <= Math.min(50, hi); a++) covered.add(a);
    }
    const gaps = []; for (let a = 0; a <= 40; a++) if (!covered.has(a)) gaps.push(a);
    if (gaps.length) warn('life', 'age coverage 0-40', `no events for ages: ${gaps.join(', ')}`);
    else pass('life', 'age coverage 0-40', 'every age has at least one eligible event');
  }
  const getters = findFns(roots, /^(getEvents?|eventsFor|eligibleEvents|pickEvent|nextEvent|rollEvent)/i);
  if (getters.length) info('life', 'event getter exposed', getters.map((g) => `${g.label}.${g.path}`).join(', '));
}

/* ---------------- 6. pacing estimate for ~6 hours ---------------- */
function checkPacing(careers) {
  section('PACING (~6h career)');
  const seasons = careers.length ? median(careers.map((c) => c.seasons).filter((s) => isNum(s) && s > 0)) : null;
  const eventsSeen = careers.length ? median(careers.map((c) => c.eventsSeen).filter(isNum)) : null;
  if (!lifeEventCount && !seasons) {
    skip('pacing', '6h estimate', 'no life events and no simulated careers to base it on (modules missing?)');
    return;
  }
  const keyMatches = parseFloat(process.env.QA_KEY_MATCHES_PER_SEASON || '8');
  const decisionsPerMatch = parseFloat(process.env.QA_DECISIONS_PER_MATCH || '6');
  const seasonCount = seasons || 20;
  // Transparent model — every assumption printed, tune via env vars.
  const lifeMinutes = eventsSeen
    ? eventsSeen * 0.5
    : lifeEventCount * 0.5; // ~30s to read + choose per unique event (no repeats counted)
  const matchMinutes = seasonCount * keyMatches * decisionsPerMatch * 0.35; // ~21s per decision incl. dot animation
  const mgmtMinutes = seasonCount * 6; // transfers, training, contracts, dashboard per season
  const total = lifeMinutes + matchMinutes + mgmtMinutes;
  info('pacing', 'model assumptions',
    `seasons=${seasonCount}${seasons ? '' : ' (assumed)'}; life=${eventsSeen ? `${eventsSeen} events seen/career` : `${lifeEventCount} unique events, repeats NOT counted`} x30s; ` +
    `matches=${keyMatches} key/season x ${decisionsPerMatch} decisions x21s; management=6min/season. Tune: QA_KEY_MATCHES_PER_SEASON, QA_DECISIONS_PER_MATCH`);
  info('pacing', 'estimated career length',
    `life ${fmt(lifeMinutes, 0)}min + matches ${fmt(matchMinutes, 0)}min + management ${fmt(mgmtMinutes, 0)}min = ${fmt(total, 0)}min ` +
    `(${fmt(total / 60, 1)}h; plausible range ${fmt((total * 0.7) / 60, 1)}-${fmt((total * 1.4) / 60, 1)}h at 0.7x-1.4x reading/animation speed)`);
  info('pacing', 'blueprint segment budget', 'baby-primary ~45min, junior high-academy ~75min, debut-peak ~180min, veteran-retirement ~45min (total ~345min + slack)');
  if (total < 150) fail('pacing', 'content can fill ~6h', `model gives only ${fmt(total / 60, 1)}h without heavy repetition — add events/match moments or repeat-with-variation`);
  else if (total < 270) warn('pacing', 'content can fill ~6h', `model gives ${fmt(total / 60, 1)}h; gap must come from repeats, full-match watching, or slower reading — verify in a timed playthrough`);
  else if (total > 540) warn('pacing', 'content can fill ~6h', `model gives ${fmt(total / 60, 1)}h — marathon may overstay; check autosave/pause points`);
  else pass('pacing', 'content can fill ~6h', `model gives ${fmt(total / 60, 1)}h`);
}

/* ---------------- 7. save serialize roundtrip (if API present) ---------------- */
function checkSave() {
  section('SAVE ROUNDTRIP');
  const roots = { career: registry.career, db: registry.db, life: registry.life, match: registry.match };
  const serializers = findFns(roots, /^(serialize\w*|serialise\w*|exportSave|saveGame|toSave|encodeSave|dumpState|createAutosave)$/i);
  const deserializers = findFns(roots, /^(deserialize\w*|deserialise\w*|importSave|loadGame|fromSave|decodeSave|loadState|restoreAutosave)$/i);
  if (!serializers.length && !deserializers.length) {
    warn('save', 'serialize API present', 'none found in src modules (may live in index.html UI layer — then verify export/import manually; blueprint requires autosave + export/import)');
    return;
  }
  serializers.sort((a, b) => (/^serialize/i.test(b.name) ? 1 : 0) - (/^serialize/i.test(a.name) ? 1 : 0));
  deserializers.sort((a, b) => (/^deserialize/i.test(b.name) ? 1 : 0) - (/^deserialize/i.test(a.name) ? 1 : 0));
  info('save', 'save API discovered',
    `serialize=[${serializers.map((f) => `${f.label}.${f.path}`).join(', ')}] deserialize=[${deserializers.map((f) => `${f.label}.${f.path}`).join(', ')}]`);
  let sample = { qaMarker: 'qa-roundtrip-123', version: 1,
    player: { name: 'QA Player', age: 17, position: 'ST', rating: 62 },
    seasons: [{ year: 2043, club: 'QA FC', goals: 7 }], flags: { debut: true } };
  const creatorFns = findFns(roots, /^(createCareer|newCareer|startCareer)$/i);
  if (creatorFns.length) {
    setSeed(BASE_SEED + 99);
    const cr = tryCalls(creatorFns[0].fn, creatorFns[0].owner, [
      [{ name: 'QA Save', country: 'Indonesia', position: 'ST', seed: BASE_SEED },
       moduleState.db === 'ok' ? registry.db : undefined, { seed: BASE_SEED }],
      [{ name: 'QA Save', country: 'Indonesia' }], [{}],
    ]);
    if (cr.ok && cr.value && typeof cr.value === 'object') {
      sample = cr.value; sample.qaMarker = 'qa-roundtrip-123';
      info('save', 'roundtrip sample', 'real createCareer() state (+qaMarker)');
    }
  }
  let serialized = null;
  if (serializers.length) {
    const r = tryCalls(serializers[0].fn, serializers[0].owner, [[sample], []]);
    if (r.ok) serialized = r.value;
    else { // maybe it writes to localStorage and returns undefined
      const store = registry.career && registry.career.__sandbox && registry.career.__sandbox.localStorage._store;
      if (store && store.size) serialized = [...store.values()][store.size - 1];
    }
  }
  if (serialized === null || serialized === undefined) {
    warn('save', 'serialize produces output', 'serializer returned nothing readable with a sample state (may need a real career state)');
    return;
  }
  const asText = typeof serialized === 'string' ? serialized : JSON.stringify(serialized);
  info('save', 'serialized size (sample state)', `${(asText.length / 1024).toFixed(1)} KB`);
  if (asText.length > 4 * 1024 * 1024) fail('save', 'save fits localStorage', 'sample already >4MB; real career will exceed ~5MB quota');
  else if (asText.length > 1024 * 1024) warn('save', 'save fits localStorage', 'sample >1MB — check a late-career save against ~5MB quota');
  let parsed = null;
  try { parsed = typeof serialized === 'string' ? JSON.parse(serialized) : serialized; }
  catch { warn('save', 'serialized form is JSON', 'not plain JSON (compressed/encoded is fine if deserialize below works)'); }
  if (deserializers.length) {
    const r = tryCalls(deserializers[0].fn, deserializers[0].owner, [[serialized], [asText]]);
    if (!r.ok) { fail('save', 'deserialize(serialize(state)) works', r.error ? r.error.message : 'returned nothing'); return; }
    const back = typeof r.value === 'string' ? (() => { try { return JSON.parse(r.value); } catch { return r.value; } })() : r.value;
    const marker = back && (back.qaMarker || pick(back, ['qaMarker']));
    if (marker === 'qa-roundtrip-123') pass('save', 'roundtrip preserves state', 'qaMarker survived serialize -> deserialize');
    else if (back && typeof back === 'object') warn('save', 'roundtrip preserves state', 'deserialized to an object but sample marker missing (serializer may only accept real career states — retest with one)');
    else warn('save', 'roundtrip preserves state', `deserializer returned ${typeof back}`);
  } else if (parsed) {
    pass('save', 'serialize -> JSON.parse', 'no deserializer exposed, but output is valid JSON');
  }
}

/* ---------------- 8. static index.html checks ---------------- */
function lineOf(text, index) { return text.slice(0, index).split('\n').length; }
function checkStatic() {
  section('STATIC index.html');
  const file = path.join(ROOT, 'index.html');
  if (!fs.existsSync(file)) { fail('static', 'index.html exists', 'MISSING'); return; }
  const html = fs.readFileSync(file, 'utf8');
  info('static', 'index.html size', `${(html.length / 1024).toFixed(1)} KB`);

  // Offline: no external URLs / assets.
  const external = [];
  for (const m of html.matchAll(/(?:src|href)\s*=\s*["']((?:https?:)?\/\/[^"']+)["']/gi)) external.push(m[1]);
  for (const m of html.matchAll(/@import\s+(?:url\()?["']?((?:https?:)?\/\/[^"')]+)/gi)) external.push(m[1]);
  for (const m of html.matchAll(/url\(\s*["']?((?:https?:)?\/\/[^"')]+)/gi)) external.push(m[1]);
  for (const m of html.matchAll(/fetch\(\s*["'](https?:\/\/[^"']+)["']/gi)) external.push(m[1]);
  const realExternal = external.filter((u) => !/w3\.org/.test(u));
  if (realExternal.length) fail('static', 'offline: no external URLs', [...new Set(realExternal)].slice(0, 8).join(', '));
  else pass('static', 'offline: no external URLs', 'no http(s) src/href/@import/url()/fetch targets');

  // No Ramadan reminders/notifications (Gun: he remembers himself).
  const ramadan = [...html.matchAll(/ramadan|puasa|imsak|sahur|berbuka|tarawih/gi)];
  const notify = [...html.matchAll(/Notification\.|requestPermission|pengingat|reminder|jadwal\s*sholat|prayer\s*time/gi)];
  if (ramadan.length || notify.length)
    fail('static', 'no Ramadan reminders', `ramadan/puasa terms x${ramadan.length}` +
      (ramadan.length ? ` (first line ${lineOf(html, ramadan[0].index)})` : '') +
      `, notification/reminder terms x${notify.length}` +
      (notify.length ? ` (first line ${lineOf(html, notify[0].index)})` : ''));
  else pass('static', 'no Ramadan reminders', 'no ramadan/puasa/imsak/sahur/berbuka/tarawih or Notification/reminder code');

  // Viewport + box model basics.
  if (/<meta[^>]+name=["']viewport["'][^>]*width=device-width/i.test(html)) pass('static', 'viewport meta (device-width)', 'present');
  else fail('static', 'viewport meta (device-width)', 'missing — phone layout will scale/overlap');
  if (/box-sizing\s*:\s*border-box/.test(html)) pass('static', 'box-sizing: border-box', 'present');
  else warn('static', 'box-sizing: border-box', 'absent — padding can push panels past 360px');

  // Overlap-risk patterns (heuristics; screenshot pass is the real proof).
  const minWidths = [...html.matchAll(/min-width\s*:\s*(\d+)px/gi)].map((m) => +m[1]);
  const wideMin = minWidths.filter((w) => w > 360);
  if (wideMin.length) (Math.max(...wideMin) > 412 ? fail : warn)('static', 'no min-width beyond phone width',
    `min-width values >360px: ${[...new Set(wideMin)].join(', ')}px (360/412px screens will clip or scroll sideways)`);
  else pass('static', 'no min-width beyond phone width', minWidths.length ? `max min-width ${Math.max(...minWidths)}px` : 'none declared');
  const vw100 = [...html.matchAll(/width\s*:\s*100vw/gi)].length;
  if (vw100) warn('static', 'no 100vw widths', `${vw100} occurrence(s) — 100vw + scrollbar/padding is a classic horizontal-overflow source`);
  const nowrap = [...html.matchAll(/white-space\s*:\s*nowrap/gi)].length;
  if (nowrap > 6) warn('static', 'nowrap restraint', `${nowrap} white-space:nowrap rules — long Indonesian names/labels may overflow at 360px; ensure ellipsis/containers`);
  else info('static', 'nowrap count', `${nowrap}`);
  const absolute = [...html.matchAll(/position\s*:\s*absolute/gi)].length;
  const fixed = [...html.matchAll(/position\s*:\s*fixed/gi)].length;
  info('static', 'positioned elements', `absolute x${absolute}, fixed x${fixed} (pitch dots/HUD legitimately use these; screenshot pass must confirm no text-over-text)`);
  if (fixed && !/padding-bottom|safe-area-inset-bottom|scroll-padding-bottom/.test(html))
    warn('static', 'fixed bar cannot cover content', 'position:fixed present but no padding-bottom/safe-area/scroll-padding found — bottom nav may cover content');
  else if (fixed) pass('static', 'fixed bar cannot cover content', 'bottom padding / safe-area handling present');
  const negMargins = [...html.matchAll(/margin(?:-\w+)?\s*:\s*-\d+px/gi)].length;
  if (negMargins > 4) warn('static', 'negative margins restraint', `${negMargins} negative-margin rules — overlap risk at narrow widths`);
  const overflowHiddenBody = /body\s*\{[^}]*overflow\s*:\s*hidden/i.test(html);
  if (overflowHiddenBody) warn('static', 'body overflow', 'body{overflow:hidden} can clip content instead of scrolling on short phones');
  const mediaQueries = [...html.matchAll(/@media[^{]+/gi)].length;
  if (!mediaQueries) warn('static', 'responsive breakpoints', 'no @media rules — 360px vs 412px behaviour untested by design');
  else pass('static', 'responsive breakpoints', `${mediaQueries} @media rule(s)`);
  const tinyFonts = [...html.matchAll(/font-size\s*:\s*(\d+(?:\.\d+)?)px/gi)].map((m) => +m[1]).filter((s) => s < 10);
  if (tinyFonts.length) warn('static', 'readable minimum font', `${tinyFonts.length} font-size(s) below 10px (dot name labels?) — check at 360px screenshot`);

  // Integration: are src modules wired into the page?
  const scriptSrcs = [...html.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)].map((m) => m[1]);
  info('static', 'script tags', scriptSrcs.length ? scriptSrcs.join(', ') : 'none (single-file build)');
  const wired = MODULE_FILES.filter((n) => scriptSrcs.some((s) => s.includes(`src/${n}.js`)));
  if (MODULE_FILES.some((n) => moduleState[n] === 'ok') && wired.length < MODULE_FILES.length)
    warn('static', 'src modules wired into index.html',
      `only [${wired.join(', ') || 'none'}] referenced — coordinator: add <script src="src/db.js"> etc. or bundle`);
  else if (wired.length === MODULE_FILES.length) pass('static', 'src modules wired into index.html', 'all four referenced');

  // Locked blueprint rules visible in the page.
  if (/\b3_?000\b/.test(html)) pass('static', '3s decision timer in page', '3000ms constant present');
  else warn('static', '3s decision timer in page', 'no 3000ms constant in index.html (may come from src/match.js)');
  if (/localStorage/.test(html)) pass('static', 'autosave storage', 'localStorage used');
  else warn('static', 'autosave storage', 'no localStorage in index.html');
}

/* ---------------- main ---------------- */
const T_START = Date.now();
section('MODULES');
for (const name of MODULE_FILES) guard('modules', `load ${name}`, () => loadModule(name));
let careers = [];
await guard('database', 'database section', () => checkDatabase());
await guard('naming', 'naming section', () => checkNaming());
careers = (await guard('balance', 'balance section', () => simulateCareers())) || [];
await guard('match', 'match section', () => checkMatch());
await guard('life', 'life section', () => checkLife());
await guard('pacing', 'pacing section', () => checkPacing(careers));
await guard('save', 'save section', () => checkSave());
await guard('static', 'static section', () => checkStatic());

const counts = { PASS: 0, WARN: 0, FAIL: 0, SKIP: 0, INFO: 0 };
for (const r of results) counts[r.status]++;
const fails = results.filter((r) => r.status === 'FAIL');
if (JSON_OUT) {
  console.log(JSON.stringify({ counts, fails, results }, null, 2));
} else {
  section('SUMMARY');
  console.log(`PASS ${counts.PASS}  WARN ${counts.WARN}  FAIL ${counts.FAIL}  SKIP ${counts.SKIP}  INFO ${counts.INFO}` +
    `  (harness wall time ${fmt((Date.now() - T_START) / 1000, 0)}s)`);
  if (fails.length) {
    console.log('\nFAIL LIST (fix these):');
    for (const f of fails) console.log(`  - [${f.section}] ${f.name}${f.detail ? ' — ' + f.detail : ''}`);
  } else {
    console.log('\nNo FAILs. Review WARNs before calling balance done.');
  }
}
process.exitCode = fails.length ? 1 : 0;
