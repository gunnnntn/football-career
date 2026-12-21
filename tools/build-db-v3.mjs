// Build Football Career database v3.
// Reads src/db-v3-catalog.json + tools/db-v3-expansion.js, injects the expansion
// block into src/db.js, then re-inlines src/db.js into index.html (single file).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const catalog = JSON.parse(fs.readFileSync(path.join(root, "src/db-v3-catalog.json"), "utf8"));
const template = fs.readFileSync(path.join(root, "tools/db-v3-expansion.js"), "utf8");
const extras = JSON.parse(fs.readFileSync(path.join(root, "src/db-v3-extras.json"), "utf8"));

const countries = catalog.countries.map(c => [c.code, c.name, c.confed, c.strength, c.heightMean, c.cities[0], c.cities[1] || c.cities[0], c.ancestry]);
const leagues = catalog.leagues.map(l => [l.id, l.name, l.country, l.tier, l.strength, l.teams]);
const clubs = catalog.clubs.map(c => [c.name, c.city, c.league]);

const block = template
  .replace("__V3_COUNTRIES__", JSON.stringify(countries))
  .replace("__V3_LEAGUES__", JSON.stringify(leagues))
  .replace("__V3_CLUBS__", JSON.stringify(clubs))
  .replace("__V3_EXTRAS__", JSON.stringify(extras));

let db = fs.readFileSync(path.join(root, "src/db.js"), "utf8");
db = db.replace(/\/\* FCDB V3 START[\s\S]*?\/\* FCDB V3 END \*\/\n?/, "");
db = db.replace("const FCDB={", block + "const FCDB={");
db = db.replace(
  "  eraForYear,wageForRating,feeEstimate,rollStarChildren,mulberry32};",
  "  eraForYear,wageForRating,feeEstimate,rollStarChildren,mulberry32,\n  searchPlayers,searchClubs,playersByClub,nationalPool,counts:V3_COUNTS,ageInYear,ratingInYear,playerStatusInYear,ageSnapshotPlayer,advanceSnapshot,regenIntake};"
);
db = db.replace("Football Career database (src/db.js) — tiered, offline, plain JS.",
  "Football Career database v3 (src/db.js) — 100+ countries, 800+ clubs, 10,000+ player records, offline plain JS.");
fs.writeFileSync(path.join(root, "src/db.js"), db);

let html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const startMarker = "<script>/* FC v2 db.js */\n(function(){\n";
const endMarker = "\n})();\n</script>";
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker, start);
if (start < 0 || end < 0) throw new Error("db inline markers not found in index.html");
html = html.slice(0, start + startMarker.length) + db + html.slice(end);
// Keep the career engine inline copy in sync too (v3 indexing fix).
const career = fs.readFileSync(path.join(root, "src/career.js"), "utf8");
const cStartMarker = "<script>/* FC v2 career.js */\n(function(){\n";
const cStart = html.indexOf(cStartMarker);
const cEnd = html.indexOf(endMarker, cStart);
if (cStart < 0 || cEnd < 0) throw new Error("career inline markers not found in index.html");
html = html.slice(0, cStart + cStartMarker.length) + career + html.slice(cEnd);
const match = fs.readFileSync(path.join(root, "src/match.js"), "utf8");
const mStartMarker = "<script>/* FC v2 match.js */\n(function(){\n";
const mStart = html.indexOf(mStartMarker);
const mEnd = html.indexOf(endMarker, mStart);
if (mStart >= 0 && mEnd >= 0) html = html.slice(0, mStart + mStartMarker.length) + match + html.slice(mEnd);
const life = fs.readFileSync(path.join(root, "src/life.js"), "utf8");
const lStartMarker = "<script>/* FC v2 life.js */\n(function(){\n";
const lStart = html.indexOf(lStartMarker);
const lEnd = html.indexOf(endMarker, lStart);
if (lStart >= 0 && lEnd >= 0) html = html.slice(0, lStart + lStartMarker.length) + life + html.slice(lEnd);
const uiCss = fs.readFileSync(path.join(root, "src/ui.css"), "utf8");
const uMarker = "/* FC v2 ui.css */\n";
const uStart = html.indexOf(uMarker);
const uEnd = html.indexOf("</style>", uStart);
if (uStart >= 0 && uEnd >= 0) html = html.slice(0, uStart + uMarker.length) + uiCss.trimEnd() + "\n" + html.slice(uEnd);
fs.writeFileSync(path.join(root, "index.html"), html);
console.log(`catalog: ${countries.length} countries, ${leagues.length} leagues, ${clubs.length} clubs injected`);
console.log(`src/db.js ${(db.length/1024).toFixed(0)} KB, index.html ${(html.length/1024).toFixed(0)} KB`);
