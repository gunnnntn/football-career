/*
 * FCMatch — tactical dot match simulation core for Football Career.
 *
 * Plain JS, no DOM. The renderer reads state (see getRenderState) and draws
 * numbered/named red vs blue dots; this module owns the football logic:
 * formations/roles/zones, phases (build-up/press/block/transition/counter/
 * setpiece), coach identities, pressing triggers + interception + fast
 * counters, opponent adaptation to habits, stamina, scoreline/time,
 * substitutions, cards/offside/fouls, dynamic penalty/set-piece hierarchy,
 * 3-second decision moments (personality-weighted timeout), named tactical
 * commentary, and audio-event cues for a WebAudio layer.
 *
 * Coordinates: x 0..100 (length), y 0..64 (width). Red attacks +x (toward
 * x=100), blue attacks -x (toward x=0). Portrait view is a pure mapping of
 * the same coordinates (see toPortrait) so toggling orientation never
 * changes the simulation.
 *
 * Determinism: every random draw goes through state.rng (mulberry32 seeded
 * from options.seed). Same seed + same calls => same match.
 *
 * Time: tick(state, dt) advances dt simulated seconds. While a decision is
 * pending the match is frozen and dt counts against the decision's real
 * 3-second timer instead.
 */
(function (global) {
  'use strict';

  // ---------------------------------------------------------------- utils
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function dist(ax, ay, bx, by) { var dx = ax - bx, dy = ay - by; return Math.sqrt(dx * dx + dy * dy); }
  function segDist(px, py, ax, ay, bx, by) {
    var dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    var t = len2 === 0 ? 0 : clamp(((px - ax) * dx + (py - ay) * dy) / len2, 0, 1);
    return dist(px, py, ax + dx * t, ay + dy * t);
  }
  function createRNG(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function pick(rng, arr) { return arr[Math.floor(rng() * arr.length) % arr.length]; }
  function dirOf(team) { return team === 'red' ? 1 : -1; }
  function other(team) { return team === 'red' ? 'blue' : 'red'; }
  // Progress of an x coordinate in a team's attacking direction (0=own goal, 100=opp goal).
  function progress(team, x) { return team === 'red' ? x : 100 - x; }
  function xFromProgress(team, p) { return team === 'red' ? p : 100 - p; }
  // ---- player stats actually drive the dot simulation (Gun, 2026-12-22) ----
  // Every attribute is read through eff(): tired legs blunt physical stats
  // first, mental stats last. Strategy (formation/coach/shape) still sets
  // the picture the stats play inside -- see README "Stats vs strategi".
  function rawAttr(player, key, fallback) {
    var v = player && player.attrs ? player.attrs[key] : null;
    return typeof v === 'number' && isFinite(v) ? v : (fallback != null ? fallback : 65);
  }
  function eff(player, key, fallback) {
    var v = rawAttr(player, key, fallback);
    var stam = player && typeof player.stamina === 'number' ? player.stamina : 100;
    var mental = key === 'mental' || key === 'composure' || key === 'gkPositioning';
    var f = mental ? 0.9 + 0.1 * stam / 100 : 0.8 + 0.2 * stam / 100;
    return v * f;
  }
  // Top speed in pitch units/sec. Pace 50 -> ~6.6, 70 -> ~8.0, 90 -> ~9.5
  // before stamina/context: a 90-vs-50 gap is plainly visible over a run
  // but nobody teleports. With the ball, dribbling decides how much of
  // that pace survives.
  function topSpeed(player, withBall) {
    var v = 3.0 + eff(player, 'pace', 65) * 0.072;
    var stam = player && typeof player.stamina === 'number' ? player.stamina : 100;
    v *= 0.72 + 0.28 * stam / 100;
    if (withBall) v *= 0.8 + eff(player, 'dribbling', 65) * 0.0022;
    return v;
  }
  function acceleration(player) {
    return (5.5 + eff(player, 'acceleration', rawAttr(player, 'pace', 65)) * 0.13) *
      (0.75 + 0.25 * (player.stamina != null ? player.stamina : 100) / 100);
  }
  // 1v1 duel: defender's defending/physical/pace vs holder's
  // dribbling/physical/composure. Returns defender win probability for a
  // single committed challenge (not per tick).
  function duelProbability(defender, holder) {
    var d = eff(defender, 'defending') * 0.55 + eff(defender, 'physical') * 0.25 +
      eff(defender, 'pace') * 0.2;
    var h = eff(holder, 'dribbling') * 0.5 + eff(holder, 'physical') * 0.25 +
      eff(holder, 'composure') * 0.25;
    return clamp(1 / (1 + Math.exp(-(d - h) / 14)), 0.08, 0.92);
  }
  function gkSkill(gk) {
    if (!gk) return 65;
    return eff(gk, 'gkReflex', rawAttr(gk, 'defending')) * 0.45 +
      eff(gk, 'gkHandling', rawAttr(gk, 'physical')) * 0.25 +
      eff(gk, 'gkPositioning', rawAttr(gk, 'mental', rawAttr(gk, 'composure'))) * 0.3;
  }

  // ------------------------------------------------------------ formations
  // Anchors in attacking orientation: [role, progressX, y]. y 0..64.
  var FORMATIONS = {
    '4-3-3': [['GK',5,32],['LB',22,8],['LCB',16,24],['RCB',16,40],['RB',22,56],
      ['LCM',38,20],['CM',34,32],['RCM',38,44],['LW',64,10],['ST',70,32],['RW',64,54]],
    '4-4-2': [['GK',5,32],['LB',22,8],['LCB',16,24],['RCB',16,40],['RB',22,56],
      ['LM',44,9],['LCM',40,24],['RCM',40,40],['RM',44,55],['ST',64,25],['ST2',64,39]],
    '4-2-3-1': [['GK',5,32],['LB',22,8],['LCB',16,24],['RCB',16,40],['RB',22,56],
      ['LDM',32,24],['RDM',32,40],['LAM',56,13],['CAM',58,32],['RAM',56,51],['ST',70,32]],
    '3-5-2': [['GK',5,32],['LCB',17,17],['CB',15,32],['RCB',17,47],
      ['LWB',40,6],['LCM',42,22],['CM',38,32],['RCM',42,42],['RWB',40,58],
      ['ST',64,25],['ST2',64,39]],
    '5-3-2': [['GK',5,32],['LWB',26,7],['LCB',16,19],['CB',14,32],['RCB',16,45],['RWB',26,57],
      ['LCM',40,21],['CM',36,32],['RCM',40,43],['ST',70,25],['ST2',70,39]],
    '3-4-3': [['GK',5,32],['LCB',17,17],['CB',15,32],['RCB',17,47],
      ['LM',44,8],['LCM',42,24],['RCM',42,40],['RM',44,56],['LW',64,11],['ST',70,32],['RW',64,53]],
    '4-1-4-1': [['GK',5,32],['LB',22,8],['LCB',16,24],['RCB',16,40],['RB',22,56],
      ['CM',32,32],['LM',48,9],['LCM',46,22],['RCM',46,42],['RM',48,55],['ST',68,32]],
    '3-4-2-1': [['GK',5,32],['LCB',17,17],['CB',15,32],['RCB',17,47],
      ['LWB',42,6],['LCM',40,24],['RCM',40,40],['RWB',42,58],['LAM',56,20],['RAM',56,44],['ST',70,32]],
    '4-2-2-2': [['GK',5,32],['LB',22,8],['LCB',16,24],['RCB',16,40],['RB',22,56],
      ['LDM',32,24],['RDM',32,40],['LAM',52,16],['RAM',52,48],['ST',66,25],['ST2',66,39]],
    '5-4-1': [['GK',5,32],['LWB',24,6],['LCB',16,18],['CB',14,32],['RCB',16,46],['RWB',24,58],
      ['LM',42,10],['LCM',40,24],['RCM',40,40],['RM',42,54],['ST',64,32]]
  };
  var ROLE_NUMBER = { GK:1, RB:2, RWB:2, RCB:4, CB:5, LCB:6, LB:3, LWB:3, RDM:6, LDM:8,
    RCM:8, LCM:10, CM:8, RM:7, LM:11, RAM:7, LAM:11, CAM:10, RW:7, LW:11, ST:9, ST2:10 };
  function roleCategory(role) {
    if (role === 'GK') return 'GK';
    if (/^(L|R)?(CB|B|WB)$/.test(role) || role === 'CB') return 'DEF';
    if (/^(ST|LW|RW)/.test(role)) return 'FWD';
    return 'MID';
  }
  function roleFlank(role) {
    if (/^L/.test(role)) return 'left';
    if (/^R/.test(role)) return 'right';
    return 'center';
  }
  // Tactical zone in attacking-progress coordinates [pMin,pMax,yMin,yMax].
  // Players are pulled back toward this zone; only pressers, the ball
  // carrier and set-piece takers may leave the expanded zone temporarily.
  function zoneForRole(role) {
    if (role === 'GK') return [0, 16, 20, 44];            // stays in/around the box
    if (/CB$/.test(role) || role === 'CB') return [4, 50, 14, 50];
    if (/WB$/.test(role)) return [10, 68, roleFlank(role) === 'left' ? 0 : 40, roleFlank(role) === 'left' ? 24 : 64];
    if (/B$/.test(role)) return [8, 64, roleFlank(role) === 'left' ? 0 : 38, roleFlank(role) === 'left' ? 26 : 64];
    if (/DM$/.test(role)) return [20, 64, 14, 50];
    if (role === 'CAM') return [38, 86, 14, 50];
    if (/AM$/.test(role)) return [38, 88, roleFlank(role) === 'left' ? 0 : 34, roleFlank(role) === 'left' ? 30 : 64];
    if (/M$/.test(role) && (roleFlank(role) !== 'center')) return [24, 80, roleFlank(role) === 'left' ? 0 : 36, roleFlank(role) === 'left' ? 28 : 64];
    if (/CM$/.test(role)) return [24, 78, 10, 54];
    if (role === 'LW' || role === 'RW') return [42, 97, role === 'LW' ? 0 : 34, role === 'LW' ? 30 : 64];
    if (/^ST/.test(role)) return [48, 98, 14, 50];
    return [20, 80, 8, 56];
  }
  // Absolute-coordinate zone for a player (mirrored for blue).
  function roleZone(player, expanded) {
    var z = zoneForRole(player.role), pad = expanded ? 12 : 0, yPad = expanded ? 8 : 0;
    var pMin = clamp(z[0] - pad, 0, 100), pMax = clamp(z[1] + pad, 0, 100);
    var yMin = clamp(z[2] - yPad, 0, 64), yMax = clamp(z[3] + yPad, 0, 64);
    if (player.role === 'GK') { pMax = 16; yMin = 18; yMax = 46; } // hard box, never expanded
    var xa = xFromProgress(player.team, pMin), xb = xFromProgress(player.team, pMax);
    if (player.team === 'blue') { var tmp = yMin; yMin = 64 - yMax; yMax = 64 - tmp; }
    return { xMin: Math.min(xa, xb), xMax: Math.max(xa, xb), yMin: yMin, yMax: yMax };
  }
  function inZone(player, expanded) {
    var z = roleZone(player, expanded);
    return player.x >= z.xMin - 0.01 && player.x <= z.xMax + 0.01 &&
           player.y >= z.yMin - 0.01 && player.y <= z.yMax + 0.01;
  }

  // --------------------------------------------------------- coach identity
  // holdTime: seconds a player keeps the ball before releasing (mean).
  // pressHeight/blockHeight: progress coordinate where the team engages/drops.
  var COACH_IDENTITIES = {
    'one-two-touch': { label: 'satu-dua sentuhan', holdTime: 3.0, maxHold: 5.5, tempo: 1.35,
      directness: 0.58, passRisk: 0.35, pressHeight: 62, pressIntensity: 0.65, pressers: 2,
      blockHeight: 38, longBall: 0.05, width: 0.7, counterSpeed: 1.1, recycle: 0.22, defence: 'hybrid' },
    'gegenpress': { label: 'pressing tinggi', holdTime: 3.8, maxHold: 7.0, tempo: 1.25,
      directness: 0.55, passRisk: 0.5, pressHeight: 74, pressIntensity: 0.82, pressers: 2,
      blockHeight: 46, longBall: 0.1, width: 0.6, counterSpeed: 1.22, recycle: 0.15, defence: 'man' },
    'low-block': { label: 'blok rendah', holdTime: 4.2, maxHold: 8.0, tempo: 0.8,
      directness: 0.48, passRisk: 0.3, pressHeight: 34, pressIntensity: 0.4, pressers: 1,
      blockHeight: 22, longBall: 0.24, width: 0.35, counterSpeed: 1.25, recycle: 0.2, defence: 'zonal' },
    'direct': { label: 'serangan balik langsung', holdTime: 3.8, maxHold: 7.0, tempo: 1.2,
      directness: 0.80, passRisk: 0.52, pressHeight: 55, pressIntensity: 0.6, pressers: 2,
      blockHeight: 36, longBall: 0.22, width: 0.65, counterSpeed: 1.42, recycle: 0.08, defence: 'zonal' },
    'possession': { label: 'penguasaan bola sabar', holdTime: 4.4, maxHold: 8.5, tempo: 0.85,
      directness: 0.58, passRisk: 0.28, pressHeight: 58, pressIntensity: 0.62, pressers: 2,
      blockHeight: 44, longBall: 0.03, width: 0.85, counterSpeed: 0.95, recycle: 0.26, defence: 'hybrid' },
    'long-ball': { label: 'bola panjang ke penyerang target', holdTime: 3.2, maxHold: 6.5, tempo: 1.0,
      directness: 0.95, passRisk: 0.55, pressHeight: 48, pressIntensity: 0.55, pressers: 2,
      blockHeight: 34, longBall: 0.75, width: 0.5, counterSpeed: 1.2, recycle: 0.05, defence: 'zonal' }
  };
  var COACH_ALIASES = { 'one-two': 'one-two-touch', 'onetwo': 'one-two-touch', 'quick-release': 'one-two-touch',
    'pressing': 'gegenpress', 'counter': 'direct', 'counter-attack': 'direct', 'tiki-taka': 'possession',
    'slow-possession': 'possession', 'target-man': 'long-ball', 'longball': 'long-ball', 'park-the-bus': 'low-block' };
  function normalizeCoach(input) {
    var id = 'possession', overrides = {};
    if (typeof input === 'string') id = input;
    else if (input && typeof input === 'object') { id = input.id || input.identity || id; overrides = input; }
    id = COACH_ALIASES[id] || id;
    if (!COACH_IDENTITIES[id]) id = 'possession';
    var base = COACH_IDENTITIES[id], out = { id: id };
    for (var k in base) out[k] = base[k];
    for (var k2 in overrides) if (k2 !== 'id' && k2 !== 'identity') out[k2] = overrides[k2];
    return out;
  }

  // ------------------------------------------------------- defensive scheme
  // Gun (2026-12-22): man marking / zonal / hybrid are real, different
  // behaviours, not labels. Man: each DEF/MID follows his assigned opponent
  // goal-side wherever he goes (can be dragged out of position -- that risk
  // is the point). Zonal: guard space, block slides as a unit, opponents
  // are handed over between zones. Hybrid: man-orient inside your own zone,
  // release to the block outside it. Pressing height still comes from the
  // coach identity (high press / mid block / low block).
  var DEFENCE_SCHEMES = {
    'man': { label: 'man marking (jaga orang)', follow: 0.80, zoneRadius: 999,
      laneBonus: 0.05, spaceRisk: 1.0 },
    'zonal': { label: 'zonal marking (jaga ruang)', follow: 0.12, zoneRadius: 0,
      laneBonus: 0.0, spaceRisk: 0.0 },
    'hybrid': { label: 'hybrid (jaga orang di zona sendiri)', follow: 0.68, zoneRadius: 17,
      laneBonus: 0.05, spaceRisk: 0.45 }
  };
  var DEFENCE_ALIASES = { 'man-marking': 'man', 'manmarking': 'man', 'marking-man': 'man',
    'zone': 'zonal', 'zonal-marking': 'zonal', 'mixed': 'hybrid' };
  function normalizeDefence(input, fallback) {
    var id = typeof input === 'string' ? input
      : (input && typeof input === 'object' ? (input.id || input.scheme) : null);
    id = DEFENCE_ALIASES[id] || id;
    if (!DEFENCE_SCHEMES[id]) id = DEFENCE_ALIASES[fallback] || fallback;
    if (!DEFENCE_SCHEMES[id]) id = 'hybrid';
    var base = DEFENCE_SCHEMES[id], out = { id: id };
    for (var k in base) out[k] = base[k];
    return out;
  }

  // -------------------------------------------------------- attacking scheme
  // Gun (2026-12-22): attacking schemes are behaviour too. Possession =
  // positional play, five lanes, recycle, false-9 moments. Counter = sit,
  // then break at pace into the space behind a high line. Direct = early
  // balls to a target, second balls. Wing play = overload one flank
  // (winger + fullback + 8), cross/cutback, far side attacks the box.
  // Gegenpress = win it high and attack before the block resets.
  // False nine = striker drops between lines, wingers become the runners.
  // A scheme bends the coach numbers (tempo/directness/width/...) and the
  // DOT targets; stats still decide duels inside the picture.
  var ATTACK_SCHEMES = {
    'possession': { label: 'possession / positional play',
      mods: { directness: 0.5, passRisk: 0.3, width: 0.85, recycle: 0.26, longBall: 0.03, counterSpeed: 0.95 } },
    'counter': { label: 'counter-attack (serangan balik)',
      mods: { directness: 0.82, passRisk: 0.52, width: 0.6, recycle: 0.06, longBall: 0.2, counterSpeed: 1.45, holdTime: 3.4 } },
    'direct': { label: 'direct / long ball ke target',
      mods: { directness: 0.95, passRisk: 0.55, width: 0.5, recycle: 0.04, longBall: 0.72, counterSpeed: 1.15, holdTime: 3.1 } },
    'wing-play': { label: 'wing play / overload sayap',
      mods: { directness: 0.66, passRisk: 0.44, width: 0.95, recycle: 0.12, longBall: 0.08, counterSpeed: 1.1 } },
    'gegenpress': { label: 'gegenpress transisi (rebut & serang)',
      mods: { directness: 0.62, passRisk: 0.5, width: 0.62, recycle: 0.1, longBall: 0.08, counterSpeed: 1.3, holdTime: 3.2,
              pressHeight: 74, pressIntensity: 0.85, pressers: 3 } },
    'false-nine': { label: 'false nine / rotasi posisi',
      mods: { directness: 0.58, passRisk: 0.4, width: 0.8, recycle: 0.2, longBall: 0.03, counterSpeed: 1.05 } }
  };
  var ATTACK_ALIASES = { 'positional': 'possession', 'tiki-taka': 'possession',
    'counter-attack': 'counter', 'long-ball': 'direct', 'longball': 'direct',
    'wingplay': 'wing-play', 'wings': 'wing-play', 'pressing': 'gegenpress',
    'falsenine': 'false-nine', 'false9': 'false-nine' };
  var COACH_ATTACK = { 'one-two-touch': 'possession', 'gegenpress': 'gegenpress',
    'low-block': 'counter', 'direct': 'counter', 'possession': 'possession', 'long-ball': 'direct' };
  function normalizeAttack(input, fallback) {
    var id = typeof input === 'string' ? input
      : (input && typeof input === 'object' ? (input.id || input.scheme) : null);
    id = ATTACK_ALIASES[id] || id;
    if (!ATTACK_SCHEMES[id]) id = ATTACK_ALIASES[fallback] || fallback;
    if (!ATTACK_SCHEMES[id]) id = 'possession';
    return { id: id, label: ATTACK_SCHEMES[id].label, mods: ATTACK_SCHEMES[id].mods };
  }

  // ----------------------------------------------------------------- names
  var RED_NAMES = ['Raka Pratama','Bimo Aditama','Dimas Saputra','Fajar Nugroho','Galih Permana',
    'Hendra Wijaya','Ilham Ramadhan','Joko Santoso','Kevin Hartono','Lutfi Hakim','Maulana Yusuf',
    'Naufal Rizki','Oscar Fernando','Putra Mahesa','Rizky Febrian','Satria Bagus','Tegar Alam',
    'Umar Bakri','Vino Gani','Wahyu Hidayat','Yoga Firmansyah','Zaki Maulana','Ardiansyah Putra',
    'Bayu Segara','Cahyo Utomo','Dedi Kurniawan'];
  var BLUE_NAMES = ['Lucas Meyer','Mateo Rossi','Jonas Weber','Emre Yilmaz','Tomas Novak',
    'Felix Braun','Hugo Laurent','Ivan Petrov','Marco Silva','Nils Larsen','Owen Clarke',
    'Pavel Dvorak','Ruben Costa','Stefan Huber','Thiago Santos','Uros Petrovic','Viktor Lind',
    'Willem Vos','Xavi Marin','Yusuf Demir','Zoltan Nagy','Andre Bakker','Bruno Almeida',
    'Carlos Vega','Dario Fontana','Elias Roth'];
  /* Nama pendek/shirt name (Gun 22 Des 2026): Lionel Messi -> Messi,
     Cristiano Ronaldo -> Ronaldo, Kylian Mbappé -> Mbappé. Nama penuh
     tetap di detail/title. */
  var DISPLAY_NAMES = {
    'Lionel Messi':'Messi','Cristiano Ronaldo':'Ronaldo','Kylian Mbappé':'Mbappé',
    'Vinícius Júnior':'Vini Jr','Rodrygo Goes':'Rodrygo','Raphinha':'Raphinha',
    'Endrick':'Endrick','Estêvão Willian':'Estêvão','Alisson Becker':'Alisson',
    'Casemiro':'Casemiro','Marquinhos':'Marquinhos','Neymar Júnior':'Neymar',
    'Lamine Yamal':'Lamine Yamal','Rodri':'Rodri','Pedri':'Pedri','Gavi':'Gavi',
    'Son Heung-min':'Son','Kim Min-jae':'Kim','Lee Kang-in':'Lee',
    'Virgil van Dijk':'Van Dijk','Frenkie de Jong':'De Jong','Kevin De Bruyne':'De Bruyne',
    'Trent Alexander-Arnold':'Alexander-Arnold','Marc-André ter Stegen':'Ter Stegen',
    'Takefusa Kubo':'Kubo','Kaoru Mitoma':'Mitoma','Wataru Endo':'Endo',
    'Victor Osimhen':'Osimhen','Ademola Lookman':'Lookman','Achraf Hakimi':'Hakimi',
    'Brahim Díaz':'Brahim','Hakim Ziyech':'Ziyech','Erling Haaland':'Haaland',
    'Jude Bellingham':'Bellingham','Bukayo Saka':'Saka','Phil Foden':'Foden',
    'Cole Palmer':'Palmer','Harry Kane':'Kane','Mohamed Salah':'Salah',
    'Robert Lewandowski':'Lewandowski','Jamal Musiala':'Musiala','Florian Wirtz':'Wirtz',
    'Lautaro Martínez':'Lautaro','Julián Álvarez':'Julián Álvarez',
    'Alexis Mac Allister':'Mac Allister','Emiliano Martínez':'E. Martínez',
    'Rizky Ridho':'Ridho','Marselino Ferdinan':'Marselino','Pratama Arhan':'Arhan',
    'Asnawi Mangkualam':'Asnawi','Rafael Struick':'Struick','Jay Idzes':'Idzes',
    'Thom Haye':'Haye','Justin Hubner':'Hubner','Witan Sulaeman':'Witan',
    'Egy Maulana Vikri':'Egy','Marc Klok':'Klok','David da Silva':'David da Silva'
  };
  function displayName(name) {
    var full = String(name || '').trim();
    if (!full) return 'Pemain';
    if (DISPLAY_NAMES[full]) return DISPLAY_NAMES[full];
    var parts = full.split(/\s+/);
    if (parts.length === 1) return parts[0];
    // Partikel marga ikut: van Dijk, de Jong, da Silva, bin/ibn, al-...
    var particles = ['van','de','der','den','ten','di','da','dos','das','del','della','le','la','bin','ibn','al','el','st.','st'];
    var i = parts.length - 1;
    while (i > 0 && particles.indexOf(parts[i-1].toLowerCase()) !== -1) i--;
    var surname = parts.slice(i).join(' ');
    if (/^(van|de|der|den|ten) /.test(surname.toLowerCase()))
      surname = surname.charAt(0).toUpperCase() + surname.slice(1);
    return surname;
  }
  function shortName(name) { return displayName(name); }
  // Dot labels live in ~30px of canvas width: a long surname (Firmansyah)
  // collides with neighbours, so fall back to a short first name, then to a
  // clipped surname. shortName itself is unchanged (commentary/contract).
  function labelName(name) {
    // Label DOT = nama pendek yang umum dipakai, bukan potongan ellipsis
    // bila nama pendeknya ada.
    var d = displayName(name);
    if (d.length <= 11) return d;
    var parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (parts[0] && parts[0].length >= 3 && parts[0].length <= 8) return parts[0];
    return d;
  }

  var AUDIO_CUES = ['crowd', 'whistle', 'kick', 'gasp', 'goal', 'boo', 'chant'];
  var PHASES = ['build-up', 'press', 'block', 'transition', 'counter', 'setpiece'];
  var PHASE_LABELS = { 'build-up': 'membangun serangan', 'press': 'pressing',
    'block': 'menyerang blok pertahanan', 'transition': 'transisi',
    'counter': 'serangan balik', 'setpiece': 'bola mati' };
  var ROLE_LABELS = { GK: 'kiper', LB: 'bek kiri', RB: 'bek kanan', LWB: 'bek sayap kiri',
    RWB: 'bek sayap kanan', LCB: 'bek tengah kiri', RCB: 'bek tengah kanan', CB: 'bek tengah',
    LDM: 'gelandang bertahan kiri', RDM: 'gelandang bertahan kanan', LCM: 'gelandang tengah kiri',
    RCM: 'gelandang tengah kanan', CM: 'gelandang tengah', LM: 'gelandang kiri', RM: 'gelandang kanan',
    LAM: 'gelandang serang kiri', RAM: 'gelandang serang kanan', CAM: 'gelandang serang tengah',
    LW: 'penyerang sayap kiri', RW: 'penyerang sayap kanan', ST: 'penyerang tengah',
    ST2: 'penyerang tengah kedua' };

  // ------------------------------------------------------------- commentary
  var COMMENTARY = {
    kickoff: ['{name} memulai pertandingan. {team} langsung merapikan bentuk {shape}-nya.',
      'Peluit berbunyi, kita mulai. {team} ingin segera menjalankan rencana {coach} mereka.'],
    buildup: ['{from} mengoper ke {name}, {team} membangun serangan dengan sabar dari belakang.',
      '{from} memutar bola ke {name} — tidak ada buru-buru dari {team}, blok lawan masih rapat.',
      'Satu-dua sentuhan: {from} ke {name}, {team} terus menggerakkan blok {opp}.'],
    press: ['{name} melompat menekan! Sentuhan berat itu pemicunya, {opp} terjebak di dekat garis tepi.',
      'Tekanan datang — {name} memimpinnya dan {opp} tidak punya ruang untuk berputar.',
      '{team} naik menekan bersama, {name} menutup jalur umpan ke tengah.'],
    intercept: ['Dibaca! {name} memotong operan {from} — bola berpindah ke {team}!',
      '{name} mengantisipasi umpan {from} sejak awal, {team} merebut bola kembali!',
      'Operan {from} dipotong {name}! Jalur itu memang tidak pernah terbuka.'],
    counter: ['Sekarang serangan balik! {name} menggiring bola ke depan, {team} melesat menyerang ruang yang terbuka.',
      'Bola berpindah dan {team} langsung terbang — {name} memimpin serangan cepat, pertahanan lawan kalang kabut mundur.',
      'Inilah transisi yang ditunggu {team}: {name} menyerbu ruang kosong di belakang pertahanan.'],
    tackle: ['Tekel kuat dari {name}, bola dimenangkan dengan bersih untuk {team}.',
      '{name} membaca waktu tekelnya dengan tepat, {team} bisa bernapas lagi.'],
    shot: ['{name} menembak untuk {team}!',
      '{name} membuka ruang dan melepaskan tembakan — penonton berdiri...',
      'Peluang {name}! Disambar dengan sentuhan pertama!'],
    goal: ['GOOOL! {name} mencetak gol untuk {team} di menit {minute}! Skor sekarang {score}!',
      'Masuk! {name} menuntaskan serangan {team} — menit {minute}, skor {score}!',
      '{name} menguburnya ke gawang {opp}! {team} unggul dalam skor {score} di menit {minute}!'],
    save: ['Diselamatkan {name}! Tembakan {from} ditepis menjauh dari gawang {team}!',
      'Penyelamatan luar biasa {name} menggagalkan peluang {from}!'],
    miss: ['{name} menyeret tembakannya melebar! Peluang emas {team} di menit {minute} terbuang.',
      'Di atas mistar dari {name}! Erangan penonton menceritakan semuanya.'],
    foul: ['Peluit berbunyi — {name} dihukum karena tekelnya. Tendangan bebas untuk {opp}.',
      'Ceroboh dari {name}. Wasit sudah cukup melihat dan menghentikan permainan.'],
    card: ['{name} masuk buku catatan wasit. Dia harus lebih hati-hati sekarang.',
      'Kartu kuning untuk {name} — pelanggaran taktis itu ada harganya.'],
    red: ['Kartu merah! {name} keluar, dan {team} harus menata ulang dengan sepuluh pemain.'],
    offside: ['Bendera naik — {name} sudah terlanjur melewati garis pertahanan terakhir. Offside.',
      '{name} berlari sepersekian detik terlalu cepat. Asisten wasit melihatnya.'],
    penalty: ['Penalti! Wasit menunjuk titik putih setelah pelanggaran terhadap {name}.',
      'Tendangan penalti untuk {team}! {name} dijatuhkan di dalam kotak penalti.'],
    penaltyGoal: ['{name} mengirim kiper ke arah yang salah — penalti berhasil dieksekusi!',
      'Dingin sekali dari {name}. Penalti itu dikubur ke gawang.'],
    penaltyMiss: ['Gagal! {name} tidak bisa menuntaskannya dari titik penalti, penonton tidak percaya.',
      'Diselamatkan dari titik penalti! {name} memegangi kepalanya.'],
    sub: ['Pergantian {team} menit {minute}: {name} masuk menggantikan {from}.',
      '{team} menarik {from}, {name} masuk membawa tenaga segar.'],
    adapt: ['{team} sudah menyesuaikan diri: perlindungan ekstra di sisi yang terus diserang {opp}. Polanya sudah terbaca.',
      'Penyesuaian taktis dari {team} — sisi lemah kini terlindungi, {opp} harus mencari jalan lain.'],
    coachAnger: ['Pelatih melambaikan tangan kesal — {name} menahan bola terlalu lama untuk sistem {coach} ini. Kepercayaan mulai turun.',
      '{name} berlama-lama dengan bola dan bangku cadangan marah. Di sistem ini bola harus bergerak lebih cepat.'],
    timeout: ['Dia ragu terlalu lama... dan naluri mengambil alih: {name} memilih {choice}.',
      'Tidak ada keputusan tepat waktu — {name} mengikuti sifat aslinya dan memilih {choice}.'],
    fulltime: ['Peluit panjang. {team} menutup laga dengan skor {score} — pertarungan taktis berakhir.'],
    halftime: ['Turun minum. Kedua pelatih punya banyak hal untuk dibahas soal perebutan fase {phase}.']
  };

  // ---------------------------------------------------------- player build
  function buildPlayer(rng, team, idx, anchor, spec, quality) {
    spec = spec || {};
    var role = spec.role || anchor[0];
    var cat = roleCategory(role);
    function attr(base, spread) {
      return clamp(Math.round(base + (rng() - 0.5) * 2 * spread + (quality - 70) * 0.6), 25, 99);
    }
    var a = {
      pace: attr(cat === 'FWD' ? 78 : cat === 'GK' ? 45 : 70, 9),
      passing: attr(cat === 'MID' ? 76 : 68, 9),
      shooting: attr(cat === 'FWD' ? 76 : cat === 'MID' ? 62 : 42, 10),
      dribbling: attr(cat === 'FWD' ? 76 : 68, 9),
      defending: attr(cat === 'DEF' ? 78 : cat === 'MID' ? 64 : 45, 9),
      physical: attr(cat === 'DEF' ? 76 : cat === 'GK' ? 74 : cat === 'FWD' ? 70 : 68, 9),
      mental: attr(70, 11), endurance: attr(70, 10),
      composure: attr(70, 11), confidence: attr(68, 13),
      seniority: attr(58, 20), penalty: attr(cat === 'FWD' ? 72 : 64, 12),
      freeKick: attr(64, 13), form: attr(66, 12)
    };
    if (spec.attrs) for (var k in spec.attrs) a[k] = clamp(spec.attrs[k], 1, 99);
    // Derived stats follow the base stats unless explicitly supplied, so a
    // pace-90 winger also accelerates like one and a physical CB heads it.
    var given = spec.attrs || {};
    if (given.acceleration == null) a.acceleration = clamp(Math.round(a.pace * 0.82 + a.physical * 0.18), 1, 99);
    if (given.heading == null) a.heading = clamp(Math.round(a.physical * 0.55 +
      (cat === 'DEF' ? a.defending : a.shooting) * 0.45), 1, 99);
    if (given.gkReflex == null) a.gkReflex = clamp(Math.round(a.defending * 0.6 + a.mental * 0.4), 1, 99);
    if (given.gkHandling == null) a.gkHandling = clamp(Math.round(a.physical * 0.55 + a.mental * 0.45), 1, 99);
    if (given.gkPositioning == null) a.gkPositioning = clamp(Math.round(a.mental * 0.7 + a.composure * 0.3), 1, 99);
    if (given.mental == null && given.composure != null) a.mental = a.composure;
    var pers = {
      selfish: clamp(Math.round(45 + (rng() - 0.5) * 50 + (cat === 'FWD' ? 12 : 0)), 0, 100),
      brave: clamp(Math.round(55 + (rng() - 0.5) * 50), 0, 100),
      teamwork: clamp(Math.round(60 + (rng() - 0.5) * 44), 0, 100),
      discipline: clamp(Math.round(62 + (rng() - 0.5) * 44), 0, 100),
      flair: clamp(Math.round(48 + (rng() - 0.5) * 52), 0, 100)
    };
    if (spec.personality) for (var p in spec.personality) pers[p] = clamp(spec.personality[p], 0, 100);
    var homeP = anchor[1], homeY = team === 'red' ? anchor[2] : 64 - anchor[2];
    var name = spec.name || (team === 'red' ? RED_NAMES : BLUE_NAMES)[idx % 26];
    return {
      id: spec.id || (team + '-' + (idx + 1)),
      team: team, name: name, shortName: spec.shortName || shortName(name),
      labelName: spec.labelName || labelName(name),
      number: spec.number || ROLE_NUMBER[role] || (idx + 1),
      role: role, category: cat, flank: roleFlank(role),
      x: xFromProgress(team, homeP), y: homeY,
      homeX: xFromProgress(team, homeP), homeY: homeY, homeProgress: homeP,
      targetX: xFromProgress(team, homeP), targetY: homeY,
      attrs: a, personality: pers,
      stamina: spec.stamina != null ? spec.stamina : 100,
      yellow: 0, red: false, onPitch: true, isUser: !!spec.isUser,
      touches: 0, goals: 0, assists: 0, pressing: false, vx: 0, vy: 0
    };
  }
  function dedupeNumbers(players) {
    var used = {};
    players.forEach(function (pl) {
      var n = pl.number;
      if (used[n]) { n = 2; while (used[n] && n < 99) n++; }
      pl.number = n; used[n] = true;
    });
  }

  // ------------------------------------------------------------- createMatch
  function createMatch(options) {
    options = options || {};
    var rng = createRNG(options.seed != null ? options.seed : 12345);
    var teams = {};
    ['red', 'blue'].forEach(function (team) {
      var cfg = (options.teams && options.teams[team]) || options[team] || {};
      var formation = FORMATIONS[cfg.formation] ? cfg.formation : (team === 'red' ? '4-3-3' : '4-2-3-1');
      var quality = cfg.quality != null ? cfg.quality : (team === 'red' ? 72 : 74);
      var specs = cfg.players || [];
      var players = FORMATIONS[formation].map(function (anchor, i) {
        return buildPlayer(rng, team, i, anchor, specs[i], quality);
      });
      dedupeNumbers(players);
      var benchSpecs = cfg.bench || [];
      var bench = [];
      for (var b = 0; b < Math.max(benchSpecs.length, 5); b++) {
        var bs = benchSpecs[b] || {};
        var bp = buildPlayer(rng, team, 11 + b, [bs.role || ['CM','ST','LB','RW','CB'][b % 5], 50, 32], bs, quality - 3);
        bp.onPitch = false; bp.number = bs.number || (12 + b);
        bench.push(bp);
      }
      teams[team] = {
        id: team, name: cfg.name || (team === 'red' ? 'Merah' : 'Biru'),
        color: team, formation: formation,
        coach: normalizeCoach(cfg.coach || (team === 'red' ? 'one-two-touch' : 'gegenpress')),
        defence: null, // filled below, after coach (scheme may come from cfg or coach)
        quality: quality, players: players, bench: bench, subsUsed: 0
      };
      teams[team].defence = normalizeDefence(
        cfg.defence != null ? cfg.defence : (cfg.defense != null ? cfg.defense : cfg.marking),
        teams[team].coach.defence);
      teams[team].attack = normalizeAttack(
        cfg.attack != null ? cfg.attack : cfg.attacking,
        COACH_ATTACK[teams[team].coach.id]);
      // Scheme bends coach numbers unless cfg explicitly overrode them.
      var coachCfg = (cfg.coach && typeof cfg.coach === 'object') ? cfg.coach : {};
      for (var mk in teams[team].attack.mods)
        if (coachCfg[mk] == null) teams[team].coach[mk] =
          Math.round((teams[team].coach[mk] * 0.45 + teams[team].attack.mods[mk] * 0.55) * 1000) / 1000;
    });
    var state = {
      seed: options.seed != null ? options.seed : 12345, rng: rng,
      tickCount: 0, clock: (options.startMinute || 0) * 60,
      minute: options.startMinute || 0, half: (options.startMinute || 0) >= 45 ? 2 : 1,
      score: { red: (options.score && options.score.red) || 0, blue: (options.score && options.score.blue) || 0 },
      teams: teams, players: teams.red.players.concat(teams.blue.players),
      possessionTeam: options.kickoffTeam || 'red',
      phase: 'build-up', defensivePhase: 'block', phaseTeam: options.kickoffTeam || 'red',
      ball: { x: 50, y: 32, ownerId: null, mode: 'held', timer: 0, fromId: null, toId: null,
              outcome: null, targetX: 50, targetY: 32, setpiece: null },
      holdTimer: 1, holdElapsed: 0, receiveGrace: 0,
      transitionTimer: 0, transitionTeam: null, setpieceTimer: 0, counter: null,
      decision: null, decisionCooldown: 0,
      decisionFrequency: options.decisionFrequency != null ? options.decisionFrequency : 0.35,
      difficulty: options.difficulty != null ? options.difficulty : 1,
      coachTrust: options.coachTrust != null ? options.coachTrust : 70,
      crowdIntensity: 0.35, stadiumSize: options.stadiumSize != null ? options.stadiumSize : 0.6,
      events: [], commentary: [], audioCues: [],
      habits: { red: { left: 0, center: 0, right: 0, long: 0, userChoices: {} },
                blue: { left: 0, center: 0, right: 0, long: 0, userChoices: {} } },
      adaptation: { red: { shiftY: 0, interceptBonus: 0, pressUserBonus: 0, note: null },
                    blue: { shiftY: 0, interceptBonus: 0, pressUserBonus: 0, note: null } },
      stats: { red: freshStats(), blue: freshStats() },
      substitutions: [], finished: false, lastCommentaryKey: null, commentaryCooldown: 0,
      userPlayerId: options.userPlayerId || null,
      lastTurnover: null, pressTrigger: null, lastPass: null
    };
    function freshStats() {
      return { possessionTicks: 0, passes: 0, passesCompleted: 0, interceptions: 0,
        counters: 0, shots: 0, shotsOnTarget: 0, xg: 0, fouls: 0, offsides: 0,
        tackles: 0, holdTimeTotal: 0, holdCount: 0, decisions: 0, timeouts: 0 };
    }
    // Mark the user's dot.
    var user = null;
    if (state.userPlayerId) user = byId(state, state.userPlayerId);
    if (!user && options.userTeam) {
      var pool = teams[options.userTeam].players;
      var roleMap = { CB:['LCB','RCB','CB'], DM:['LDM','RDM','CM','LCM'], AM:['CAM','LAM','RAM','LCM','RCM'], CM:['CM','LCM','RCM'], ST:['ST'], GK:['GK'], LB:['LB'], RB:['RB'], LW:['LW','LM'], RW:['RW','RM'] };
      var wantRoles = roleMap[options.userRole] || [options.userRole || 'ST'];
      for (var wi = 0; wi < wantRoles.length && !user; wi++)
        user = pool.filter(function (p) { return p.role === wantRoles[wi]; })[0];
      user = user || pool[9];
    }
    if (!user && !options.watchOnly)
      user = teams.red.players.filter(function (p) { return p.role === 'ST'; })[0] || teams.red.players[9];
    if (user) { user.isUser = true; state.userPlayerId = user.id; }
    if (user && options.userName) { user.name = options.userName; user.shortName = shortName(options.userName); user.labelName = labelName(options.userName); }
    if (user && options.userAttrs) for (var k in options.userAttrs) user.attrs[k] = clamp(options.userAttrs[k], 1, 99);
    if (user && options.userPersonality) for (var p2 in options.userPersonality) { var pv = options.userPersonality[p2]; user.personality[p2] = clamp(pv <= 1 ? pv * 100 : pv, 0, 100); }
    assignMarks(state);
    kickoff(state, state.possessionTeam, true);
    pushAudio(state, 'whistle', 0.8); pushAudio(state, 'crowd', 0.5);
    if (state.stadiumSize > 0.75) pushAudio(state, 'chant', 0.6);
    say(state, 'kickoff', user || teams.blue.players[9], { team: teams[state.possessionTeam].name });
    return state;
  }
  function byId(state, id) {
    for (var i = 0; i < state.players.length; i++) if (state.players[i].id === id) return state.players[i];
    var all = state.teams.red.bench.concat(state.teams.blue.bench);
    for (var j = 0; j < all.length; j++) if (all[j].id === id) return all[j];
    return null;
  }
  function onPitch(state, team) {
    return state.players.filter(function (p) { return p.onPitch && (!team || p.team === team); });
  }
  function owner(state) { return state.ball.ownerId ? byId(state, state.ball.ownerId) : null; }
  function userPlayer(state) { return byId(state, state.userPlayerId); }
  // Man-marking assignments: greedy nearest-home pairing DEF/MID -> opponent
  // FWD/MID (mirrored home positions), each opponent taken once. Re-run when
  // a mark leaves the pitch (sub/red card) so nobody marks a ghost.
  function assignMarks(state) {
    ['red', 'blue'].forEach(function (team) {
      var defs = onPitch(state, team).filter(function (p) { return p.category !== 'FWD' && p.role !== 'GK'; });
      var opps = onPitch(state, other(team)).filter(function (p) { return p.role !== 'GK'; });
      var pairs = [];
      defs.forEach(function (d) {
        opps.forEach(function (o) {
          // Opponent home mirrored into this team's frame: a striker's home
          // sits in front of our centre-backs.
          var ox = 100 - o.homeX, oy = 64 - o.homeY;
          var cost = dist(d.homeX, d.homeY, ox, oy) +
            (d.category === 'DEF' && o.category !== 'FWD' ? 14 : 0) +
            (d.category === 'MID' && o.category === 'FWD' ? 10 : 0);
          pairs.push({ d: d, o: o, cost: cost });
        });
      });
      pairs.sort(function (a, b) { return a.cost - b.cost; });
      var usedD = {}, usedO = {};
      defs.forEach(function (d) { d.markId = null; });
      pairs.forEach(function (pr) {
        if (usedD[pr.d.id] || usedO[pr.o.id]) return;
        usedD[pr.d.id] = 1; usedO[pr.o.id] = 1; pr.d.markId = pr.o.id;
      });
    });
  }
  function markOf(state, p) {
    if (!p.markId) return null;
    var m = byId(state, p.markId);
    if (!m || !m.onPitch) { assignMarks(state); m = p.markId ? byId(state, p.markId) : null; }
    return m && m.onPitch ? m : null;
  }

  function kickoff(state, team, snap) {
    state.possessionTeam = team; state.phase = 'build-up'; state.phaseTeam = team;
    state.transitionTimer = 0; state.counter = null;
    state.players.forEach(function (p) {
      if (snap) { p.x = p.homeX; p.y = p.homeY; }
      p.targetX = p.homeX; p.targetY = p.homeY;
    });
    var pitch = onPitch(state, team);
    var st = pitch.filter(function (p) { return p.category === 'FWD'; })[0] ||
             pitch.filter(function (p) { return p.category !== 'GK'; })[0] || pitch[0];
    if (!st) return;
    st.x = 50; st.y = 32;
    giveBall(state, st);
    state.ball.x = 50; state.ball.y = 32;
  }
  function giveBall(state, player) {
    if (!player) return;
    state.ball.ownerId = player.id; state.ball.mode = 'held'; state.ball.setpiece = null;
    state.ball.x = player.x; state.ball.y = player.y;
    state.possessionTeam = player.team; state.phaseTeam = player.team;
    state.holdElapsed = 0; state.receiveGrace = 0.7;
    var coach = state.teams[player.team].coach;
    var urgency = state.minute > 75 && state.score[player.team] < state.score[other(player.team)] ? 0.75 : 1;
    // First touch + composure: clean technicians release on the coach's
    // tempo, heavy touches need an extra beat (and invite the press).
    var control = 1.14 - eff(player, 'dribbling') / 420 - eff(player, 'mental') / 900;
    state.holdTimer = Math.max(0.35, coach.holdTime * (0.65 + state.rng() * 0.8) * urgency * control);
    var inCounter = state.phase === 'counter' && state.counter && state.counter.team === player.team;
    if (inCounter) {
      // A counter dies if each receiver dwells: release quickly, carry far.
      state.holdTimer *= clamp(1.05 - coach.counterSpeed * 0.35, 0.5, 0.8);
    }
    state.carryX = clamp(player.x + dirOf(player.team) *
      (inCounter ? 4 + state.rng() * 5 : 2 + state.rng() * 4), 2, 97);
    state.carryY = clamp(player.y + (32 - player.y) * 0.18 + (state.rng() - 0.5) * 6, 3, 61);
    player.touches++;
    maybeDecision(state, player);
  }

  /* Ball flight (Gun 2026-12-22: "bola kaya bukan dari operan pemain,
     ngasal gitu aja"): the ball ALWAYS leaves a player's foot and travels
     a real path to its target. Parametric flight from the passer's exact
     position; the target tracks the receiver/interceptor/GK as he moves
     to meet it, so arrival is at his feet -- never a snap/teleport. */
  function startFlight(state, mode, from, targetPlayer, tx, ty, speed) {
    var b = state.ball;
    b.mode = mode; b.ownerId = null;
    b.fromId = from ? from.id : b.fromId;
    b.fromX = b.x; b.fromY = b.y;
    b.toId = targetPlayer ? targetPlayer.id : null;
    b.targetX = tx; b.targetY = ty;
    var d = dist(b.fromX, b.fromY, tx, ty);
    b.flightDur = clamp(d / speed, 0.28, 2.6);
    b.flightT = 0; b.timer = b.flightDur; b.flightId = (b.flightId || 0) + 1;
  }
  function updateBallFlight(state, dt) {
    var b = state.ball;
    if (b.mode === 'loose') {
      b.x = clamp(b.x + (b.vx || 0) * dt, 1, 99);
      b.y = clamp(b.y + (b.vy || 0) * dt, 1, 63);
      var fr = Math.pow(0.25, dt); // rolling friction
      b.vx = (b.vx || 0) * fr; b.vy = (b.vy || 0) * fr;
      return;
    }
    if (b.mode !== 'pass' && b.mode !== 'shot') return;
    // Target follows the man the ball is travelling to (receiver meets it,
    // interceptor steps into the lane, GK moves to the save).
    var tp = null;
    if (b.mode === 'pass') tp = byId(state, b.outcome === 'intercept' ? b.interceptorId : b.toId);
    else if (b.outcome === 'save') {
      var shooter = byId(state, b.shooterId);
      if (shooter) tp = onPitch(state, other(shooter.team)).filter(function (q) { return q.role === 'GK'; })[0];
    }
    if (tp && tp.onPitch) { b.targetX = tp.x; b.targetY = tp.y; }
    b.flightT = clamp((b.flightT || 0) + dt / Math.max(0.05, b.flightDur || 0.5), 0, 1);
    var e = 1 - Math.pow(1 - b.flightT, 1.35); // fast off the boot, settles in
    b.x = lerp(b.fromX != null ? b.fromX : b.x, b.targetX, e);
    b.y = lerp(b.fromY != null ? b.fromY : b.y, b.targetY, e);
  }

  // ------------------------------------------------------- events / audio
  function pushEvent(state, type, player, detail) {
    var ev = { type: type, tick: state.tickCount, minute: Math.floor(state.minute),
      team: player ? player.team : null, playerId: player ? player.id : null,
      playerName: player ? player.name : null, phase: state.phase };
    if (detail) for (var k in detail) if (!(k in ev)) ev[k] = detail[k];
    state.events.push(ev);
    return ev;
  }
  function pushAudio(state, type, intensity) {
    if (AUDIO_CUES.indexOf(type) < 0) return;
    state.audioCues.push({ type: type, intensity: clamp(intensity != null ? intensity : 0.5, 0, 1),
      tick: state.tickCount, minute: Math.floor(state.minute) });
  }
  function drainAudioCues(state) { var q = state.audioCues; state.audioCues = []; return q; }
  function say(state, key, player, extra) {
    var lines = COMMENTARY[key]; if (!lines) return null;
    var line = pick(state.rng, lines);
    if (lines.length > 1 && state.lastCommentaryKey === key + ':' + line) line = pick(state.rng, lines);
    state.lastCommentaryKey = key + ':' + line;
    var team = player ? state.teams[player.team] : state.teams[state.possessionTeam];
    var vars = {
      name: player ? player.shortName : '', team: team.name,
      opp: state.teams[other(team.id)].name, coach: team.coach.label,
      shape: team.formation, phase: PHASE_LABELS[state.phase] || state.phase,
      score: state.score.blue + '-' + state.score.red, minute: Math.floor(state.minute),
      from: '', to: '', assist: '', choice: ''
    };
    if (extra) for (var k in extra) vars[k] = extra[k];
    var text = line.replace(/\{(\w+)\}/g, function (m, k2) { return vars[k2] != null ? vars[k2] : m; });
    var entry = { minute: Math.floor(state.minute), tick: state.tickCount, type: key, text: text, name: vars.name || '', from: vars.from || '' };
    state.commentary.push(entry);
    return entry;
  }

  // ------------------------------------------- penalty / set-piece hierarchy
  // Dynamic, not fixed by position: skill, composure, confidence, seniority,
  // form, fatigue and match pressure decide. A non-striker can be taker; a
  // striker whose confidence has collapsed may refuse under pressure.
  function matchPressure(state, team) {
    var diff = Math.abs(state.score.red - state.score.blue);
    var late = clamp((state.minute - 55) / 40, 0, 1);
    var close = diff <= 1 ? 1 : diff === 2 ? 0.45 : 0.15;
    return clamp(0.25 + 0.55 * late * close + (state.crowdIntensity - 0.4) * 0.2, 0, 1);
  }
  function penaltyScore(state, player, context) {
    context = context || {};
    var pressure = context.pressure != null ? context.pressure : matchPressure(state, player.team);
    var a = player.attrs;
    var score = a.penalty * 0.36 + a.composure * 0.22 + a.confidence * 0.18 +
      a.seniority * 0.10 + a.form * 0.07 + player.stamina * 0.07;
    score -= pressure * (100 - a.composure) * 0.10;      // pressure hurts the fragile
    if (context.coachPickId === player.id) score += 4;   // coach instruction
    if (player.category === 'FWD') score += 1.5;         // tiny positional prior only
    return Math.round(score * 10) / 10;
  }
  function choosePenaltyTaker(state, team, context) {
    context = context || {};
    var pressure = context.pressure != null ? context.pressure : matchPressure(state, team);
    var ranked = onPitch(state, team)
      .filter(function (p) { return p.role !== 'GK'; })
      .map(function (p) {
        var refused = false, reason = null;
        if (p.attrs.confidence < 22) { refused = true; reason = 'kepercayaan dirinya runtuh'; }
        else if (p.attrs.confidence < 32 && pressure >= 0.55) { refused = true; reason = 'menolak karena tekanan terlalu besar'; }
        else if (p.attrs.confidence < 42 && pressure >= 0.8 && state.rng() < 0.5) {
          refused = true; reason = 'menyerahkan tugasnya ke rekan setim';
        }
        return { player: p, playerId: p.id, name: p.name, role: p.role,
          score: penaltyScore(state, p, context), refused: refused, reason: reason };
      })
      .sort(function (x, y) { return y.score - x.score; });
    var chosen = ranked.filter(function (r) { return !r.refused; })[0] || ranked[0];
    if (chosen.refused) { chosen.refused = false; chosen.reason = 'terpaksa: tidak ada rekan lain yang berani mengambilnya'; }
    return { player: chosen.player, score: chosen.score, pressure: pressure,
      refused: ranked.filter(function (r) { return r.refused; }), ranking: ranked };
  }
  function chooseSetPieceTaker(state, team, kind) {
    var key = kind === 'corner' ? 'passing' : 'freeKick';
    var ranked = onPitch(state, team).filter(function (p) { return p.role !== 'GK'; })
      .map(function (p) {
        return { player: p, score: p.attrs[key] * 0.55 + p.attrs.composure * 0.2 +
          p.attrs.confidence * 0.15 + p.attrs.seniority * 0.1 - (100 - p.stamina) * 0.05 };
      }).sort(function (x, y) { return y.score - x.score; });
    return ranked[0];
  }

  // ------------------------------------------------------- opponent learning
  function recordHabit(state, team, flank, isLong) {
    var h = state.habits[team];
    if (h[flank] != null) h[flank]++;
    if (isLong) h.long++;
    updateAdaptation(state, team);
  }
  function updateAdaptation(state, attackingTeam) {
    var def = other(attackingTeam), h = state.habits[attackingTeam];
    var total = h.left + h.center + h.right, ad = state.adaptation[def];
    if (total < 14) return;
    var leftShare = h.left / total, rightShare = h.right / total;
    var dominant = leftShare > 0.52 ? 'left' : rightShare > 0.52 ? 'right' : null;
    if (dominant) {
      var newShift = dominant === 'left' ? -7 : 7; // slide the block toward the favoured flank
      var isNew = ad.note !== dominant;
      ad.shiftY = newShift;
      ad.interceptBonus = clamp(0.04 + (Math.max(leftShare, rightShare) - 0.52) * 0.35, 0, 0.16);
      ad.pressUserBonus = clamp(ad.interceptBonus * 1.4, 0, 0.2);
      ad.note = dominant;
      if (isNew) {
        pushEvent(state, 'adaptation', null, { team: def, flank: dominant });
        say(state, 'adapt', onPitch(state, def)[5], {});
      }
    }
  }

  // ------------------------------------------------------------ decisions
  function nearestOpponent(state, player) {
    var best = null, bd = 1e9;
    onPitch(state, other(player.team)).forEach(function (p) {
      var d = dist(player.x, player.y, p.x, p.y);
      if (d < bd) { bd = d; best = p; }
    });
    return { player: best, distance: bd };
  }
  function successPct(base, mods) {
    var v = base;
    (mods || []).forEach(function (m) { v += m; });
    return Math.round(clamp(v, 4, 96));
  }
  function bestPassTarget(state, player, forwardBias) {
    var mates = onPitch(state, player.team).filter(function (p) { return p.id !== player.id && p.role !== 'GK'; });
    var holderProg = progress(player.team, player.x), line = offsideLine(state, player.team);
    var scored = mates.map(function (m) {
      var mProg = progress(player.team, m.x);
      var fwd = mProg - holderProg;
      var open = nearestOpponent(state, m).distance;
      var offsideNow = mProg > 50 && mProg > holderProg + 0.5 && mProg > line + 0.5;
      return { player: m, score: fwd * (forwardBias || 0.6) + open * 1.2 -
        dist(player.x, player.y, m.x, m.y) * 0.25 - (offsideNow ? 30 : 0) };
    }).sort(function (a, b) { return b.score - a.score; });
    return scored[0] ? scored[0].player : null;
  }
  function generateDecision(state, kind) {
    var user = userPlayer(state);
    var coach = state.teams[user.team].coach;
    var near = nearestOpponent(state, user);
    var pressureMod = clamp((near.distance - 6) * 1.6, -16, 10);
    var staminaMod = (user.stamina - 70) * 0.12;
    var prog = progress(user.team, user.x);
    var adapt = state.adaptation[other(user.team)];
    var habitPenalty = adapt.note ? -adapt.interceptBonus * 60 : 0;
    var lateLosing = state.minute > 75 && state.score[user.team] < state.score[other(user.team)];
    var target = bestPassTarget(state, user, 0.7);
    var options = [];
    kind = kind || (user.role === 'GK' ? 'distribution'
      : state.phase === 'counter' || state.phase === 'transition' ? 'counter'
      : prog > 68 ? 'final-third' : near.distance < 9 ? 'pressured' : 'build-up');
    if (kind === 'penalty') {
      options = [
        { id: 'place-left', label: 'Arahkan ke pojok kiri bawah', type: 'penalty', risk: 0.35,
          success: successPct(58 + user.attrs.penalty * 0.32 + user.attrs.composure * 0.12, [staminaMod]) },
        { id: 'place-right', label: 'Arahkan ke pojok kanan bawah', type: 'penalty', risk: 0.35,
          success: successPct(58 + user.attrs.penalty * 0.32 + user.attrs.composure * 0.12, [staminaMod]) },
        { id: 'power', label: 'Hajar keras ke tengah', type: 'penalty', risk: 0.7,
          success: successPct(50 + user.attrs.penalty * 0.3 + user.personality.brave * 0.08, [staminaMod]) }
      ];
    } else if (kind === 'distribution') {
      options = [
        { id: 'short-pass', label: 'Umpan pendek ke bek tengah', type: 'pass', risk: 0.2,
          success: successPct(62 + user.attrs.passing * 0.3, [pressureMod, coach.id === 'possession' ? 6 : 0]) },
        { id: 'throw-wide', label: 'Lempar melebar ke bek sayap', type: 'pass', risk: 0.35,
          success: successPct(58 + user.attrs.passing * 0.28, [pressureMod]) },
        { id: 'long-ball', label: 'Kirim bola panjang ke penyerang', type: 'long', risk: 0.6,
          success: successPct(38 + user.attrs.passing * 0.3, [coach.longBall * 14]) }
      ];
    } else if (kind === 'defend') {
      options = [
        { id: 'tackle', label: 'Maju dan tekel sekarang', type: 'tackle', risk: 0.65,
          success: successPct(34 + user.attrs.defending * 0.42, [staminaMod, pressureMod * 0.4]) },
        { id: 'jockey', label: 'Bayangi dan perlambat dia', type: 'jockey', risk: 0.25,
          success: successPct(52 + user.attrs.defending * 0.32 + user.personality.discipline * 0.1, [staminaMod]) },
        { id: 'drop', label: 'Mundur masuk ke blok pertahanan', type: 'drop', risk: 0.15,
          success: successPct(64 + user.personality.discipline * 0.2, [coach.id === 'low-block' ? 8 : 0]) }
      ];
    } else {
      var shootBase = 26 + user.attrs.shooting * 0.5 + (prog - 68) * 0.9;
      options = [
        { id: 'shoot', label: prog > 68 ? 'Tembak sekarang' : 'Tembak dari jarak jauh', type: 'shoot',
          risk: prog > 68 ? 0.55 : 0.85,
          success: successPct(shootBase, [pressureMod, staminaMod, lateLosing ? 4 : 0]) },
        { id: 'pass', label: target ? 'Selipkan umpan ke ' + target.shortName : 'Lepaskan umpan',
          type: 'pass', targetId: target ? target.id : null, risk: 0.3,
          success: successPct(52 + user.attrs.passing * 0.36, [pressureMod, habitPenalty,
            coach.id === 'one-two-touch' ? 7 : 0]) },
        { id: 'dribble', label: 'Lewati penjagamu satu lawan satu', type: 'dribble', risk: 0.65,
          success: successPct(20 + user.attrs.dribbling * 0.42 +
            (near.player ? (1 - duelProbability(near.player, user)) * 22 : 11),
            [pressureMod, staminaMod, habitPenalty]) },
        { id: 'recycle', label: 'Putar bola, jaga penguasaan', type: 'recycle', risk: 0.12,
          success: successPct(68 + user.attrs.passing * 0.24 + user.personality.discipline * 0.08,
            [coach.recycle * 12, coach.id === 'direct' ? -6 : 0]) }
      ];
      if (kind === 'counter') {
        options[0].label = 'Selesaikan serangan balik ini sendiri';
        options[1].label = target ? 'Umpan mendatar ke ' + target.shortName : 'Umpan mendatar ke tengah';
        options[2].label = 'Serbu bek terakhir dengan bola';
        options[3].label = 'Pelankan tempo, jaga bola';
      }
    }
    var prompts = { penalty: 'Tendangan penalti untukmu. Pilih arah tendanganmu!',
      distribution: 'Bola di tanganmu. Bagaimana kamu memulai serangan?',
      defend: 'Lawan datang menyerang. Bagaimana kamu menghentikannya?',
      counter: 'Serangan balik terbuka lebar! Putuskan cepat!',
      'final-third': 'Kamu di sepertiga akhir. Apa keputusanmu?',
      pressured: 'Kamu ditekan lawan. Lepaskan bola bagaimana?',
      'build-up': 'Kamu menguasai bola. Lanjutkan serangan bagaimana?' };
    var decision = {
      id: 'dec-' + state.tickCount + '-' + Math.floor(state.rng() * 1e6),
      kind: kind, playerId: user.id, minute: Math.floor(state.minute),
      prompt: prompts[kind] || 'Apa keputusanmu?',
      phase: state.phase, timeLimit: 3, timeLeft: 3, options: options,
      context: { progress: Math.round(prog), pressure: Math.round(clamp(100 - near.distance * 7, 0, 100)),
        score: { red: state.score.red, blue: state.score.blue }, coach: coach.id }
    };
    state.decision = decision;
    state.stats[user.team].decisions++;
    pushEvent(state, 'decision', user, { kind: kind });
    return decision;
  }
  function maybeDecision(state, player) {
    if (!player.isUser || state.decision || state.decisionCooldown > 0 || state.finished) return;
    if (state.ball.mode !== 'held') return;
    var prog = progress(player.team, player.x);
    var near = nearestOpponent(state, player).distance;
    var interesting = prog > 62 || state.phase === 'counter' || state.phase === 'transition' ||
      near < 8 || player.role === 'GK';
    if (interesting && state.rng() < state.decisionFrequency) generateDecision(state);
  }
  // Personality-weighted timeout: selfish players shoot/dribble, team players
  // pass, disciplined players pick the safe/coach-approved option.
  function timeoutWeights(options, personality) {
    return options.map(function (o) {
      var w = 1;
      if (o.type === 'shoot') w += personality.selfish * 0.09 + personality.brave * 0.02;
      if (o.type === 'dribble') w += personality.selfish * 0.05 + personality.flair * 0.05;
      if (o.type === 'pass') w += personality.teamwork * 0.08;
      if (o.type === 'recycle' || o.type === 'jockey' || o.type === 'drop') {
        w += personality.discipline * 0.07 + personality.teamwork * 0.03;
      }
      if (o.type === 'long') w += personality.brave * 0.03;
      if (o.type === 'tackle') w += personality.brave * 0.06;
      if (o.type === 'penalty') w += (o.id === 'power' ? personality.brave * 0.06 : personality.discipline * 0.04);
      w += (o.risk || 0.3) * personality.brave * 0.02;
      return Math.max(0.05, w);
    });
  }
  function chooseTimeoutOption(options, personality, rng) {
    var weights = timeoutWeights(options, personality);
    var total = weights.reduce(function (s, w) { return s + w; }, 0);
    var roll = (rng || Math.random)() * total;
    for (var i = 0; i < options.length; i++) { roll -= weights[i]; if (roll <= 0) return options[i]; }
    return options[options.length - 1];
  }
  function resolveDecision(state, optionId, source) {
    var decision = state.decision;
    if (!decision) return null;
    var user = userPlayer(state);
    var option = null;
    if (source === 'timeout' || !optionId) {
      option = chooseTimeoutOption(decision.options, user.personality, state.rng);
      source = 'timeout';
      state.stats[user.team].timeouts++;
      say(state, 'timeout', user, { choice: option.label.charAt(0).toLowerCase() + option.label.slice(1) });
    } else {
      option = decision.options.filter(function (o) { return o.id === optionId; })[0];
      if (!option) return null;
      source = source || 'choice';
    }
    state.decision = null;
    state.decisionCooldown = 240; // sim-seconds before the next pause
    var h = state.habits[user.team].userChoices;
    h[option.type] = (h[option.type] || 0) + 1;
    // Opponent learns the user's favourite move and presses him harder.
    var fav = Math.max.apply(null, Object.keys(h).map(function (k) { return h[k]; }).concat([0]));
    if (fav >= 4) state.adaptation[other(user.team)].pressUserBonus =
      clamp(0.03 + fav * 0.012, 0, 0.18);
    var success = state.rng() * 100 < option.success;
    pushEvent(state, 'decision-resolved', user,
      { optionId: option.id, type: option.type, success: success, source: source, successPct: option.success });
    applyDecisionOutcome(state, user, option, success);
    return { option: option, success: success, source: source };
  }
  function applyDecisionOutcome(state, user, option, success) {
    var oppTeam = other(user.team);
    if (option.type === 'penalty') { takePenalty(state, user.team, user, success); return; }
    if (option.type === 'shoot') {
      if (success) shoot(state, user, true);
      else { shoot(state, user, false); }
      return;
    }
    if (option.type === 'pass' || option.type === 'recycle' || option.type === 'long') {
      var target = option.targetId ? byId(state, option.targetId) : bestPassTarget(state, user, option.type === 'long' ? 1.4 : 0.3);
      if (success && target) startPass(state, user, target, { forcedComplete: true });
      else if (target) startPass(state, user, target, { forcedIntercept: true });
      return;
    }
    if (option.type === 'dribble') {
      if (success) {
        var burst = 5 + eff(user, 'pace') / 14;
        state.carryX = clamp(user.x + dirOf(user.team) * burst, 2, 98);
        state.carryY = clamp(user.y + (state.rng() - 0.5) * 8, 3, 61);
        state.holdTimer = Math.max(0.7, burst / Math.max(3, topSpeed(user, true)));
        state.holdElapsed = 0;
        pushAudio(state, 'crowd', 0.65);
        pushEvent(state, 'dribble', user, {});
      } else {
        var tackler = nearestOpponent(state, user).player;
        turnover(state, tackler, 'tackle');
      }
      return;
    }
    if (option.type === 'tackle') {
      var holder = owner(state);
      if (success && holder && holder.team === oppTeam) turnover(state, user, 'tackle');
      else if (holder) { state.holdTimer = Math.min(state.holdTimer, 0.6); }
      return;
    }
    // jockey / drop: safe, play continues, small trust gain for discipline.
    state.coachTrust = clamp(state.coachTrust + 1, 0, 100);
    pushEvent(state, option.type, user, {});
  }

  // ------------------------------------------------------------- turnovers
  function turnover(state, winner, how, fromPlayer) {
    var prevTeam = state.possessionTeam;
    state.lastTurnover = { loser: prevTeam, winner: winner.team, clock: state.clock, how: how };
    state.stats[winner.team].interceptions += how === 'intercept' ? 1 : 0;
    state.stats[winner.team].tackles += how === 'tackle' ? 1 : 0;
    pushEvent(state, how === 'intercept' ? 'interception' : 'tackle', winner, { fromTeam: prevTeam });
    say(state, how === 'intercept' ? 'intercept' : 'tackle', winner,
      { from: fromPlayer ? fromPlayer.shortName : 'lawan' });
    // Fast counter: launched by the picture at the turnover — how many
    // attackers are already ahead of the ball, how many defenders are still
    // goal-side, how many opponents are caught upfield, and how much pitch
    // is left to attack. Coach counterSpeed scales intent, not just odds.
    var prog = progress(winner.team, winner.x);
    var coach = state.teams[winner.team].coach;
    var attackersAhead = onPitch(state, winner.team).filter(function (p) {
      return p.role !== 'GK' && progress(winner.team, p.x) > prog - 6;
    }).length;
    var defendersBack = onPitch(state, other(winner.team)).filter(function (p) {
      return progress(winner.team, p.x) > prog + 2;
    }).length;
    var caughtUpfield = onPitch(state, other(winner.team)).filter(function (p) {
      return p.role !== 'GK' && progress(winner.team, p.x) < prog - 4;
    }).length;
    var advantage = attackersAhead - defendersBack;
    var counterP = clamp(coach.counterSpeed * 0.05 + (coach.blockHeight < 30 ? 0.015 : 0) + advantage * 0.035 +
      caughtUpfield * 0.012 + (prog < 45 ? 0.05 : prog < 62 ? 0.02 : prog < 74 ? -0.04 : -0.3),
      0.01, 0.42);
    if (prog < 76 && state.rng() < counterP) {
      state.phase = 'counter'; state.transitionTeam = winner.team;
      state.transitionTimer = clamp((8 + advantage * 0.7) / coach.counterSpeed, 4.5, 11);
      state.counter = { team: winner.team, startedTick: state.tickCount,
        advantage: advantage, attackersAhead: attackersAhead,
        defendersBack: defendersBack, startProgress: Math.round(prog) };
      state.stats[winner.team].counters++;
      pushEvent(state, 'counter', winner, { progress: Math.round(prog),
        advantage: advantage, attackersAhead: attackersAhead, defendersBack: defendersBack });
      say(state, 'counter', winner, {});
      pushAudio(state, 'crowd', 0.75);
    } else {
      state.phase = 'transition'; state.transitionTeam = winner.team; state.transitionTimer = 3;
      state.counter = null;
    }
    giveBall(state, winner);
    if (state.phase === 'counter') state.holdTimer = Math.min(state.holdTimer, 0.9);
  }

  // ---------------------------------------------------------------- passes
  function offsideLine(state, attackingTeam) {
    // Progress coordinate of the second-last defender (incl. GK).
    var defs = onPitch(state, other(attackingTeam))
      .map(function (p) { return progress(attackingTeam, p.x); })
      .sort(function (a, b) { return b - a; });
    return defs.length > 1 ? defs[1] : 100;
  }
  function checkOffside(state, receiver, ballProg) {
    if (receiver.role === 'GK') return false;
    var prog = progress(receiver.team, receiver.x);
    var ball = ballProg != null ? ballProg : progress(receiver.team, state.ball.x);
    return prog > 50 && prog > ball + 0.5 && prog > offsideLine(state, receiver.team) + 0.5;
  }
  function laneRisk(state, from, to) {
    var worst = 0, culprit = null;
    onPitch(state, other(from.team)).forEach(function (p) {
      var d = segDist(p.x, p.y, from.x, from.y, to.x, to.y);
      var reach = 8 + eff(p, 'pace') / 14; // quick defenders close lanes from further
      var risk = clamp(1 - d / reach, 0, 1) *
        (0.3 + eff(p, 'defending') / 125 + eff(p, 'mental') / 700);
      // A man-marker glued to the receiver jumps his lane; a hybrid marker
      // inside his zone does half of that. Zonal gets its value from the
      // block positions themselves, not a bonus here.
      var defScheme = state.teams[p.team].defence;
      if (defScheme && p.markingId === to.id) risk *= 1 + defScheme.laneBonus * 2.2;
      if (risk > worst) { worst = risk; culprit = p; }
    });
    return { risk: worst, interceptor: culprit };
  }
  function startPass(state, from, to, opts) {
    opts = opts || {};
    var coach = state.teams[from.team].coach;
    var length = dist(from.x, from.y, to.x, to.y);
    var lane = laneRisk(state, from, to);
    var pressure = clamp(1 - nearestOpponent(state, from).distance / 12, 0, 1);
    var adapt = state.adaptation[other(from.team)];
    var flank = to.y < 21 ? 'left' : to.y > 43 ? 'right' : 'center';
    // Passing accuracy is a first-order term now: 90 vs 50 passing swings
    // interception odds by ~4.4 points per pass, before lane/pressure.
    var interceptP = 0.006 + lane.risk * 0.065 + pressure * 0.028 + (progress(from.team, to.x) > 78 ? 0.04 : progress(from.team, to.x) > 72 ? 0.015 : 0) + length / 1600 +
      coach.passRisk * 0.05 - (eff(from, 'passing') - 70) * 0.0011 +
      (62 - eff(to, 'dribbling')) * 0.00035 +
      adapt.interceptBonus * (adapt.note === flank ? 1 : 0.3);
    if (length > 25 && progress(from.team, to.x) > progress(from.team, from.x)) {
      interceptP += (length - 25) / 900; // long forward balls hang in the air
    }
    if (from.isUser) interceptP += adapt.pressUserBonus * 0.5;
    if (state.phase === 'counter' && state.counter && state.counter.team === from.team &&
        progress(from.team, to.x) > progress(from.team, from.x)) {
      interceptP -= 0.02 + Math.max(0, state.counter.advantage) * 0.006;
    }
    interceptP = clamp(interceptP, 0.003, 0.18);
    state.stats[from.team].passes++;
    recordHabit(state, from.team, flank, length > 34);
    pushAudio(state, 'kick', 0.35);
    var outcome = 'complete';
    if (opts.forcedIntercept) outcome = 'intercept';
    else if (!opts.forcedComplete && state.rng() < interceptP && lane.interceptor) outcome = 'intercept';
    else if (!opts.forcedComplete && progress(from.team, to.x) > progress(from.team, from.x) + 1 &&
             checkOffside(state, to, progress(from.team, from.x))) outcome = 'offside';
    state.ball.outcome = outcome;
    state.ball.interceptorId = lane.interceptor ? lane.interceptor.id : null;
    // Ball leaves the passer's foot (ball.x/y is at his feet while held)
    // and travels to the receiver -- or into the interceptor's lane.
    var meet = outcome === 'intercept' && lane.interceptor ? lane.interceptor : to;
    startFlight(state, 'pass', from, meet, meet.x, meet.y, length > 30 ? 30 : 24);
    state.ball.toId = to.id;
    pushEvent(state, 'pass', from, { toId: to.id, toName: to.name, length: Math.round(length) });
    if (state.lastPass && state.lastPass.toId === from.id && to.id !== state.lastPass.fromId &&
        state.lastPass.progDiff < -2 && progress(from.team, to.x) > progress(from.team, from.x) + 5)
      pushEvent(state, 'third-man', to, { viaId: from.id });
  }
  function arrivePass(state) {
    var from = byId(state, state.ball.fromId), to = byId(state, state.ball.toId);
    var outcome = state.ball.outcome;
    state.ball.mode = 'held';
    if (!to || !to.onPitch) { looseBall(state); return; }
    if (outcome === 'offside') {
      state.stats[to.team].offsides++;
      pushEvent(state, 'offside', to, {});
      say(state, 'offside', to, {}); pushAudio(state, 'whistle', 0.7); pushAudio(state, 'boo', 0.4);
      var def = onPitch(state, other(to.team)).filter(function (p) { return p.category === 'DEF'; })[0];
      startSetpiece(state, other(to.team), 'free-kick', to.x, to.y, def);
      return;
    }
    if (outcome === 'intercept') {
      var thief = byId(state, state.ball.interceptorId) || nearestOpponent(state, to).player;
      // No teleport: the ball travelled into his lane and he stepped to
      // meet it during the flight, so it arrives at his feet.
      turnover(state, thief, 'intercept', from);
      return;
    }
    state.stats[from ? from.team : to.team].passesCompleted++;
    if (state.commentaryCooldown <= 0 && state.rng() < 0.10) {
      say(state, 'buildup', to, { from: from ? from.shortName : 'rekannya' }); state.commentaryCooldown = 25;
    }
    if (state.ball.pendingHeader) {
      var hm = byId(state, state.ball.pendingHeader);
      state.ball.pendingHeader = null;
      if (hm && hm.onPitch) { giveBall(state, hm); shoot(state, hm); return; }
    }
    state.lastPass = { fromId: from ? from.id : null, toId: to.id, minute: state.minute, clock: state.clock,
      backward: from ? progress(to.team, to.x) < progress(from.team, from.x) - 3 : false,
      progDiff: from ? progress(to.team, to.x) - progress(from.team, from.x) : 0 };
    giveBall(state, to);
  }
  function looseBall(state, vx, vy) {
    // Ball is genuinely loose: it rolls with friction from where it was
    // deflected/tackled, players chase it, first man there picks it up.
    var b = state.ball;
    b.mode = 'loose'; b.ownerId = null; b.setpiece = null;
    b.vx = vx != null ? vx : (state.rng() - 0.5) * 7;
    b.vy = vy != null ? vy : (state.rng() - 0.5) * 7;
    b.looseTimer = 0;
  }
  function clampToBoxIfGK(p) {
    if (p.role !== 'GK') return;
    var z = roleZone(p, false);
    p.x = clamp(p.x, z.xMin, z.xMax); p.y = clamp(p.y, z.yMin, z.yMax);
  }

  // --------------------------------------------------------------- shooting
  function expectedGoals(state, player) {
    var prog = progress(player.team, player.x);
    var angle = 1 - Math.abs(player.y - 32) / 34;
    var distFactor = clamp((prog - 55) / 45, 0, 1);
    var counterBonus = (state.phase === 'counter' && state.counter &&
      state.counter.team === player.team)
      ? clamp(0.02 + state.counter.advantage * 0.015, 0, 0.06) : 0;
    // Scheme space: man-markers dragged away from the box leave the shooter
    // freer; a set zonal block crowds close shots but concedes cleaner
    // long-range looks in front of it. Measured from actual dot positions.
    var defScheme2 = state.teams[other(player.team)].defence;
    var nearestDef = nearestOpponent(state, player).distance;
    var schemeSpace = 0;
    if (defScheme2 && prog > 62) {
      if (defScheme2.id === 'man') schemeSpace = clamp((nearestDef - 5) / 55, 0, 0.09);
      else if (defScheme2.id === 'zonal') schemeSpace = prog > 80 ? -0.018 : 0.012;
      else schemeSpace = clamp((nearestDef - 7) / 160, -0.008, 0.025);
    }
    return clamp(0.01 + distFactor * distFactor * 0.36 * (0.35 + angle * 0.65) +
      (eff(player, 'shooting') - 70) * 0.0045 + (eff(player, 'composure') - 70) * 0.001 + counterBonus + schemeSpace, 0.01, 0.85);
  }
  function shoot(state, player, forceOnTarget) {
    var xg = expectedGoals(state, player);
    state.stats[player.team].shots++; state.stats[player.team].xg += xg;
    pushEvent(state, 'shot', player, { xg: Math.round(xg * 100) / 100 });
    say(state, 'shot', player, {});
    pushAudio(state, 'kick', 0.8); pushAudio(state, 'gasp', 0.7);
    var shotTx = player.team === 'red' ? 100 : 0;
    var shotTy = 32 + (state.rng() - 0.5) * 10;
    var gk = onPitch(state, other(player.team)).filter(function (p) { return p.role === 'GK'; })[0];
    var gkS = gkSkill(gk);
    var goalP = clamp(xg * (0.82 - gkS / 300) + (eff(player, 'composure') - 70) * 0.002, 0.01, 0.92);
    // On-target share follows shooting technique; saves follow GK stats.
    var onTargetP = clamp(0.34 + (eff(player, 'shooting') - 70) * 0.004, 0.18, 0.6);
    var roll = state.rng();
    if (forceOnTarget === false) roll = Math.max(roll, goalP + 0.01);
    state.ball.outcome = roll < goalP ? 'goal'
      : roll < goalP + onTargetP * (0.72 + gkS / 320) ? 'save'
      : roll < goalP + onTargetP + 0.1 ? 'corner' : 'miss';
    if (forceOnTarget === true && state.ball.outcome !== 'goal') state.ball.outcome = 'save';
    state.ball.shooterId = player.id;
    startFlight(state, 'shot', player, null, shotTx, shotTy, 40);
  }
  function arriveShot(state) {
    var shooter = byId(state, state.ball.shooterId);
    if (!shooter) { looseBall(state); return; }
    var outcome = state.ball.outcome, team = shooter.team, defTeam = other(team);
    var gk = onPitch(state, defTeam).filter(function (p) { return p.role === 'GK'; })[0] || onPitch(state, defTeam)[0];
    if (outcome === 'goal') {
      state.score[team]++; shooter.goals++;
      var lp = state.lastPass;
      if (lp && lp.toId === shooter.id && lp.fromId && lp.fromId !== shooter.id
          && state.minute - lp.minute < 0.35) {
        var assister = byId(state, lp.fromId);
        if (assister && assister.team === team) { assister.assists = (assister.assists || 0) + 1; state.lastAssistId = assister.id; }
      }
      shooter.attrs.confidence = clamp(shooter.attrs.confidence + 6, 0, 100);
      state.stats[team].shotsOnTarget++;
      pushEvent(state, 'goal', shooter, { score: { red: state.score.red, blue: state.score.blue } });
      say(state, 'goal', shooter, {}); // skor+menit terisi otomatis di say()
      pushAudio(state, 'goal', 1); pushAudio(state, 'crowd', 1);
      if (state.stadiumSize > 0.6) pushAudio(state, 'chant', 0.8);
      state.crowdIntensity = 1;
      if (shooter.isUser) state.coachTrust = clamp(state.coachTrust + 5, 0, 100);
      kickoff(state, defTeam, false);
      return;
    }
    if (outcome === 'save') {
      state.stats[team].shotsOnTarget++;
      pushEvent(state, 'save', gk, {});
      say(state, 'save', gk, { from: shooter.shortName }); pushAudio(state, 'gasp', 0.8); pushAudio(state, 'crowd', 0.6);
      // Parried: ball deflects off the GK and rolls loose for the chase.
      looseBall(state, -dirOf(team) * (3 + state.rng() * 4), (state.rng() - 0.5) * 9);
      return;
    }
    if (outcome === 'corner') {
      pushEvent(state, 'corner', shooter, {});
      pushAudio(state, 'crowd', 0.55);
      var taker = chooseSetPieceTaker(state, team, 'corner').player;
      startSetpiece(state, team, 'corner', xFromProgress(team, 97), shooter.y < 32 ? 3 : 61, taker);
      return;
    }
    pushEvent(state, 'miss', shooter, {});
    say(state, 'miss', shooter, {}); pushAudio(state, 'gasp', 0.5); pushAudio(state, 'boo', 0.35);
    shooter.attrs.confidence = clamp(shooter.attrs.confidence - 3, 0, 100);
    // Goal kick: GK walks to collect the dead ball (set piece at his feet
    // once he arrives -- he is NOT teleported to it).
    startSetpiece(state, defTeam, 'free-kick', gk.x, gk.y, gk);
  }

  // ------------------------------------------- fouls, cards, set pieces
  function commitFoul(state, fouler, victim) {
    var team = victim.team, prog = progress(team, victim.x);
    state.stats[fouler.team].fouls++;
    pushEvent(state, 'foul', fouler, { victimId: victim.id });
    say(state, 'foul', fouler, {});
    pushAudio(state, 'whistle', 0.9); pushAudio(state, 'boo', 0.65);
    // Card: tactical fouls stopping counters and late/reckless ones are booked.
    var cardP = 0.10 + (state.phase === 'counter' ? 0.18 : 0) +
      (100 - fouler.personality.discipline) * 0.002;
    if (state.rng() < cardP) {
      fouler.yellow++;
      if (fouler.yellow >= 2 || state.rng() < 0.012) {
        fouler.red = true; fouler.redCard = true; fouler.onPitch = false;
        pushEvent(state, 'red-card', fouler, {});
        say(state, 'red', fouler, {}); pushAudio(state, 'boo', 0.9);
      } else {
        pushEvent(state, 'yellow-card', fouler, {});
        say(state, 'card', fouler, {});
      }
    }
    if (prog > 86 && Math.abs(victim.y - 32) < 14) { // inside the box
      pushEvent(state, 'penalty-awarded', victim, {});
      say(state, 'penalty', victim, {});
      pushAudio(state, 'crowd', 0.9);
      var choice = choosePenaltyTaker(state, team);
      if (choice.refused.length) {
        pushEvent(state, 'penalty-refused', choice.refused[0].player,
          { reason: choice.refused[0].reason, takerId: choice.player.id });
      }
      startSetpiece(state, team, 'penalty', xFromProgress(team, 89), 32, choice.player);
      if (choice.player.isUser) generateDecision(state, 'penalty');
      return;
    }
    var taker2 = chooseSetPieceTaker(state, team, 'free-kick').player;
    startSetpiece(state, team, 'free-kick', victim.x, victim.y, taker2);
  }
  function startSetpiece(state, team, kind, x, y, taker) {
    state.counter = null;
    state.phase = 'setpiece'; state.phaseTeam = team; state.possessionTeam = team;
    state.ball.mode = 'setpiece'; state.ball.ownerId = taker ? taker.id : null;
    state.ball.setpiece = { kind: kind, team: team, takerId: taker ? taker.id : null };
    state.ball.x = x; state.ball.y = y;
    state.setpieceTimer = kind === 'penalty' ? 2.6 : 2.0;
    // Dead ball is placed on the spot; the taker WALKS to it (targets in
    // setpieceTargets), never teleports. resolveSetpiece waits for him.
    pushEvent(state, 'setpiece', taker, { kind: kind });
  }
  function resolveSetpiece(state) {
    var sp = state.ball.setpiece; if (!sp) { looseBall(state); return; }
    var taker = byId(state, sp.takerId);
    state.ball.setpiece = null;
    if (sp.kind === 'penalty') {
      if (taker && taker.isUser && state.decision) return; // waiting on the user
      takePenalty(state, sp.team, taker);
      return;
    }
    if (!taker || !taker.onPitch) { looseBall(state); return; }
    if (dist(taker.x, taker.y, state.ball.x, state.ball.y) > 2.2 &&
        (state.ball.waited = (state.ball.waited || 0) + 0.5) < 6) {
      state.ball.setpiece = sp; state.setpieceTimer = 0.5; return; // still walking up
    }
    state.ball.waited = 0;
    var prog = progress(sp.team, taker.x);
    if (sp.kind === 'free-kick' && prog > 72 && state.rng() < 0.45) { shoot(state, taker); return; }
    // Corner / free-kick delivery into the box or a short restart.
    if (sp.kind === 'corner') {
      // Aerial duel: best header attacks the delivery (passing/freeKick
      // quality of the taker), best opposing header + GK handling defend it.
      var attackers = onPitch(state, sp.team)
        .filter(function (p) { return p.category !== 'GK' && p.id !== taker.id; })
        .sort(function (a, b) { return (eff(b, 'heading') + eff(b, 'physical') * 0.4) -
          (eff(a, 'heading') + eff(a, 'physical') * 0.4); });
      var headTarget = attackers[0];
      var marker = onPitch(state, other(sp.team)).filter(function (p) { return p.role !== 'GK'; })
        .sort(function (a, b) { return eff(b, 'heading') - eff(a, 'heading'); })[0];
      var defGk = onPitch(state, other(sp.team)).filter(function (p) { return p.role === 'GK'; })[0];
      if (headTarget) {
        // Attackers were already positioned in the box by setpieceTargets;
        // the delivery flies from the corner taker to the header man.
        var atkScore = eff(headTarget, 'heading') * 0.65 + eff(headTarget, 'physical') * 0.35 +
          (eff(taker, 'passing') - 70) * 0.25;
        var defScore = (marker ? eff(marker, 'heading') * 0.6 + eff(marker, 'physical') * 0.4 : 65) +
          (defGk ? (gkSkill(defGk) - 70) * 0.3 : 0);
        var headP = clamp(1 / (1 + Math.exp(-(atkScore - defScore) / 16)), 0.12, 0.88);
        pushEvent(state, 'aerial-duel', headTarget, { winPct: Math.round(headP * 100) });
        state.phase = 'build-up';
        if (state.rng() < headP) {
          // Cross flies in, header meets it: model as a pass flight to the
          // header man, then his shot leaves his head on arrival.
          state.ball.outcome = 'complete'; state.ball.interceptorId = null;
          state.ball.pendingHeader = headTarget.id;
          startFlight(state, 'pass', taker, headTarget, headTarget.x, headTarget.y, 24);
          state.ball.toId = headTarget.id;
          return;
        }
        if (marker) {
          state.ball.outcome = 'intercept'; state.ball.interceptorId = marker.id;
          startFlight(state, 'pass', taker, marker, marker.x, marker.y, 24);
          state.ball.toId = headTarget.id;
          return;
        }
      }
    }
    var target = bestPassTarget(state, taker, 0.4);
    if (target) {
      state.phase = 'build-up';
      startPass(state, taker, target, {});
    } else giveBall(state, taker);
  }
  function takePenalty(state, team, taker, forceSuccess) {
    taker = taker || (choosePenaltyTaker(state, team) || {}).player || onPitch(state, team)[0];
    if (!taker) return { taker: null, scored: false, conversionPct: 0 };
    var gk = onPitch(state, other(team)).filter(function (p) { return p.role === 'GK'; })[0];
    var pressure = matchPressure(state, team);
    var convP = clamp(0.38 + taker.attrs.penalty * 0.0032 + taker.attrs.composure * 0.0018 +
      (taker.attrs.confidence - 50) * 0.0008 -
      pressure * (100 - taker.attrs.composure) * 0.0018 -
      (gk ? (gkSkill(gk) - 65) * 0.0016 : 0), 0.35, 0.92);
    var scored = forceSuccess != null ? forceSuccess : state.rng() < convP;
    state.stats[team].shots++; state.stats[team].xg += 0.79;
    pushAudio(state, 'kick', 0.85); pushAudio(state, 'gasp', 0.8);
    if (scored) {
      state.score[team]++; taker.goals++;
      taker.attrs.confidence = clamp(taker.attrs.confidence + 8, 0, 100);
      state.stats[team].shotsOnTarget++;
      pushEvent(state, 'penalty-goal', taker, { score: { red: state.score.red, blue: state.score.blue } });
      say(state, 'penaltyGoal', taker, {});
      pushAudio(state, 'goal', 1); pushAudio(state, 'crowd', 1);
      kickoff(state, other(team), false);
    } else {
      taker.attrs.confidence = clamp(taker.attrs.confidence - 9, 0, 100);
      pushEvent(state, 'penalty-miss', taker, {});
      say(state, 'penaltyMiss', taker, {});
      pushAudio(state, 'boo', 0.7); pushAudio(state, 'crowd', 0.6);
      giveBall(state, gk);
    }
    return { taker: taker, scored: scored, conversionPct: Math.round(convP * 100) };
  }

  // ----------------------------------------------------------- substitutions
  function makeSubstitution(state, team, outId, inId) {
    var t = state.teams[team];
    if (t.subsUsed >= 5) return null;
    var out = byId(state, outId);
    if (!out || out.team !== team || !out.onPitch || out.red || out.subbedOff) return null;
    var benchOk = function (p) { return !p.onPitch && !p.red && !p.subbedOff && p.team === team &&
      (out.role === 'GK' ? p.role === 'GK' : p.role !== 'GK'); };
    var incoming = inId ? byId(state, inId)
      : (t.bench.filter(function (p) { return benchOk(p) && p.category === out.category; })[0]
        || t.bench.filter(benchOk)[0]);
    if (!incoming || !benchOk(incoming)) return null;
    incoming.onPitch = true; incoming.x = out.x; incoming.y = out.y;
    incoming.homeX = out.homeX; incoming.homeY = out.homeY;
    incoming.homeProgress = out.homeProgress;
    incoming.role = out.role; incoming.category = out.category;
    out.onPitch = false; out.subbedOff = true;
    if (state.ball.ownerId === out.id) state.ball.ownerId = incoming.id;
    if (out.isUser) { out.isUser = false; incoming.isUser = true; state.userPlayerId = incoming.id; }
    state.players = state.teams.red.players.concat(state.teams.blue.players,
      state.teams.red.bench.filter(function (p) { return p.onPitch; }),
      state.teams.blue.bench.filter(function (p) { return p.onPitch; }));
    t.subsUsed++;
    var record = { minute: Math.floor(state.minute), team: team,
      outId: out.id, outName: out.name, inId: incoming.id, inName: incoming.name };
    state.substitutions.push(record);
    pushEvent(state, 'substitution', incoming, { outId: out.id });
    say(state, 'sub', incoming, { from: out.shortName });
    pushAudio(state, 'crowd', 0.45);
    return record;
  }
  function autoSubstitutions(state, dt) {
    ['red', 'blue'].forEach(function (team) {
      var t = state.teams[team];
      if (state.minute < 58 || t.subsUsed >= 5) return;
      var tired = onPitch(state, team)
        .filter(function (p) { return p.role !== 'GK' && !p.isUser; })
        .sort(function (a, b) { return a.stamina - b.stamina; })[0];
      var losingLate = state.minute > 70 && state.score[team] < state.score[other(team)];
      if (tired && (tired.stamina < 72 || (state.minute > 82 && tired.stamina < 82) || (losingLate && tired.category === 'DEF' && tired.stamina < 85))) {
        if (state.rng() < 0.012 * (dt || 0.5)) makeSubstitution(state, team, tired.id);
      }
    });
  }

  // ---------------------------------------------------------- holder action
  function choosePassTarget(state, holder) {
    var coach = state.teams[holder.team].coach;
    var mates = onPitch(state, holder.team).filter(function (p) { return p.id !== holder.id; });
    var holderProg = progress(holder.team, holder.x);
    var line = offsideLine(state, holder.team);
    var inCounter = state.phase === 'counter' && state.counter && state.counter.team === holder.team;
    var scored = mates.map(function (m) {
      var mProg = progress(holder.team, m.x);
      var fwd = mProg - holderProg;
      var length = dist(holder.x, holder.y, m.x, m.y);
      var open = nearestOpponent(state, m).distance;
      var lane = laneRisk(state, holder, m).risk;
      var s = fwd * (0.08 + coach.directness * 0.5)
        + open * 1.1 - lane * 16 * clamp(1.25 - eff(holder, 'passing') / 280, 0.75, 1.25)
        - length * (coach.id === 'one-two-touch' ? 0.30 : 0.18)
        + (fwd > 4 ? (eff(m, 'pace') - 70) * 0.06 + (eff(m, 'dribbling') - 70) * 0.04 : 0)
        + state.rng() * 9;
      if (coach.longBall > 0.4 && m.category === 'FWD') s += coach.longBall * 26; // target man
      var atkId = state.teams[holder.team].attack.id;
      if (atkId === 'wing-play' && Math.abs(m.y - 32) > 20) s += 7;        // feed the overload flank
      if (atkId === 'wing-play' && (m.tacticalRole === 'far-post-run' || m.tacticalRole === 'overlap')) s += 8; // cross / cutback target
      if (atkId === 'false-nine' && m.tacticalRole === 'false-9') s += 6;  // into the dropping striker
      if (atkId === 'false-nine' && m.tacticalRole === 'depth-runner' && fwd > 6) s += 6;
      if (atkId === 'counter' && m.tacticalRole === 'counter-outlet' && fwd > 4) s += 7;
      if (coach.recycle > 0.25 && fwd < 0) {
        s += coach.recycle * 22 * clamp((62 - holderProg) / 35, 0, 1);            // keep it (until the final third)
      }
      if (holderProg > 62 && mProg > 74 && open > 7) s += 7;                     // free man in/near the box
      var marker = onPitch(state, other(holder.team)).filter(function (d) { return d.markingId === m.id; })[0];
      if (marker && dist(marker.x, marker.y, marker.homeX, marker.homeY) > 22) s += 6; // marker dragged out: play into his vacated zone
      if ((coach.id === 'possession' || coach.id === 'one-two-touch') &&
          fwd > 6 && open > 8) s += 10;                                          // between the lines
      if (m.role === 'GK') s -= holderProg < 30 ? 4 : 30;                          // reset only when deep
      if (Math.abs(m.y - 32) > 20) s += coach.width * 6;                           // stretch the block
      if (coach.id === 'possession' || coach.id === 'one-two-touch') s -= Math.abs(fwd) * 0.04;
      if (holderProg > 60) s += fwd * 0.45 + (m.category === 'FWD' ? 9 : 0);
      // Offside awareness: good passers refuse the trapped runner; rushed
      // direct/counter/long-ball play sometimes still feeds him (mistimed run).
      if (mProg > 50 && mProg > holderProg + 0.5 && mProg > line + 0.5) {
        s -= (5 + holder.attrs.passing * 0.07 + holder.attrs.composure * 0.045) *
          (1 + (mProg - line - 0.5) * 0.35) *
          (inCounter ? 0.55 : 1) * (coach.longBall > 0.4 && m.category === 'FWD' ? 0.7 : 1);
      } else if (fwd > 4 && mProg > line - 2.5 && mProg <= line + 0.5) {
        s += 4 + coach.directness * 6 + (inCounter ? 6 : 0);                      // through ball to the shoulder runner
      }
      // Third man: holder lays off / plays bounce, runner beyond the line
      // receives facing forward (A->B->C).
      if (state.lastPass && state.lastPass.toId === holder.id && fwd > 5 && open > 7 &&
          m.id !== state.lastPass.fromId && state.lastPass.progDiff < -2) s += 6;
      if (inCounter) {
        s += fwd * 1.15 + open * 0.5;                                              // break forward, find the free man
        if (fwd < -2) s -= 12;                                                     // counters do not go backwards
        if (m.category === 'FWD' && fwd > 0) s += 6;
      }
      return { player: m, score: s };
    }).sort(function (a, b) { return b.score - a.score; });
    return scored[0] ? scored[0].player : null;
  }
  function holderAction(state, holder) {
    var coach = state.teams[holder.team].coach;
    var prog = progress(holder.team, holder.x);
    var near = nearestOpponent(state, holder);
    state.stats[holder.team].holdTimeTotal += state.holdElapsed;
    state.stats[holder.team].holdCount++;
    // Shooting decision.
    var shootP = 0;
    if (prog > 88) shootP = 0.10;
    else if (prog > 80) shootP = 0.05 + holder.personality.selfish * 0.0006;
    else if (prog > 72 && near.distance > 9) shootP = 0.03;
    if (prog > 78 && near.distance > 9) shootP += 0.04; // clear sight of goal
    if (state.phase === 'counter' && state.counter && state.counter.team === holder.team) {
      var adv = Math.max(0, state.counter.advantage);
      if (prog > 84) shootP += 0.26 + adv * 0.02;
      else if (prog > 76) shootP += 0.20 + adv * 0.02;
      else if (prog > 68) shootP += 0.09 + adv * 0.015;
    }
    if (state.teams[holder.team].attack.id === 'wing-play' && prog > 74 && Math.abs(holder.y - 32) < 18) shootP += 0.05; // cutback finish
    if (holder.role === 'GK') shootP = 0;
    shootP *= 0.55 * clamp(0.72 + eff(holder, 'shooting') / 250, 0.8, 1.12);
    // tactical shape creates entries; finishing stays selective
    if (state.rng() < shootP) { shoot(state, holder); return; }
    // Carry / dribble when space ahead and system allows holding.
    var duelEdge = near.player ? (1 - duelProbability(near.player, holder)) : 0.5;
    var carryP = clamp(0.04 + holder.personality.flair * 0.002 + coach.directness * 0.12 -
      (coach.id === 'one-two-touch' ? 0.12 : 0) + (duelEdge - 0.5) * 0.35 +
      (eff(holder, 'pace') - 70) * 0.0015 +
      (state.phase === 'counter' && state.counter && state.counter.team === holder.team ? 0.16 : 0),
      0.02, 0.6);
    if (holder.role !== 'GK' && near.distance > 9 && prog < 84 && state.rng() < carryP) {
      // Carry is run, not teleported: the dot travels at its own top speed
      // (pace, blunted by dribbling), so a slow holder gets caught.
      var carryLen = 4 + eff(holder, 'pace') / 16 + state.rng() * 3;
      state.carryX = clamp(holder.x + dirOf(holder.team) * carryLen, 2, 97);
      state.carryY = clamp(holder.y + (32 - holder.y) * 0.12 + (state.rng() - 0.5) * 5, 3, 61);
      state.holdElapsed = 0;
      state.holdTimer = Math.max(0.6, carryLen / Math.max(3, topSpeed(holder, true)));
      pushEvent(state, 'carry', holder, {});
      maybeDecision(state, holder);
      return;
    }
    if (holder.category === 'DEF' && prog < 24 && near.distance < 9 && state.rng() < 0.55) {
      var fwds = onPitch(state, holder.team).filter(function (p) { return p.category === 'FWD'; })
        .sort(function (a, b) { return progress(holder.team, b.x) - progress(holder.team, a.x); });
      var outlet = fwds.filter(function (p) { return !checkOffside(state, p, prog); })[0] || fwds[0];
      if (outlet) { pushEvent(state, 'clearance', holder, {}); startPass(state, holder, outlet, {}); return; }
    }
    var target = choosePassTarget(state, holder);
    if (target) startPass(state, holder, target, {});
    else looseBall(state);
  }

  // --------------------------------------------------------------- movement
  // Tactical model (see TACTICS-RESEARCH.md): five vertical lanes, width +
  // depth pinning, ball-side shape shift, compact lines (~10-12m between
  // defence and midfield), pressing triggers + 5s counterpress, low/mid/high
  // block by coach + game state, build-up 3-2 / 2-3, fullback overlap /
  // underlap / invert (only one goes), winger width, striker pin vs false-9
  // drop, midfield rotation, rest defence 3+2, sweeper GK, set-piece zones.
  function blockType(coach, state, team) {
    var h = coach.blockHeight;
    var diff = state.score[team] - state.score[other(team)];
    if (state.minute > 72 && diff > 0) h -= 8;        // protect a lead: drop
    if (state.minute > 72 && diff < 0) h += 8;        // chase: push up
    return h < 30 ? 'low' : h > 42 ? 'high' : 'mid';
  }
  function shapeMetrics(state, team) {
    var ps = onPitch(state, team).filter(function (p) { return p.role !== 'GK'; });
    var progs = ps.map(function (p) { return progress(team, p.x); });
    var ys = ps.map(function (p) { return p.y; });
    var def = ps.filter(function (p) { return p.category === 'DEF'; });
    var mid = ps.filter(function (p) { return p.category === 'MID'; });
    var avg = function (a) { return a.length ? a.reduce(function (s, v) { return s + v; }, 0) / a.length : 0; };
    var defLine = avg(def.map(function (p) { return progress(team, p.x); }));
    var midLine = avg(mid.map(function (p) { return progress(team, p.x); }));
    var ballP = progress(team, state.ball.x);
    var rest = ps.filter(function (p) { return progress(team, p.x) < ballP - 2; }).length;
    return { length: Math.round(Math.max.apply(null, progs) - Math.min.apply(null, progs)),
      width: Math.round(Math.max.apply(null, ys) - Math.min.apply(null, ys)),
      defLine: Math.round(defLine), midLine: Math.round(midLine),
      lineGap: Math.round(Math.abs(midLine - defLine)), restDefence: rest,
      block: blockType(state.teams[team].coach, state, team) };
  }
  function pressTrigger(state, def, holder) {
    if (!holder || state.ball.mode !== 'held') return null;
    var coach = state.teams[def].coach;
    var ballProgPoss = progress(state.possessionTeam, state.ball.x);
    var sinceTurnover = state.lastTurnover && state.lastTurnover.loser === def
      ? state.clock - state.lastTurnover.clock : 99;
    if (sinceTurnover <= 5 && coach.pressIntensity > 0.45) return 'counterpress';
    if (holder.role === 'GK') return 'goalkeeper';
    if (state.ball.y < 10 || state.ball.y > 54) return 'touchline';
    if (state.lastPass && state.lastPass.backward && state.clock - state.lastPass.clock < 4) return 'backward-pass';
    if (state.receiveGrace > 0.35 && nearestOpponent(state, holder).distance < 11) return 'heavy-touch';
    if (ballProgPoss < coach.pressHeight - 22) return 'press-zone';
    if (state.phase === 'counter') return 'transition';
    if (coach.id === 'gegenpress' && ballProgPoss < 72) return 'gegenpress';
    return null;
  }
  function setpieceTargets(state) {
    var sp = state.ball.setpiece; if (!sp) return false;
    var atk = sp.team, def = other(atk);
    var nearY = state.ball.y < 32 ? 22 : 42, farY = state.ball.y < 32 ? 42 : 22;
    var atkSpots = [[93, nearY], [90, 32], [93, farY], [87, 32], [80, 32], [84, nearY], [84, farY]];
    var ai = 0;
    onPitch(state).forEach(function (p) {
      p.pressing = false; p.steppingUp = false;
      var tP, tY;
      if (sp.kind === 'penalty') {
        if (p.id === sp.takerId) { tP = 89; tY = 32; }
        else if (p.role === 'GK' && p.team === def) { tP = 3; tY = 32; }
        else { tP = p.team === atk ? 76 + (ai % 3) * 2 : 20 - (ai % 3) * 2; tY = 14 + (ai % 6) * 7; ai++; }
      } else if (p.team === atk) {
        if (p.id === sp.takerId) { p.targetX = state.ball.x; p.targetY = state.ball.y; return; }
        if (p.role === 'GK') { tP = 8; tY = 32; }
        else if (ai < atkSpots.length && p.category !== 'DEF') { tP = atkSpots[ai][0]; tY = atkSpots[ai][1]; ai++; }
        else if (p.category === 'DEF' && ai < 9) { tP = 52; tY = ai % 2 ? 20 : 44; ai++; } // rest defence 2+1
        else { tP = 78; tY = 32; } // edge of box, second ball
      } else {
        if (p.role === 'GK') { tP = 5; tY = 32; }
        else if (p.category === 'DEF') { tP = 9; tY = 16 + (ai % 4) * 10; ai++; } // zonal six-yard line
        else if (p.category === 'MID' && ai < 8) { tP = 16; tY = 20 + (ai % 3) * 12; ai++; } // markers + edge
        else { tP = 46; tY = p.homeY; } // counter outlets near halfway
      }
      p.targetX = xFromProgress(p.team, clamp(tP, 2, 97));
      p.targetY = clamp(p.team === atk ? tY : 64 - tY, 2, 62);
      clampToBoxIfGK(p);
    });
    return true;
  }
  function tacticalTargets(state) {
    if (state.phase === 'setpiece' && setpieceTargets(state)) return [];
    var poss = state.possessionTeam, def = other(poss);
    var ballProgPoss = progress(poss, state.ball.x);
    var holder = owner(state);
    var defCoach = state.teams[def].coach;
    var trigger = pressTrigger(state, def, holder);
    state.pressTrigger = trigger;
    var pressers = [];
    if (trigger) {
      var count = trigger === 'counterpress' ? Math.min(3, defCoach.pressers + 1) : defCoach.pressers;
      if (blockType(defCoach, state, def) === 'low' && trigger !== 'counterpress') count = 1;
      pressers = onPitch(state, def)
        .filter(function (p) { return p.role !== 'GK'; })
        .sort(function (a, b) {
          return dist(a.x, a.y, state.ball.x, state.ball.y) -
                 dist(b.x, b.y, state.ball.x, state.ball.y);
        }).slice(0, count);
    }
    var ballSideY = state.ball.y;
    onPitch(state).forEach(function (p) {
      p.pressing = pressers.indexOf(p) >= 0;
      p.steppingUp = false; p.tacticalRole = null;
      var coach = state.teams[p.team].coach;
      var attacking = p.team === poss;
      var ballSide = Math.abs(p.homeY - ballSideY) < Math.abs((64 - p.homeY) - ballSideY) &&
        Math.abs(p.homeY - 32) > 8;
      var farSide = Math.abs(p.homeY - 32) > 8 && !ballSide;
      var shift, targetP, targetY = p.homeY;
      if (attacking) {
        // Team advances with the ball; lines stay connected (compact length).
        shift = (ballProgPoss - 42) * (coach.id === 'possession' ? 0.36 : 0.28);
        if (state.phase === 'counter') {
          shift += 6 * coach.counterSpeed;
          if (p.category !== 'DEF') shift += 4 * coach.counterSpeed;
        }
        if (p.category === 'DEF') shift *= coach.id === 'possession' ? 0.8 : 0.58;
        targetP = clamp(p.homeProgress + shift, 2, 97);
        // Five-lane occupation: width holders hug touchlines, interiors take
        // half-spaces, striker pins centre, nobody shares a lane for long.
        var laneY = null;
        if (/^(LW|RW|LM|RM)$/.test(p.role)) laneY = p.homeY < 32 ? 6 : 58;
        else if (/^(LAM|RAM|LCM|RCM)$/.test(p.role)) laneY = p.homeY < 32 ? 19 : 45;
        else if (/^(CAM|ST|ST2|CM)$/.test(p.role)) laneY = 32;
        if (laneY != null && ballProgPoss > 34) targetY = lerp(targetY, laneY, 0.75);
        if (ballProgPoss < 38) {
          // Build-up: centre-backs split, pivot drops, one fullback inverts
          // (3-2), the other holds width; wingers stay high to pin.
          if (/CB$/.test(p.role) || p.role === 'CB') { targetP = 14; targetY = p.homeY < 32 ? 14 : 50; p.tacticalRole = 'split-cb'; }
          if (/DM$/.test(p.role) || p.role === 'CM') { targetP = Math.max(targetP, 24); targetY = lerp(targetY, 32, 0.6); p.tacticalRole = 'pivot'; }
          if (/^(LB|RB|LWB|RWB)$/.test(p.role)) {
            if (ballSide && (coach.id === 'possession' || coach.id === 'one-two-touch')) {
              targetP = 34; targetY = lerp(targetY, 32, 0.55); p.tacticalRole = 'inverted-fb';
            } else { targetP = Math.max(targetP, 30); targetY = p.homeY < 32 ? 7 : 57; p.tacticalRole = 'width-fb'; }
          }
          if (p.category === 'FWD') targetP = Math.max(targetP, 58); // pin / outlet
        } else if (ballProgPoss >= 38) {
          // Fullbacks: only one goes. Ball-side overlaps (winger inside) or
          // underlaps (winger wide); far-side tucks in as rest defence.
          if (/^(LB|RB|LWB|RWB)$/.test(p.role)) {
            var winger = onPitch(state, p.team).filter(function (w) {
              return /^(LW|RW|LM|RM)$/.test(w.role) && Math.abs(w.homeY - p.homeY) < 20; })[0];
            var wingerWide = !winger || Math.abs(winger.y - 32) > 20;
            if (ballSide && ballProgPoss > 52) {
              if (wingerWide) { targetP = Math.min(ballProgPoss + 8, 86); targetY = p.homeY < 32 ? 18 : 46; p.tacticalRole = 'underlap'; }
              else { targetP = Math.min(ballProgPoss + 10, 88); targetY = p.homeY < 32 ? 5 : 59; p.tacticalRole = 'overlap'; }
            } else if (farSide) {
              targetP = Math.min(targetP, Math.max(30, ballProgPoss - 18));
              targetY = lerp(targetY, 32, 0.45); p.tacticalRole = 'rest-defence';
            }
          }
          // Midfield rotation: ball-side 8 jumps into half-space, far 8
          // tucks beside pivot, pivot screens in front of rest defence.
          if (/^(LCM|RCM|LAM|RAM)$/.test(p.role)) {
            if (ballSide) { targetP = Math.max(targetP, ballProgPoss + 6); p.tacticalRole = 'advanced-8'; }
            else { targetP = Math.min(targetP, ballProgPoss - 4); targetY = lerp(targetY, 32, 0.4); p.tacticalRole = 'tucked-8'; }
          }
          if (/DM$/.test(p.role) || p.role === 'CM') {
            targetP = Math.min(Math.max(targetP, ballProgPoss - 16), ballProgPoss - 6);
            p.tacticalRole = 'screen';
          }
          // Striker: pin both centre-backs on the shoulder; possession
          // false-9 drops between lines to trigger third-man runners.
          if (/^ST/.test(p.role)) {
            if (coach.id === 'possession' && ballProgPoss > 45 && ballProgPoss < 68) {
              targetP = ballProgPoss + 4; targetY = lerp(targetY, 32, 0.7); p.tacticalRole = 'false-9';
            } else p.tacticalRole = 'pin';
          }
          // Final-third box occupation when ball is wide and deep.
          if (ballProgPoss > 72 && Math.abs(state.ball.y - 32) > 16) {
            var nearY = state.ball.y < 32 ? 24 : 40, farY = state.ball.y < 32 ? 44 : 20;
            if (/^ST/.test(p.role)) { targetP = 90; targetY = nearY; p.tacticalRole = 'near-post'; }
            else if (/^(LW|RW)$/.test(p.role) && farSide) { targetP = 90; targetY = farY; p.tacticalRole = 'far-post'; }
            else if (p.role === 'CAM' || /^(LAM|RAM)$/.test(p.role)) { targetP = 84; targetY = 32; p.tacticalRole = 'penalty-spot'; }
            else if (/^(LCM|RCM|CM)$/.test(p.role) && ballSide) { targetP = 78; targetY = 32; p.tacticalRole = 'cutback-edge'; }
          }
        }
        // Attacking scheme shapes (Gun 2026-12-22).
        var atkScheme = state.teams[p.team].attack.id;
        if (atkScheme === 'wing-play' && ballProgPoss > 40) {
          // Overload the ball flank: winger pins touchline, fullback
          // overlaps outside him, ball-side 8 joins; far winger attacks
          // the far post, far fullback tucks as rest defence.
          if (/^(LW|RW|LM|RM)$/.test(p.role) && ballSide) { targetY = p.homeY < 32 ? 4 : 60; p.tacticalRole = 'wing-pin'; }
          else if (/^(LB|RB|LWB|RWB)$/.test(p.role) && ballSide) {
            targetP = Math.min(ballProgPoss + 12, 90); targetY = p.homeY < 32 ? 6 : 58; p.tacticalRole = 'overlap';
          } else if (/^(LCM|RCM|LAM|RAM)$/.test(p.role) && ballSide) {
            targetY = lerp(targetY, ballSideY, 0.55); p.tacticalRole = 'wing-overload';
          } else if (/^(LW|RW)$/.test(p.role) && farSide) {
            targetP = Math.max(targetP, 84); targetY = lerp(targetY, 32, 0.45); p.tacticalRole = 'far-post-run';
          }
        } else if (atkScheme === 'false-nine' && ballProgPoss > 42) {
          // Striker drops between lines (dragging a man-marker with him);
          // wingers narrow and become the depth runners.
          if (/^ST/.test(p.role)) { targetP = ballProgPoss + 2; targetY = lerp(targetY, 32, 0.8); p.tacticalRole = 'false-9'; }
          else if (/^(LW|RW)$/.test(p.role)) {
            targetP = Math.max(targetP, ballProgPoss + 14); targetY = lerp(targetY, 32, 0.5); p.tacticalRole = 'depth-runner';
          } else if (p.role === 'CAM' || /^(LAM|RAM)$/.test(p.role)) {
            targetP = Math.max(targetP, ballProgPoss + 10); p.tacticalRole = 'third-man-run';
          }
        } else if (atkScheme === 'counter' && state.phase !== 'counter') {
          // Outlets stay high and split wide, ready to break; midfield
          // stays compact behind the ball until the turnover.
          if (p.category === 'FWD') { targetP = Math.max(targetP, 66); targetY = p.homeY < 32 ? 16 : 48; p.tacticalRole = 'counter-outlet'; }
        } else if (atkScheme === 'direct' && ballProgPoss > 34) {
          // Target striker pins centre, partner + wide mids hunt second balls.
          if (/^ST/.test(p.role)) { targetP = Math.max(targetP, 72); targetY = lerp(targetY, 32, 0.7); p.tacticalRole = 'target-man'; }
          else if (p.category === 'MID') { targetP = Math.max(targetP, ballProgPoss + 8); p.tacticalRole = 'second-ball'; }
        }
        if (p.category === 'FWD' || p.category === 'MID' || p.tacticalRole === 'overlap' || p.tacticalRole === 'underlap') {
          var margin = (p.category === 'FWD' ? 0.0 : 1.8) + p.personality.discipline * 0.010 -
            coach.directness * 1.0 - (state.phase === 'counter' ? 0.65 : 0);
          var lineNow = offsideLine(state, p.team);
          if (lineNow < 62 || lineNow > 74) margin += 0.45;
          if (/^ST/.test(p.role) && ballProgPoss > 48 && p.tacticalRole === 'pin') {
            targetP = Math.max(targetP, Math.min(lineNow - margin, 76));
          }
          // Nobody camps beyond the line; box runners only attack past it
          // once the ball itself is deep enough to be played back (cutback).
          var cap = ballProgPoss > 82 ? Math.max(lineNow - margin, ballProgPoss - 2) : lineNow - margin;
          targetP = Math.min(targetP, cap);
        }
      } else {
        // Defensive block: low/mid/high height, lines ~11 apart, horizontal
        // squeeze to ball side, far winger tucks, striker screens pivot.
        var bt = blockType(coach, state, p.team);
        var baseH = bt === 'low' ? 24 : bt === 'high' ? 48 : 36;
        var lineP = clamp(baseH - (ballProgPoss - 50) * 0.5 - 14, 6, 48);
        p.steppingUp = p.category === 'DEF' && ballProgPoss < 68 &&
          (trigger != null || (holder && nearestOpponent(state, holder).distance < 9));
        if (p.steppingUp) lineP += 3.5;
        if (state.phase === 'counter') lineP -= 4;
        if (p.category === 'DEF') targetP = clamp(lineP + (p.homeProgress - 16) * 0.35, 4, 50);
        else if (p.category === 'MID') targetP = clamp(lineP + 11 + (p.homeProgress - 38) * 0.3, 8, 62);
        else targetP = clamp(lineP + 22 + (p.homeProgress - 64) * 0.25, 14, 74);
        if (/^ST/.test(p.role)) { targetY = lerp(targetY, 32, 0.55); p.tacticalRole = 'screen-pivot'; }
        // Compact width: squeeze toward ball side, far side tucks inside.
        targetY = 32 + (p.homeY - 32) * (bt === 'low' ? 0.72 : 0.84) + state.adaptation[p.team].shiftY;
        targetY = lerp(targetY, ballSideY, ballSide ? 0.22 : 0.10);
        if (farSide && p.category !== 'DEF') targetY = lerp(targetY, 32, 0.22);
        // Defensive scheme (Gun 2026-12-22): man follows his man goal-side
        // anywhere (dragged out = space behind, the known cost); zonal
        // holds the sliding block and hands opponents over; hybrid is
        // man-oriented only while his man is inside his zone.
        var scheme = state.teams[p.team].defence;
        if (p.category !== 'FWD' && p.role !== 'GK') {
          var mark = markOf(state, p);
          if (mark) {
            var blockX = xFromProgress(p.team, targetP);
            var markInZone = dist(mark.x, mark.y, blockX, targetY) <= scheme.zoneRadius;
            if (scheme.id === 'man' || (scheme.id === 'hybrid' && markInZone)) {
              // Goal-side of his man: between opponent and our goal.
              var mp = progress(p.team, mark.x) - 2.6;
              targetP = lerp(targetP, clamp(mp, 3, 82), scheme.follow);
              targetY = lerp(targetY, mark.y, scheme.follow);
              p.tacticalRole = scheme.id === 'man' ? 'man-mark' : 'hybrid-mark';
              p.markingId = mark.id;
            } else {
              p.tacticalRole = scheme.id === 'hybrid' ? 'hybrid-zone' : 'zonal';
              p.markingId = null;
              // Zonal handover: shade toward an opponent who has entered
              // this zone, without leaving the block to chase him.
              if (dist(mark.x, mark.y, blockX, targetY) < 15) {
                targetP = lerp(targetP, progress(p.team, mark.x) - 3.5, 0.3);
                targetY = lerp(targetY, mark.y, 0.3);
              }
            }
          }
        }
        // Recovery: beaten players sprint goal-side, not to the ball.
        if (state.phase === 'counter' && progress(p.team, p.x) > targetP + 14) p.tacticalRole = 'recovery';
      }
      targetY = lerp(targetY, state.ball.y, attacking ? 0.08 : 0.12);
      p.targetX = xFromProgress(p.team, targetP);
      p.targetY = clamp(targetY, 2, 62);
      if (p.role === 'GK') {
        // Sweeper-keeper: higher behind a high line / when ball is far,
        // drops to goal when ball is close; always inside the box.
        var ballP = progress(p.team, state.ball.x);
        var gkP = clamp(3 + ballP * 0.14 + (attacking ? 2 : 0), 3, 15);
        p.targetX = xFromProgress(p.team, gkP);
        p.targetY = clamp(32 + (state.ball.y - 32) * 0.5, 21, 43);
        p.tacticalRole = gkP > 10 ? 'sweeper-gk' : 'gk';
      }
      if (holder && p.id === holder.id) {
        p.targetX = state.carryX != null ? state.carryX : p.x;
        p.targetY = state.carryY != null ? state.carryY : p.y;
      }
      if (p.pressing) {
        var idx = pressers.indexOf(p);
        if (idx === 0) {
          // Curved run: approach from inside so body blocks return lane
          // (cover shadow), forcing play toward the touchline.
          var inside = state.ball.y < 32 ? 4 : -4;
          p.targetX = state.ball.x - dirOf(p.team) * 1.5;
          p.targetY = state.ball.y + inside;
          p.tacticalRole = 'press-1';
        } else if (idx === 1) {
          // Lock the nearest passing option.
          var opt = onPitch(state, poss).filter(function (m) { return holder && m.id !== holder.id; })
            .sort(function (a, b) { return dist(a.x, a.y, state.ball.x, state.ball.y) - dist(b.x, b.y, state.ball.x, state.ball.y); })[0];
          p.targetX = opt ? lerp(state.ball.x, opt.x, 0.55) : state.ball.x;
          p.targetY = opt ? lerp(state.ball.y, opt.y, 0.55) : state.ball.y;
          p.tacticalRole = 'press-lock';
        } else {
          p.targetX = state.ball.x + dirOf(p.team) * 6;
          p.targetY = lerp(state.ball.y, 32, 0.5);
          p.tacticalRole = 'press-screen';
        }
      }
      if (!p.pressing && !(holder && p.id === holder.id) &&
          ['overlap', 'underlap', 'near-post', 'far-post', 'man-mark'].indexOf(p.tacticalRole) < 0) {
        var z = roleZone(p, true);
        p.targetX = clamp(p.targetX, z.xMin, z.xMax);
        p.targetY = clamp(p.targetY, z.yMin, z.yMax);
      }
      clampToBoxIfGK(p);
    });
    // Ball in flight: receiver comes to meet it, interceptor steps into
    // the lane -- the pass is received, not teleported onto a dot.
    if (state.ball.mode === 'pass') {
      var meetId = state.ball.outcome === 'intercept' ? state.ball.interceptorId : state.ball.toId;
      var meetP = meetId ? byId(state, meetId) : null;
      if (meetP && meetP.onPitch) {
        meetP.targetX = lerp(meetP.x, state.ball.targetX, 0.85);
        meetP.targetY = lerp(meetP.y, state.ball.targetY, 0.85);
        meetP.pressing = false;
      }
    }
    if (state.ball.mode === 'loose') {
      // Nearest two chase the rolling ball.
      onPitch(state).filter(function (p) { return p.role !== 'GK'; })
        .sort(function (a, b) {
          return dist(a.x, a.y, state.ball.x, state.ball.y) -
                 dist(b.x, b.y, state.ball.x, state.ball.y);
        }).slice(0, 2).forEach(function (p) {
          p.targetX = state.ball.x; p.targetY = state.ball.y; p.pressing = true;
        });
    }
    return pressers;
  }
  function movePlayers(state, dt) {
    var players = onPitch(state);
    var holderNow = owner(state);
    players.forEach(function (p) {
      var d = dist(p.x, p.y, p.targetX, p.targetY);
      var maxSpeed = topSpeed(p, holderNow && p.id === holderNow.id && state.ball.mode === 'held');
      if (p.pressing) maxSpeed *= 1.28;
      if (p.tacticalRole === 'recovery' || p.tacticalRole === 'overlap' || p.tacticalRole === 'underlap') maxSpeed *= 1.22;
      if (p.steppingUp) maxSpeed *= 1.25; // coordinated line jump (offside trap)
      if (state.phase === 'counter' && state.counter) {
        if (p.team === state.counter.team) {
          maxSpeed *= 1.08 + state.teams[p.team].coach.counterSpeed * 0.16; // break at pace
        } else if (p.category === 'DEF' || p.category === 'MID') {
          maxSpeed *= 1.18;                                                  // recovery run
        }
      }
      // Desired velocity brakes into the target; acceleration (pace +
      // physical, blunted by fatigue) limits how fast velocity changes,
      // so slow defenders genuinely cannot turn and chase a fast winger.
      var want = d < 0.05 ? 0 : Math.min(maxSpeed, d * 1.6);
      var dvx = d < 0.05 ? -p.vx : (p.targetX - p.x) / d * want - p.vx;
      var dvy = d < 0.05 ? -p.vy : (p.targetY - p.y) / d * want - p.vy;
      var dv = Math.sqrt(dvx * dvx + dvy * dvy), maxDv = acceleration(p) * dt;
      if (dv > maxDv && dv > 0) { dvx *= maxDv / dv; dvy *= maxDv / dv; }
      p.vx = (p.vx || 0) + dvx; p.vy = (p.vy || 0) + dvy;
      var stepX = p.vx * dt, stepY = p.vy * dt;
      p.x = clamp(p.x + stepX, 1, 99); p.y = clamp(p.y + stepY, 1, 63);
      clampToBoxIfGK(p);
      // Stamina: pressing/counter-running at speed costs most; endurance
      // decides who is still running at minute 85.
      var effort = Math.sqrt(p.vx * p.vx + p.vy * p.vy) / Math.max(4, maxSpeed);
      var drain = (p.pressing ? 0.02 : effort > 0.55 ? 0.01 : effort > 0.2 ? 0.005 : 0.002) * dt *
        clamp(1.45 - eff(p, 'endurance') / 110, 0.5, 1.3);
      if (state.phase === 'counter' && state.counter && p.team === state.counter.team) drain *= 1.6;
      if (p.tacticalRole === 'man-mark') drain *= 1.55; // following a man everywhere costs stamina
      else if (p.tacticalRole === 'hybrid-mark') drain *= 1.25;
      p.stamina = clamp(p.stamina - drain, 18, 100);
    });
    // Separation so dots do not stack.
    for (var i = 0; i < players.length; i++) {
      for (var j = i + 1; j < players.length; j++) {
        var a = players[i], b = players[j];
        var d2 = dist(a.x, a.y, b.x, b.y);
        if (d2 > 0.01 && d2 < 2.6) {
          var push = (2.6 - d2) / 2;
          var ux = (b.x - a.x) / d2, uy = (b.y - a.y) / d2;
          a.x -= ux * push; a.y -= uy * push; b.x += ux * push; b.y += uy * push;
          clampToBoxIfGK(a); clampToBoxIfGK(b);
        }
      }
    }
    var holder = owner(state);
    if (holder && state.ball.mode === 'held') {
      // Dribble: ball glued at his feet, touched ahead in his running
      // direction -- further ahead the faster he runs / looser his touch.
      var hv = Math.sqrt((holder.vx || 0) * (holder.vx || 0) + (holder.vy || 0) * (holder.vy || 0));
      var touch = clamp(0.55 + hv * 0.09 + (72 - eff(holder, 'dribbling')) * 0.008, 0.5, 2.1);
      if (hv > 0.4) {
        state.ball.x = clamp(holder.x + holder.vx / hv * touch, 1, 99);
        state.ball.y = clamp(holder.y + holder.vy / hv * touch, 1, 63);
      } else {
        state.ball.x = clamp(holder.x + dirOf(holder.team) * 0.7, 1, 99);
        state.ball.y = holder.y;
      }
    }
    updateBallFlight(state, dt);
  }

  // ------------------------------------------------------------------ phase
  function updatePhase(state) {
    if (state.ball.mode === 'setpiece') { state.phase = 'setpiece'; state.counter = null; return; }
    if (state.transitionTimer <= 0) state.counter = null;
    if (state.transitionTimer > 0) {
      state.phase = state.phase === 'counter' ? 'counter' : 'transition';
      state.phaseTeam = state.transitionTeam || state.possessionTeam;
      state.defensivePhase = 'transition';
      return;
    }
    var poss = state.possessionTeam, def = other(poss);
    var ballProg = progress(poss, state.ball.x);
    var defCoach = state.teams[def].coach;
    state.phaseTeam = poss;
    if (ballProg < 38 && defCoach.pressIntensity > 0.6 && ballProg > 100 - defCoach.pressHeight - 22) {
      state.phase = 'press'; state.defensivePhase = 'press';
    } else if (ballProg < 42) {
      state.phase = 'build-up'; state.defensivePhase = defCoach.id === 'low-block' ? 'block' : 'press';
    } else {
      state.phase = 'block'; state.defensivePhase = 'block'; // attacking vs set block
    }
  }

  // -------------------------------------------------------------------- tick
  function tick(state, dt) {
    dt = clamp(typeof dt === 'number' && isFinite(dt) ? dt : 0.5, 0.01, 30);
    if (dt > 0.5 && !state.decision && !state.finished) {
      var steps = Math.ceil(dt / 0.5), sub = dt / steps, out = state;
      for (var si = 0; si < steps; si++) { out = tickStep(state, sub); if (state.decision || state.finished) break; }
      return out;
    }
    return tickStep(state, dt);
  }
  function tickStep(state, dt) {
    dt = dt == null ? 0.5 : dt;
    if (state.finished) return state;
    // Decision pause: match frozen, real 3-second timer runs.
    if (state.decision) {
      state.decision.timeLeft -= dt;
      if (state.decision.timeLeft <= 0) resolveDecision(state, null, 'timeout');
      return state;
    }
    state.tickCount++;
    state.clock += dt;
    state.minute = state.clock / 60;
    if (state.decisionCooldown > 0) state.decisionCooldown -= dt;
    if (state.commentaryCooldown > 0) state.commentaryCooldown -= dt;
    if (state.transitionTimer > 0 &&
        !(state.ball.mode === 'pass' && state.phase === 'counter'))
      state.transitionTimer -= dt; // counter window holds while ball travels
    state.stats[state.possessionTeam].possessionTicks++;

    // Half / full time.
    if (state.half === 1 && state.minute >= 45) {
      state.half = 2;
      pushEvent(state, 'halftime', null, {});
      say(state, 'halftime', null, {});
      pushAudio(state, 'whistle', 0.9);
      state.players.forEach(function (p) { p.stamina = clamp(p.stamina + 12, 0, 100); });
      kickoff(state, other(state.possessionTeam), true);
    }
    if (state.minute >= 90) {
      state.finished = true; state.phase = 'block';
      pushEvent(state, 'fulltime', null, { score: { red: state.score.red, blue: state.score.blue } });
      var winnerTeam = state.score.red >= state.score.blue ? 'red' : 'blue';
      say(state, 'fulltime', onPitch(state, winnerTeam)[0],
        { team: state.teams[winnerTeam].name });
      pushAudio(state, 'whistle', 1); pushAudio(state, 'crowd', 0.8);
      return state;
    }

    updatePhase(state);
    tacticalTargets(state);
    movePlayers(state, dt);
    autoSubstitutions(state, dt);

    // Crowd intensity follows danger + scoreline/time.
    var danger = clamp((progress(state.possessionTeam, state.ball.x) - 55) / 45, 0, 1);
    var lateClose = state.minute > 75 && Math.abs(state.score.red - state.score.blue) <= 1 ? 0.2 : 0;
    state.crowdIntensity = clamp(0.25 + danger * 0.5 + lateClose + state.stadiumSize * 0.15, 0, 1);

    // Ball state machine.
    if (state.ball.mode === 'pass') {
      state.ball.timer -= dt;
      if (state.ball.timer <= 0) arrivePass(state);
      return state;
    }
    if (state.ball.mode === 'shot') {
      state.ball.timer -= dt;
      if (state.ball.timer <= 0) arriveShot(state);
      return state;
    }
    if (state.ball.mode === 'setpiece') {
      state.setpieceTimer -= dt;
      if (state.setpieceTimer <= 0) resolveSetpiece(state);
      return state;
    }
    if (state.ball.mode === 'loose') {
      state.ball.looseTimer = (state.ball.looseTimer || 0) + dt;
      var chaser = onPitch(state).sort(function (a, b) {
        return dist(a.x, a.y, state.ball.x, state.ball.y) -
               dist(b.x, b.y, state.ball.x, state.ball.y);
      })[0];
      var ballSpeed = Math.sqrt((state.ball.vx || 0) * (state.ball.vx || 0) +
                                (state.ball.vy || 0) * (state.ball.vy || 0));
      if (chaser && dist(chaser.x, chaser.y, state.ball.x, state.ball.y) < 2.4 &&
          (ballSpeed < 9 || state.ball.looseTimer > 2.5)) {
        turnover(state, chaser, 'loose');
      } else if (state.ball.looseTimer > 7 && chaser) {
        giveBall(state, chaser); // dead ball finally collected
      }
      return state;
    }
    var holder = owner(state);
    if (!holder || !holder.onPitch) { looseBall(state); return state; }
    if (state.receiveGrace > 0) state.receiveGrace -= dt;
    state.holdElapsed += dt;
    state.holdTimer -= dt;

    // Coach anger: holding beyond the system's max breaks rhythm/trust.
    var coach = state.teams[holder.team].coach;
    if (holder.isUser && state.holdElapsed > coach.maxHold && !state._coachWarned) {
      state._coachWarned = true;
      state.coachTrust = clamp(state.coachTrust - 4, 0, 100);
      pushEvent(state, 'coach-anger', holder, { holdElapsed: Math.round(state.holdElapsed * 10) / 10 });
      say(state, 'coachAnger', holder, {});
    }
    if (state.holdElapsed < coach.maxHold * 0.6) state._coachWarned = false;

    // Pressing trigger: nearest defender tackles/intercepts, harder when the
    // holder dwells, is tired, or the opponent has adapted to his habits.
    var defTeam = other(holder.team);
    var defCoach = state.teams[defTeam].coach;
    var presser = onPitch(state, defTeam).filter(function (p) { return p.pressing; })[0];
    if (presser && state.receiveGrace <= 0) {
      var pd = dist(presser.x, presser.y, holder.x, holder.y);
      if (pd < 7.5) {
        var dwell = clamp(state.holdElapsed / coach.maxHold, 0, 1.6);
        var support = onPitch(state, holder.team).filter(function (p) {
          return p.id !== holder.id && dist(p.x, p.y, holder.x, holder.y) < 15;
        }).length;
        // Strategy creates the press (intensity/support/dwell); stats
        // decide the duel inside it (defending/physical/pace vs
        // dribbling/physical/composure, plus raw pace escape).
        var winP = (0.002 + defCoach.pressIntensity * 0.006) * state.difficulty *
          clamp(1.12 - support * 0.07, 0.7, 1.12) *
          (0.55 + dwell * 0.65) *
          clamp(duelProbability(presser, holder) / 0.5, 0.35, 1.9) *
          clamp(1 - (eff(holder, 'pace') - eff(presser, 'pace')) / 220, 0.8, 1.2) *
          (holder.isUser ? 1 + state.adaptation[defTeam].pressUserBonus * 2.2 : 1) *
          (1.15 - holder.stamina / 300);
        if (state.rng() < winP * dt * 2) {
          if (state.rng() < 0.07) { commitFoul(state, presser, holder); return state; }
          if (state.commentaryCooldown <= 0 && defCoach.pressIntensity > 0.8) {
            say(state, 'press', presser, {}); state.commentaryCooldown = 30;
          }
          turnover(state, presser, state.rng() < 0.5 ? 'intercept' : 'tackle');
          return state;
        }
        // Occasional foul even when the tackle fails.
        if (pd < 4 && state.rng() < 0.002 * dt * 2 * (1.4 - presser.personality.discipline / 100)) {
          commitFoul(state, presser, holder);
          return state;
        }
      }
    }
    if (state.holdTimer <= 0) holderAction(state, holder);
    return state;
  }
  function simulate(state, ticks, dt) {
    for (var i = 0; i < ticks && !state.finished; i++) tick(state, dt == null ? 0.5 : dt);
    return state;
  }
  function possessionPct(state) {
    var r = state.stats.red.possessionTicks, b = state.stats.blue.possessionTicks;
    if (!r && !b) return { red: 50, blue: 50 };
    var total = r + b;
    return { red: Math.round(r / total * 100), blue: Math.round(b / total * 100) };
  }

  // ------------------------------------------------------------ render state
  function toPortrait(x, y) {
    // Vertical pitch: length becomes vertical. Same simulation coordinates.
    return { x: y / 64 * 100, y: 100 - x };
  }
  // Dot-label placement: greedy by priority (user > decision > ball carrier >
  // presser > forwards > ...), each label trying 8 anchor positions and
  // picking the one with least overlap against already-placed labels and
  // other dots. Low-priority labels that still collide badly are marked
  // visible:false so a renderer can skip them instead of drawing mush.
  // Coordinates are render-space percent (same space as dot x/y); label.x/y
  // is the anchor point: anchor 'center' = text centred there, 'left' = text
  // starts there, 'right' = text ends there. dx/dy = anchor minus dot centre.
  function labelPriority(state, p) {
    if (p.isUser) return 100;
    if (state.decision && state.decision.playerId === p.id) return 95;
    if (state.ball.ownerId === p.id) return 90;
    if (p.pressing) return 65;
    if (p.role === 'GK') return 45;
    return p.category === 'FWD' ? 55 : p.category === 'MID' ? 50 : 48;
  }
  function placeLabels(state, dots, portrait) {
    var charW = portrait ? 1.5 : 1.15;
    var order = dots.slice().sort(function (a, b) {
      return b.labelPriority - a.labelPriority || (a.id < b.id ? -1 : 1);
    });
    var placed = [];
    order.forEach(function (d) {
      var w = clamp(2.0 + d.labelName.length * charW, 4, 17), h = 2.7;
      var cands = [
        { cx: 0, cy: -3.4, anchor: 'center' }, { cx: 0, cy: 4.1, anchor: 'center' },
        { cx: -(w / 2 + 2.6), cy: 0.4, anchor: 'right' },
        { cx: (w / 2 + 2.6), cy: 0.4, anchor: 'left' },
        { cx: -(w / 2 + 0.8), cy: -3.1, anchor: 'right' },
        { cx: (w / 2 + 0.8), cy: -3.1, anchor: 'left' },
        { cx: -(w / 2 + 0.8), cy: 3.8, anchor: 'right' },
        { cx: (w / 2 + 0.8), cy: 3.8, anchor: 'left' },
        { cx: 0, cy: -6.6, anchor: 'center' }, { cx: 0, cy: 7.3, anchor: 'center' },
        { cx: -(w / 2 + 3.4), cy: -3.4, anchor: 'right' },
        { cx: (w / 2 + 3.4), cy: -3.4, anchor: 'left' },
        { cx: -(w / 2 + 3.4), cy: 4.4, anchor: 'right' },
        { cx: (w / 2 + 3.4), cy: 4.4, anchor: 'left' },
        { cx: 0, cy: -9.8, anchor: 'center' }, { cx: 0, cy: 10.5, anchor: 'center' }
      ];
      var best = null;
      cands.forEach(function (c, idx) {
        var bx = d.x + c.cx, by = d.y + c.cy;
        var box = { x0: bx - w / 2, x1: bx + w / 2, y0: by - h / 2, y1: by + h / 2 };
        var overlap = 0, score = idx * 0.12;
        placed.forEach(function (q) {
          var ox = Math.max(0, Math.min(box.x1, q.x1) - Math.max(box.x0, q.x0));
          var oy = Math.max(0, Math.min(box.y1, q.y1) - Math.max(box.y0, q.y0));
          overlap += ox * oy; score += ox * oy * 3;
        });
        dots.forEach(function (o) {
          if (o.id === d.id) return;
          var ox = Math.max(0, Math.min(box.x1, o.x + 2.1) - Math.max(box.x0, o.x - 2.1));
          var oy = Math.max(0, Math.min(box.y1, o.y + 2.1) - Math.max(box.y0, o.y - 2.1));
          score += ox * oy * 1.4;
        });
        score += (Math.max(0, -box.x0) + Math.max(0, box.x1 - 100)) * 6 +
                 (Math.max(0, -box.y0) + Math.max(0, box.y1 - 100)) * 6;
        if (!best || score < best.score) best = { c: c, box: box, overlap: overlap, score: score };
      });
      var visible = d.labelPriority >= 70 || best.overlap <= 0.38 * w * h;
      // Anchor x must reproduce the scored box: left = box.x0, right = box.x1.
      var ax = best.c.anchor === 'center' ? (best.box.x0 + best.box.x1) / 2
        : best.c.anchor === 'left' ? best.box.x0 : best.box.x1;
      var ay = (best.box.y0 + best.box.y1) / 2;
      d.label = { text: d.labelName, x: ax, y: ay, dx: ax - d.x, dy: ay - d.y,
        anchor: best.c.anchor, priority: d.labelPriority, visible: visible,
        width: w, height: h };
      d.labelX = ax; d.labelY = ay; d.labelDx = ax - d.x; d.labelDy = ay - d.y;
      d.labelAnchor = best.c.anchor; d.labelVisible = visible;
      if (visible) placed.push(best.box);
    });
    return dots;
  }
  function zoneDescription(state, p) {
    var prog = progress(p.team, p.x);
    var third = prog < 34 ? 'sepertiga pertahanan' : prog < 67 ? 'sepertiga tengah' : 'sepertiga akhir';
    var ey = p.team === 'red' ? p.y : 64 - p.y; // flank from the player's attacking view
    var flank = ey < 21 ? 'sisi kiri lapangan' : ey > 43 ? 'sisi kanan lapangan' : 'tengah lapangan';
    return third + ', ' + flank;
  }
  // Plain-text match state for screen readers / aria-live regions. Additive:
  // renderers that ignore it are unaffected.
  function getTextSummary(state) {
    var poss = possessionPct(state);
    var red = state.teams.red, blue = state.teams.blue;
    var parts = [];
    parts.push(state.finished ? 'Pertandingan selesai' : 'Menit ' + Math.floor(state.minute));
    parts.push(red.name + ' ' + state.score.red + ', ' + blue.name + ' ' + state.score.blue);
    parts.push('penguasaan bola ' + red.name + ' ' + poss.red + ' persen, ' +
      blue.name + ' ' + poss.blue + ' persen');
    parts.push('fase ' + (PHASE_LABELS[state.phase] || state.phase) +
      ', bola untuk ' + state.teams[state.possessionTeam].name);
    var defTeam2 = state.teams[other(state.possessionTeam)];
    parts.push(defTeam2.name + ' bertahan dengan ' + defTeam2.defence.label +
      ' dan ' + defTeam2.coach.label);
    parts.push(state.teams[state.possessionTeam].name + ' menyerang dengan ' +
      state.teams[state.possessionTeam].attack.label);
    var holder = owner(state);
    if (holder) {
      parts.push(holder.name + ' (' + (ROLE_LABELS[holder.role] || holder.role) + ', ' +
        state.teams[holder.team].name + ') menguasai bola di ' + zoneDescription(state, holder));
    } else if (state.ball.mode === 'pass' && state.ball.toId) {
      var to = byId(state, state.ball.toId);
      parts.push('umpan sedang meluncur' + (to ? ' ke ' + to.name : ''));
    } else if (state.ball.mode === 'shot') {
      parts.push('tembakan sedang meluncur ke gawang');
    } else if (state.ball.mode === 'setpiece' && state.ball.setpiece) {
      var kinds = { 'penalty': 'tendangan penalti', 'free-kick': 'tendangan bebas', 'corner': 'tendangan sudut' };
      parts.push('bola mati: ' + (kinds[state.ball.setpiece.kind] || state.ball.setpiece.kind) +
        ' untuk ' + state.teams[state.ball.setpiece.team].name);
    }
    var user = userPlayer(state);
    if (user) {
      parts.push('kamu ' + user.name + ', ' + (ROLE_LABELS[user.role] || user.role) +
        ' nomor ' + user.number + ', berada di ' + zoneDescription(state, user) +
        ', stamina ' + Math.round(user.stamina) + ' persen');
    }
    if (state.decision) {
      parts.push('keputusanmu dalam ' + Math.max(0, state.decision.timeLeft).toFixed(1) +
        ' detik: ' + state.decision.options.map(function (o) {
          return o.label + ' (' + o.success + ' persen berhasil)';
        }).join('; '));
    }
    var last = state.commentary[state.commentary.length - 1];
    if (last) parts.push('komentar terakhir: ' + last.text.replace(/\.+$/, ''));
    return parts.map(function (t) { return t.charAt(0).toUpperCase() + t.slice(1); }).join('. ') + '.';
  }
  function getRenderState(state, orientation) {
    var portrait = orientation === 'portrait' || orientation === 'vertical';
    function map(x, y) { return portrait ? toPortrait(x, y) : { x: x, y: y / 64 * 100 }; }
    var summary = getTextSummary(state);
    var dots = onPitch(state).map(function (p) {
      var m = map(p.x, p.y);
      var hasBall = state.ball.ownerId === p.id;
      return { id: p.id, team: p.team, color: p.team, number: p.number,
        name: p.name, shortName: p.shortName, labelName: p.labelName || labelName(p.name),
        role: p.role, roleLabel: ROLE_LABELS[p.role] || p.role,
        x: m.x, y: m.y, rawX: p.x, rawY: p.y,
        isUser: p.isUser, hasBall: hasBall,
        pressing: p.pressing, tacticalRole: p.tacticalRole || null, markingId: p.markingId || null, stamina: Math.round(p.stamina),
        yellow: p.yellow, zone: roleZone(p, true),
        labelPriority: labelPriority(state, p),
        ariaLabel: 'Nomor ' + p.number + ', ' + p.name + ', ' +
          (ROLE_LABELS[p.role] || p.role) + ', tim ' + state.teams[p.team].name +
          (p.isUser ? ', ini kamu' : '') + (hasBall ? ', menguasai bola' : '') +
          (p.pressing ? ', sedang menekan lawan' : '') +
          (p.yellow ? ', sudah kena kartu kuning' : '') };
    });
    placeLabels(state, dots, portrait);
    return {
      orientation: portrait ? 'portrait' : 'landscape',
      minute: Math.floor(state.minute), clock: state.clock,
      score: { red: state.score.red, blue: state.score.blue },
      phase: state.phase, phaseLabel: PHASE_LABELS[state.phase] || state.phase,
      defensivePhase: state.defensivePhase, phaseTeam: state.phaseTeam,
      possessionTeam: state.possessionTeam, finished: state.finished,
      counter: state.counter ? { team: state.counter.team,
        advantage: state.counter.advantage,
        attackersAhead: state.counter.attackersAhead,
        defendersBack: state.counter.defendersBack } : null,
      crowdIntensity: state.crowdIntensity, coachTrust: state.coachTrust,
      teams: { red: { name: state.teams.red.name, formation: state.teams.red.formation,
                 coach: state.teams.red.coach.id, coachLabel: state.teams.red.coach.label,
                 defence: state.teams.red.defence.id, defenceLabel: state.teams.red.defence.label,
                 attack: state.teams.red.attack.id, attackLabel: state.teams.red.attack.label },
               blue: { name: state.teams.blue.name, formation: state.teams.blue.formation,
                 coach: state.teams.blue.coach.id, coachLabel: state.teams.blue.coach.label,
                 defence: state.teams.blue.defence.id, defenceLabel: state.teams.blue.defence.label,
                 attack: state.teams.blue.attack.id, attackLabel: state.teams.blue.attack.label } },
      ball: (function () { var b = map(state.ball.x, state.ball.y);
        return { x: b.x, y: b.y, ownerId: state.ball.ownerId, mode: state.ball.mode }; })(),
      dots: dots,
      decision: state.decision ? {
        id: state.decision.id, kind: state.decision.kind,
        prompt: state.decision.prompt || 'Apa keputusanmu?',
        timeLeft: Math.max(0, state.decision.timeLeft), timeLimit: state.decision.timeLimit,
        ariaLabel: (state.decision.prompt || 'Apa keputusanmu?') + ' Pilih dalam ' +
          Math.max(0, state.decision.timeLeft).toFixed(1) + ' detik: ' +
          state.decision.options.map(function (o) {
            return o.label + ', ' + o.success + ' persen berhasil';
          }).join('; ') + '.',
        options: state.decision.options.map(function (o) {
          return { id: o.id, label: o.label, type: o.type, success: o.success, risk: o.risk,
            ariaLabel: o.label + ', peluang berhasil ' + o.success + ' persen' };
        })
      } : null,
      commentary: state.commentary.slice(-3),
      possession: possessionPct(state),
      pressTrigger: state.pressTrigger || null,
      shape: { red: shapeMetrics(state, 'red'), blue: shapeMetrics(state, 'blue') },
      stats: { red: Object.assign({}, state.stats.red), blue: Object.assign({}, state.stats.blue) },
      events: state.events.slice(-30),
      // Accessibility: ready to drop into an aria-live region / sr-only node.
      textSummary: summary, ariaSummary: summary,
      liveRegion: { role: 'status', ariaLive: state.decision ? 'assertive' : 'polite',
        ariaAtomic: true, text: summary }
    };
  }

  // ---------------------------------------------------------------- exports
  var api = {
    createMatch: createMatch, tick: tick, simulate: simulate,
    getRenderState: getRenderState, toPortrait: toPortrait,
    generateDecision: generateDecision, resolveDecision: resolveDecision,
    chooseTimeoutOption: chooseTimeoutOption, timeoutWeights: timeoutWeights,
    choosePenaltyTaker: choosePenaltyTaker, penaltyScore: penaltyScore,
    chooseSetPieceTaker: chooseSetPieceTaker, takePenalty: takePenalty,
    makeSubstitution: makeSubstitution, checkOffside: checkOffside,
    offsideLine: offsideLine, roleZone: roleZone, inZone: inZone,
    expectedGoals: expectedGoals, possessionPct: possessionPct,
    drainAudioCues: drainAudioCues, createRNG: createRNG,
    getTextSummary: getTextSummary, describeMatch: getTextSummary,
    labelName: labelName, displayName: displayName, PHASE_LABELS: PHASE_LABELS, ROLE_LABELS: ROLE_LABELS,
    topSpeed: topSpeed, acceleration: acceleration, duelProbability: duelProbability,
    effectiveAttr: eff, gkSkill: gkSkill,
    normalizeCoach: normalizeCoach, normalizeDefence: normalizeDefence,
    DEFENCE_SCHEMES: DEFENCE_SCHEMES, assignMarks: assignMarks,
    normalizeAttack: normalizeAttack, ATTACK_SCHEMES: ATTACK_SCHEMES,
    FORMATIONS: FORMATIONS, COACH_IDENTITIES: COACH_IDENTITIES,
    AUDIO_CUES: AUDIO_CUES, PHASES: PHASES, COMMENTARY: COMMENTARY
  };
  global.FCMatch = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
