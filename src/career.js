/*
 * Football Career — CAREER ENGINE (child 2/5)
 * Pure simulation, no DOM. Plain JS: window.FCCareer in browser,
 * module.exports in Node. All state is JSON-serializable; the RNG state
 * lives inside the career object, so a save/restore continues identically.
 *
 * Rating doctrine (BLUEPRINT-NOTES): one global world scale. A league can
 * only PROVE a rating up to its proof cap — dominating a small league
 * proves readiness for a step up, not world class. Big jumps require
 * minutes + performance against stronger opposition. Retirement is not
 * capped at 38.
 */
(function (global) {
  'use strict';

  var VERSION = '1.0.0';
  var SAVE_VERSION = 1;

  /* ---------------- small utils ---------------- */
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function round1(v) { return Math.round(v * 10) / 10; }
  function round2(v) { return Math.round(v * 100) / 100; }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function num(v, dflt) { return isNum(v) ? v : (isNum(parseFloat(v)) ? parseFloat(v) : dflt); }
  function slug(s) {
    return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  /* ---------------- deterministic RNG (mulberry32) ---------------- */
  function hashSeed(seed) {
    if (isNum(seed)) return seed >>> 0;
    var s = String(seed == null ? 'football-career' : seed), h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function nextRandom(state) { /* state: {rngState} mutated in place */
    state.rngState = (state.rngState + 0x6D2B79F5) >>> 0;
    var t = state.rngState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function createRng(seed) {
    var state = { rngState: hashSeed(seed) };
    var fn = function () { return nextRandom(state); };
    fn.state = state;
    fn.range = function (lo, hi) { return lo + fn() * (hi - lo); };
    fn.int = function (lo, hi) { return lo + Math.floor(fn() * (hi - lo + 1)); };
    fn.chance = function (p) { return fn() < p; };
    fn.pick = function (arr) { return arr[Math.floor(fn() * arr.length)]; };
    return fn;
  }
  /* career-bound random helpers */
  function rnd(c) { return nextRandom(c); }
  function rRange(c, lo, hi) { return lo + rnd(c) * (hi - lo); }
  function rInt(c, lo, hi) { return lo + Math.floor(rnd(c) * (hi - lo + 1)); }
  function rChance(c, p) { return rnd(c) < p; }
  function rPick(c, arr) { return arr[Math.floor(rnd(c) * arr.length)]; }
  function rNormal(c, mean, sd) { /* approx normal, bounded */
    var s = (rnd(c) + rnd(c) + rnd(c) + rnd(c) - 2) / 2; /* ~[-1,1] */
    return mean + s * 1.7 * sd;
  }
  function poisson(c, lambda) {
    lambda = clamp(lambda, 0.02, 6);
    var L = Math.exp(-lambda), k = 0, p = 1;
    do { k++; p *= rnd(c); } while (p > L && k < 12);
    return k - 1;
  }

  /* ---------------- positions ---------------- */
  var POSITION_GROUPS = {
    GK: 'GK',
    LB: 'DF', RB: 'DF', CB: 'DF', LWB: 'DF', RWB: 'DF', DF: 'DF', SW: 'DF',
    DM: 'MF', CDM: 'MF', CM: 'MF', CAM: 'MF', AM: 'MF', LM: 'MF', RM: 'MF', MF: 'MF',
    LW: 'FW', RW: 'FW', ST: 'FW', CF: 'FW', SS: 'FW', FW: 'FW'
  };
  function positionGroup(pos) {
    return POSITION_GROUPS[String(pos || 'CM').toUpperCase()] || 'MF';
  }
  /* share of team goals / assists a regular starter collects, by position */
  var GOAL_SHARE = { GK: 0.001, DF: 0.045, MF: 0.13, FW: 0.30 };
  var ASSIST_SHARE = { GK: 0.01, DF: 0.07, MF: 0.20, FW: 0.16 };
  function goalShare(pos) {
    var p = String(pos || '').toUpperCase();
    if (p === 'ST' || p === 'CF') return 0.36;
    if (p === 'CAM' || p === 'AM' || p === 'SS') return 0.20;
    if (p === 'CB') return 0.05;
    return GOAL_SHARE[positionGroup(p)];
  }
  function assistShare(pos) {
    var p = String(pos || '').toUpperCase();
    if (p === 'CAM' || p === 'AM' || p === 'LW' || p === 'RW') return 0.24;
    if (p === 'ST' || p === 'CF') return 0.12;
    return ASSIST_SHARE[positionGroup(p)];
  }

  /* ---------------- OVR: position-weighted attributes ----------------
     EA-style weighted sum on ONE global scale (88+ world class, same
     number in every league; league strength scales proof/opportunity,
     never inflates the rating itself). Weights sum to 1 per position:
     ST finishing-led, CB defending/physical-led, wings pace/dribbling,
     CAM passing/dribbling, GK specialised (defending=shot-stopping/
     handling proxy, mental=positioning/composure). */
  var ATTRIBUTE_KEYS_EARLY = ['pace','shooting','passing','dribbling','defending','physical','mental'];
  var POSITION_WEIGHTS = {
    GK:  { pace:.04, shooting:.01, passing:.16, dribbling:.05, defending:.38, physical:.16, mental:.20 },
    CB:  { pace:.10, shooting:.03, passing:.12, dribbling:.05, defending:.40, physical:.26, mental:.04 },
    LB:  { pace:.20, shooting:.03, passing:.16, dribbling:.12, defending:.30, physical:.12, mental:.07 },
    RB:  { pace:.20, shooting:.03, passing:.16, dribbling:.12, defending:.30, physical:.12, mental:.07 },
    LWB: { pace:.22, shooting:.04, passing:.17, dribbling:.14, defending:.24, physical:.12, mental:.07 },
    RWB: { pace:.22, shooting:.04, passing:.17, dribbling:.14, defending:.24, physical:.12, mental:.07 },
    DM:  { pace:.08, shooting:.05, passing:.24, dribbling:.10, defending:.30, physical:.16, mental:.07 },
    CM:  { pace:.10, shooting:.10, passing:.30, dribbling:.18, defending:.14, physical:.10, mental:.08 },
    CAM: { pace:.12, shooting:.16, passing:.30, dribbling:.26, defending:.03, physical:.05, mental:.08 },
    LM:  { pace:.24, shooting:.10, passing:.22, dribbling:.24, defending:.08, physical:.06, mental:.06 },
    RM:  { pace:.24, shooting:.10, passing:.22, dribbling:.24, defending:.08, physical:.06, mental:.06 },
    LW:  { pace:.26, shooting:.16, passing:.16, dribbling:.26, defending:.02, physical:.08, mental:.06 },
    RW:  { pace:.26, shooting:.16, passing:.16, dribbling:.26, defending:.02, physical:.08, mental:.06 },
    SS:  { pace:.18, shooting:.26, passing:.16, dribbling:.22, defending:.02, physical:.10, mental:.06 },
    CF:  { pace:.16, shooting:.30, passing:.12, dribbling:.20, defending:.02, physical:.16, mental:.04 },
    ST:  { pace:.16, shooting:.30, passing:.10, dribbling:.20, defending:.02, physical:.18, mental:.04 }
  };
  var GROUP_WEIGHTS = {
    GK: POSITION_WEIGHTS.GK, DF: POSITION_WEIGHTS.CB,
    MF: POSITION_WEIGHTS.CM, FW: POSITION_WEIGHTS.ST
  };
  function positionWeights(pos) {
    var p = String(pos || 'CM').toUpperCase();
    return POSITION_WEIGHTS[p] || GROUP_WEIGHTS[positionGroup(p)];
  }
  function overallFromAttributes(attributes, pos) {
    var w = positionWeights(pos), sum = 0;
    ATTRIBUTE_KEYS_EARLY.forEach(function (k) {
      sum += clamp(num(attributes && attributes[k], 50), 1, 99) * w[k];
    });
    return round1(sum);
  }
  /* Peak ages (research): forwards/wings ~25, fullbacks 23-27, CM 25-30,
     CB 26-31, GK 28-34 with slow decline. Speed peaks 20-24, strength/
     tactical 25-29, mental sustains into the early 30s. */
  var POSITION_PEAK_AGE = { GK:31, CB:29, LB:25, RB:25, LWB:25, RWB:25, SW:29,
    DM:29, CDM:29, CM:28, CAM:27, AM:27, LM:26, RM:26, LW:25, RW:25,
    ST:25, CF:25, SS:26 };
  function positionPeakAge(pos) {
    var p = String(pos || '').toUpperCase();
    if (POSITION_PEAK_AGE[p]) return POSITION_PEAK_AGE[p];
    return { GK:31, DF:28, MF:28, FW:25 }[positionGroup(p)];
  }
  /* Age caps: no 99 (or 90, or 80) at debut. A generational potential
     lifts the cap a little -- a 17yo wonderkid can be ~66-70 OVR, still
     nowhere near elite. Caps bind gains/creation, never pull an
     established veteran down. */
  function ratingCapForAge(age, potential) {
    var a = num(age, 24);
    var base = a <= 14 ? 48 : a === 15 ? 52 : a === 16 ? 56 : a === 17 ? 60
      : a === 18 ? 64 : a === 19 ? 68 : a === 20 ? 72 : a === 21 ? 75
      : a === 22 ? 78 : a === 23 ? 81 : a === 24 ? 84 : a === 25 ? 86
      : a === 26 ? 88 : a === 27 ? 89 : a === 28 ? 90 : a === 29 ? 91 : 92;
    var lift = clamp((num(potential, 75) - 82) * 0.35, 0, 5);
    return round1(base + (a <= 23 ? lift : lift * 0.5));
  }
  var ATTR_AGE_OFFSET = { pace:7, shooting:3, passing:3, dribbling:5,
    defending:2, physical:0, mental:-2 };
  function attributeCapForAge(age, key, potential) {
    var a = num(age, 24);
    var cap = ratingCapForAge(a, potential) + (ATTR_AGE_OFFSET[key] || 0);
    if (key === 'pace' && a >= 30) cap -= (a - 29) * 2.2;      /* speed goes first */
    if (key === 'physical' && a >= 32) cap -= (a - 31) * 1.1;
    if (key === 'mental' && a >= 27) cap += Math.min(4, a - 26); /* game IQ lasts */
    return round1(clamp(cap, 30, 97));
  }

  /* ---------------- era / money ---------------- */
  /* Fees & wages by era: 2000 ≈ 0.23x of 2026, growth continues after. */
  function eraInflation(year) {
    return round2(Math.min(2.2, Math.pow(1.058, num(year, 2026) - 2026)));
  }
  /* The highest global rating a league of this strength can prove.
     Anchored to prototype: Indonesia(58)->72, England(90)->93. */
  function leagueProofCap(leagueStrength) {
    return clamp(Math.round(34 + 0.65 * num(leagueStrength, 58)), 48, 97);
  }
  function marketValueEUR(player, year, leagueStrength) {
    var rating = num(player.rating, 60), age = num(player.age, 24);
    var pot = num(player.potential, rating);
    var v = 800000 * Math.exp((rating - 60) * 0.17); /* 70->4.4m 80->24m 90->132m (2026) */
    if (age <= 21) v *= 1 + clamp(pot - rating, 0, 20) * 0.045;      /* youth premium */
    else if (age >= 30) v *= Math.pow(0.82, age - 29);                 /* veteran decay */
    else if (age >= 24 && age <= 28) v *= 1.12;                        /* prime */
    if (player.contract && isNum(player.contract.yearsLeft)) {
      if (player.contract.yearsLeft <= 0) v *= 0.25;
      else if (player.contract.yearsLeft === 1) v *= 0.65;
    }
    if (isNum(leagueStrength)) { /* exposure: small-league stars are cheap, elite-league stars premium */
      v *= Math.exp((leagueStrength - 75) * (leagueStrength >= 75 ? 0.02 : 0.055));
    }
    return Math.round(v * eraInflation(year) / 1000) * 1000;
  }
  /* What a club can actually pay: ~3 years of its top wage. Small-league
     clubs cannot bid European fees however good the player is. */
  function clubMaxFeeEUR(club, leagueStrength, year) {
    return Math.round(clubWageCapWeekly(club, leagueStrength, year) * 52 * 3 / 1000) * 1000;
  }
  /* Weekly wage (EUR) a player of this rating commands in this league. */
  function wageForRating(rating, leagueStrength, year) {
    var w = 350 * Math.exp((num(rating, 60) - 50) * 0.155);
    w *= Math.exp((num(leagueStrength, 65) - 75) * 0.025);
    return Math.round(w * eraInflation(year) / 10) * 10;
  }
  function clubWageCapWeekly(club, leagueStrength, year) {
    var tier = num(club && club.budgetTier, 0); /* 1..5 if db provides it */
    var cap = wageForRating(num(club && club.strength, 60) + 7, leagueStrength, year);
    if (tier > 0) cap *= 0.55 + tier * 0.22;
    return Math.round(cap / 10) * 10;
  }

  /* ---------------- db normalisation ----------------
     Accepts the shapes other children may produce: arrays or id-maps,
     strength|rating|overall|power, club as id/name/[name,abbr,color],
     league strength explicit or derived from its clubs. The career keeps
     a minimal snapshot so saves are self-contained. */
  function toArray(x) {
    if (Array.isArray(x)) return x;
    if (x && typeof x === 'object') {
      return Object.keys(x).map(function (k) {
        var v = x[k];
        if (v && typeof v === 'object' && v.id == null) v = Object.assign({ id: k }, v);
        return v;
      });
    }
    return [];
  }
  function normStrength(v, dflt) {
    var s = num(v, NaN);
    if (!isNum(s)) return dflt;
    if (s > 0 && s <= 1) return Math.round(40 + s * 55);      /* 0..1 */
    if (s > 1 && s <= 5) return Math.round(42 + s * 10);      /* star rating */
    return clamp(Math.round(s), 25, 99);
  }
  function normalizeDb(db, player) {
    db = db || {};
    var leagues = toArray(db.leagues || db.divisions).map(function (l, i) {
      return {
        id: String(l.id != null ? l.id : slug(l.name || ('league-' + i))),
        name: l.name || ('League ' + (i + 1)),
        countryId: l.countryId != null ? String(l.countryId) : (l.country ? slug(l.country) : null),
        country: l.country || null,
        tier: Math.max(1, Math.round(num(l.tier != null ? l.tier : l.division, 1))),
        strength: normStrength(l.strength != null ? l.strength : (l.rating != null ? l.rating : l.power), NaN),
        teams: Math.max(0, Math.round(num(l.teams, 0))),
        promotionSpots: Math.max(0, Math.round(num(l.promotionSpots,
          l.rules && l.rules.movement ? num(l.rules.movement.promotionAuto,0)+num(l.rules.movement.promotionPlayoff,0) : 0))),
        relegationSpots: Math.max(0, Math.round(num(l.relegationSpots,
          l.rules && l.rules.movement ? num(l.rules.movement.relegationAuto,0)+num(l.rules.movement.relegationPlayoff,0) : 0))),
        promotionTo: l.rules && l.rules.movement ? (l.rules.movement.promotionTo||null) : null,
        relegationTo: l.rules && l.rules.movement ? (l.rules.movement.relegationTo||null) : null
      };
    });
    var leagueById = {}, leagueByName = {};
    leagues.forEach(function (l) { leagueById[l.id] = l; leagueByName[slug(l.name)] = l; });

    var clubs = toArray(db.clubs || db.teams).map(function (c, i) {
      if (Array.isArray(c)) c = { name: c[0], abbr: c[1], color: c[2] };
      var leagueRef = c.leagueId != null ? c.leagueId : c.league;
      var league = leagueRef != null
        ? (leagueById[String(leagueRef)] || leagueByName[slug(leagueRef)]) : null;
      if (!league && leagueRef != null) {
        league = { id: slug(leagueRef), name: String(leagueRef), countryId: c.country ? slug(c.country) : null,
          country: c.country || null, tier: 1, strength: NaN, teams: 0, promotionSpots: 0, relegationSpots: 0 };
        leagues.push(league); leagueById[league.id] = league; leagueByName[slug(league.name)] = league;
      }
      return {
        id: String(c.id != null ? c.id : slug(c.name || ('club-' + i))),
        name: c.name || ('Club ' + (i + 1)),
        abbr: c.abbr || c.initials || null, color: c.color || c.colours || c.colors || null,
        leagueId: league ? league.id : null, _origLeagueId: league ? league.id : null,
        countryId: c.countryId != null ? String(c.countryId) : (c.country ? slug(c.country)
          : (league ? league.countryId : null)),
        country: c.country || (league ? league.country : null),
        strength: normStrength(c.strength != null ? c.strength
          : (c.rating != null ? c.rating : (c.overall != null ? c.overall : c.power)), NaN),
        budgetTier: clamp(Math.round(num(c.budgetTier, 0)), 0, 5),
        academyQuality: normStrength(c.academyQuality, NaN),
        form: []
      };
    });

    var countryRows = toArray(db.countries || db.nations);
    var nationalRows = toArray(db.nationalTeams);
    if (!countryRows.length) countryRows = nationalRows;
    var ntByCode = {}, ntBySlug = {};
    nationalRows.forEach(function (n) { if (n.code) ntByCode[n.code] = n; ntBySlug[slug(n.name)] = n; });
    var countries = countryRows.map(function (c, i) {
      var nt = (c.code && ntByCode[c.code]) || ntBySlug[slug(c.name)];
      return {
        id: String(c.code != null ? c.code : (c.id != null ? c.id : slug(c.name || ('country-' + i)))),
        code: c.code || null,
        name: c.name || ('Country ' + (i + 1)),
        strength: normStrength(c.nationalTeamStrength != null ? c.nationalTeamStrength
          : (c.nationalStrength != null ? c.nationalStrength
            : (nt ? nt.strength : (c.strength != null ? c.strength
              : (c.footballStrength != null ? c.footballStrength : c.rating)))), NaN)
      };
    });

    /* derive missing strengths */
    leagues.forEach(function (l) {
      if (!isNum(l.strength)) {
        var inLeague = clubs.filter(function (c) { return c.leagueId === l.id && isNum(c.strength); });
        l.strength = inLeague.length
          ? Math.round(inLeague.reduce(function (a, c) { return a + c.strength; }, 0) / inLeague.length)
          : num(player && player.leagueStrength, 58);
      }
    });
    clubs.forEach(function (c) {
      if (!isNum(c.strength)) {
        var l = leagueById[c.leagueId];
        c.strength = (l ? l.strength : 58) + ((hashSeed(c.id) % 11) - 5);
      }
      if (!isNum(c.academyQuality)) c.academyQuality = clamp(c.strength - 4, 30, 95);
      if (!c.budgetTier) c.budgetTier = c.strength >= 84 ? 5 : c.strength >= 76 ? 4
        : c.strength >= 68 ? 3 : c.strength >= 60 ? 2 : 1;
    });
    countries.forEach(function (c) { if (!isNum(c.strength)) c.strength = 62; });
    /* reciprocal movement: if tier1 relegates 3 to tier2, tier2 promotes 3 */
    leagues.forEach(function (l) {
      if (l.relegationSpots > 0) {
        var below = leagues.filter(function (x) { return x.id === l.relegationTo; })[0]
          || leagues.filter(function (x) { return x.tier === l.tier + 1 && x.countryId === l.countryId; })[0];
        if (below && !below.promotionSpots) below.promotionSpots = l.relegationSpots;
        if (below && !l.relegationTo) l.relegationTo = below.id;
      }
      if (l.promotionSpots > 0 && !l.promotionTo) {
        var above = leagues.filter(function (x) { return x.tier === l.tier - 1 && x.countryId === l.countryId; })[0];
        if (above) l.promotionTo = above.id;
      }
    });
    return { leagues: leagues, clubs: clubs, countries: countries };
  }

  /* Lookup indexes live in a WeakMap so the 1,600-club v3 database does not
     turn every findClub/findLeague into a slug-scan, and saves stay clean. */
  var INDEX_CACHE = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  function dbIndexes(db) {
    if (!INDEX_CACHE) return null;
    var idx = INDEX_CACHE.get(db);
    if (idx && idx.clubCount === db.clubs.length && idx.leagueCount === db.leagues.length) return idx;
    idx = { clubCount: db.clubs.length, leagueCount: db.leagues.length,
      clubById: {}, clubBySlug: {}, leagueById: {}, leagueBySlug: {},
      clubsByLeague: null, leagueVersion: -1 };
    db.clubs.forEach(function (c) { idx.clubById[c.id] = c; if (!idx.clubBySlug[slug(c.name)]) idx.clubBySlug[slug(c.name)] = c; });
    db.leagues.forEach(function (l) { idx.leagueById[l.id] = l; idx.leagueBySlug[slug(l.name)] = l; });
    INDEX_CACHE.set(db, idx);
    return idx;
  }
  function findClub(career, ref) {
    if (ref == null) return null;
    if (Array.isArray(ref)) ref = ref[0];
    if (typeof ref === 'object') ref = ref.id != null ? ref.id : ref.name;
    var idx = dbIndexes(career.db);
    if (idx) return idx.clubById[String(ref)] || idx.clubBySlug[slug(ref)] || null;
    var clubs = career.db.clubs;
    for (var i = 0; i < clubs.length; i++) {
      if (clubs[i].id === String(ref) || slug(clubs[i].name) === slug(ref)) return clubs[i];
    }
    return null;
  }
  function findLeague(career, ref) {
    if (ref == null) return null;
    if (typeof ref === 'object') ref = ref.id != null ? ref.id : ref.name;
    var idx = dbIndexes(career.db);
    if (idx) return idx.leagueById[String(ref)] || idx.leagueBySlug[slug(ref)] || null;
    var leagues = career.db.leagues;
    for (var i = 0; i < leagues.length; i++) {
      if (leagues[i].id === String(ref) || slug(leagues[i].name) === slug(ref)) return leagues[i];
    }
    return null;
  }
  function getClub(career) { return findClub(career, career.player.clubId); }
  function currentLeague(career) {
    var club = getClub(career);
    return club ? findLeague(career, club.leagueId) : null;
  }
  /* Lazily built league->clubs index (single-file friendly: no extra
     loading, just no repeated 1,600-club scans). Invalidated by a
     version counter bumped wherever a club changes league. */
  function leagueClubs(career, leagueId) {
    var idx = dbIndexes(career.db);
    if (!idx) return career.db.clubs.filter(function (c) { return c.leagueId === leagueId; });
    var version = career.db._leagueVersion || 0;
    if (!idx.clubsByLeague || idx.leagueVersion !== version) {
      idx.clubsByLeague = {};
      career.db.clubs.forEach(function (c) {
        (idx.clubsByLeague[c.leagueId] = idx.clubsByLeague[c.leagueId] || []).push(c);
      });
      idx.leagueVersion = version;
    }
    return (idx.clubsByLeague[leagueId] || []).slice();
  }
  function bumpLeagueVersion(career) {
    career.db._leagueVersion = (career.db._leagueVersion || 0) + 1;
  }

  /* Pad a thin league to its real team count (db seed is tiered: e.g. 8 of
     18 Liga 1 clubs). Fillers are flagged so the UI can style/replace them.
     Lazy: only leagues the player actually plays in get padded. */
  function ensureLeagueSize(career, league) {
    if (!league) return;
    var target = 8; /* only pad tiny leagues; never invent fake top-flight clubs */
    var existing = leagueClubs(career, league.id);
    var median = existing.length ? existing.map(function (c) { return c.strength; }).sort(function (a, b) { return a - b; })[Math.floor(existing.length / 2)] : league.strength;
    for (var i = existing.length; i < target; i++) {
      career.db.clubs.push({
        id: league.id + '-club-' + (i + 1),
        name: league.name + ' Club ' + (i + 1), filler: true,
        abbr: null, color: null, leagueId: league.id,
        countryId: league.countryId, country: league.country,
        strength: clamp(median + rInt(career, -6, 2), 25, 96),
        budgetTier: 2, academyQuality: clamp(league.strength - 6, 30, 95), form: []
      });
    }
  }

  /* ---------------- career creation ---------------- */
  var ATTRIBUTE_KEYS = ['pace', 'shooting', 'passing', 'dribbling', 'defending', 'physical', 'mental'];
  function deriveAttributes(player, rating, rngState, age, potential) {
    var given = player.attributes || player.attrs || {};
    var pos = String(player.position || 'CM').toUpperCase(), g = positionGroup(pos);
    var bias = {
      GK:  { pace: -22, shooting: -38, passing: -6, dribbling: -20, defending: 4, physical: 2, mental: 4 },
      DF:  { pace: -4, shooting: -20, passing: -4, dribbling: -10, defending: 8, physical: 6, mental: 2 },
      MF:  { pace: 0, shooting: -6, passing: 7, dribbling: 4, defending: -2, physical: -2, mental: 3 },
      FW:  { pace: 6, shooting: 8, passing: -2, dribbling: 6, defending: -24, physical: 0, mental: 0 }
    }[g];
    var out = {};
    ATTRIBUTE_KEYS.forEach(function (k) {
      /* Even hand-supplied 99s are age-capped: no 99 technique/mental
         at debut, whatever the input claims. */
      var cap = attributeCapForAge(age != null ? age : num(player.age, 24), k,
        potential != null ? potential : num(player.potential, rating));
      out[k] = clamp(Math.round(num(given[k], rating + bias[k] + (nextRandom(rngState) * 8 - 4))), 15, cap);
    });
    return out;
  }

  function createCareer(player, db, options) {
    player = player || {}; options = options || {};
    var seed = options.seed != null ? options.seed
      : (player.seed != null ? player.seed : (player.name || 'player') + ':' + (player.birthYear || ''));
    var career = {
      version: SAVE_VERSION, engineVersion: VERSION,
      seed: seed, rngState: hashSeed(seed),
      seasonYear: 2026, seasonIndex: 0, status: 'active',
      player: null, db: normalizeDb(db, player),
      current: null, lastSeason: null, offers: [],
      history: [], awards: [], trophies: [], transferHistory: [],
      totals: { seasons: 0, apps: 0, starts: 0, minutes: 0, goals: 0, assists: 0,
        cleanSheets: 0, titles: 0, promotions: 0, relegations: 0, earningsEUR: 0 },
      records: { bestSeasonGoals: 0, bestSeasonAvgRating: 0, mostAppsOneClub: 0, milestones: [] },
      legacy: null, retirement: null
    };

    var birthYear = Math.round(num(player.birthYear, NaN));
    var age = Math.round(num(player.age, NaN));
    var startYear = Math.round(num(options.startYear != null ? options.startYear : player.seasonYear, NaN));
    if (!isNum(startYear)) startYear = isNum(birthYear) ? birthYear + (isNum(age) ? age : 17) : 2026;
    if (!isNum(age)) age = isNum(birthYear) ? startYear - birthYear : 17;
    if (!isNum(birthYear)) birthYear = startYear - age;
    career.seasonYear = startYear;

    /* resolve / create the player's club + league, pad thin leagues */
    var club = findClub(career, player.clubId != null ? player.clubId : player.club);
    if (!club) {
      var league = findLeague(career, player.leagueId != null ? player.leagueId : player.league);
      if (!league) {
        league = { id: slug(player.league || 'home-league'), name: player.league || 'Home League',
          countryId: player.country ? slug(player.country) : null, country: player.country || null,
          tier: 1, strength: normStrength(player.leagueStrength, 58), teams: 0,
          promotionSpots: 0, relegationSpots: 0 };
        career.db.leagues.push(league);
      }
      var clubName = Array.isArray(player.club) ? player.club[0]
        : (typeof player.club === 'string' ? player.club : 'Home Club');
      club = { id: slug(clubName), name: clubName,
        abbr: Array.isArray(player.club) ? player.club[1] : null,
        color: Array.isArray(player.club) ? player.club[2] : null,
        leagueId: league.id, countryId: league.countryId, country: league.country,
        strength: clamp(league.strength + rInt(career, -3, 3), 25, 99),
        budgetTier: 2, academyQuality: clamp(league.strength - 4, 30, 95), form: [] };
      career.db.clubs.push(club);
    }
    var homeLeague = findLeague(career, club.leagueId);
    ensureLeagueSize(career, homeLeague);

    var rawPotential = clamp(round1(num(player.potential, NaN)), 25, 97);
    var rating = clamp(round1(num(player.rating != null ? player.rating : player.overall,
      clamp(club.strength - 8 + rRange(career, -3, 3), 35, 80))), 25,
      ratingCapForAge(age, isNum(rawPotential) ? rawPotential : 80));
    var potential = isNum(rawPotential) ? Math.max(rawPotential, rating)
      : clamp(round1(rating + clamp(26 - age, 0, 14) * rRange(career, 0.5, 1.1)), rating, 97);
    var countryId = player.countryId != null ? String(player.countryId)
      : (player.nationality ? String(player.nationality)
        : (player.country ? String(player.country) : club.countryId));
    var matchedCountry = career.db.countries.filter(function (c) {
      return slug(c.id) === slug(countryId) || slug(c.code) === slug(countryId)
        || slug(c.name) === slug(countryId);
    })[0];
    if (matchedCountry) countryId = matchedCountry.id;

    career.player = {
      id: player.id != null ? String(player.id) : 'player',
      name: player.name || 'Pemain',
      birthYear: birthYear, age: age,
      position: String(player.position || 'CM').toUpperCase(),
      positionGroup: positionGroup(player.position),
      nationality: player.nationality || player.country || club.country || null,
      countryId: countryId,
      heightCm: Math.round(num(player.heightCm != null ? player.heightCm : player.height, 175)),
      foot: player.foot || 'right',
      rating: rating, potential: potential, peakRating: rating,
      attributes: deriveAttributes(player, rating, career, age, potential),
      professionalism: clamp(Math.round(num(player.professionalism, rRange(career, 45, 85))), 5, 99),
      durability: clamp(Math.round(num(player.durability, rRange(career, 45, 85))), 5, 99),
      injuryProneness: clamp(Math.round(num(player.injuryProneness, rRange(career, 15, 55))), 0, 95),
      coachingInterest: clamp(Math.round(num(player.coachingInterest, rRange(career, 20, 80))), 0, 99),
      morale: clamp(Math.round(num(player.morale, 65)), 0, 100),
      energy: 100, form: 0, /* -3..+3 */
      coachTrust: clamp(Math.round(num(player.coachTrust,
        50 + (rating - club.strength) * 2.2)), 5, 97),
      clubId: club.id, parentClubId: null, loanReturnSeason: null,
      status: 'active', injuredWeeks: 0, injuryHistory: [],
      trainingPoints: 0, freeAgentSeasons: 0, seasonsAtClub: 0,
      balanceEUR: Math.round(num(player.balanceEUR, 0)),
      agent: player.agent && typeof player.agent === 'object'
        ? { name: player.agent.name || 'Agent', quality: clamp(num(player.agent.quality, 50), 0, 99),
            feePct: clamp(num(player.agent.feePct, 7), 0, 20) }
        : { name: player.agent || 'Agent Keluarga', quality: 45, feePct: 5 },
      contract: null,
      national: { countryId: countryId, caps: 0, goals: 0, debutYear: null, lastCallupYear: null, tournaments: 0 }
    };
    var years = Math.max(1, Math.round(num(player.contractYears, age <= 19 ? 3 : 4)));
    career.player.contract = {
      clubId: club.id, yearsLeft: years,
      wageWeeklyEUR: Math.round(num(player.wageWeeklyEUR != null ? player.wageWeeklyEUR : player.wage,
        wageForRating(rating, homeLeague ? homeLeague.strength : 58, startYear))),
      releaseClauseEUR: Math.round(marketValueEUR(career.player, startYear) * 1.8),
      signingBonusEUR: 0
    };
    career.retirement = { projectedAge: projectRetirement(career), year: null, reason: null };
    return career;
  }

  /* ---------------- fixtures & standings ---------------- */
  /* Circle-method round robin. double=true adds the reversed second leg. */
  function generateFixtures(clubIds, options) {
    options = options || {};
    var ids = clubIds.slice();
    if (ids.length % 2 === 1) ids.push(null); /* bye */
    var n = ids.length, rounds = [], ring = ids.slice();
    for (var r = 0; r < n - 1; r++) {
      var matches = [];
      for (var i = 0; i < n / 2; i++) {
        var a = ring[i], b = ring[n - 1 - i];
        if (a == null || b == null) continue;
        var homeFirst = i === 0 ? (r % 2 === 0) : ((r + i) % 2 === 0);
        matches.push(homeFirst ? { homeId: a, awayId: b } : { homeId: b, awayId: a });
      }
      rounds.push({ round: r + 1, matches: matches });
      ring.splice(1, 0, ring.pop());
    }
    if (options.double !== false) {
      var firstLeg = rounds.length;
      for (var j = firstLeg - 1; j >= 0; j--) {
        rounds.push({ round: firstLeg + (firstLeg - j), matches: rounds[j].matches.map(function (m) {
          return { homeId: m.awayId, awayId: m.homeId };
        }) });
      }
    }
    return rounds;
  }
  function createStandings(clubIds) {
    return clubIds.map(function (id) {
      return { clubId: id, played: 0, won: 0, drawn: 0, lost: 0,
        gf: 0, ga: 0, gd: 0, points: 0, form: [] };
    });
  }
  function applyResult(table, result) {
    var home = null, away = null, i;
    for (i = 0; i < table.length; i++) {
      if (table[i].clubId === result.homeId) home = table[i];
      if (table[i].clubId === result.awayId) away = table[i];
    }
    if (!home || !away || home === away) throw new Error('applyResult: club not in standings');
    result = { homeId: result.homeId, awayId: result.awayId,
      homeGoals: clamp(Math.round(num(result.homeGoals,0)),0,15),
      awayGoals: clamp(Math.round(num(result.awayGoals,0)),0,15) };
    home.played++; away.played++;
    home.gf += result.homeGoals; home.ga += result.awayGoals;
    away.gf += result.awayGoals; away.ga += result.homeGoals;
    if (result.homeGoals > result.awayGoals) {
      home.won++; away.lost++; home.points += 3; home.form.push('W'); away.form.push('L');
    } else if (result.homeGoals < result.awayGoals) {
      away.won++; home.lost++; away.points += 3; home.form.push('L'); away.form.push('W');
    } else {
      home.drawn++; away.drawn++; home.points++; away.points++;
      home.form.push('D'); away.form.push('D');
    }
    home.gd = home.gf - home.ga; away.gd = away.gf - away.ga;
    home.form = home.form.slice(-5); away.form = away.form.slice(-5);
    return table;
  }
  function sortStandings(table) {
    return table.slice().sort(function (a, b) {
      return b.points - a.points || b.gd - a.gd || b.gf - a.gf || b.won - a.won
        || String(a.clubId).localeCompare(String(b.clubId));
    });
  }
  function formPoints(form) {
    if (!form || !form.length) return 0;
    var pts = form.reduce(function (a, r) { return a + (r === 'W' ? 3 : r === 'D' ? 1 : 0); }, 0);
    return (pts / (form.length * 3) - 0.45) * 4; /* roughly -1.8..+2.2 strength points */
  }

  /* ---------------- match simulation ----------------
     Weighted by team strength, recent form and home advantage.
     rng: a function, a seed, or a career/state object with rngState. */
  function asState(rng) {
    if (typeof rng === 'function') return { fn: rng };
    if (rng && typeof rng === 'object' && isNum(rng.rngState)) return rng;
    return { rngState: hashSeed(rng) };
  }
  function simMatchWithState(state, home, away) {
    var rand = state.fn ? state.fn : function () { return nextRandom(state); };
    var hs = num(home.strength, 60) + formPoints(home.form);
    var as = num(away.strength, 60) + formPoints(away.form);
    var homeXg = clamp(1.38 * Math.exp((hs - as) / 16) * 1.16, 0.15, 4.2);
    var awayXg = clamp(1.12 * Math.exp((as - hs) / 16), 0.12, 3.8);
    var holder = { rngState: state.rngState };
    var hg, ag;
    if (state.fn) { /* poisson via supplied fn */
      var pois = function (lambda) {
        var L = Math.exp(-clamp(lambda, 0.02, 6)), k = 0, p = 1;
        do { k++; p *= rand(); } while (p > L && k < 12);
        return k - 1;
      };
      hg = pois(homeXg); ag = pois(awayXg);
    } else {
      hg = poisson(holder, homeXg); ag = poisson(holder, awayXg);
      state.rngState = holder.rngState;
    }
    return { homeId: home.id, awayId: away.id, homeGoals: hg, awayGoals: ag,
      homeXg: round2(homeXg), awayXg: round2(awayXg) };
  }
  function simulateMatch(home, away, rng) {
    return simMatchWithState(asState(rng), home || {}, away || {});
  }

  /* ---------------- training, energy, injury ---------------- */
  var TRAINING_FOCUS = {
    pace: ['pace'], finishing: ['shooting'], passing: ['passing'],
    dribbling: ['dribbling'], defending: ['defending'],
    strength: ['physical'], mentality: ['mental'], balanced: ATTRIBUTE_KEYS,
    technical: ['shooting','passing','dribbling'], physical: ['pace','physical'],
    mental: ['mental']
  };
  var INJURY_TYPES = [
    { type: 'knock', weeks: [1, 2], weight: 34 },
    { type: 'muscle strain', weeks: [2, 5], weight: 30 },
    { type: 'ankle sprain', weeks: [3, 8], weight: 18 },
    { type: 'hamstring tear', weeks: [4, 10], weight: 11 },
    { type: 'knee ligament', weeks: [14, 30], weight: 5 },
    { type: 'ACL rupture', weeks: [24, 42], weight: 2 }
  ];
  function rollInjury(career, baseRisk) {
    var p = career.player;
    var risk = baseRisk * (0.55 + p.injuryProneness / 70) * (1.25 - p.durability / 160)
      * (p.energy < 45 ? 1.6 : p.energy < 65 ? 1.2 : 1)
      * (p.age >= 32 ? 1.35 : p.age <= 19 ? 1.1 : 1);
    if (!rChance(career, clamp(risk, 0, 0.6))) return null;
    var total = INJURY_TYPES.reduce(function (a, t) { return a + t.weight; }, 0);
    var roll = rnd(career) * total, chosen = INJURY_TYPES[0];
    for (var i = 0; i < INJURY_TYPES.length; i++) {
      roll -= INJURY_TYPES[i].weight;
      if (roll <= 0) { chosen = INJURY_TYPES[i]; break; }
    }
    var weeks = rInt(career, chosen.weeks[0], chosen.weeks[1]);
    p.injuredWeeks = Math.max(p.injuredWeeks, weeks);
    var record = { seasonYear: career.seasonYear, age: p.age, type: chosen.type, weeks: weeks };
    p.injuryHistory.push(record);
    p.morale = clamp(p.morale - Math.min(25, weeks), 0, 100);
    p.coachTrust = clamp(p.coachTrust - Math.min(12, weeks * 0.5), 0, 100);
    if (weeks >= 14) p.durability = clamp(p.durability - 4, 5, 99);
    return record;
  }
  /* One training block. focus: pace|finishing|passing|dribbling|defending|
     strength|mentality|balanced. intensity 0..1 (default 0.6). */
  function train(career, options) {
    options = options || {};
    var p = career.player;
    var focus = TRAINING_FOCUS[options.focus] ? options.focus : 'balanced';
    var intensity = clamp(num(options.intensity, 0.6), 0, 1);
    var weeks = Math.max(1, Math.round(num(options.weeks, 1)));
    var club = getClub(career);
    var quality = club ? 0.6 + club.academyQuality / 110 : 0.55; /* free agent trains alone */
    var ageFactor = p.age <= 21 ? 1.25 : p.age <= 27 ? 1 : p.age <= 31 ? 0.6 : 0.3;
    var gains = {};
    var injuryRecord = null;
    for (var w = 0; w < weeks; w++) {
      var injured = p.injuredWeeks > 0;
      var effIntensity = injured ? intensity * 0.25 : intensity;
      p.energy = clamp(p.energy - effIntensity * 12 + 15, 5, 100);
      var points = effIntensity * quality * ageFactor * (0.7 + p.professionalism / 130);
      p.trainingPoints += points;
      TRAINING_FOCUS[focus].forEach(function (k) {
        var cap = attributeCapForAge(p.age, k, p.potential);
        var headroom = Math.pow(clamp((cap - p.attributes[k]) / 18, 0, 1), 0.7);
        var gain = points * (0.16 / TRAINING_FOCUS[focus].length * (focus==='balanced'?1.4:1))
          * clamp((p.potential + 6 - p.attributes[k]) / 30, 0, 1) * headroom;
        if (gain > 0 && p.attributes[k] < cap) {
          var beforeAttr = p.attributes[k];
          p.attributes[k] = clamp(round1(p.attributes[k] + gain), 15, Math.max(cap, beforeAttr));
          gains[k] = round2((gains[k] || 0) + (p.attributes[k] - beforeAttr));
        }
      });
      if (injured) p.injuredWeeks = Math.max(0, p.injuredWeeks - 1);
      else { var inj = rollInjury(career, 0.004 + intensity * intensity * 0.012); if (inj) injuryRecord = inj; }
    }
    if (intensity >= 0.45 && p.professionalism >= 55) {
      p.coachTrust = clamp(p.coachTrust + weeks * 0.4, 0, 100);
    }
    return { focus: focus, intensity: intensity, weeks: weeks, gains: gains, injury: injuryRecord,
      energy: Math.round(p.energy), injuredWeeks: p.injuredWeeks,
      trainingPoints: round2(p.trainingPoints) };
  }

  /* ---------------- development: age curve + proof cap ---------------- */
  /* Growth is fastest 18-24 (FM CA/PA doctrine: the CA-PA gap plus
     minutes, personality/professionalism, environment and league level
     drive it -- all factors in applyDevelopment), then tapers to the
     position peak: FW/wing ~25, FB 23-27, CM 25-30, CB 26-31, GK 28-34. */
  function ageCurveFactor(age, groupOrPos) {
    var peak = positionPeakAge(groupOrPos);
    if (age <= 17) return 1.35;
    if (age <= 20) return 1.3;
    if (age <= 23) return 1.0;
    if (age <= peak - 2) return 0.62;
    if (age <= peak) return 0.38;
    if (age <= peak + 2) return 0.16;
    return 0; /* decline handled separately */
  }
  function declineRate(age, groupOrPos, professionalism, durability) {
    var start = positionPeakAge(groupOrPos) + 3; /* GK 34, CB 32, CM 31, FW 28 */
    if (age < start) return 0;
    var base = 0.4 + (age - start) * 0.26;
    base *= 1.25 - professionalism / 220 - durability / 260;
    if (positionGroup(groupOrPos) === 'GK') base *= 0.6; /* keepers fade slowly */
    return clamp(base, 0.12, 3.2);
  }
  /* Proof bonus: national caps / awards let a player sit slightly above the
     league cap — never a world-class jump from a small league. */
  function proofBonus(career, seasonStats) {
    var bonus = 0;
    if (career.player.national.caps >= 10) bonus += 1;
    if (seasonStats && seasonStats.avgRating >= 7.55 && seasonStats.minutes >= 1500) bonus += 1;
    return Math.min(2, bonus);
  }
  function applyDevelopment(career, seasonStats) {
    var p = career.player;
    var league = currentLeague(career);
    var leagueStrength = league ? league.strength : 50;
    var cap = leagueProofCap(leagueStrength) + proofBonus(career, seasonStats);
    var before = p.rating;
    var minutesFactor = seasonStats ? clamp(0.10 + seasonStats.minutes / 2600, 0.10, 1.05) : 0.3;
    var leagueWeight = clamp(0.45 + leagueStrength / 130, 0.6, 1.15);
    var perfFactor = seasonStats && seasonStats.apps > 0
      ? clamp(0.62 + (seasonStats.avgRating - 6.8) * 0.65, 0.5, 1.35) : 0.7;
    var trainFactor = clamp(0.7 + p.trainingPoints / 45, 0.7, 1.25);
    var ceiling = Math.min(p.potential, cap, ratingCapForAge(p.age + 1, p.potential));
    var delta = 0;
    if (p.rating < ceiling) {
      var gap = ceiling - p.rating;
      var effectiveGap = 12 * (1 - Math.exp(-gap / 12)); /* saturates: no 5-point jumps */
      var maxDelta = p.age <= 20 ? 2.6 : p.age <= 23 ? 2.2 : p.age <= 26 ? 1.5 : 0.9;
      delta = Math.min(gap, maxDelta, effectiveGap * 0.34 * ageCurveFactor(p.age, p.position)
        * minutesFactor * leagueWeight * perfFactor * trainFactor
        + (p.age <= 20 ? 0.3 * minutesFactor : 0));
    }
    delta -= declineRate(p.age, p.position, p.professionalism, p.durability)
      * (seasonStats && seasonStats.minutes < 600 ? 1.3 : 1);
    if (p.rating > cap + 2) delta -= Math.min(0.8, (p.rating - cap - 2) * 0.18); /* unproven level regresses */
    if (seasonStats && seasonStats.majorInjuryWeeks >= 20) delta -= 0.7;
    p.rating = clamp(round1(p.rating + delta), 25, 97);
    /* Potential (PA) is a ceiling, not a promise: a breakout young
       season can revise it up slightly; from the mid-20s an unclosed
       CA-PA gap decays toward current ability. */
    if (p.age <= 23 && seasonStats && seasonStats.minutes >= 1800
        && seasonStats.avgRating >= 7.4 && p.potential - p.rating <= 4) {
      p.potential = clamp(round1(p.potential + 0.5), p.rating, 97);
    } else if (p.age >= 25 && p.potential > p.rating + 2) {
      p.potential = Math.max(p.rating, round1(p.potential
        - (p.potential - p.rating - 2) * 0.12
        - declineRate(p.age, p.position, p.professionalism, p.durability) * 0.5));
    }
    p.peakRating = Math.max(p.peakRating, p.rating);
    /* Attributes drift with rating, age-capped; pace fades first
       (peaks 20-24), strength/tactical hold to the late 20s, mental
       can still inch up into the early 30s even as OVR declines. */
    ATTRIBUTE_KEYS.forEach(function (k) {
      var d = delta * (k === 'pace' && p.age >= 27 ? 1.7 : k === 'mental' ? 0.5 : 0.9);
      if (k === 'pace' && p.age >= 28 && d > 0) d *= 0.25;
      if (k === 'mental' && p.age >= 27 && p.age <= 33 && p.professionalism >= 55) d += 0.12;
      if (k === 'physical' && p.age >= 31 && d > 0) d *= 0.4;
      var capK = attributeCapForAge(p.age + 1, k, p.potential);
      var cur = p.attributes[k];
      p.attributes[k] = d > 0
        ? clamp(round1(cur + d), 15, Math.max(capK, cur))
        : clamp(round1(cur + d), 15, 99);
    });
    p.trainingPoints = 0;
    return { before: before, after: p.rating, delta: round2(p.rating - before),
      proofCap: cap, leagueStrength: leagueStrength };
  }

  /* ---------------- retirement & legacy ----------------
     Not capped at 38: durable elite GKs pass 40, fragile/low-level
     careers can end in the 20s. */
  function projectRetirement(career) {
    var p = career.player;
    var base = { GK: 40, DF: 37, MF: 36, FW: 35 }[p.positionGroup] || 35;
    var major = p.injuryHistory.filter(function (i) { return i.weeks >= 14; }).length;
    var age = base
      + (p.professionalism - 60) * 0.045
      + (p.durability - 60) * 0.05
      + clamp(p.peakRating - 72, -6, 20) * 0.11   /* elite level extends careers */
      - major * 1.1
      - clamp(p.injuryHistory.length - 6, 0, 10) * 0.18;
    return Math.round(clamp(age, 26, 46));
  }
  function checkRetirement(career, seasonStats) {
    var p = career.player;
    var projected = projectRetirement(career);
    career.retirement.projectedAge = projected;
    var league = currentLeague(career);
    var fading = !seasonStats || seasonStats.minutes < 900
      || p.rating < (league ? league.strength : 55) - 9 || p.coachTrust < 32;
    var reason = null;
    if (p.age >= 46) reason = 'age-limit';
    else if (p.age >= projected + 2) reason = 'veteran';
    else if (p.age >= projected && fading) reason = 'decline';
    else if (p.status === 'free-agent' && p.freeAgentSeasons >= 2 && p.age >= 30) reason = 'no-club';
    else if (p.age >= 33 && seasonStats && seasonStats.majorInjuryWeeks >= 24) reason = 'injury';
    if (!reason) return false;
    p.status = 'retired'; career.status = 'retired';
    career.retirement.year = career.seasonYear;
    career.retirement.reason = reason;
    career.legacy = legacyEnding(career);
    return true;
  }
  function legacyEnding(career) {
    var p = career.player, t = career.totals;
    var score = Math.round(
      clamp(p.peakRating - 55, 0, 42) * 1.7
      + Math.min(22, t.apps / 24)
      + Math.min(22, (t.goals + t.assists * 0.7 + t.cleanSheets * 0.5) / 9)
      + Math.min(18, p.national.caps / 6)
      + Math.min(30, t.titles * 7) + Math.min(15, career.awards.length * 3)
      + Math.min(8, career.records.mostAppsOneClub / 40));
    var tier, title;
    if (score >= 135 && p.peakRating >= 80) { tier = 'legend'; title = 'Legenda abadi'; }
    else if (score >= 105 && (p.peakRating >= 76 || p.national.caps >= 80)) { tier = 'icon'; title = 'Ikon klub & negara'; }
    else if (score >= 85) { tier = 'star'; title = 'Bintang era-nya'; }
    else if (score >= 58) { tier = 'established-pro'; title = 'Profesional mapan'; }
    else if (score >= 36) { tier = 'journeyman'; title = 'Journeyman sejati'; }
    else if (t.apps >= 60) { tier = 'cult-hero'; title = 'Pahlawan kultus suporter'; }
    else { tier = 'nearly-man'; title = 'Karier yang nyaris jadi'; }
    var paths = [];
    if (p.coachingInterest >= 55) paths.push(score >= 58 ? 'head-coach' : 'academy-coach');
    if (score >= 70) paths.push('pundit');
    if (p.professionalism >= 60) paths.push('academy-mentor');
    paths.push('family-life');
    return {
      tier: tier, title: title, score: score,
      peakRating: p.peakRating, apps: t.apps, goals: t.goals, assists: t.assists,
      caps: p.national.caps, titles: t.titles, awards: career.awards.length,
      farewellMatch: t.apps >= 200 || score >= 115,
      guardOfHonour: score >= 85,
      shirtRetired: career.records.mostAppsOneClub >= 300 && score >= 100,
      hometownHonour: score >= 100 ? 'mural' : score >= 70 ? 'street-name' : null,
      paths: paths,
      summary: p.name + ': ' + t.apps + ' penampilan, ' + t.goals + ' gol, '
        + p.national.caps + ' caps, ' + t.titles + ' gelar liga. ' + title + '.'
    };
  }

  /* ---------------- transfers ----------------
     Upward moves need proof: minutes + performance in the current league
     set how far above it a club will reach. A bench player in a small
     league does not get signed by a giant. */
  function stepAllowance(career) {
    var s = career.lastSeason;
    if (!s || s.apps < 8) return 4; /* unproven: sideways / small step only */
    var allowance = 2;
    if (s.minutes >= 900) allowance += 2;
    if (s.minutes >= 1800) allowance += 3;
    if (s.avgRating >= 6.9) allowance += 2;
    if (s.avgRating >= 7.25) allowance += 3;
    if (s.avgRating >= 7.55) allowance += 3;
    if (career.player.age <= 21 && career.player.potential - career.player.rating >= 8) allowance += 3;
    if (s.avgRating < 6.45) allowance = Math.min(allowance, 2);
    return allowance;
  }
  function makeOffer(career, club, type, allowance) {
    var p = career.player;
    var league = findLeague(career, club.leagueId);
    var leagueStrength = league ? league.strength : club.strength;
    var year = career.seasonYear;
    var value = marketValueEUR(p, year, leagueStrength);
    var free = type === 'free' || !p.contract || p.contract.yearsLeft <= 0;
    var fee = type === 'loan' || type === 'renewal' ? 0
      : free ? 0 : Math.min(clubMaxFeeEUR(club, leagueStrength, year),
          Math.round(value * rRange(career, 0.85, 1.3) / 1000) * 1000);
    var loanFee = type === 'loan' ? Math.round(value * rRange(career, 0.04, 0.1) / 1000) * 1000 : 0;
    var demandWage = wageForRating(p.rating + (type === 'renewal' ? 1 : 2), leagueStrength, year);
    var maxWage = clubWageCapWeekly(club, leagueStrength, year);
    var wage = Math.min(demandWage, Math.round(maxWage * rRange(career, 0.72, 0.92)));
    var years = p.age <= 24 ? rInt(career, 4, 5) : p.age <= 29 ? rInt(career, 3, 4)
      : p.age <= 33 ? rInt(career, 2, 3) : 1;
    if (type === 'loan') years = 1;
    return {
      id: 'offer-' + year + '-' + club.id + '-' + type,
      type: type, seasonYear: year,
      fromClubId: p.clubId, toClubId: club.id, toClubName: club.name,
      leagueId: club.leagueId, leagueName: league ? league.name : null,
      leagueStrength: leagueStrength, clubStrength: club.strength,
      feeEUR: fee, loanFeeEUR: loanFee,
      wageWeeklyEUR: wage, contractYears: years,
      signingBonusEUR: Math.round(wage * rRange(career, 4, 26) / 100) * 100,
      agentFeeEUR: Math.round((fee + wage * 52 * years) * p.agent.feePct / 100 / 100) * 100,
      releaseClauseEUR: Math.round(Math.max(fee, value) * rRange(career, 1.6, 2.6) / 1000) * 1000,
      sellOnPct: type === 'loan' ? 0 : rInt(career, 0, 15),
      wageSharePct: type === 'loan' ? rInt(career, 40, 100) : 100,
      interest: 0, /* filled by caller */
      proof: { stepAllowance: allowance,
        maxClubStrength: (currentLeague(career) ? currentLeague(career).strength : club.strength) + allowance },
      negotiation: { maxWageWeeklyEUR: maxWage, flexibility: round2(rRange(career, 0.08, 0.22)) },
      status: 'open'
    };
  }
  function generateTransferOffers(career, options) {
    options = options || {};
    var p = career.player;
    if (p.status === 'retired') return [];
    var league = currentLeague(career);
    var currentLeagueStrength = league ? league.strength
      : (getClub(career) ? getClub(career).strength
        : clamp(Math.max(p.rating - 4, p.lastLeagueStrength || 50), 40, 92));
    var allowance = stepAllowance(career);
    var freeAgent = p.status === 'free-agent' || !p.clubId;
    var maxClubStrength = currentLeagueStrength + allowance + (freeAgent ? 4 : 0);
    var maxLeagueStrength = currentLeagueStrength + allowance + 6 + (freeAgent ? 4 : 0);
    /* a club also won't sign far below its level, youth potential aside */
    var youthUpside = p.age <= 21 ? clamp(p.potential - p.rating, 0, 14) * 0.7 : 0;
    var scored = [];
    var leagueStrengthById = {};
    career.db.leagues.forEach(function (l) { leagueStrengthById[l.id] = l.strength; });
    career.db.clubs.forEach(function (club) {
      if (club.id === p.clubId || club.id === p.parentClubId) return;
      var ls = leagueStrengthById[club.leagueId] != null
        ? leagueStrengthById[club.leagueId] : club.strength;
      if (club.strength > maxClubStrength) return;          /* proof gate */
      if (ls > maxLeagueStrength) return;                   /* league-jump gate */
      if (p.rating + youthUpside < club.strength - 13) return; /* below their level */
      if (club.strength > p.rating + 12 + youthUpside * 0.5) return; /* would never play */
      if (club.strength < p.rating - 22 && !freeAgent) return; /* too far down */
      var fee = marketValueEUR(p, career.seasonYear, ls);
      if (!freeAgent && p.contract && p.contract.yearsLeft > 0
          && clubMaxFeeEUR(club, ls, career.seasonYear) < fee * 0.35) return; /* cannot afford him */
      var interest = 50
        - Math.abs(p.rating + 3 - club.strength) * 1.8
        + youthUpside * 1.6
        + (career.lastSeason ? (career.lastSeason.avgRating - 6.6) * 26 : 0)
        + (freeAgent ? 14 : 0)
        + (career.lastSeason && career.lastSeason.avgRating >= 7
            ? Math.max(0, club.strength - currentLeagueStrength) * 0.9 : 0) /* step-up pull */
        + (hashSeed(club.id + ':' + career.seasonYear + ':' + p.id) % 21) - 10;
      scored.push({ club: club, interest: interest, leagueStrength: ls });
    });
    scored.sort(function (a, b) { return b.interest - a.interest; });
    var offers = [];
    var count = Math.max(0, Math.round(num(options.count, 4)));
    var wantsLoan = p.age <= 21 && career.lastSeason && career.lastSeason.minutes < 900 && !freeAgent;
    /* diversity: domestic interest must not crowd out the step-up offers */
    var picked = [], pickedIds = {};
    function pick(entry) {
      if (entry && !pickedIds[entry.club.id] && picked.length < count) {
        pickedIds[entry.club.id] = true; picked.push(entry);
      }
    }
    scored.slice(0, Math.max(1, count - 2)).forEach(pick);
    pick(scored.slice().sort(function (a, b) { return b.club.strength - a.club.strength; })[0]);
    pick(scored.slice().sort(function (a, b) { return b.leagueStrength - a.leagueStrength; })[0]);
    scored.forEach(pick);
    picked.forEach(function (entry, idx) {
      var type = freeAgent ? 'free' : (wantsLoan && idx >= picked.length - 2 ? 'loan' : 'permanent');
      if (wantsLoan && entry.club.strength < (getClub(career) ? getClub(career).strength : 99)) type = 'loan';
      var offer = makeOffer(career, entry.club, type, allowance);
      offer.interest = Math.round(clamp(entry.interest, 1, 99));
      offers.push(offer);
    });
    /* renewal from current club when contract runs down and trust holds */
    var club = getClub(career);
    if (club && !freeAgent && p.contract && p.contract.yearsLeft <= 1 && p.coachTrust >= 42
        && !p.parentClubId) {
      var renewal = makeOffer(career, club, 'renewal', allowance);
      renewal.interest = Math.round(clamp(45 + p.coachTrust * 0.5, 1, 99));
      offers.push(renewal);
    }
    offers.sort(function (a, b) { return b.interest - a.interest; });
    career.offers = offers;
    return offers;
  }
  /* demand: {wageWeeklyEUR, contractYears, releaseClauseEUR} */
  function negotiate(career, offer, demand) {
    demand = demand || {};
    if (!offer || offer.status !== 'open') {
      return { status: 'rejected', reason: 'offer-closed', offer: offer };
    }
    var p = career.player;
    var agentBoost = 1 + (p.agent.quality - 45) * 0.0012;
    var maxWage = Math.round(offer.negotiation.maxWageWeeklyEUR * agentBoost);
    var wantWage = clamp(Math.round(num(demand.wageWeeklyEUR, offer.wageWeeklyEUR)), 0, maxWage * 3);
    var wantYears = clamp(Math.round(num(demand.contractYears, offer.contractYears)), 1, 6);
    var wantClause = clamp(Math.round(num(demand.releaseClauseEUR, offer.releaseClauseEUR)), 0, Math.max(offer.feeEUR, offer.releaseClauseEUR) * 4);
    var counter = clone(offer);
    if (wantWage > maxWage * (1 + offer.negotiation.flexibility + 0.12)
        || wantYears > offer.contractYears + 3) {
      offer.status = 'rejected';
      return { status: 'rejected', reason: 'demands-too-high', offer: offer,
        maxWageWeeklyEUR: maxWage };
    }
    var accepted = wantWage <= maxWage && wantYears <= offer.contractYears + 1;
    counter.wageWeeklyEUR = Math.min(wantWage, maxWage);
    counter.contractYears = clamp(wantYears, 1, offer.contractYears + 1);
    if (wantClause > 0) counter.releaseClauseEUR = Math.max(wantClause, offer.feeEUR);
    counter.signingBonusEUR = Math.round(counter.signingBonusEUR
      * (counter.wageWeeklyEUR / Math.max(1, offer.wageWeeklyEUR)) / 100) * 100;
    if (accepted) {
      counter.status = 'agreed';
      return { status: 'accepted', offer: counter, maxWageWeeklyEUR: maxWage };
    }
    counter.status = 'open';
    return { status: 'counter', offer: counter, maxWageWeeklyEUR: maxWage,
      reason: 'club-countered' };
  }
  function acceptTransfer(career, offer) {
    var p = career.player;
    if (!offer || (offer.status !== 'open' && offer.status !== 'agreed')) {
      throw new Error('acceptTransfer: offer is not open');
    }
    if (p.status === 'retired' || career.status === 'retired') throw new Error('acceptTransfer: retired');
    if (offer.seasonYear != null && offer.seasonYear < career.seasonYear) throw new Error('acceptTransfer: stale offer');
    if (offer.type === 'loan' && !p.clubId) throw new Error('acceptTransfer: loan needs parent club');
    if (offer.type === 'loan' && p.parentClubId) throw new Error('acceptTransfer: already on loan');
    var club = findClub(career, offer.toClubId);
    if (!club) throw new Error('acceptTransfer: unknown club ' + offer.toClubId);
    var fromClubId = p.clubId;
    if (offer.type === 'loan') {
      p.parentClubId = fromClubId;
      p.loanReturnSeason = career.seasonYear + 1;
    } else {
      p.parentClubId = null; p.loanReturnSeason = null;
      p.contract = { clubId: club.id, yearsLeft: offer.contractYears,
        wageWeeklyEUR: offer.wageWeeklyEUR, releaseClauseEUR: offer.releaseClauseEUR,
        signingBonusEUR: offer.signingBonusEUR };
    }
    var isRenewal = offer.type === 'renewal' && fromClubId === club.id;
    if (isRenewal && p.contract) p.contract.yearsLeft = Math.max(p.contract.yearsLeft,0) + offer.contractYears;
    p.clubId = club.id; p.lastLeagueStrength = offer.leagueStrength || p.lastLeagueStrength;
    p.status = 'active'; p.freeAgentSeasons = 0;
    if (!isRenewal) { p.seasonsAtClub = 0; p.seasonsAtClubApps = 0; }
    p.coachTrust = clamp(Math.round(55 + (p.rating - club.strength) * 1.6
      + (offer.type === 'renewal' ? 14 : 0)), 34, 96); /* they signed him for a reason */
    p.morale = clamp(p.morale + (offer.type === 'renewal' ? 4 : 10), 0, 100);
    p.balanceEUR += offer.signingBonusEUR || 0;
    offer.status = 'completed';
    var record = { seasonYear: career.seasonYear, age: p.age, type: offer.type,
      fromClubId: fromClubId, toClubId: club.id, toClubName: club.name,
      feeEUR: offer.feeEUR, loanFeeEUR: offer.loanFeeEUR,
      wageWeeklyEUR: offer.wageWeeklyEUR, contractYears: offer.contractYears };
    career.transferHistory.push(record);
    career.offers.forEach(function(o){ if(o!==offer && o.status!=='completed') o.status='closed'; }); career.offers = [];
    return record;
  }
  function releasePlayer(career, reason) {
    var p = career.player;
    var fromClubId = p.clubId;
    p.clubId = null; p.parentClubId = null; p.loanReturnSeason = null;
    p.contract = null; p.status = 'free-agent';
    p.morale = clamp(p.morale - 18, 0, 100);
    p.coachTrust = 40;
    var record = { seasonYear: career.seasonYear, age: p.age, type: 'released',
      fromClubId: fromClubId, toClubId: null, reason: reason || 'released',
      feeEUR: 0, wageWeeklyEUR: 0 };
    career.transferHistory.push(record);
    return record;
  }

  /* ---------------- national team ---------------- */
  function nationalStrength(career) {
    var id = career.player.national.countryId;
    for (var i = 0; i < career.db.countries.length; i++) {
      var c = career.db.countries[i];
      if (slug(c.id) === slug(id || '') || slug(c.code) === slug(id || '')
          || slug(c.name) === slug(id || '')) return c.strength;
    }
    var league = currentLeague(career);
    return league ? clamp(league.strength + 6, 45, 96) : 62;
  }
  function nationalTeamSeason(career, seasonStats) {
    var p = career.player;
    var result = { calledUp: false, caps: 0, goals: 0, tournament: false, debut: false };
    if (p.age < 16 || !seasonStats || seasonStats.minutes < 350 || p.injuredWeeks > 4) return result;
    var threshold = nationalStrength(career) - 4;
    var prob = clamp(0.3 + (p.rating - threshold) * 0.055
      + (seasonStats.avgRating - 6.8) * 0.2, 0, 0.97);
    if (p.rating >= threshold - 4) prob = Math.max(prob, 0.15);
    if (p.national.caps > 0 && p.rating >= threshold - 8) prob = clamp(prob + 0.12, 0, 0.98);
    if (!rChance(career, prob)) return result;
    result.calledUp = true;
    result.debut = p.national.caps === 0;
    if (result.debut) p.national.debutYear = career.seasonYear;
    var isTournamentYear = (career.seasonYear % 4 === 2) || (career.seasonYear % 4 === 0);
    result.tournament = isTournamentYear && p.rating >= threshold + 2;
    result.caps = rInt(career, 2, 5) + (result.tournament ? rInt(career, 2, 5) : 0);
    var perCap = { GK: 0, DF: 0.05, MF: 0.14, FW: 0.42 }[p.positionGroup];
    for (var i = 0; i < result.caps; i++) if (rChance(career, perCap)) result.goals++;
    p.national.caps += result.caps;
    p.national.goals += result.goals;
    p.national.lastCallupYear = career.seasonYear;
    if (result.tournament) p.national.tournaments++;
    p.morale = clamp(p.morale + 6, 0, 100);
    return result;
  }

  /* ---------------- awards & records ---------------- */
  function seasonAwards(career, stats, table, clubPosition) {
    var p = career.player, won = [];
    var league = currentLeague(career);
    function add(type, label) {
      var award = { seasonYear: career.seasonYear, age: p.age, type: type, label: label,
        leagueName: league ? league.name : null };
      career.awards.push(award); won.push(award);
    }
    if (clubPosition === 1 && stats.apps >= 6) { /* medal rule */
      career.trophies.push({ seasonYear: career.seasonYear, type: 'league-title',
        label: (league ? league.name : 'League') + ' champion', clubId: p.clubId });
      career.totals.titles++;
    }
    var roundsPlayed = Math.max(1, table.length ? table[0].played : 30);
    var minScale = roundsPlayed / 34;
    if (stats.minutes >= 1200 * minScale && stats.avgRating >= 7.5) add('player-of-the-season', 'Player of the Season');
    if (stats.minutes >= 1500 * minScale && stats.avgRating >= 7.25) add('team-of-the-season', 'Team of the Season');
    var leagueTopGf = table.length ? Math.max.apply(null, table.map(function (t) { return t.gf; })) : 0;
    var topScorerBar = Math.max(11, Math.round(leagueTopGf * 0.34));
    if (stats.goals >= topScorerBar) add('top-scorer', 'League Top Scorer (' + stats.goals + ')');
    if (p.age <= 21 && stats.minutes >= 1000 && stats.avgRating >= 7.05) add('young-player', 'Young Player of the Season');
    if (p.positionGroup === 'GK' && stats.cleanSheets >= Math.max(6, Math.round(12 * minScale))) add('golden-glove', 'Golden Glove');
    if (stats.apps >= Math.max(10,Math.round(18*minScale)) && stats.avgRating >= 7.15) add('club-mvp', 'Club Player of the Year');
    return won;
  }
  function updateRecords(career, stats) {
    var t = career.totals, r = career.records, events = [];
    r.bestSeasonGoals = Math.max(r.bestSeasonGoals, stats.goals);
    if (stats.apps >= 10) r.bestSeasonAvgRating = Math.max(r.bestSeasonAvgRating, stats.avgRating);
    r.mostAppsOneClub = Math.max(r.mostAppsOneClub, career.player.seasonsAtClubApps || 0);
    [[100, 'apps'], [250, 'apps'], [500, 'apps'], [50, 'goals'], [100, 'goals'],
     [200, 'goals'], [50, 'caps'], [100, 'caps']].forEach(function (m) {
      var value = m[1] === 'apps' ? t.apps : m[1] === 'goals' ? t.goals : career.player.national.caps;
      var key = m[0] + '-' + m[1];
      if (value >= m[0] && r.milestones.indexOf(key) === -1) {
        r.milestones.push(key);
        events.push({ seasonYear: career.seasonYear, milestone: key });
      }
    });
    return events;
  }

  /* ---------------- player match performance ----------------
     Selection is decided BEFORE the result so the UI can show the DOT
     tactical match for every start (Gun rule) and only then resolve it
     with the DOT scoreline. Statuses: starter | sub | unused | injured. */
  function decideSelection(career, club) {
    var p = career.player;
    if (p.injuredWeeks > 0) return { status: 'injured', started: false,
      startProb: 0, injuredWeeks: p.injuredWeeks };
    var selection = p.coachTrust + (p.rating - club.strength) * 0.8 + p.form * 3 + (p.energy - 70) * 0.18
      + (p.age <= 18 ? -14 : p.age >= 34 ? -6 : 0);
    var startProb = clamp((selection - 28) / 62, 0.02, 0.97);
    var started = rChance(career, startProb);
    var inSquad = started || rChance(career, clamp(startProb + 0.38, 0.1, 0.98));
    return { status: started ? 'starter' : inSquad ? 'sub' : 'unused',
      started: started, startProb: round2(startProb) };
  }
  function recordPlayerMatch(career, club, opponent, result, isHome, stats, leagueStrength, selection, external) {
    var p = career.player;
    selection = selection || decideSelection(career, club);
    if (selection.status === 'injured') {
      p.injuredWeeks = Math.max(0, p.injuredWeeks - 1);
      stats.missedInjured++;
      p.energy = clamp(p.energy + 9, 0, 100);
      return { minutes: 0, started: false, status: 'injured', goals: 0, assists: 0, rating: null };
    }
    if (selection.status === 'unused') {
      stats.unused++;
      p.coachTrust = clamp(p.coachTrust - 0.35, 0, 100);
      p.energy = clamp(p.energy + 8, 0, 100);
      return { minutes: 0, started: false, status: 'unused', goals: 0, assists: 0, rating: null };
    }
    var started = selection.status === 'starter';
    var ext = external && external.player ? external.player : null;
    var minutes = ext && isNum(ext.minutes) ? clamp(Math.round(ext.minutes), 1, 90)
      : started ? (p.positionGroup === 'GK' ? 90 : Math.round(clamp(rNormal(career, 79, 11), 45, 90)))
      : rInt(career, 6, 34);
    var teamGoals = isHome ? result.homeGoals : result.awayGoals;
    var oppGoals = isHome ? result.awayGoals : result.homeGoals;
    var minuteShare = minutes / 90;
    var levelEdge = clamp(1 + (p.rating - opponent.strength) * 0.016, 0.5, 1.45);
    var goals = 0, assists = 0, i;
    if (ext && isNum(ext.goals)) goals = clamp(Math.round(ext.goals), 0, teamGoals);
    else for (i = 0; i < teamGoals; i++) {
      if (rChance(career, clamp(goalShare(p.position) * minuteShare * levelEdge, 0, 0.85))) goals++;
    }
    if (ext && isNum(ext.assists)) assists = clamp(Math.round(ext.assists), 0, Math.max(0, teamGoals - goals));
    else for (i = 0; i < teamGoals - goals; i++) {
      if (rChance(career, clamp(assistShare(p.position) * minuteShare * levelEdge, 0, 0.8))) assists++;
    }
    var cleanSheet = oppGoals === 0 && minutes >= 60;
    var rating = ext && isNum(ext.rating) ? ext.rating : 6.75
      + (p.rating - num(leagueStrength, opponent.strength)) * 0.015
      + (num(leagueStrength, opponent.strength) - opponent.strength) * 0.004
      + p.form * 0.09 + (p.energy - 70) * 0.004
      + goals * 0.62 + assists * 0.38
      + (cleanSheet && p.positionGroup !== 'FW' ? 0.34 : 0)
      + (teamGoals > oppGoals ? 0.16 : teamGoals < oppGoals ? -0.14 : 0)
      + rNormal(career, 0, 0.42);
    if (!(ext && isNum(ext.rating)) && minutes < 30) rating = 6.3 + (rating - 6.3) * 0.55;
    rating = round2(clamp(rating, 4.6, 10));
    stats.apps++; if (started) stats.starts++;
    stats.minutes += minutes; stats.goals += goals; stats.assists += assists;
    if (cleanSheet) stats.cleanSheets++;
    stats.ratingSum += rating;
    if (rating >= 8) stats.motm++;
    p.form = clamp(round2(p.form * 0.72 + (rating - 6.8) * 0.55), -3, 3);
    p.energy = clamp(p.energy - minutes * 0.26 + 20, 4, 100);
    var trustDelta = (rating - 6.75) * (started ? 1.8 : 1.1) + (goals + assists) * 0.7;
    p.coachTrust = clamp(round1(p.coachTrust + clamp(trustDelta, -3.2, 3.6)), 0, 100);
    var injury = rollInjury(career, 0.011 * minuteShare + (p.energy < 40 ? 0.012 : 0));
    if (injury) stats.injuries.push(injury);
    return { minutes: minutes, started: started, status: selection.status,
      goals: goals, assists: assists, rating: rating, cleanSheet: cleanSheet, injury: injury };
  }
  function playerMatch(career, club, opponent, result, isHome, stats, leagueStrength) {
    return recordPlayerMatch(career, club, opponent, result, isHome, stats, leagueStrength, null, null);
  }

  /* ---------------- season loop ---------------- */
  function promotionRelegation(career, sortedTable) {
    var league = currentLeague(career);
    var events = { promoted: false, relegated: false };
    if (!league || !sortedTable.length) return events;
    var club = getClub(career);
    function neighbour(id, tier) {
      if (id) { var byId = findLeague(career, id); if (byId) return byId; }
      return career.db.leagues.filter(function (l) {
        return l.tier === tier && (l.countryId === league.countryId || l.country === league.country);
      })[0] || null;
    }
    var relSpots = Math.min(league.relegationSpots || 0, Math.max(0, sortedTable.length - 1));
    var proSpots = Math.min(league.promotionSpots || 0, sortedTable.length);
    if (relSpots > 0) {
      var below = neighbour(league.relegationTo, league.tier + 1);
      if (below) {
        var downIds = sortedTable.slice(-relSpots).map(function(t){return t.clubId;});
        var upClubs = leagueClubs(career, below.id).sort(function(a,b){return b.strength-a.strength;}).slice(0, relSpots);
        downIds.forEach(function(id){ var c=findClub(career,id); if(c) c.leagueId = below.id; });
        upClubs.forEach(function(c){ c.leagueId = league.id; });
        bumpLeagueVersion(career);
        if (club && downIds.indexOf(club.id) >= 0) events.relegated = true;
      }
    }
    if (proSpots > 0 && league.tier > 1) {
      var above = neighbour(league.promotionTo, league.tier - 1);
      if (above) {
        var upIds = sortedTable.slice(0, proSpots).map(function(t){return t.clubId;});
        var downClubs = leagueClubs(career, above.id).sort(function(a,b){return a.strength-b.strength;}).slice(0, proSpots);
        upIds.forEach(function(id){ var c=findClub(career,id); if(c) c.leagueId = above.id; });
        downClubs.forEach(function(c){ c.leagueId = league.id; });
        bumpLeagueVersion(career);
        if (club && upIds.indexOf(club.id) >= 0) events.promoted = true;
      }
    }
    if (events.promoted) career.totals.promotions++;
    if (events.relegated) career.totals.relegations++;
    return events;
  }

  /* ---------------- match-by-match season ----------------
     startSeason -> nextSeasonMatch (selection known, result not yet) ->
     resolveSeasonMatch (sim result OR external DOT result) -> ... ->
     finishSeason. State lives in career.seasonRun (JSON-safe) so a save
     mid-season resumes at the exact next match. simulateSeason is the
     full-sim wrapper over the same engine. */
  function seasonClubMap(career, run) {
    var byId = {};
    leagueClubs(career, run.leagueId).forEach(function (c) { byId[c.id] = c; });
    if (run.clubId && !byId[run.clubId]) { var own = findClub(career, run.clubId); if (own) byId[own.id] = own; }
    return byId;
  }
  function syncClubForm(career, run) {
    var byId = seasonClubMap(career, run);
    (run.standings || []).forEach(function (t) { if (byId[t.clubId]) byId[t.clubId].form = t.form || []; });
    return byId;
  }
  function startSeason(career, options) {
    options = options || {};
    if (career.seasonRun && career.seasonRun.phase === 'playing'
        && career.seasonRun.seasonYear === career.seasonYear) return career.seasonRun;
    var p = career.player;
    if (p.status === 'retired') return null;
    var club = getClub(career), league = currentLeague(career);
    var stats = { seasonYear: career.seasonYear, age: p.age, clubId: p.clubId,
      clubName: club ? club.name : null, leagueName: league ? league.name : null,
      apps: 0, starts: 0, minutes: 0, goals: 0, assists: 0, cleanSheets: 0,
      motm: 0, unused: 0, missedInjured: 0, ratingSum: 0, avgRating: 0,
      injuries: [], majorInjuryWeeks: 0 };
    var run = { version: 1, phase: 'playing', seasonYear: career.seasonYear,
      ageAtSeason: p.age, clubId: p.clubId, clubName: stats.clubName,
      leagueId: league ? league.id : null, leagueName: stats.leagueName,
      leagueStrength: league ? league.strength : null,
      trainingFocus: options.trainingFocus || 'balanced',
      trainingIntensity: num(options.trainingIntensity, 0.55),
      offerCount: num(options.offerCount, 4),
      autoAcceptTransfer: !!options.autoAcceptTransfer,
      fixtures: [], standings: [], roundIndex: 0, matchIndex: 0,
      trainedRound: -1, pending: null, log: [], stats: stats, report: null };
    if (club && league) {
      ensureLeagueSize(career, league);
      var clubs = leagueClubs(career, league.id);
      clubs.forEach(function (c) { c.form = c.form || []; });
      run.fixtures = generateFixtures(clubs.map(function (c) { return c.id; }),
        { double: clubs.length <= 22 });
      run.standings = createStandings(clubs.map(function (c) { return c.id; }));
      run.totalRounds = run.fixtures.length;
      career.current = { seasonYear: run.seasonYear, leagueId: league.id,
        fixtures: run.fixtures, standings: run.standings, matchday: 0 };
    } else {
      run.totalRounds = 0; run.freeAgent = true;
    }
    career.seasonRun = run;
    return run;
  }
  function keyMatchInfo(career, run, opponent, roundNo) {
    var reasons = [];
    var sorted = sortStandings(run.standings);
    var myPos = sorted.findIndex(function (t) { return t.clubId === run.clubId; }) + 1;
    var oppPos = sorted.findIndex(function (t) { return t.clubId === opponent.id; }) + 1;
    var total = run.totalRounds || run.fixtures.length;
    if (roundNo === 1) reasons.push('laga pembuka');
    if (total && roundNo >= total - 3) reasons.push('akhir musim');
    if (oppPos > 0 && oppPos <= 4 && roundNo > 3) reasons.push('lawan papan atas');
    if (opponent.strength >= (run.leagueStrength || 60) + 8) reasons.push('lawan terkuat');
    if (myPos > 0 && myPos <= 4 && oppPos > 0 && oppPos <= 6 && roundNo > total / 2) reasons.push('perebutan papan atas');
    var n = sorted.length;
    if (n >= 6 && myPos >= n - 3 && roundNo > total / 2) reasons.push('zona degradasi');
    if (career.history.length === 0 && run.stats.apps === 0) reasons.push('debut profesional');
    return { isKey: reasons.length > 0, reasons: reasons, myPosition: myPos || null,
      opponentPosition: oppPos || null };
  }
  function describePending(career, run) {
    var pen = run.pending; if (!pen) return null;
    var byId = seasonClubMap(career, run);
    var home = byId[pen.homeId], away = byId[pen.awayId];
    var opp = byId[pen.opponentId];
    return { seasonYear: run.seasonYear, round: pen.round, totalRounds: run.totalRounds,
      homeId: pen.homeId, awayId: pen.awayId,
      homeName: home ? home.name : pen.homeId, awayName: away ? away.name : pen.awayId,
      homeStrength: home ? home.strength : null, awayStrength: away ? away.strength : null,
      isHome: pen.isHome, opponentId: pen.opponentId,
      opponentName: opp ? opp.name : pen.opponentId,
      opponentStrength: opp ? opp.strength : null,
      clubId: run.clubId, clubName: run.clubName, leagueName: run.leagueName,
      selection: pen.selection, status: pen.selection.status,
      started: pen.selection.status === 'starter',
      keyMatch: pen.keyMatch, stats: clone(run.stats),
      standings: sortStandings(run.standings), log: run.log.slice() };
  }
  function playOtherMatch(career, run, byId, m) {
    var home = byId[m.homeId], away = byId[m.awayId];
    if (!home || !away) return;
    var result = simMatchWithState(career, home, away);
    m.homeGoals = result.homeGoals; m.awayGoals = result.awayGoals;
    applyResult(run.standings, result);
    syncClubForm(career, run);
  }
  /* Advance until the player's next match (selection decided) or season end.
     Returns pending descriptor, or {done:true} when only finishSeason remains. */
  function nextSeasonMatch(career) {
    var run = career.seasonRun;
    if (!run || run.phase !== 'playing') return { done: true, report: run ? run.report : null };
    if (run.pending) return describePending(career, run);
    if (run.freeAgent || !run.fixtures.length) return { done: true };
    var byId = syncClubForm(career, run);
    while (run.roundIndex < run.fixtures.length) {
      var round = run.fixtures[run.roundIndex];
      if (run.trainedRound !== run.roundIndex) {
        var tr = train(career, { focus: run.trainingFocus,
          intensity: run.trainingIntensity, weeks: 1, inSeason: true });
        if (tr.injury) run.stats.injuries.push(tr.injury);
        run.trainedRound = run.roundIndex; run.matchIndex = 0;
      }
      var hasPlayerMatch = false;
      while (run.matchIndex < round.matches.length) {
        var m = round.matches[run.matchIndex];
        if (m.homeId === run.clubId || m.awayId === run.clubId) {
          hasPlayerMatch = true;
          var club = byId[run.clubId] || getClub(career);
          var isHome = m.homeId === run.clubId;
          var opponent = byId[isHome ? m.awayId : m.homeId];
          run.pending = { round: round.round, homeId: m.homeId, awayId: m.awayId,
            isHome: isHome, opponentId: opponent.id,
            selection: decideSelection(career, club),
            keyMatch: keyMatchInfo(career, run, opponent, round.round) };
          career.current = { seasonYear: run.seasonYear, leagueId: run.leagueId,
            fixtures: run.fixtures, standings: run.standings, matchday: round.round };
          return describePending(career, run);
        }
        playOtherMatch(career, run, byId, m);
        run.matchIndex++;
      }
      if (!hasPlayerMatch) { /* bye round */ }
      run.roundIndex++; run.matchIndex = 0;
    }
    return { done: true };
  }
  /* Resolve pending match. external = {homeGoals, awayGoals,
     player:{minutes,goals,assists,rating}} from the DOT match; omit for sim. */
  function resolveSeasonMatch(career, external) {
    var run = career.seasonRun;
    if (!run || !run.pending) throw new Error('resolveSeasonMatch: no pending match');
    var pen = run.pending;
    var byId = syncClubForm(career, run);
    var club = byId[run.clubId] || getClub(career);
    var home = byId[pen.homeId], away = byId[pen.awayId];
    var opponent = byId[pen.opponentId];
    var result;
    if (external && isNum(external.homeGoals) && isNum(external.awayGoals)) {
      result = { homeId: pen.homeId, awayId: pen.awayId,
        homeGoals: clamp(Math.round(external.homeGoals), 0, 15),
        awayGoals: clamp(Math.round(external.awayGoals), 0, 15), source: 'dot' };
    } else {
      var p = career.player;
      var homeEff = home, awayEff = away;
      if (pen.selection.status !== 'injured') {
        var impact = clamp((p.rating - club.strength) * 0.22, -3, 4);
        if (pen.isHome) homeEff = Object.assign({}, home, { strength: home.strength + impact });
        else awayEff = Object.assign({}, away, { strength: away.strength + impact });
      }
      result = simMatchWithState(career, homeEff, awayEff);
      result.source = 'sim';
    }
    var round = run.fixtures[run.roundIndex];
    var m = round.matches[run.matchIndex];
    m.homeGoals = result.homeGoals; m.awayGoals = result.awayGoals;
    applyResult(run.standings, result);
    syncClubForm(career, run);
    var perf = recordPlayerMatch(career, club, opponent, result, pen.isHome,
      run.stats, run.leagueStrength, pen.selection, external || null);
    var entry = { round: pen.round, homeId: pen.homeId, awayId: pen.awayId,
      homeName: home ? home.name : pen.homeId, awayName: away ? away.name : pen.awayId,
      homeGoals: result.homeGoals, awayGoals: result.awayGoals, isHome: pen.isHome,
      opponentName: opponent ? opponent.name : pen.opponentId,
      status: perf.status, started: perf.started, minutes: perf.minutes,
      goals: perf.goals, assists: perf.assists, rating: perf.rating,
      source: result.source, keyMatch: pen.keyMatch };
    run.log.push(entry);
    run.pending = null;
    run.matchIndex++;
    /* finish the rest of this round so the table is complete */
    byId = syncClubForm(career, run);
    while (run.matchIndex < round.matches.length) {
      playOtherMatch(career, run, byId, round.matches[run.matchIndex]);
      run.matchIndex++;
    }
    run.roundIndex++; run.matchIndex = 0;
    career.current = { seasonYear: run.seasonYear, leagueId: run.leagueId,
      fixtures: run.fixtures, standings: run.standings, matchday: pen.round };
    return entry;
  }
  function finishSeason(career) {
    var run = career.seasonRun;
    if (!run) throw new Error('finishSeason: no season run');
    if (run.phase === 'done') return run.report;
    if (run.pending) throw new Error('finishSeason: pending match unresolved');
    var nxt = nextSeasonMatch(career);
    if (!nxt.done) throw new Error('finishSeason: matches remain');
    var p = career.player;
    var seasonYear = run.seasonYear, ageAtSeason = run.ageAtSeason;
    var club = getClub(career);
    var stats = run.stats;
    var sorted = [], clubPosition = null, championId = null;
    if (run.freeAgent || !run.fixtures.length) {
      p.freeAgentSeasons++;
      for (var w = 0; w < 30; w++) train(career, { intensity: 0.5, weeks: 1 });
      p.morale = clamp(p.morale - 8, 0, 100);
    } else {
      sorted = sortStandings(run.standings);
      championId = sorted[0].clubId;
      clubPosition = sorted.findIndex(function (t) { return t.clubId === run.clubId; }) + 1;
      p.seasonsAtClub++; p.seasonsAtClubApps = (p.seasonsAtClubApps || 0) + stats.apps;
      p.freeAgentSeasons = 0;
    }
    var options = { offerCount: run.offerCount, autoAcceptTransfer: run.autoAcceptTransfer };
    stats.avgRating = stats.apps ? round2(stats.ratingSum / stats.apps) : 0;
    delete stats.ratingSum;
    stats.majorInjuryWeeks = stats.injuries.reduce(function (a, i) { return Math.max(a, i.weeks); }, 0);
    stats.clubPosition = clubPosition;
    stats.champion = championId === p.clubId;

    /* wages for the season */
    var wageWeekly = p.contract ? p.contract.wageWeeklyEUR : 0;
    if (p.parentClubId && career.offers) wageWeekly = wageWeekly; /* loan share settled by clubs */
    var earnings = Math.round(wageWeekly * 52);
    p.balanceEUR += earnings;
    career.totals.earningsEUR += earnings;
    stats.earningsEUR = earnings;

    var awardsWon = club ? seasonAwards(career, stats, sorted, clubPosition) : [];
    var national = nationalTeamSeason(career, stats);
    stats.nationalCaps = national.caps; stats.nationalGoals = national.goals;

    var development = applyDevelopment(career, stats);
    career.lastSeason = stats;

    /* totals + records */
    var t = career.totals;
    t.seasons++; t.apps += stats.apps; t.starts += stats.starts; t.minutes += stats.minutes;
    t.goals += stats.goals; t.assists += stats.assists; t.cleanSheets += stats.cleanSheets;
    var milestones = updateRecords(career, stats);

    var movement = club ? promotionRelegation(career, sorted) : { promoted: false, relegated: false };

    /* contract / loan bookkeeping */
    var loanReturned = false, released = false;
    if (p.parentClubId && p.loanReturnSeason != null && seasonYear + 1 >= p.loanReturnSeason) {
      p.clubId = p.parentClubId; p.parentClubId = null; p.loanReturnSeason = null;
      p.seasonsAtClubApps = 0; loanReturned = true;
      var parent = getClub(career);
      p.coachTrust = clamp(46 + (p.rating - (parent ? parent.strength : 60)) * 2, 8, 95);
    }
    if (p.contract && !p.parentClubId) p.contract.yearsLeft--;
    if (p.contract) p.contract.yearsLeft = Math.max(0, p.contract.yearsLeft);
    if (p.contract && p.contract.yearsLeft <= 0 && club && !p.parentClubId) {
      releasePlayer(career, 'contract-expired-not-renewed');
      released = true;
    }

    /* world drift: clubs rise/fall a little, squads regenerate */
    career.db.clubs.forEach(function (c) {
      c.strength = clamp(Math.round(c.strength + rNormal(career, 0, 1.1)
        + (c.id === championId ? 1 : 0)), 25, 97);
      c.form = [];
    });

    /* age up into next season */
    p.age++; career.seasonYear++; career.seasonIndex++;
    p.energy = 100; p.injuredWeeks = Math.max(0, p.injuredWeeks - 8); /* off-season recovery */
    p.form = round2(p.form * 0.4);

    var retired = checkRetirement(career, stats);
    var offers = retired ? [] : generateTransferOffers(career, { count: num(options.offerCount, 4) });

    var transfer = null;
    if (!retired && options.autoAcceptTransfer) {
      transfer = autoTransferDecision(career, offers);
    }

    var report = {
      seasonYear: seasonYear, age: ageAtSeason, stats: stats,
      standings: sorted, championId: championId, clubPosition: clubPosition,
      awards: awardsWon, national: national, development: development,
      promoted: movement.promoted, relegated: movement.relegated,
      loanReturned: loanReturned, released: released, milestones: milestones,
      offers: offers, transfer: transfer, retired: retired,
      rating: p.rating, potential: p.potential, coachTrust: p.coachTrust,
      clubId: p.clubId, contractYearsLeft: p.contract ? p.contract.yearsLeft : null
    };
    career.history.push({
      seasonYear: seasonYear, age: ageAtSeason, clubId: stats.clubId,
      clubName: stats.clubName, leagueName: stats.leagueName,
      apps: stats.apps, minutes: stats.minutes, goals: stats.goals,
      assists: stats.assists, avgRating: stats.avgRating,
      clubPosition: clubPosition, champion: stats.champion,
      nationalCaps: national.caps, ratingAfter: p.rating,
      awards: awardsWon.map(function (a) { return a.type; })
    });
    report.log = run.log.slice();
    report.starts = stats.starts;
    run.phase = 'done'; run.report = report;
    career.seasonRun = null;
    career.lastSeasonLog = run.log.slice();
    return report;
  }


  function simulateSeason(career, options) {
    options = options || {};
    if (career.player.status === 'retired')
      return { retired: true, seasonYear: career.seasonYear };
    startSeason(career, options);
    var guard = 0;
    while (guard++ < 500) {
      var nxt = nextSeasonMatch(career);
      if (nxt.done) break;
      resolveSeasonMatch(career, null);
    }
    return finishSeason(career);
  }

  /* Sensible default when the game auto-plays transfers: move for a real
     step up / escape the bench / sign as free agent; otherwise stay. */
  function autoTransferDecision(career, offers) {
    var p = career.player;
    if (!offers.length) return null;
    var club = getClub(career);
    var league = currentLeague(career);
    var currentScore = club ? club.strength + (league ? league.strength : 0) * 0.6
      + p.coachTrust * 0.12 + Math.min(6, (p.seasonsAtClub || 0) * 1.5)
      + clamp(p.rating - club.strength + 8, -14, 10) * 2.2 : -999;
    var best = null, bestScore = -Infinity;
    offers.forEach(function (o) {
      var score = o.clubStrength + o.leagueStrength * 0.6 + o.interest * 0.08
        + Math.log10(Math.max(100, o.wageWeeklyEUR)) * 2
        + clamp(p.rating - o.clubStrength + 8, -14, 10) * 2.2 /* projected minutes */
        + (o.type === 'loan' ? 4 : 0);
      if (score > bestScore) { bestScore = score; best = o; }
    });
    var mustMove = !club || p.status === 'free-agent';
    var benchEscape = career.lastSeason && career.lastSeason.minutes < 700 && p.age <= 24;
    var contractRunningOut = p.contract && p.contract.yearsLeft <= 0;
    var underContract = p.contract && p.contract.yearsLeft > 1 && !p.parentClubId;
    if (mustMove || benchEscape || contractRunningOut
        || bestScore > currentScore + (underContract ? 15 : 7)) {
      if (best.type === 'renewal' && !mustMove && bestScore <= currentScore + 7
          && !contractRunningOut) return null;
      return acceptTransfer(career, best);
    }
    return null;
  }

  function simulateCareer(career, options) {
    options = options || {};
    var maxSeasons = Math.max(1, Math.round(num(options.maxSeasons, 40)));
    var reports = [];
    while (career.player.status !== 'retired' && reports.length < maxSeasons) {
      reports.push(simulateSeason(career, {
        autoAcceptTransfer: options.autoAcceptTransfer !== false,
        trainingFocus: options.trainingFocus,
        trainingIntensity: options.trainingIntensity,
        offerCount: options.offerCount
      }));
    }
    return { seasons: reports.length, retired: career.player.status === 'retired',
      retirementAge: career.player.age, legacy: career.legacy || legacyEnding(career),
      reports: reports };
  }

  /* ---------------- 6-hour pacing estimator ----------------
     Blueprint budget: baby-primary 45m, junior-academy 75m,
     debut-peak 180m, veteran-retirement 45m (+15m creation/legacy = 6h). */
  var PACING_STAGES = [
    { id: 'creation', label: 'Character creation & family', ageFrom: 0, ageTo: 0, minutes: 6, avgEventSeconds: 45 },
    { id: 'baby-primary', label: 'Baby to primary school', ageFrom: 0, ageTo: 11, minutes: 45, avgEventSeconds: 60 },
    { id: 'junior-academy', label: 'Junior high to academy', ageFrom: 12, ageTo: 17, minutes: 75, avgEventSeconds: 72 },
    { id: 'debut-peak', label: 'Debut to peak', ageFrom: 17, ageTo: 31, minutes: 180, avgEventSeconds: 78 },
    { id: 'veteran-retirement', label: 'Veteran to retirement', ageFrom: 32, ageTo: 42, minutes: 45, avgEventSeconds: 72 },
    { id: 'legacy', label: 'Farewell & legacy ending', ageFrom: 42, ageTo: 99, minutes: 9, avgEventSeconds: 60 }
  ];
  function estimatePacing(options) {
    options = options || {};
    var totalMinutes = Math.max(30, num(options.totalMinutes, 360));
    var scale = totalMinutes / 360;
    var stages = PACING_STAGES.map(function (s) {
      var minutes = Math.round(s.minutes * scale);
      var seasons = Math.max(1, s.ageTo - s.ageFrom);
      return { id: s.id, label: s.label, ageFrom: s.ageFrom, ageTo: s.ageTo,
        minutes: minutes, avgEventSeconds: s.avgEventSeconds,
        events: Math.round(minutes * 60 / s.avgEventSeconds),
        eventsPerSeason: round1(Math.round(minutes * 60 / s.avgEventSeconds) / seasons),
        minutesPerSeason: round1(minutes / seasons) };
    });
    var result = {
      totalMinutes: stages.reduce(function (a, s) { return a + s.minutes; }, 0),
      totalHours: round2(stages.reduce(function (a, s) { return a + s.minutes; }, 0) / 60),
      totalEvents: stages.reduce(function (a, s) { return a + s.events; }, 0),
      stages: stages
    };
    if (isNum(options.fromAge)) {
      var remaining = stages.filter(function (s) { return s.ageTo >= options.fromAge; });
      result.remainingMinutes = remaining.reduce(function (a, s) { return a + s.minutes; }, 0);
      result.remainingEvents = remaining.reduce(function (a, s) { return a + s.events; }, 0);
    }
    return result;
  }

  /* ---------------- autosave ---------------- */
  function slimCareer(career) {
    var copy = clone(career);
    var db = copy.db || {};
    copy.dbState = {
      strengths: (db.clubs || []).filter(function (c) { return !c.filler; }).map(function (c) { return c.strength; }),
      leagueChanges: (db.clubs || []).filter(function (c) { return c._origLeagueId && c._origLeagueId !== c.leagueId; })
        .map(function (c) { return [c.id, c.leagueId]; }),
      fillerClubs: (db.clubs || []).filter(function (c) { return c.filler; })
    };
    if ((db.clubs || []).length > 1000) delete copy.db; /* small synthetic DBs stay embedded */
    else delete copy.dbState;
    return copy;
  }
  function serializeCareer(career) {
    return JSON.stringify({ saveVersion: SAVE_VERSION, engineVersion: VERSION,
      savedAtSeasonYear: career.seasonYear, career: slimCareer(career) });
  }
  function createAutosave(career, savedAt) {
    return { saveVersion: SAVE_VERSION, engineVersion: VERSION,
      savedAt: savedAt || null, savedAtSeasonYear: career.seasonYear,
      age: career.player.age, clubId: career.player.clubId, career: slimCareer(career) };
  }
  function deserializeCareer(data, dbSource) {
    var parsed = typeof data === 'string' ? JSON.parse(data) : data;
    if (!parsed || typeof parsed !== 'object') throw new Error('deserializeCareer: empty save');
    var career = parsed.career && typeof parsed.career === 'object' ? parsed.career : parsed;
    var version = num(parsed.saveVersion, num(career.version, 0));
    if (version > SAVE_VERSION) {
      throw new Error('deserializeCareer: save version ' + version
        + ' newer than engine ' + SAVE_VERSION);
    }
    career = clone(career);
    career.version = SAVE_VERSION;
    career.offers = career.offers || [];
    if (career.seasonRun && career.seasonRun.phase !== 'playing') career.seasonRun = null;
    career.history = career.history || [];
    career.awards = career.awards || [];
    career.trophies = career.trophies || [];
    career.transferHistory = career.transferHistory || [];
    career.totals = career.totals || { seasons:0,apps:0,starts:0,minutes:0,goals:0,assists:0,cleanSheets:0,titles:0,earningsEUR:0,promotions:0,relegations:0 };
    career.records = career.records || { bestSeasonGoals:0,bestSeasonAvgRating:0,mostAppsOneClub:0,milestones:[] };
    career.retirement = career.retirement || {};
    if (career.player) {
      var pl = career.player;
      pl.national = pl.national || { countryId: pl.country || null, caps: 0, goals: 0, tournaments: 0 };
      pl.injuryHistory = pl.injuryHistory || [];
      pl.attributes = pl.attributes || deriveAttributes(pl, pl.rating || 60, career, pl.age, pl.potential);
      pl.energy = isNum(pl.energy) ? pl.energy : 100;
      pl.injuredWeeks = pl.injuredWeeks || 0;
      pl.trainingPoints = pl.trainingPoints || 0;
      pl.agent = pl.agent || { quality: 50, feePct: 5 };
      pl.form = pl.form || 0; pl.morale = isNum(pl.morale) ? pl.morale : 60;
      pl.coachTrust = isNum(pl.coachTrust) ? pl.coachTrust : 55;
      pl.balanceEUR = pl.balanceEUR || 0;
    }
    if (!isNum(career.rngState)) career.rngState = hashSeed(career.seed);
    if (!career.db) {
      var src = dbSource || (typeof FCDB !== 'undefined' ? FCDB : null);
      if (!src && typeof require === 'function') { try { src = require('./db.js'); } catch (e) { src = null; } }
      if (!src) throw new Error('deserializeCareer: slim save needs database source');
      career.db = normalizeDb(src);
      var st = career.dbState || {};
      if (st.strengths && st.strengths.length === career.db.clubs.length)
        career.db.clubs.forEach(function (c, i) { c.strength = st.strengths[i]; });
      (st.leagueChanges || []).forEach(function (pair) {
        var c = career.db.clubs.find(function (x) { return x.id === pair[0]; });
        if (c) c.leagueId = pair[1];
      });
      (st.fillerClubs || []).forEach(function (c) { career.db.clubs.push(c); });
      bumpLeagueVersion(career);
      delete career.dbState;
      career._dbIndex = null;
    }
    if (!career.player || !career.db) throw new Error('deserializeCareer: corrupt save');
    return career;
  }

  /* ---------------- exports ---------------- */
  var FCCareer = {
    VERSION: VERSION, SAVE_VERSION: SAVE_VERSION,
    createCareer: createCareer,
    simulateSeason: simulateSeason, simulateCareer: simulateCareer,
    startSeason: startSeason, nextSeasonMatch: nextSeasonMatch,
    resolveSeasonMatch: resolveSeasonMatch, finishSeason: finishSeason,
    decideSelection: decideSelection,
    simulateMatch: simulateMatch, generateFixtures: generateFixtures,
    createStandings: createStandings, applyResult: applyResult, sortStandings: sortStandings,
    train: train, applyDevelopment: applyDevelopment,
    generateTransferOffers: generateTransferOffers, negotiate: negotiate,
    acceptTransfer: acceptTransfer, releasePlayer: releasePlayer,
    stepAllowance: stepAllowance, marketValueEUR: marketValueEUR,
    wageForRating: wageForRating, eraInflation: eraInflation,
    leagueProofCap: leagueProofCap, ageCurveFactor: ageCurveFactor,
    declineRate: declineRate, positionWeights: positionWeights,
    overallFromAttributes: overallFromAttributes,
    positionPeakAge: positionPeakAge, ratingCapForAge: ratingCapForAge,
    attributeCapForAge: attributeCapForAge,
    projectRetirement: projectRetirement, legacyEnding: legacyEnding,
    estimatePacing: estimatePacing,
    serializeCareer: serializeCareer, deserializeCareer: deserializeCareer,
    createAutosave: createAutosave, restoreAutosave: deserializeCareer,
    createRng: createRng, hashSeed: hashSeed, positionGroup: positionGroup,
    getClub: getClub, currentLeague: currentLeague, findClub: findClub, findLeague: findLeague
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = FCCareer;
  if (global) global.FCCareer = FCCareer;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null));
