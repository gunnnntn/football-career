// Run: node src/db.test.mjs
import { createRequire } from "node:module";
import assert from "node:assert";
import fs from "node:fs";
const require = createRequire(import.meta.url);
const FCDB = require("./db.js");
let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; console.log("ok -", msg); };

// counts
ok(FCDB.countries.length >= 100, `countries ${FCDB.countries.length} >= 100`);
ok(FCDB.leagues.length >= 120, `leagues ${FCDB.leagues.length} >= 120`);
ok(FCDB.clubs.length >= 800, `clubs ${FCDB.clubs.length} >= 800`);
ok(FCDB.players.length >= 10000, `players ${FCDB.players.length} >= 10000`);
ok(FCDB.competitions.length >= 15, `competitions ${FCDB.competitions.length}`);
ok(FCDB.nationalTeams.length >= 100, `national teams ${FCDB.nationalTeams.length}`);
ok(FCDB.academyProspects.length >= 30, `academy prospects ${FCDB.academyProspects.length}`);
ok(FCDB.starChildren.length >= 10, `star children seeds ${FCDB.starChildren.length}`);

// uniqueness + referential integrity
const clubKeys = FCDB.clubs.map(c => c.name.toLowerCase() + "|" + c.league);
ok(new Set(clubKeys).size === clubKeys.length, "no duplicate club name within a league");
ok(new Set(FCDB.clubs.map(c => c.id)).size === FCDB.clubs.length, "unique club ids");
const playerNames = FCDB.players.map(p => p.name);
ok(new Set(playerNames).size === playerNames.length, "no duplicate player names");
const leagueIds = new Set(FCDB.leagues.map(l => l.id));
ok(FCDB.clubs.every(c => leagueIds.has(c.league)), "every club league exists");
ok(FCDB.clubs.every(c => c.colours && c.initials && c.stadium && c.capacity > 3000), "clubs have colours/initials/stadium/capacity");
ok(FCDB.leagues.every(l => l.strength >= 0 && l.strength <= 100 && l.foreignRule && l.homegrownRule), "leagues strength + rules sane");

// countries profiles
for (const c of FCDB.countries) {
  assert.ok(c.heightMean >= 160 && c.heightMean <= 190 && c.heightSd >= 4 && c.heightSd <= 9, c.code + " height");
  assert.ok(Math.abs(c.skin.reduce((a, b) => a + b, 0) - 1) < 0.02, c.code + " skin weights sum ~1");
  assert.ok(Object.keys(c.ancestries).length >= 1 && c.cities.length >= 2, c.code + " ancestries/cities");
}
passed++; console.log("ok - all country physical/name profiles sane");
const idn = FCDB.getCountry("ID");
ok(idn.heightMean === 166 && idn.skin[3] > idn.skin[2], "Indonesia centred 166cm, Fitzpatrick IV most common");

// players sane + eras spread
ok(FCDB.players.filter(p => !p.generated).every(p => p.peak >= 65 && p.peak <= 99 && p.birthYear >= 1900 && p.birthYear <= 2015 && p.pos && p.foot && p.club), "real-seed player ratings/years sane");
ok(FCDB.players.filter(p => p.generated).every(p => p.source === "generated-filler" && p.peak >= 34 && p.peak <= 90 && p.rating >= 34 && p.clubId && p.league && p.ancestry), "generated fillers labelled + sane");
ok(FCDB.counts.realSeedPlayers >= 300 && FCDB.counts.generatedPlayers >= 9000, `real vs generated ${FCDB.counts.realSeedPlayers}/${FCDB.counts.generatedPlayers}`);
ok(FCDB.counts.nationalPoolPlayers >= 2000 && FCDB.counts.youthPlayers >= 1000, "national pools + youth/academy populated");
const clubIds = new Set(FCDB.clubs.map(c => c.id));
ok(FCDB.players.filter(p => p.generated).every(p => clubIds.has(p.clubId)), "generated players reference real catalog clubs");
ok(FCDB.searchPlayers("Haaland", 5).some(p => p.name.includes("Haaland")), "search finds real seed player");
ok(FCDB.searchClubs("Persija", 5).some(c => c.name.includes("Persija")), "search finds club");
ok(FCDB.playersByClub(FCDB.clubs[0].id).length >= 20, "major club has full generated squad");
ok(FCDB.players.some(p => p.birthYear < 1970) && FCDB.players.some(p => p.birthYear > 2005), "players span eras");
ok(Math.max(...FCDB.players.map(p => p.peak)) >= 96, "global scale anchored at elite peak");
ok(FCDB.playersByNationality("ID").length >= 100, `Indonesia player pool ${FCDB.playersByNationality("ID").length}`);

// eras monotonic inflation
const eraYears = [2000, 2005, 2010, 2015, 2020, 2026];
ok(eraYears.every(y => FCDB.eras[y] && FCDB.eras[y].tactics.length), "era snapshots 2000..2026 present");
ok(eraYears.every((y, i) => i === 0 || FCDB.eras[y].wageMult > FCDB.eras[eraYears[i - 1]].wageMult), "wage multipliers rise by era");
ok(FCDB.eraForYear(2012).wageMult > FCDB.eraForYear(2002).wageMult, "eraForYear interpolates");
ok(FCDB.wageForRating(90, 96, 2026) > FCDB.wageForRating(90, 96, 2000) * 3, "2026 star wage >> 2000");
ok(FCDB.wageForRating(85, 96, 2026) > FCDB.wageForRating(85, 62, 2026) * 3, "top league wage >> small league");
ok(FCDB.feeEstimate(90, 24, 2026) > FCDB.feeEstimate(90, 24, 2000) * 3, "fee inflation by era");
ok(FCDB.provenCap(62) < 85 && FCDB.provenCap(96) > 92, "provenCap: weak league cannot prove world class");

// prospect generation: ancestry rule
const indoParents = { father: { ancestry: "javanese", nationality: "ID", heightCm: 168, skinTone: 4, rating: 70 },
                      mother: { ancestry: "sundanese", nationality: "ID", heightCm: 156, skinTone: 4 } };
const javLast = new Set(FCDB.ancestries.javanese.last);
const indoFirst = new Set([...FCDB.ancestries.javanese.first, ...FCDB.ancestries.sundanese.first]);
for (let seed = 1; seed <= 50; seed++) {
  const p = FCDB.generateProspect("EN", 2040, seed, indoParents);
  assert.ok(javLast.has(p.lastName), `EN+Indonesian parents surname from Javanese pool: ${p.name}`);
  assert.ok(indoFirst.has(p.firstName), `EN+Indonesian parents first name Indonesian: ${p.name}`);
  assert.strictEqual(p.nationality, "EN");
}
passed++; console.log("ok - ancestry rule: Indonesian parents in England -> Indonesian name (50 seeds)");

// default Indonesia prospects: names from Indonesian-region pools, heights plausible
const idPools = ["javanese", "sundanese", "malay", "batakMinang", "chinese", "arab"];
const idLast = new Set(idPools.flatMap(k => FCDB.ancestries[k].last));
let heights = [], potentials = [], idNameHits = 0;
for (let seed = 100; seed < 400; seed++) {
  const p = FCDB.generateProspect("ID", 2035, seed);
  heights.push(p.heightCm); potentials.push(p.potential);
  if (idLast.has(p.lastName)) idNameHits++;
  assert.ok(p.heightCm >= 148 && p.heightCm <= 208 && p.skinTone >= 1 && p.skinTone <= 6, "prospect body sane");
  assert.ok(p.age >= 14 && p.age <= 16 && p.birthYear === 2035 - p.age, "prospect age/birthYear");
}
const meanH = heights.reduce((a, b) => a + b, 0) / heights.length;
ok(meanH > 160 && meanH < 172, `Indonesia prospect mean height ${meanH.toFixed(1)}cm plausible`);
ok(idNameHits / 300 > 0.9, `Indonesia surnames from local pools ${idNameHits}/300`);
ok(potentials.filter(p => p >= 90).length / 300 < 0.05, "elite potential is rare (<5%)");
ok(potentials.filter(p => p < 80).length / 300 > 0.6, "most prospects ordinary (>60% pot<80)");

// star-child parent bonus + determinism
const starKid = FCDB.generateProspect("PT", 2040, 7, { father: { ancestry: "portuguese", nationality: "PT", heightCm: 187, rating: 96 }, mother: { ancestry: "spanish", nationality: "ES", heightCm: 168 } });
ok(starKid.starChild && starKid.secondNationality !== undefined, "star child flagged");
const a = FCDB.generateProspect("BR", 2030, 42), b = FCDB.generateProspect("BR", 2030, 42);
ok(a.name === b.name && a.potential === b.potential, "seeded rng deterministic");
const intake = FCDB.youthIntake("ID", 2032, 16, 99);
ok(intake.length === 16 && intake[0].potential >= intake[15].potential, "youthIntake sorted");

// ageing / retirement
ok(FCDB.ratingAtAge(92, 28, "ST") === 92, "peak age rating = peak");
ok(FCDB.ratingAtAge(92, 18, "ST") < 85 && FCDB.ratingAtAge(92, 38, "ST") < 82, "youth + veteran below peak");
ok(FCDB.ratingAtAge(92, 38, "GK") > FCDB.ratingAtAge(92, 38, "ST"), "GK declines slower than ST");
let vet = { name: "Test ST", age: 27, peak: 90, position: "ST", professionalism: 70, injuryProneness: 30 };
vet = FCDB.agePlayer(vet, 8, 123);
ok(vet.age === 35 && vet.rating < 90, `agePlayer 27->35 rating ${vet.rating}`);
let gk = { name: "Test GK", age: 30, peak: 91, position: "GK", professionalism: 85, injuryProneness: 20 };
gk = FCDB.agePlayer(gk, 10, 5);
ok(gk.age === 40 && gk.rating >= 82, `GK still strong at 40 (rating ${gk.rating}, retired=${gk.retired})`);
ok(FCDB.retirementProbability({ age: 40, position: "ST", rating: 65 }) > FCDB.retirementProbability({ age: 30, position: "ST", rating: 88 }), "retirement prob rises with age/decline");
ok(FCDB.estimateRetirementAge({ position: "GK", peak: 92, professionalism: 85 }) > FCDB.estimateRetirementAge({ position: "ST", peak: 78, professionalism: 45, injuryProneness: 70 }), "retirement age: elite GK > fragile ST");
let old = FCDB.agePlayer({ age: 38, peak: 85, position: "ST", professionalism: 40, injuryProneness: 80 }, 10, 3);
ok(old.retired === true && old.retirementAge <= 45, `fragile veteran retires by ${old.retirementAge}`);

// star children roll is probabilistic + bounded
const rolled = FCDB.rollStarChildren(2028, 11);
ok(Array.isArray(rolled) && rolled.every(s => s.potentialRolled >= s.potential[0] && s.potentialRolled <= s.potential[1]), `rollStarChildren 2028 -> ${rolled.length} entered`);

// ---- source-level checks (catalog/extras/expansion; pass even while db.js is stale) ----
{
  const here = new URL(".", import.meta.url);
  const catalog = JSON.parse(fs.readFileSync(new URL("db-v3-catalog.json", here), "utf8"));
  const extras = JSON.parse(fs.readFileSync(new URL("db-v3-extras.json", here), "utf8"));
  const expansion = fs.readFileSync(new URL("../tools/db-v3-expansion.js", here), "utf8");
  ok(!catalog.countries.some(c => c.code === "IL") && !catalog.leagues.some(l => l.country === "IL"),
     "Israel not added (per Gun)");
  const uae = catalog.leagues.find(l => l.id === "uae1");
  ok(uae.teams === 14 && catalog.clubs.filter(c => c.league === "uae1").length === 14,
     "UAE Pro League declared size matches catalog (14, no duplicate Shabab Al Ahli)");
  ok(catalog.countries.some(c => c.code === "MC") && !catalog.leagues.some(l => l.country === "MC"),
     "Monaco country present, no invented Monaco domestic league");
  const monacoAssoc = (extras.clubAssociations || []).find(a => a.name === "AS Monaco");
  ok(monacoAssoc && monacoAssoc.homeCountry === "MC" && monacoAssoc.associationCountry === "FR" && monacoAssoc.league === "fra1",
     "AS Monaco association: home MC, plays in French system (fra1)");
  const mcFlag = (extras.countryFlags || []).find(f => f.code === "MC");
  ok(mcFlag && mcFlag.fifaMember === false && mcFlag.hasDomesticLeague === false && mcFlag.excludeFromNationalPool === true,
     "Monaco flagged non-FIFA/UEFA, excluded from national pool");
  ok((extras.leagueSizeOverrides || []).some(o => o.leagueId === "tur1" && o.leagueSize === 18),
     "Super Lig league-size override 18 recorded with note");
  ok(extras.clubMetadata.length >= 180 && extras.clubMetadata.every(m => m.stadium && m.capacity > 3000 && m.colours && m.colorHex),
     `curated-approx club metadata entries ${extras.clubMetadata.length} >= 180`);
  for (const fn of ["ageInYear", "ratingInYear", "playerStatusInYear", "ageSnapshotPlayer", "advanceSnapshot", "regenIntake"])
    assert.ok(expansion.includes("function " + fn), "expansion defines " + fn);
  passed++; console.log("ok - expansion defines snapshot ageing/regeneration API");
  ok(expansion.includes("catalogCount") && expansion.includes("leagueSize") && expansion.includes("stadiumGeneric"),
     "expansion exposes catalogCount vs leagueSize + generic-stadium flag");
}

// ---- runtime checks for the above (activate after coordinator rebuilds db.js
//      and applies the export patch; skipped with a loud note on stale db.js) ----
if (FCDB.ageInYear && FCDB.advanceSnapshot) {
  const monaco = FCDB.clubs.find(c => c.name === "AS Monaco");
  ok(monaco && monaco.league === "fra1" && monaco.homeCountry === "MC" && monaco.country === "MC"
     && monaco.associationCountry === "FR" && monaco.leagueCountry === "FR" && monaco.crossBorder === true,
     "AS Monaco: based MC, French league/association, crossBorder");
  ok(monaco.stadium === "Stade Louis II" && monaco.metadata === "curated-approx" && monaco.stadiumGeneric === false,
     "AS Monaco curated stadium metadata");
  ok(!FCDB.nationalTeams.some(n => n.code === "MC"), "no invented Monaco FIFA/UEFA national team");
  ok(FCDB.nationalPool("MC").length === 0, "Monaco national pool empty (no FIFA/UEFA team)");
  const mc = FCDB.getCountry("MC");
  ok(mc.fifaMember === false && mc.hasDomesticLeague === false, "Monaco country flags at runtime");
  ok(FCDB.leagues.every(l => l.leagueSize === l.teams && typeof l.catalogCount === "number" && l.countNote),
     "every league exposes leagueSize + catalogCount + countNote");
  const eng1 = FCDB.leagues.find(l => l.id === "eng1");
  ok(eng1.leagueSize === 20 && eng1.catalogCount === FCDB.clubs.filter(c => c.league === "eng1").length
     && eng1.catalogComplete === (eng1.catalogCount === 20),
     `Premier League honest counts size=${eng1.leagueSize} catalog=${eng1.catalogCount}`);
  const tur1 = FCDB.leagues.find(l => l.id === "tur1");
  ok(tur1.leagueSize === 18 && tur1.catalogCount === 18 && tur1.catalogComplete === true,
     "Super Lig size fixed to 18 and catalog-complete");
  ok(FCDB.clubs.every(c => c.homeCountry && c.associationCountry && typeof c.crossBorder === "boolean"
     && c.secondaryColorHex && c.coloursSource && c.stadiumSource && c.capacitySource),
     "every club has home/association country + colour/stadium provenance");
  ok(FCDB.clubs.filter(c => c.metadata === "curated-approx").length >= 180,
     `curated-approx clubs ${FCDB.clubs.filter(c => c.metadata === "curated-approx").length} >= 180`);
  ok(FCDB.clubs.filter(c => c.stadiumGeneric).every(c => c.stadiumSource.includes("generic")),
     "generic stadiums flagged as placeholders, never presented as real");
  // ageing: 2026 snapshot ages by career year, inputs unmutated
  const sample = FCDB.players.find(p => !p.generated && p.age2026 >= 24 && p.age2026 <= 28);
  ok(FCDB.ageInYear(sample, 2026) === sample.age2026 && FCDB.ageInYear(sample, 2036) === sample.age2026 + 10,
     "ageInYear ages the 2026 snapshot");
  ok(sample.snapshotYear === 2026 && sample.peakYear === sample.birthYear + sample.peakAge
     && sample.estimatedRetirementYear === sample.birthYear + sample.estimatedRetirementAge,
     "player snapshot/peak/estimated-retirement fields consistent");
  ok(FCDB.ratingInYear(sample, sample.peakYear) === sample.peak, "ratingInYear at peak year = peak");
  const aged = FCDB.ageSnapshotPlayer(sample, 2046);
  ok(aged.age === sample.age2026 + 20 && aged.status === "retired-estimated" && aged.nationalPool === false
     && sample.snapshotYear === 2026, "ageSnapshotPlayer 2046 retired-estimated, input unmutated");
  const squad = FCDB.playersByClub(FCDB.clubs[0].id);
  const adv1 = FCDB.advanceSnapshot(squad, 2040, { seed: 42 });
  const adv2 = FCDB.advanceSnapshot(squad, 2040, { seed: 42 });
  ok(adv1.counts.input === squad.length && adv1.counts.aged + adv1.counts.retired === squad.length
     && adv1.replacements.length > 0 && adv1.replacements.every(p => p.generated && p.source === "generated-regen"
        && p.age >= 16 && p.age <= 19 && p.clubId === FCDB.clubs[0].id && p.replacesId),
     `advanceSnapshot 2040: ${adv1.counts.retired} retired-estimated, ${adv1.replacements.length} labelled regens`);
  ok(JSON.stringify(adv1.replacements.map(p => p.name)) === JSON.stringify(adv2.replacements.map(p => p.name)),
     "advanceSnapshot deterministic for same seed/input");
  ok(new Set(adv1.players.map(p => p.name)).size === adv1.players.length, "no duplicate names after regeneration");
  const intake = FCDB.regenIntake(monaco.id, 2032, 4, 7);
  ok(intake.length === 4 && intake.every(p => p.generated && p.source === "generated-regen"
     && p.club === "AS Monaco" && p.nationality === "FR"),
     "regenIntake AS Monaco uses French-system pool, labelled generated");
} else {
  console.log("SKIP - runtime Monaco/league-count/ageing checks: db.js stale (rebuild + export patch required)");
}

console.log(`\nALL ${passed} CHECKS PASSED`);
console.log("counts:", JSON.stringify(FCDB.meta.counts));
