// @vitest-environment jsdom
import { describe, it, expect } from "vitest"
import fs from "fs"
import path from "path"

import { parseMatch } from "../../content-scripts/match_analyzer/parser.js"
import { squadLookups, resolveIdLessRefs } from "../../content-scripts/match_analyser.js"
import { eventTypes, createOpportunity, createPhase, stepKinds } from "../../content-scripts/match_analyzer/model.js"
import { skillBandForValue, reportBandForLabel, performanceDifference, positioningRank } from "../../content-scripts/match_analyzer/quality.js"
import { analyzePerformance, createNullSkillProvider, skillBandForSpec, isExactSpec, collectPlayers, formModifierFor } from "../../content-scripts/match_analyzer/performance.js"
import { migrateSkillsToSnapshots, addSkillSnapshot, snapshotForDate } from "../../content-scripts/shared/snapshots.js"

const fixturesDir = path.resolve(process.cwd(), "match-analyzer-guide/match-reports")
const fixtureFiles = fs.readdirSync(fixturesDir).filter(f => f.endsWith(".match"))
const SNAPSHOT_TS = "2026-11-20T10:00:00.000Z"

function loadFixture(name) {
    return fs.readFileSync(path.join(fixturesDir, name), "utf8")
}

describe("quality scales", () => {
    it("buckets exact skill values", () => {
        expect(skillBandForValue(9).shortLabel).toBe("awf")
        expect(skillBandForValue(56).shortLabel).toBe("good")
        expect(skillBandForValue(76).shortLabel).toBe("sup")
        expect(skillBandForValue(15).shortLabel).toBe("poor")
        expect(skillBandForValue(null)).toBeNull()
    })

    it("maps report labels", () => {
        expect(reportBandForLabel("Masterful").label).toBe("masterful")
        expect(reportBandForLabel("legendary").beyondSkill).toBe(true)
        expect(reportBandForLabel("nope")).toBeNull()
    })

    it("computes performance differences", () => {
        expect(performanceDifference(skillBandForValue(56), reportBandForLabel("brilliant"))).toBe(3)
        expect(performanceDifference(skillBandForValue(56), reportBandForLabel("good"))).toBe(0)
        expect(performanceDifference(skillBandForValue(56), reportBandForLabel("weak"))).toBe(-2)
        expect(performanceDifference(skillBandForValue(56), reportBandForLabel("masterful"))).toBe(5)
        expect(performanceDifference(null, reportBandForLabel("good"))).toBeNull()
    })

    it("ranks positioning", () => {
        expect(positioningRank("in perfect position", "outfield")).toBe(1)
        expect(positioningRank("out of position", "outfield")).toBe(5)
        expect(positioningRank("totally in the wrong position", "goalkeeper")).toBe(7)
        expect(positioningRank("hesitant", "outfield")).toBeNull()
    })
})

describe("over/underperformance engine", () => {
    const ownSkills = {
        Passing: 56,        // good
        "Ball Control": 55, // good
        "Aerial Ability": 27, // poor
        Tackling: 13,       // awful
        Scoring: 56,        // good
        Reflex: 71,         // superb
        "Off. Pos.": 76,    // superb
    }



    function providerFor(skills, form = null) {
        return {
            getSnapshot: () => ({ skills, form, timestamp: SNAPSHOT_TS, formTimestamp: SNAPSHOT_TS }),
        }
    }

    function stepWith(kind, actor, quality, extra = {}) {
        return { kind, actor, actors: [actor], quality, ...extra }
    }

    function eventWith(...steps) {
        const phase = createPhase("MIDFIELD")
        phase.steps.push(...steps)
        const opportunity = createOpportunity({ minute: 1, team: "X" })
        opportunity.phases.push(phase)
        return opportunity
    }

    it("counts over, on par and under per action type", () => {
        const provider = providerFor(ownSkills)
        const events = [
            eventWith(
                stepWith(stepKinds.PASS, { id: "1", name: "A" }, "brilliant"),   // good skill, +3
                stepWith(stepKinds.RECEPTION, { id: "1", name: "A" }, "weak"),   // good skill, -2
                stepWith(stepKinds.TACKLE, { id: "1", name: "A" }, "awful"),      // awful skill, 0
                stepWith(stepKinds.SHOT, { id: "2", name: "B" }, "masterful"),   // beyond skill, counts as over
            ),
        ]

        const players = analyzePerformance(events, provider)
        expect(players.length).toBe(2)

        const a = players.find(p => p.name === "A")
        expect(a.actions.PASS).toMatchObject({ over: 1, expected: 0, under: 0, approx: 0 })
        expect(a.actions["RECEPTION|ground"]).toMatchObject({ over: 0, expected: 0, under: 1, approx: 0 })
        expect(a.actions["TACKLE|ground"]).toMatchObject({ over: 0, expected: 1, under: 0, approx: 0 })
        expect(a.totals).toEqual({ over: 1, expected: 1, under: 1, approx: 0, evaluations: ["brilliant", "weak", "awful"] })

        const b = players.find(p => p.name === "B")
        expect(b.actions.SHOT).toMatchObject({ over: 1, expected: 0, under: 0, approx: 0 })
    })

    it("labels each action with its skill, variant and precise skill value", () => {
        const provider = providerFor(ownSkills)
        const a = { id: "1", name: "A" }
        const events = [
            eventWith(
                stepWith(stepKinds.PASS, a, "good", { passTypes: ["high"] }),
                stepWith(stepKinds.RECEPTION, a, "weak"),
                stepWith(stepKinds.TACKLE, a, "awful"),
            ),
            eventWith(
                stepWith(stepKinds.PASS, a, "good", { passTypes: ["low"] }),
                stepWith(stepKinds.RECEPTION, a, "good"),
                stepWith(stepKinds.TACKLE, a, "awful"),
                stepWith(stepKinds.SHOT, a, "good"),
            ),
        ]

        const [player] = analyzePerformance(events, provider)
        expect(player.actions["RECEPTION|aerial"]).toMatchObject({ kind: "RECEPTION", variant: "aerial", skill: "Aerial Ability", skillValue: 27 })
        expect(player.actions["TACKLE|aerial"]).toMatchObject({ kind: "TACKLE", variant: "aerial", skill: "Aerial Ability" })
        expect(player.actions["RECEPTION|ground"]).toMatchObject({ kind: "RECEPTION", variant: "ground", skill: "Ball Control", skillValue: 55 })
        expect(player.actions["TACKLE|ground"]).toMatchObject({ kind: "TACKLE", variant: "ground", skill: "Tackling" })
        expect(player.actions.SHOT).toMatchObject({ kind: "SHOT", variant: null, skill: "Scoring", skillValue: 56 })
        expect(player.actions.PASS).toMatchObject({ kind: "PASS", variant: null, skill: "Passing" })
    })

    it("judges high balls against aerial skill and low balls against ground skills", () => {
        const provider = providerFor(ownSkills)
        const a = { id: "1", name: "A" }
        const events = [
            eventWith(
                // High pass: reception and tackle go against Aerial Ability (poor, rank 1).
                stepWith(stepKinds.PASS, a, "good", { passTypes: ["high"] }),
                stepWith(stepKinds.RECEPTION, a, "weak"),    // poor skill, +1 (weak is one band above poor)
                stepWith(stepKinds.TACKLE, a, "awful"),      // poor skill, -1
            ),
            eventWith(
                // Low pass: reception against Ball Control (good), tackle against Tackling (awful).
                stepWith(stepKinds.PASS, a, "good", { passTypes: ["low"] }),
                stepWith(stepKinds.RECEPTION, a, "good"),    // 0
                stepWith(stepKinds.TACKLE, a, "awful"),      // 0
            ),
        ]

        const [player] = analyzePerformance(events, provider)
        expect(player.actions["RECEPTION|aerial"]).toMatchObject({ over: 1, expected: 0, under: 0, approx: 0 })
        expect(player.actions["TACKLE|aerial"]).toMatchObject({ over: 0, expected: 0, under: 1, approx: 0 })
        expect(player.actions["RECEPTION|ground"]).toMatchObject({ over: 0, expected: 1, under: 0, approx: 0 })
        expect(player.actions["TACKLE|ground"]).toMatchObject({ over: 0, expected: 1, under: 0, approx: 0 })
    })

    it("does not judge assistance", () => {
        const provider = providerFor(ownSkills)
        const events = [
            eventWith(stepWith("ASSISTANCE", { id: "1", name: "A" }, "brilliant")),
        ]
        expect(analyzePerformance(events, provider)).toEqual([])
    })

    it("skips players without exact skills and unmapped/unqualified steps", () => {
        const provider = { getSnapshot: (id) => (id === "1" ? { skills: ownSkills, form: null, timestamp: SNAPSHOT_TS } : null) }
        const events = [
            eventWith(
                stepWith(stepKinds.PASS, { id: "2", name: "Opponent" }, "brilliant"),
                stepWith(stepKinds.PASS, { id: "1", name: "A" }, null),          // no quality
                stepWith(stepKinds.CONTROL, { id: "1", name: "A" }, "good"),     // no skill mapping
                stepWith(stepKinds.PASS, { id: "1", name: "A" }, "good"),
            ),
        ]

        const players = analyzePerformance(events, provider)
        expect(players.length).toBe(1)
        expect(players[0].totals).toEqual({ over: 0, expected: 1, under: 0, approx: 0, evaluations: ["good"] })
    })

    it("returns nothing when the provider knows nobody", () => {
        const events = [eventWith(stepWith(stepKinds.PASS, { id: "1", name: "A" }, "good"))]
        expect(analyzePerformance(events, createNullSkillProvider())).toEqual([])
    })

    it("judges a whole fixture when a provider is connected", () => {
        const provider = providerFor(ownSkills)
        const { events } = parseMatch(loadFixture("2026.11.20.madfighters.match"))
        const players = analyzePerformance(events, provider)

        expect(players.length).toBeGreaterThan(0)
        for (const player of players) {
            const { over, expected, under } = player.totals
            expect(over + expected + under).toBeGreaterThan(0)
        }
    })

    it("resolves skill specs of every shape to a band", () => {
        // Exact number.
        expect(skillBandForSpec(56).shortLabel).toBe("good")
        expect(skillBandForSpec({ value: 56, exact: true }).shortLabel).toBe("good")
        // Denomination class index as saved from the player page for hidden
        // skills (denom4 = 4th denomination = decent).
        expect(skillBandForSpec({ denom: 4, approx: "dec", exact: false }).shortLabel).toBe("dec")
        expect(skillBandForSpec({ denom: 5, approx: "good", exact: false }).shortLabel).toBe("good")
        // Textual approximation only.
        expect(skillBandForSpec({ approx: "exc" }).shortLabel).toBe("exc")
        expect(skillBandForSpec(null)).toBeNull()
    })

    it("recognises exact and approximate skill specs", () => {
        expect(isExactSpec(56)).toBe(true)
        expect(isExactSpec({ value: 56, exact: true })).toBe(true)
        expect(isExactSpec({ denom: 4, approx: "dec" })).toBe(false)
        expect(isExactSpec({ approx: "exc" })).toBe(false)
    })

    it("judges from textual approximations and marks those counts as approximate", () => {
        const approxSkills = {
            Passing: { denom: 4, approx: "dec", exact: false },   // decent (midpoint 44.5)
            Tackling: { approx: "exc", exact: false },            // excellent (midpoint 64.5)
        }
        const provider = providerFor(approxSkills)
        const events = [
            eventWith(
                stepWith(stepKinds.PASS, { id: "1", name: "A" }, "brilliant"),  // decent skill, +4
                stepWith(stepKinds.TACKLE, { id: "1", name: "A" }, "weak"),     // excellent skill, -4
            ),
        ]

        const [player] = analyzePerformance(events, provider)
        expect(player.actions.PASS).toMatchObject({ over: 1, expected: 0, under: 0, approx: 1 })
        expect(player.actions["TACKLE|ground"]).toMatchObject({ over: 0, expected: 0, under: 1, approx: 1 })
        expect(player.actions.PASS.skillValue).toBeNull()
        expect(player.actions.PASS.skillApprox).toBe("dec")
        expect(player.actions.PASS.skillEffective).toBeNull()
        expect(player.actions.PASS.skillEffectiveApprox).toBe("dec") // 44.5 + 4 = 48.5, still decent
        expect(player.totals).toEqual({ over: 1, expected: 0, under: 1, approx: 2, evaluations: ["brilliant", "weak"] })
    })

    it("judges hidden opponent skills saved as denomination indices", () => {
        // The exact shape parseSkillsTable produces for players whose skill
        // numbers are not revealed.
        const hiddenSkills = {
            "Ball Control": { denom: 5, approx: "good", exact: false },
            Tackling: { denom: 2, approx: "poor", exact: false },
        }
        const provider = providerFor(hiddenSkills, { value: 7, description: "Superb" }) // +4
        const events = [
            eventWith(
                stepWith(stepKinds.RECEPTION, { id: "1", name: "Opponent" }, "good"),   // good skill (+4 → still good)
                stepWith(stepKinds.TACKLE, { id: "1", name: "Opponent" }, "awful"),     // poor skill (+4 → weak)
            ),
        ]

        const [player] = analyzePerformance(events, provider)
        expect(player.actions["RECEPTION|ground"]).toMatchObject({ expected: 1, approx: 1, skillApprox: "good" })
        expect(player.actions["RECEPTION|ground"].skillEffectiveApprox).toBe("good")
        expect(player.actions["TACKLE|ground"]).toMatchObject({ under: 1, approx: 1, skillApprox: "poor" })
        expect(player.actions["TACKLE|ground"].skillEffectiveApprox).toBe("poor") // 22 + 4 = 26, still poor
    })

    it("reads team attribution exclusively from the squads", () => {
        const provider = providerFor(ownSkills)
        const phase = createPhase("MIDFIELD")
        phase.steps.push(
            stepWith(stepKinds.PASS, { id: "1", name: "A" }, "good"),
            stepWith(stepKinds.TACKLE, { id: "2", name: "B" }, "good"),
        )
        const opportunity = createOpportunity({ minute: 1, team: "Team X" })
        opportunity.phases.push(phase)

        // Even a defender acting against the opportunity team is labeled by
        // the squads, not by the report's event structure.
        const players = analyzePerformance([opportunity], provider, { 1: "Team X", 2: "Team Y" })
        expect(players.find(p => p.id === "1").team).toBe("Team X")
        expect(players.find(p => p.id === "2").team).toBe("Team Y")

        // Nobody in the squads -> no team label.
        const unattributed = analyzePerformance([opportunity], provider)
        expect(unattributed.find(p => p.id === "1").team).toBeNull()
        expect(unattributed.find(p => p.id === "2").team).toBeNull()
    })

    it("applies the form modifier from the player snapshot", () => {
        const a = { id: "1", name: "A" }
        const events = [eventWith(stepWith(stepKinds.TACKLE, a, "awful"))]

        // No form stored: no modifier, awful skill vs awful report = on par.
        expect(analyzePerformance(events, providerFor(ownSkills))[0].actions["TACKLE|ground"])
            .toMatchObject({ expected: 1, formModifier: 0 })

        // Superb form (+4) pushes Tackling 13 into poor (17): the awful
        // report is one band under.
        expect(analyzePerformance(events, providerFor(ownSkills, "superb"))[0].actions["TACKLE|ground"])
            .toMatchObject({ under: 1, form: "superb", formModifier: 4 })

        // Form as saved from the player page: { value, description }.
        expect(analyzePerformance(events, providerFor(ownSkills, { value: 70, description: "Superb" }))[0].actions["TACKLE|ground"])
            .toMatchObject({ under: 1, form: "Superb" })

        // Awful form (-4) cannot push below 0: stays in the awful band.
        expect(analyzePerformance(events, providerFor(ownSkills, "awful"))[0].actions["TACKLE|ground"])
            .toMatchObject({ expected: 1 })
    })

    it("resolves stored form entries to modifiers", () => {
        expect(formModifierFor("awesome")).toBe(6)
        expect(formModifierFor("superb")).toBe(4)
        expect(formModifierFor("Awful")).toBe(-4)
        expect(formModifierFor({ value: 70, description: "Superb" })).toBe(4)
        expect(formModifierFor({ description: "brilliant" })).toBe(5)
        expect(formModifierFor({ value: 70 })).toBe(4)      // skill-scale value 70 = superb band
        expect(formModifierFor({ value: 7 })).toBe(4)       // denomination index 7 = superb (as saved by the player page)
        expect(formModifierFor(null)).toBe(0)
        expect(formModifierFor("unknown")).toBe(0)
    })

    it("records the report evaluations and positions per player", () => {
        const provider = providerFor(ownSkills)
        const lm = { id: "1", name: "A", position: "LM" }
        const rm = { id: "1", name: "A", position: "RM" }
        const events = [
            eventWith(
                stepWith(stepKinds.PASS, lm, "brilliant"),
                stepWith(stepKinds.RECEPTION, lm, "weak"),
                stepWith(stepKinds.TACKLE, lm, "awful"),
                stepWith(stepKinds.SHOT, lm, "masterful"),
            ),
            eventWith(stepWith(stepKinds.PASS, rm, "good")),
        ]

        const [player] = analyzePerformance(events, provider)
        expect(player.positions).toEqual(["LM", "RM"])
        expect(player.snapshotTimestamp).toBe(SNAPSHOT_TS)
        expect(player.actions.PASS.evaluations).toEqual(["brilliant", "good"])
        expect(player.actions["RECEPTION|ground"].evaluations).toEqual(["weak"])
        expect(player.totals.evaluations).toEqual(["brilliant", "weak", "awful", "masterful", "good"])
    })

    it("collects deduplicated players from phases and steps", () => {
        const phase = createPhase("MIDFIELD")
        phase.steps.push(
            stepWith(stepKinds.PASS, { id: "1", name: "A" }, "good"),
            stepWith("ASSISTANCE", { id: "3", name: "C" }, "good"),
        )
        const opportunity = createOpportunity({ minute: 1, team: "Team X" })
        opportunity.phases.push(phase)
        const players = collectPlayers([opportunity])
        expect(players.length).toBe(2)
        expect(players.map(p => p.id).sort()).toEqual(["1", "3"])
    })
})

describe("analysis page renderer", () => {
    // The onMessage mock's call log does not reliably persist between tests,
    // so the listener is captured the first time the module is imported.
    let analysisListener = null
    async function renderFixtureIntoPage(fixtureName, options = {}) {
        await import("../../src/analysis.js")
        if (!analysisListener) {
            analysisListener = globalThis.browser.runtime.onMessage.addListener.mock.calls[0][0]
        }
        const analysisData = parseMatch(loadFixture(fixtureName))
        analysisData.performance = analyzePerformance(
            analysisData.events,
            options.skillProvider || createNullSkillProvider(),
            {},
            options.roster || null,
        )
        if (options.theme) analysisData.theme = options.theme
        document.body.replaceChildren()
        analysisListener({ type: "render", analysisData })
    }

    it("renders parsed events into the page", async () => {
        await renderFixtureIntoPage("2026.11.20.madfighters.match")

        const text = document.body.textContent
        expect(text).toContain("Opportunity for")
        expect(text).toContain("GOAL")
        expect(document.querySelectorAll("details").length).toBe(32)
        const link = document.querySelector('a[href*="/en/player/"]')
        expect(link).not.toBeNull()

        // player filter narrows the timeline
        const input = document.querySelector("input[name=playerFilter]")
        input.value = "Horacy"
        input.dispatchEvent(new Event("input"))
        const details = document.querySelectorAll("#resultContainer details")
        expect(details.length).toBeGreaterThan(0)
        expect(details.length).toBeLessThan(32)
    })

    it("describes how each opportunity was resolved", async () => {
        await renderFixtureIntoPage("2026.11.20.madfighters.match")

        const summaries = [...document.querySelectorAll("#resultContainer details > summary")].map(s => s.textContent)
        const goalSummary = summaries.find(s => s.includes("GOAL"))
        expect(goalSummary).toMatch(/scored by .+ \(.*shot.*\)/)
        const foulSummary = summaries.find(s => s.includes("foul, attack over"))
        expect(foulSummary ?? "no offensive fouls in this fixture").toBeDefined()
        const clearedSummary = summaries.find(s => s.includes("cleared —"))
        expect(clearedSummary).toMatch(/cleared by .+ \((penalty box|midfield)\)/)

        // The madfighters report has no offensive fouls; the balon report does.
        await renderFixtureIntoPage("2026.10.07.balon.match")
        const balonSummaries = [...document.querySelectorAll("#resultContainer details > summary")].map(s => s.textContent)
        const balonFoulSummary = balonSummaries.find(s => s.includes("foul, attack over"))
        expect(balonFoulSummary).toMatch(/foul by .+ \[/)
    })

    it("applies the theme probed from the game page", async () => {
        await renderFixtureIntoPage("2026.11.20.madfighters.match", {
            theme: {
                background: "rgb(18, 32, 18)",
                color: "rgb(230, 230, 210)",
                link: "rgb(150, 190, 120)",
            },
        })

        const style = document.getElementById("theme-overrides")
        expect(style).not.toBeNull()
        expect(style.textContent).toContain("background-color: rgb(18, 32, 18)")
        expect(style.textContent).toContain("color: rgb(230, 230, 210)")
        expect(style.textContent).toContain("a { color: rgb(150, 190, 120)")
    })

    it("renders the performance tab according to skill availability", async () => {
        function switchToPerformanceTab() {
            const tabs = [...document.querySelectorAll(".ma-tab-button")]
            expect(tabs.length).toBe(2)
            tabs[1].click()
            return document.getElementById("performancePane")
        }

        await renderFixtureIntoPage("2026.11.20.madfighters.match")
        expect(switchToPerformanceTab().textContent)
            .toContain("No skill data in the database yet")

        const provider = {
            getSnapshot: () => ({
                skills: { Passing: 56, "Ball Control": 55, "Aerial Ability": 27, Tackling: 13, Scoring: 56, Reflex: 71, "Off. Pos.": 76 },
                form: { value: 70, description: "Superb" },
                timestamp: SNAPSHOT_TS,
                formTimestamp: SNAPSHOT_TS,
            }),
        }
        await renderFixtureIntoPage("2026.11.20.madfighters.match", { skillProvider: provider })

        const pane = switchToPerformanceTab()
        // One expandable entry per player.
        const playerEntries = [...pane.querySelectorAll("details.performancePlayer")]
        expect(playerEntries.length).toBeGreaterThan(0)
        const entry = playerEntries[0]
        const summary = entry.querySelector("summary").textContent
        expect(summary).toMatch(/\d+ over — \d+ on par — \d+ under/)
        // Position(s) played in the report, including swaps ("LM/RM").
        expect(summary).toMatch(/\(\w+(\/\w+)?\)/)
        // Hover tooltip shows which snapshot dates were used.
        expect(entry.title).toMatch(/Skill snapshot from/)
        expect(entry.title).toMatch(SNAPSHOT_TS)

        // Expanding shows per-action rows with the responsible skill.
        entry.open = true
        const table = entry.querySelector("table.performanceTable")
        expect(table).not.toBeNull()
        const headerCells = [...table.querySelectorAll("th")].map(th => th.textContent)
        expect(headerCells).toEqual(["Action", "Skill", "Over", "On par", "Under", "Evaluations"])
        expect(table.textContent).toMatch(/Reception \(aerial\)/)
        expect(table.textContent).toMatch(/Aerial Ability \d+/)
        // Effective value with the base + form modifier breakdown.
        expect(table.textContent).toMatch(/Ball Control 59 \(55\+4 from Superb form\)/)
        // Report evaluations for the action, e.g. "sup, good, dec".
        expect(table.textContent).toMatch(/(sup|good|dec)/)

        // Every lineup player appears even without judged actions, marked
        // with 0; players without skill data say so explicitly.
        const roster = [
            { id: "9", name: "Opponent One", team: "Fc Madfighters", position: "CB" },
            { id: "10", name: "Opponent Two", team: "Legion Lublin F.C.", position: "DM" },
        ]
        await renderFixtureIntoPage("2026.11.20.madfighters.match", { skillProvider: provider, roster })
        const completePane = switchToPerformanceTab()
        const zeroEntries = [...completePane.querySelectorAll("details.performancePlayer > summary")]
            .map(s => s.textContent)
            .filter(text => text.includes("0 actions in the report"))
        expect(zeroEntries.length).toBe(2)
        expect(zeroEntries[0]).toContain("Opponent One (CB)")
        expect(completePane.textContent).not.toMatch(/No skill data yet/)

        await renderFixtureIntoPage("2026.11.20.madfighters.match", { roster })
        const emptyPane = switchToPerformanceTab()
        expect(emptyPane.textContent).toMatch(/No skill data yet: Opponent One/)
        expect(emptyPane.textContent).toMatch(/No skill data yet: Opponent Two/)
    })
})

describe("skill snapshots", () => {
    it("migrates the legacy flat skills fields into a snapshot list", () => {
        const record = { id: "1", name: "A", skills: { Passing: 56 }, skillsTimestamp: "2026-11-01T10:00:00.000Z" }
        migrateSkillsToSnapshots(record)

        expect(record.snapshots).toEqual([{ timestamp: "2026-11-01T10:00:00.000Z", skills: { Passing: 56 } }])
        expect(record.skills).toBeUndefined()
        expect(record.skillsTimestamp).toBeUndefined()

        // Already migrated and empty records are left alone.
        expect(migrateSkillsToSnapshots(record)).toBe(record)
        expect(migrateSkillsToSnapshots({ id: "2" }).snapshots).toBeUndefined()
    })

    it("adds dated snapshots, merging the same timestamp and keeping order", () => {
        const record = { id: "1", name: "A" }
        addSkillSnapshot(record, { timestamp: "2026-11-10T10:00:00.000Z", skills: { Passing: 57 } })
        addSkillSnapshot(record, { timestamp: "2026-11-01T10:00:00.000Z", form: { value: 70, description: "Superb" } })

        expect(record.snapshots.map(s => s.timestamp)).toEqual([
            "2026-11-01T10:00:00.000Z",
            "2026-11-10T10:00:00.000Z",
        ])

        // Same timestamp is merged, not duplicated.
        addSkillSnapshot(record, { timestamp: "2026-11-10T10:00:00.000Z", form: { value: 72, description: "Superb" } })
        expect(record.snapshots.length).toBe(2)
        expect(record.snapshots[1]).toEqual({
            timestamp: "2026-11-10T10:00:00.000Z",
            skills: { Passing: 57 },
            form: { value: 72, description: "Superb" },
        })

        // Nothing to store: no new snapshot.
        addSkillSnapshot(record, { timestamp: "2026-11-12T10:00:00.000Z" })
        expect(record.snapshots.length).toBe(2)
    })

    it("picks the snapshots closest to the match date", () => {
        const record = {
            id: "1",
            name: "A",
            snapshots: [
                { timestamp: "2026-11-01T10:00:00.000Z", skills: { Passing: 50 }, form: { value: 60, description: "Excellent" } },
                { timestamp: "2026-11-20T10:00:00.000Z", skills: { Passing: 61 }, form: { value: 70, description: "Superb" } },
            ],
        }

        // Match between the two snapshots: closer wins, per attribute.
        expect(snapshotForDate(record, "2026-11-05T00:00:00.000Z").skills).toEqual({ Passing: 50 })
        expect(snapshotForDate(record, "2026-11-19T00:00:00.000Z").skills).toEqual({ Passing: 61 })
        expect(snapshotForDate(record, "2026-11-19T00:00:00.000Z").form).toEqual({ value: 70, description: "Superb" })

        // No match date: the latest dated snapshot wins.
        const undated = snapshotForDate(record)
        expect(undated.skills).toEqual({ Passing: 61 })

        // Legacy flat records still resolve.
        expect(snapshotForDate({ skills: { Passing: 56 }, skillsTimestamp: "2026-11-01T10:00:00.000Z" }, "2026-11-14T00:00:00.000Z"))
            .toMatchObject({ skills: { Passing: 56 }, timestamp: "2026-11-01T10:00:00.000Z" })

        // No data at all.
        expect(snapshotForDate({ id: "2" })).toBeNull()
        expect(snapshotForDate(null)).toBeNull()
    })
})

describe("whole-match parsing", () => {
    it("parses every fixture with no unknown lines or blocks", () => {
        const problems = []
        for (const file of fixtureFiles) {
            const { warnings } = parseMatch(loadFixture(file))
            if (warnings.length > 0) {
                problems.push({ file, warnings })
            }
        }
        expect(problems).toEqual([])
    })

    it("parses the madfighters report correctly", () => {
        const { events, teams } = parseMatch(loadFixture("2026.11.20.madfighters.match"))

        expect(teams.sort()).toEqual(["Fc Madfighters", "Legion Lublin F.C."])

        const opportunities = events.filter(e => e.type === eventTypes.OPPORTUNITY)
        expect(opportunities.length).toBe(32)

        const goals = opportunities.filter(o => o.outcome === "GOAL")
        expect(goals.length).toBe(2)
        expect(goals.map(g => g.minute).sort((a, b) => a - b)).toEqual([58, 78])

        const goal = goals.find(g => g.minute === 58)
        expect(goal.shooter.name).toBe("Horacy Jędryka")
        expect(goal.goalkeeper.name).toBe("Benjamin Rantanen")
        expect(goal.scoreAfter).toEqual([1, 0])

        const tired = events.filter(e => e.type === eventTypes.TIRED)
        const veryTired = events.filter(e => e.type === eventTypes.VERY_TIRED)
        expect(tired.length).toBeGreaterThan(10)
        expect(veryTired.length).toBeGreaterThan(5)

        const orders = events.filter(e => e.type === eventTypes.ORDER)
        const substitution = orders.find(o => o.orderType === "SUBSTITUTION")
        expect(substitution.playerIn.name).toBe("Vladeta Muškinja")
        expect(substitution.playerOut.name).toBe("Orry Neeleman")
        expect(substitution.team).toBe("Fc Madfighters")
        // ISOLATE orders are written as "Isolate Player - ..." without a team.
        expect(orders.filter(o => o.orderType !== "ISOLATE").every(o => o.team)).toBe(true)
        expect(tired.every(e => e.team)).toBe(true)

        const counterAttackPhases = opportunities.flatMap(o => o.phases)
            .filter(p => p.type === "COUNTER_ATTACK")
        expect(counterAttackPhases.length).toBe(2)
    })

    it("resolves pass targets in every fixture", () => {
        const problems = []
        for (const file of fixtureFiles) {
            const { events } = parseMatch(loadFixture(file))
            for (const event of events) {
                for (const phase of event.phases || []) {
                    for (const step of phase.steps || []) {
                        if (step.kind !== "PASS") continue
                        if (!step.actors[1] || !step.actors[1].name) {
                            problems.push({ file, minute: event.minute, step })
                        }
                    }
                }
            }
        }
        expect(problems).toEqual([])
    })

    it("parses pass targets from the balon report", () => {
        const { events } = parseMatch(loadFixture("2026.10.07.balon.match"))
        const minute5 = events.find(e => e.type === eventTypes.OPPORTUNITY && e.minute === 5)
        const midfield = minute5.phases.find(p => p.type === "MIDFIELD")
        const pass = midfield.steps.find(s => s.kind === "PASS")
        expect(pass.actors[0].name).toBe("Bonifacio Felici")
        expect(pass.actors[1].name).toBe("Boguchwał Węgrzyniak")
    })

    it("parses the camisa shootout", () => {
        const { events } = parseMatch(loadFixture("2026.11.06.camisa.match"))

        // The shootout ends mathematically decided after round 4 (4-2): 4 rounds, 8 kicks.
        const rounds = events.filter(e => e.type === eventTypes.SHOOTOUT_ROUND)
        expect(rounds.map(r => r.round)).toEqual([1, 2, 3, 4])

        const kicks = events.filter(e => e.type === eventTypes.SHOOTOUT_KICK)
        expect(kicks.length).toBe(8)
        expect(kicks[0].team).toBe("Legion Lublin F.C.")
        expect(kicks[0].outcome).toBe("GOAL")
        expect(kicks[0].scoreAfter).toEqual([1, 0])
    })

    it("resolves id-less report mentions against the squads", () => {
        const { events } = parseMatch(loadFixture("2026.12.02.zebry.match"))
        // Radzim Gładki appears only in "looks tired" lines, which carry no
        // player link; the squads from the matchPlayers store know his id.
        const squads = {
            "Zdziadziałe Zebry": [{ id: "9999", name: "Radzim Gładki", position: "CB" }],
        }
        const { playerTeamsById, playerByName } = squadLookups(squads)
        const resolved = resolveIdLessRefs(events, playerByName)

        const gladkiRefs = events
            .map(e => e.player)
            .filter(ref => ref && ref.name === "Radzim Gładki")
        expect(gladkiRefs.length).toBeGreaterThan(0)
        for (const ref of gladkiRefs) {
            expect(ref.id).toBe("9999")
        }
        expect(resolved).not.toContain("Radzim Gładki") // resolved via the squads
        expect(resolved.length).toBeGreaterThan(0) // nobody else is in these squads

        // Now that he has an id, he is a referenced player with a club.
        const referenced = collectPlayers(events, playerTeamsById)
        expect(referenced.find(p => p.id === "9999")).toMatchObject({ team: "Zdziadziałe Zebry" })
    })

    it("parses in-match penalties and offside endings", () => {
        const start = parseMatch(loadFixture("2026.10.30.start.match"))
        const penaltyPhases = start.events.flatMap(e => e.phases || [])
            .filter(p => p.type === "PENALTY_KICK")
        expect(penaltyPhases.length).toBeGreaterThan(0)

        const dolcan = parseMatch(loadFixture("2026.11.22.dolcan.match"))
        const offside = dolcan.events.filter(e => e.type === eventTypes.OPPORTUNITY && e.outcome === "OFFSIDE")
        expect(offside.length).toBeGreaterThan(0)
    })
})

describe("match record squads", () => {
    // analyseMatch uses the DB-backed provider unless one is passed; a
    // provider keeps these tests free of database access.
    const minimalSkills = { Passing: 56, "Ball Control": 55, Tackling: 13 }

    function providerForAll(skills) {
        return { getSnapshot: () => ({ skills, form: null, timestamp: SNAPSHOT_TS }) }
    }

    it("attributes performance players using the squads from the match record", async () => {
        const { analyseMatch } = await import("../../content-scripts/match_analyser.js")
        const squads = {
            "Fc Madfighters": [{ id: "1754307", name: "Horacy Jędryka", position: "FW" }],
            "Legion Lublin F.C.": [{ id: "1773252", name: "Diego Estanislao Alegre", position: "LM" }],
        }
        const analysisData = await analyseMatch(
            loadFixture("2026.11.20.madfighters.match"),
            providerForAll(minimalSkills),
            { squads },
        )

        expect(analysisData.performance.find(p => p.id === "1754307").team).toBe("Fc Madfighters")
        expect(analysisData.performance.find(p => p.id === "1773252").team).toBe("Legion Lublin F.C.")
    })

    it("lists every squad player, marking those without judged actions", async () => {
        const { analyseMatch } = await import("../../content-scripts/match_analyser.js")
        const squads = {
            "Fc Madfighters": [
                { id: "1754307", name: "Horacy Jędryka", position: "FW" },
                { id: "1111", name: "Bench Player", position: "GK" },
            ],
            "Legion Lublin F.C.": [{ id: "1773252", name: "Diego Estanislao Alegre", position: "LM" }],
        }
        const analysisData = await analyseMatch(
            loadFixture("2026.11.20.madfighters.match"),
            providerForAll(minimalSkills),
            { squads },
        )

        // The bench player never appears in the report but is still listed,
        // with 0 actions and his squad position.
        const bench = analysisData.performance.find(p => p.id === "1111")
        expect(bench).toBeDefined()
        expect(bench.name).toBe("Bench Player")
        expect(bench.team).toBe("Fc Madfighters")
        expect(bench.positions).toEqual(["GK"])
        expect(bench.totals.over + bench.totals.expected + bench.totals.under).toBe(0)
        expect(bench.hasSkills).toBe(true)

        // Judged players sort ahead of the zero-action entries.
        const benchIndex = analysisData.performance.indexOf(bench)
        expect(analysisData.performance.findIndex(p => p.id === "1754307")).toBeLessThan(benchIndex)

        // Without usable skills in the database the entry is flagged, so the
        // renderer can say "no skill data yet" instead of a bare 0 marker.
        const noData = await analyseMatch(
            loadFixture("2026.11.20.madfighters.match"),
            { getSnapshot: () => null },
            { squads },
        )
        expect(noData.performance.find(p => p.id === "1111").hasSkills).toBe(false)
    })

    it("finds skill data for squad players the report never mentions", async () => {
        const { analyseMatch } = await import("../../content-scripts/match_analyser.js")
        const squads = {
            "Fc Madfighters": [
                { id: "1754307", name: "Horacy Jędryka", position: "FW" },
                { id: "222222", name: "P. Albei", position: "GK" },
            ],
            "Legion Lublin F.C.": [{ id: "1773252", name: "Diego Estanislao Alegre", position: "LM" }],
        }
        // Albei is an unused substitute: no report line references him, but
        // his profile was collected and lives in the database.
        const stored = new Map([
            ["222222", {
                id: "222222",
                snapshots: [{
                    timestamp: "2026-11-25T10:00:00.000Z",
                    skills: { Reflex: 40, Positioning: 38 },
                    form: { value: 70, description: "Superb" },
                }],
            }],
        ])
        const previousSendMessage = globalThis.browser.runtime.sendMessage
        globalThis.browser.runtime.sendMessage = async (msg) =>
            msg.type === "bulkGetPlayers" ? msg.keysArray.map(id => stored.get(String(id)) || null) : null
        try {
            const analysisData = await analyseMatch(loadFixture("2026.11.20.madfighters.match"), null, { squads })
            const albei = analysisData.performance.find(p => p.id === "222222")
            expect(albei).toBeDefined()
            // Regression: the DB preload used to fetch only report-referenced
            // players, flagging unmentioned substitutes as "no skill data".
            expect(albei.hasSkills).toBe(true)
        } finally {
            globalThis.browser.runtime.sendMessage = previousSendMessage
        }
    })

    it("resolves id-less tired markers against the squads by normalized name", async () => {
        const { analyseMatch } = await import("../../content-scripts/match_analyser.js")
        // The report writes tired markers without links, and lineup names can
        // carry irregular spacing; matching must be spacing-insensitive.
        const squads = {
            "Zdziadziałe Zebry": [{ id: "9999", name: "Radzim  Gładki", position: "CB" }],
        }
        const analysisData = await analyseMatch(
            loadFixture("2026.12.02.zebry.match"),
            providerForAll(minimalSkills),
            { squads },
        )

        // The tired event's player ref gained his id, so he is referenced
        // with his club like everybody else — there is no unlinked list.
        const gladkiRefs = analysisData.events
            .map(e => e.player)
            .filter(ref => ref && ref.name && ref.name.includes("Gładki"))
        expect(gladkiRefs.length).toBeGreaterThan(0)
        for (const ref of gladkiRefs) {
            expect(ref.id).toBe("9999")
        }
        expect(analysisData.unlinkedPlayers).toBeUndefined()
    })
})

describe("id-less mention resolution", () => {
    it("resolves isolate-order targets and tired markers to ids from the squads", async () => {
        const { analyseMatch } = await import("../../content-scripts/match_analyser.js")
        const provider = { getSnapshot: () => ({ skills: { Passing: 56, "Ball Control": 55, Tackling: 13 }, form: null, timestamp: SNAPSHOT_TS }) }
        const squads = {
            "Fc Madfighters": [{ id: "1754307", name: "Horacy Jędryka", position: "FW" }],
            "Legion Lublin F.C.": [
                { id: "1773252", name: "Diego Estanislao Alegre", position: "LM" },
                { id: "1767464", name: "Boguchwał Węgrzyniak", position: "LM" },
            ],
        }
        const analysisData = await analyseMatch(loadFixture("2026.11.20.madfighters.match"), provider, { squads })

        // Węgrzyniak is judged in opportunities AND mentioned in an isolate
        // order (no team, no link) and tired markers; every mention resolves
        // to the same id, so there is no duplicate under an unknown team.
        const allRefs = analysisData.events
            .flatMap(e => [e.player, e.playerIn, e.playerOut])
            .filter(ref => ref && ref.name && ref.name.includes("Węgrzyniak"))
        expect(allRefs.length).toBeGreaterThan(0)
        for (const ref of allRefs) {
            expect(ref.id).toBe("1767464")
        }

        // He appears exactly once among the referenced players, under his club.
        const { playerTeamsById } = squadLookups(squads)
        const referenced = collectPlayers(analysisData.events, playerTeamsById)
        const wegryn = referenced.filter(p => p.id === "1767464")
        expect(wegryn.length).toBe(1)
        expect(wegryn[0].team).toBe("Legion Lublin F.C.")
        expect(analysisData.performance.find(p => p.id === "1767464").team).toBe("Legion Lublin F.C.")
    })

    it("leaves mentions unknown to the squads id-less instead of guessing", async () => {
        const { analyseMatch } = await import("../../content-scripts/match_analyser.js")
        const squads = {
            "Fc Madfighters": [{ id: "1754307", name: "Horacy Jędryka", position: "FW" }],
        }
        const analysisData = await analyseMatch(
            loadFixture("2026.11.20.madfighters.match"),
            { getSnapshot: () => null },
            { squads },
        )

        // Nobody from Legion is in the squads here: their id-less mentions
        // cannot be resolved and are reported as unresolved, never guessed.
        const unresolvedAlegre = analysisData.events
            .flatMap(e => [e.player, e.playerIn, e.playerOut])
            .some(ref => ref && ref.name && ref.name.includes("Alegre") && !ref.id)
        expect(unresolvedAlegre).toBe(true)
    })
})
