# Football Career — QA / Balance

`qa/qa.mjs` is the headless QA + balance harness. It loads the game modules in
Node (no browser, no dependencies), simulates careers and matches, and checks
the locked blueprint rules that can be checked without eyes. Screenshots
(Playwright, below) cover what it cannot: overlap, readability, dot labels.

## Run it

```sh
cd ~/workspace/makefun/football-career
node qa/qa.mjs                 # full run: 100 careers, 30 matches (several minutes: career/match sims are CPU-heavy)
node qa/qa.mjs --matches 6     # fewer match sims
node qa/qa.mjs --careers 20    # faster smoke run
node qa/qa.mjs --seed 42       # different RNG seed (default 20261221)
node qa/qa.mjs --json          # machine-readable results + FAIL list
QA_KEY_MATCHES_PER_SEASON=12 QA_DECISIONS_PER_MATCH=8 node qa/qa.mjs   # pacing model knobs
```

Exit code: `1` if any FAIL, else `0`. WARNs never fail the run — they are
balance/design smells for a human to judge. A missing or broken module is a
clear FAIL entry and every other section still runs, so the harness is useful
before integration is finished. Coordinator: rerun after `index.html` wires
the modules in and after any rating/transfer/match tuning.

## What it checks

| Section | Checks |
|---|---|
| Modules | `src/db.js`, `src/life.js`, `src/match.js`, `src/career.js` load under Node `vm` (browser globals, CommonJS and simple ESM `export`/`import` all tolerated; seeded `Math.random`, `localStorage`/`document` stubs, `fetch` disabled). Empty/half-written files FAIL. |
| Database | Counts for countries/leagues/clubs/players/stadiums/coaches/national teams/academies; duplicate ids; names present; rating/age/height/potential ranges; valid positions; every country carries a physical/name profile; club→league, club→country, league→country, player→club references resolve. |
| Ancestry naming | Samples the naming/character generator across countries, prints samples for eyeballing (birth country + father's/mother's origins), junk-name and diversity checks, diaspora probe (born in England, Indonesian father). |
| Career balance (100) | Stratified positions (GK/CB/LB/RB/CDM/CM/CAM/LW/ST×2) so every line is covered. Creation input is modelled explicitly (printed in the run): real db club from the birth country, age-17 rating ~48–68, potential rating+4..30 skewed low — align this model with the integrated creation flow if it feeds different values. A separate probe warns if `createCareer({country})` alone falls back to a synthetic "Home League" instead of resolving a local club. Peak-rating distribution; % peaking ≥85/≥90 (elite must stay rare on the one global scale); peak rating **by final league and by tier** — median gap top-vs-bottom tier < 2 FAILs as small-league inflation (proven-cap not biting); retirement ages (none >50, not hard-capped at 38, median sane, GK vs FW longevity); transfers per career, % ever moving, tier climb/drop (non-linear careers); career goals by position (GK median >5 FAILs, FW must outscore DF). |
| Match sims | 3-second decision timer constant present; timeout handler actually picks, and picks **randomly** (personality-weighted is fine, always-the-same is a WARN); 30 full matches — scoreline average vs real football (~2.6 total goals; avg >6 FAILs), no absurd scorelines, counter-attacks actually occur and are not absurdly frequent, and a **dt-sensitivity probe** (same seeds at dt=0.5 vs dt=1 — animation tick size must not change how many goals football produces); GK zone — steps a match as GK, samples dot positions, GK median distance from nearest goal and %-of-samples as (near-)deepest teammate; tactical vocabulary smell test (press/counter/offside/…). |
| Life events | Event volume, unique ids, text present, % with ≥2 choices, coverage of baby/school/academy/debut/veteran/retirement/family/partner/injury/scout-trial, age coverage 0–40 when events carry age bounds. |
| Pacing (~6h) | Transparent model, assumptions printed: life events ×30s + seasons × key-matches/season × decisions/match ×21s + 6min/season management. Compared with the blueprint budget (baby-primary ~45m, junior-academy ~75m, debut-peak ~180m, veteran-retirement ~45m). <1.5h of content FAILs; 1.5–4.5h WARNs (gap must come from repeats/full-match watching — prove it in a timed playthrough). |
| Save roundtrip | If a serialize/deserialize API exists: roundtrips a real `createCareer()` state (+marker), checks the marker survives and the size fits `localStorage` (~5MB). Absent API = WARN, not FAIL. |
| Static `index.html` | Offline: no external `src`/`href`/`@import`/`url()`/`fetch` URLs. **No Ramadan reminders**: no ramadan/puasa/imsak/sahur/berbuka/tarawih terms and no `Notification`/reminder code (Gun remembers himself). Overlap-risk heuristics: viewport meta, `box-sizing`, `min-width` beyond 360/412px, `100vw`, `nowrap` count, fixed-bar bottom padding/safe-area, negative margins, `body{overflow:hidden}`, `@media` presence, sub-10px fonts. Also: are the four `src/*.js` modules wired into the page, 3000ms timer, `localStorage` autosave. |

## API contract the harness expects (preferred names)

Discovery is by name pattern, so close variants work, but these are the names
it is tuned for — keep them stable:

- `src/db.js` — collections named `countries`, `leagues`, `clubs`, `players`
  (arrays, or id-keyed objects), entries with `id`/`name`; clubs carry
  `leagueId`/`countryId`; countries carry a physical/name profile
  (`heightMean`/`skinTones`/`namePool`/`cities`/…).
- `src/career.js` — `createCareer(player, db, options)` →
  `simulateCareer(career, {autoAcceptTransfer, maxSeasons})` (mutates career,
  returns `{seasons, retired, retirementAge, reports}`) or
  `simulateSeason(career)` in a loop. Career state exposes
  `player.{age,position,rating,clubId,leagueId,status}`, `totals.{goals,apps}`,
  `history[]` rows `{seasonYear, age, clubName, leagueName, goals, ratingAfter}`,
  `transferHistory[]`, `db.leagues[]` with `tier`.
  `serializeCareer`/`deserializeCareer` for the save roundtrip.
- `src/match.js` — `createMatch(options)` → `tick(state, dt)` /
  `simulate(state, ticks, dt)`; state exposes `score`, `events`/stats counters,
  and dot positions (`players`/`dots` with `{x, y, position, isPlayer, team}`)
  so GK-zone can be verified behaviourally, not by grep.
  `chooseTimeoutOption(options, personality, rng)` for the 3s timeout.
- `src/life.js` — `EVENTS` (or `lifeEvents`) with `{id, text, choices[], stage/age bounds}`;
  `ancestryName({birthCountry, fatherOrigin, motherOrigin}, rng)` or an
  equivalent character/family generator.

If a section reports "API discovered: none", either rename to the contract
above or extend the pattern lists at the top of that section in `qa.mjs` —
do not special-case one build inside the checks.

## Balance thresholds — rationale

Thresholds are deliberately lenient tripwires, not design targets:
elite rarity (≤15% peak ≥90), median peak 55–85, retirement median 29–39 with
nobody past 50 and ≤30% retiring at exactly 38, ≥30% of careers moving club,
GK median career goals ≤5, match goals 1.2–5.0 per game. A WARN means
"look at the distribution printed above it", not "tune until green".
Rating scale 0–10 is auto-normalised ×10. Careers are seeded
(`--seed`, per-career derived seeds, seeded `Math.random` injected into the
module sandbox), so a balance regression is reproducible: same seed, same
100 careers.

## Screenshot plan (Playwright, headless)

Purpose: the anti-overlap rule ("UI must never overlap") and dot-name
readability can only be proven visually. Static heuristics in `qa.mjs` are a
pre-filter; this pass is the proof. Not run by `qa.mjs` — coordinator runs it
after integration, or whenever layout/CSS changes.

### Setup

- Playwright + Chromium headless. Serve the folder statically
  (`python3 -m http.server` or `file://` — must also work from `file://`,
  it is an offline single-folder game; test both if time permits).
- **Phone widths: 360×740 and 412×915** (CSS px), `deviceScaleFactor: 2`,
  `isMobile: true, hasTouch: true`. Add one 360px pass with large text
  (inject `html{font-size:125%}` or emulate text scaling) — overlap usually
  appears there first.
- Deterministic state: seed the game the same way every run (URL `?seed=` if
  supported, else pre-seed `localStorage` with a fixture save via
  `page.addInitScript` before load). Freeze the 3s decision timer for the
  decision screenshot (pause via the game's pause, or screenshot within the
  first second and assert the timer bar is visible).
- Block network (`page.route('**', …)` abort non-`file://`/localhost) and
  FAIL the pass on any external request — offline proof, not just grep.
- Output: `qa/shots/<width>/<screen>.png`, plus a contact sheet. Keep shots
  out of git if the repo prefers (`.gitignore` already exists — check before
  committing images).

### Screens to capture (both widths)

1. Character creation — country select + name input
2. Reroll dossier (parents/family/body/talent, rerolls left)
3. Baby / early childhood life event with choices
4. Primary school event; junior-high event
5. Academy event + scout/trial moment
6. Dashboard/home (rating, potential, objective, journey progress)
7. Stats/attributes tab; career history tab
8. Life event with long Indonesian text + 3–4 choices (worst case wrapping)
9. Match — vertical pitch, dots + short names visible
10. Match — horizontal pitch (toggle)
11. Match decision pause — choices + 3s timer bar, HUD not covering pitch
12. Match goal moment; counter-attack moment (opponent breaking)
13. GK match view (player is GK, dots in/near box)
14. Transfer offer / rumour screen; contract negotiation
15. National-team call-up screen
16. Injury / medical screen
17. Relationship/family screen (partner, children)
18. Veteran screen; retirement/legacy ending
19. Save export/import screen
20. Every bottom-nav tab, scrolled to the very bottom (nav must not cover
    the last row) and to the top

### Automated assertions per screen (in the Playwright script)

- No horizontal scroll: `document.documentElement.scrollWidth <= clientWidth`.
- No element overflows the viewport horizontally (bounding-box scan of
  visible elements, ignoring pitch dots/canvas internals).
- Text-over-text: pairwise intersection check for visible text-bearing
  elements (headings, buttons, labels, choice cards) — intersections beyond
  a few px FAIL with the two selectors named. Pitch dot name labels are
  checked separately: label boxes must not cover >50% of a neighbouring dot.
- Bottom nav: last content element's bottom ≤ nav top after scrolling to end.
- Tap targets ≥ 40px height for choices/buttons.
- Console errors = FAIL; external network requests = FAIL.

### Manual eyeball checklist (contact sheet, 360px first)

- Names beside dots readable, not clipped by pitch edge; player dot obvious.
- Long Indonesian names/club names wrap or ellipsise, never push panels out.
- Rating/potential bars and numbers never collide with labels.
- Decision choices fully visible without scrolling during the 3s timer.
- Dark stadium theme consistent; no beige/newspaper leftovers, no illustrated
  people, no Ramadan/reminder UI anywhere.
- Larger-text pass: same screens, no clipped buttons or stacked text.

### Sketch (coordinator adapts selectors to the integrated build)

```js
// qa/shots.mjs — NOT part of this delivery; create when running the pass.
import { chromium } from 'playwright';
const widths = [{ width: 360, height: 740 }, { width: 412, height: 915 }];
const screens = [
  ['create', async (page) => { /* fresh state */ }],
  ['dossier', async (page) => { await page.click('#rollBtn'); }],
  ['match-vertical', async (page) => { /* fixture save at debut */ }],
  ['match-decision', async (page) => { /* wait for #decisionBox visible */ }],
  // …one entry per screen above; drive via UI or fixture saves per stage
];
for (const vp of widths) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: vp, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await page.route('**/*', (r) => /^(file:|http:\/\/localhost)/.test(r.request().url()) ? r.continue() : r.abort());
  page.on('console', (m) => { if (m.type() === 'error') throw new Error(m.text()); });
  for (const [name, go] of screens) {
    await page.goto('file:///…/football-career/index.html');
    await go(page);
    const overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (overflow > 0) throw new Error(`${name} @${vp.width}: horizontal overflow ${overflow}px`);
    await page.screenshot({ path: `qa/shots/${vp.width}/${name}.png` });
  }
  await browser.close();
}
```

## Known limits of this harness

- Naming plausibility is printed for eyeballing; no algorithm can judge
  whether a name "fits" a diaspora family.
- Pacing is a model with stated assumptions, not a timed playthrough.
- Overlap heuristics cannot see rendered layout — the screenshot pass can.
- Balance numbers are only as real as the database behind them; rerun after
  `db.js` integration and after any rating/transfer tuning.
