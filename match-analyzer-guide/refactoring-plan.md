# Match Analyzer Refactoring Plan

## Scope

Replace the old flat "one row per opportunity" parser in `content-scripts/match_analyser.js`
(everything below `// --------------- OLD CODE BELOW ---------------------`) and the current
`src/analysis.js` renderer with:

1. A structured parser that converts a `.match` report (HTML from the game engine) into a
   discriminated-union event model (per `match-events-data-structure-blueprint.js`).
2. A renderer on the existing extension analysis page (`src/analysis.html`) that presents
   the full event model.
3. A pluggable over/underperformance engine comparing action qualities against player skills.

Decisions already made:
- Output stays on the **existing extension page** (openAnalyzer flow stays as is).
- Old code is **deleted after parity** on the sample reports.
- Exact-skill source is **decided later**; the analyser gets a pluggable skill provider.

## Current state

| Piece | Location | Status |
|---|---|---|
| Report normalization + new event loop | `match_analyser.js` (top) | Started; loop only logs |
| Event types, tokens, phases, player helpers | `match_analyser+discovery.js` | Started; event type list incomplete |
| Blueprint of target data model | `match-analyzer-guide/match-events-data-structure-blueprint.js` | Starting point, may change |
| Sample reports | `match-analyzer-guide/match-reports/*.match` (20 files) | Test fixtures |
| Old flat parser + renderer | `match_analyser.js` (below marker), `src/analysis.js` | To be removed at the end |

Constraints: browser extension, vanilla JS ES modules, rollup build, vitest
(`src/tests/`, jsdom not yet configured), no framework.

## Phases

### Phase 0 — Test harness and fixtures

Goal: any parser change is verifiable against all 20 real reports.

- Add `jsdom` as a dev dependency; configure vitest environment (per-file
  `@vitest-environment jsdom` for parser tests so the rest of the suite keeps the stubbed
  `chrome`/`browser` setup).
- Copy the 55 `.match` files (or reference them by path) as fixtures under `src/tests/`.
  Include the special-structure files deliberately: `2026.11.06.camisa.match` (extra time +
  penalty shootout), `2026.11.22.dolcan.match` (offside endings), `2026.10.14.dolcan.match`
  (`unbelievable`/`legendary` qualities), `2026.10.30.start.match` (in-match penalty).
- Write a smoke test: `parseMatch()` runs on every fixture without throwing and without
  emitting "unknown event/line" warnings; assert expected counts (opportunities per team,
  goals, corners, cards) spot-checked against the reports.
- Golden JSON snapshots of parsed output, regenerated deliberately, reviewed on change.

### Phase 1 — Data model module

New file, e.g. `content-scripts/match_analyzer/model.js`.

- Discriminated unions:
  - `MatchEvent`: `OPPORTUNITY`, `ORDER` (subtypes: substitution, position move,
    position switch, mentality change, preferred side, middle order, corner/free-kick
    order, set captain, set kick taker, set arrow, isolate player, isolation off),
    `TIRED`, `VERY_TIRED`, `HALF_TIME`, `FULL_TIME`, `END_OF_REGULAR_PLAY`,
    `END_OF_EXTRA_TIME` (first/second), `SHOOTOUT_START`, `SHOOTOUT_ROUND`,
    `INJURY_ESCALATION`, `MATCH_FINISHED`.
  - `OpportunityPhase`: `MIDFIELD`, `PENALTY_BOX` (play building), `GOAL_ATTEMPT`,
    `LONG_SHOT`, `CORNER`, `FREE_KICK`, `COUNTER_ATTACK`, `PENALTY_KICK` (in-match
    penalty from a foul in the box), `GOAL`, `GOAL_MISS`.
- Factory functions (`createOpportunity`, `createPhase`, `createPlayerRef`) that normalize
  absent roles to `null` — never undefined/missing keys.
- ES6 getters on opportunity (`shooter`, `cornerTaker`, `primaryDefender`, `fouler`, …)
  implemented against the phase list, returning `null` when absent.
- Quality scales module (exact tables supplied — see "Quality scales" appendix):
  - Skill/form evaluation scale: `awful 0–14`, `poor 15–29`, `weak 30–39`, `decent 40–49`,
    `good 50–59`, `excellent 60–69`, `superb 70–79`, `brilliant 80–89`, `awesome 90–100`
    (short forms `awf/poor/weak/dec/good/exc/sup/bri/awe`).
  - Match report action scale: same bands up to `awesome 90–99`, then `masterful 100–109`,
    `unbelievable 110–119`, `legendary 120+`. One shared table with
    `{label, shortLabel, low, high}` per band; report-only bands flagged as such.
  - Positioning scales are ordinal and separate: outfielder (`in perfect position`,
    `ready`, `in decent position`, `close`, `out of position`) and goalkeeper
    (`in perfect spot`, `on the right spot`, `ready`, `in decent spot`, `hesitant`,
    `fooled`, `totally in the wrong position`), each with an explicit rank.

### Phase 2 — Discovery expansion

`match_analyser+discovery.js` (or its successor in `match_analyzer/`):

- Complete `getEventType`: add substitutions (`was substituted with`), position moves
  (`was moved to`), position switches (`switched position with`), tactic orders
  (`Change mentality/preferred side/middle order/corner order/free kick order`),
  personnel orders (`Set captain`, `Set corner kick taker`, `Set free kick taker`,
  `Set arrow to attacking`, `Isolate`, `Isolation set to none.`), injuries
  (`has suffered a light injury`), injury escalation (`minor injury has escalated`),
  match-flow events (`end of regular play`, `End of first/second extra time`,
  `Penalties are about to start`, `Round N`, `Match finished!`).
- Distinguish top-level events from markers that occur *inside* an opportunity
  (counter attack, corner, free kick, goal attempt, long shot, yellow card, injury).
- Keep every function pure (document in, result out); `DOMParser` stays injected, not
  constructed inside the module.

### Phase 3 — Opportunity parser

The heart of the work. One opportunity = sequence of line patterns per phase block.
Line grammar observed in the samples:

- `X attempted [type] [quality] pass to Y` (passer → receiver; `unfavored` flag;
  pass types: low/high/accurate/safe/deflect — up to two type spans per pass)
- `X made [quality] reception, Y made [quality] tackle` (receiver + defender)
- Dribble variants: `X made [quality] dribble and took control of the ball.`,
  `X made [quality] dribble attempt, Y made [quality] tackle.`
- `X got [quality] assistance, and was <positioning>` (assistant + positioning:
  `ready`/`close`/`in decent position`/`in perfect position`/`out of position`)
- `X took control of the ball`; flavor lines `X considered his options.`,
  `X was pressured to make a rushed play.` (pressure flag, no quality)
- Goal attempt: shot variants `made [quality] shot|lob shot|quick shot`, flags
  `X has a [quality] angle`, `X has one on one with the keeper.`; GK lines
  `is under a lot of pressure right now.`, `was <GK positioning>, and made [quality]
  effort to prevent goal`; GK outcomes `managed to get hold of the ball`,
  `directed ball to corner`, `intercepted the ball`, `bounced the ball back`
  (→ free ball), `could not handle the ball` (→ GOAL); miss outcomes
  `Missed the goal wide!`, `The ball bounced off the post!`, `GOAL!`
- Offside mechanic (new): `Offside trap was attempted by the defense team.` after the
  final pass, then assistant line, then `Assistant referee signaled the offside flag.`
  — opportunity ends with outcome `OFFSIDE`, no tackle line.
- In-match penalty (new): foul in the penalty box → `Penalty` marker → standard
  `Goal Attempt` (shot + GK effort + outcome).
- Endings: `cleared the ball to safety`, `sent ball to corner`, `intercepted the ball`,
  `committed a foul`, `was handed a yellow card`, pass/shot `blocked by the opponent
  player! The ball is now free!` + `X was close and took control of the ball`
- Known messy cases to cover (all present in the samples):
  - chained blocks followed by a regain (minutes 39, 78, 85, 86 in madfighters)
  - counter attack nested inside an opportunity (minutes 22, 42)
  - free kick → long shot → blocked → penalty box → goal attempt chain (minute 78)
  - tired events sharing a minute with an opportunity (minutes 43/44)
  - substitutes appearing under new positions (Vladeta Muškinja → RWB, minute 60)
  - GK ending an attack with `intercepted the ball` (minutes 34, 72)

Output: opportunity objects per the blueprint, with phases in chronological order, every
role a `{name, id, position}` ref plus quality/trajectory/positioning fields.

### Phase 4 — Whole-match assembler

New file, e.g. `content-scripts/match_analyzer/parser.js`.

- `parseMatch(reportString) → MatchReport`: teams, ordered `events[]`, score timeline,
  minutes played (may exceed 90 with extra time).
- Extra time and shootout (camisa fixture): regular-play end, two extra-time segments,
  then a shootout block — `Round N` headers, per-kick entries shaped like
  `Penalty for <team>.` + `X is preparing for penalty kick.` + standard `Goal Attempt`,
  with per-kick score lines `Home score: X Away score: Y` instead of the `[x-y]`
  bracket. Model the shootout as its own event sequence, not as opportunities.
- Post-processing passes (pure functions over the event list):
  - apply substitutions/position moves so later events show updated positions;
  - attach injuries and cards that occur inside opportunities;
  - fill `scoreAfter` on each event.
- Flip `match_analyser.js` `analyseMatch()` to call the new parser and return the new
  model (old code still present, unused, until Phase 7).

### Phase 5 — Renderer on the analysis page

Rewrite `src/analysis.js` against the new model:

- Timeline of all events (opportunities expandable to full phase sequence with roles and
  quality labels), non-opportunity events rendered compactly.
- Filters: team, event type, player involvement.
- Player links keep the current `finalwhistle.org` link-out behavior.
- Keep messaging protocol (`render` message shape changes to carry the new model).

### Phase 6 — Over/underperformance engine

Behind a `SkillProvider` interface (`getSkills(playerId) → {skillName: value} | null`),
so the storage decision can be made later without touching the analyser:

- For your own players: expected action quality = the skill value's band from the skill
  evaluation table (e.g. Passing 9 → awful, Scoring 56 → good); compare with the band of
  the quality shown in the report. Difference in bands = over/underperformance. Count per
  player and per action type (pass, reception, tackle, shot, GK effort).
- Report qualities above `awesome` (masterful, unbelievable, legendary) cannot come from
  raw skill alone (skill scale tops out at 100) — they are automatically overperformance,
  presumably driven by assistance/form. Log them distinctly rather than clamping.
- The action → skill mapping (pass→Passing, reception→Ball Control, tackle→Tackling,
  shot→Scoring, GK effort→Reflex, assistance→positioning skill) lives in one
  configurable table so it can be tuned as engine behavior is learned.
- Opponent players have no exact values: no comparison, evaluation labels only.
- Positioning descriptors are out of the over/underperformance math (they are only
  meaningful relative to the opponent's positioning, and engine randomness prevents a
  verdict). They are still parsed with ranks so the renderer can later show
  attacker-vs-defender outpositioning comparisons (nice-to-have).
- Render the counters in the analysis page (per-player table).

### Phase 7 — Parity switch and cleanup

- All 55 fixtures parse with zero unknown-line warnings; renderer covers every event type.
- Delete everything below the OLD CODE marker in `match_analyser.js`, the old flat
  fields in discovery code, and the old renderer logic in `src/analysis.js`.
- Update `content-scripts/release_notes.md`, bump version.

## Risks / open points

- Positioning descriptors are ranked ordinals now (two fixed scales, outfielder and GK);
  they do not participate in the over/underperformance math, only in optional
  attacker-vs-defender comparison views (see Phase 6).
- `skillDescriptionFromClass` in `content-scripts/utils.js` stays untouched; the new band
  tables in Phase 1 are standalone and do not modify existing utils.
- Blueprint fields not observed in the reports were dropped — the model contains only
  what the report grammar produces.
- Some reports end events with `<br>` instead of `<hr>`; normalization already handles
  this but fixture coverage must include such files.

## Appendix — Quality scales (exact, supplied by the game docs)

Skills, form, experience and other (skill evaluation scale):

| Short | Long | Low | High |
|---|---|---|---|
| awe | awesome | 90 | 100 |
| bri | brilliant | 80 | 89 |
| sup | superb | 70 | 79 |
| exc | excellent | 60 | 69 |
| good | good | 50 | 59 |
| dec | decent | 40 | 49 |
| weak | weak | 30 | 39 |
| poor | poor | 15 | 29 |
| awf | awful | 0 | 14 |

Match report values (action quality scale — superset of the above):

| Name | Low | High |
|---|---|---|
| legendary | 120 | |
| unbelievable | 110 | 119 |
| masterful | 100 | 109 |
| awesome | 90 | 99 |
| brilliant | 80 | 89 |
| superb | 70 | 79 |
| excellent | 60 | 69 |
| good | 50 | 59 |
| decent | 40 | 49 |
| weak | 30 | 39 |
| poor | 15 | 29 |
| awful | 0 | 14 |

Outfielder positioning (ordinal, best → worst):

| Rank | Name |
|---|---|
| 1 | in perfect position |
| 2 | ready |
| 3 | in decent position |
| 4 | close |
| 5 | out of position |

Goalkeeper positioning (ordinal, best → worst):

| Rank | Name |
|---|---|
| 1 | in perfect spot |
| 2 | on the right spot |
| 3 | ready |
| 4 | in decent spot |
| 5 | hesitant |
| 6 | fooled |
| 7 | totally in the wrong position |
