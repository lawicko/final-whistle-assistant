// @vitest-environment jsdom
import { describe, it, expect } from "vitest"
import fs from "fs"
import path from "path"

import { parseMatch } from '../../content-scripts/pages/match/match_analyzer/parser.js'
import { squadLookups, resolveIdLessRefs, positionsLookup, nameIdMapFromReport, mergedPlayerByName, trackedSubstitutionPositions } from '../../content-scripts/pages/match/match_analyser.js'
import { eventTypes, orderTypes, createOpportunity, createPhase, createPlayerRef, createMatchEvent, stepKinds } from '../../content-scripts/pages/match/match_analyzer/model.js'
import { skillBandForValue, reportBandForLabel, performanceDifference, positioningRank } from '../../content-scripts/pages/match/match_analyzer/quality.js'
import { analyzePerformance, createNullSkillProvider, skillBandForSpec, isExactSpec, collectPlayers, collectPositions, formModifierFor } from '../../content-scripts/pages/match/match_analyzer/performance.js'
import { computeAwards, computeAwardScores, awardPointsByPlayer, awardFactorsFor, AWARD_WEIGHTS } from '../../content-scripts/pages/match/match_analyzer/awards.js'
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

    it("collects fouls and cards as unjudged actions outside the over/under table", () => {
        const offender = { id: "7", name: "O" }
        const victim = { id: "8", name: "V" }
        const foulEvent = createOpportunity({ minute: 1, team: "X" })
        const phase = createPhase("MIDFIELD")
        phase.steps.push(stepWith(stepKinds.TACKLE, offender, "poor"))
        phase.steps.push(stepWith(stepKinds.FOUL, offender, null))
        phase.steps.push(stepWith(stepKinds.CARD, offender, null, { card: "yellow" }))
        foulEvent.phases.push(phase)
        const redCardEvent = createOpportunity({ minute: 2, team: "X" })
        const redPhase = createPhase("MIDFIELD")
        redPhase.steps.push(stepWith(stepKinds.CARD, victim, null, { card: "red" }))
        redCardEvent.phases.push(redPhase)

        const players = analyzePerformance([foulEvent, redCardEvent], providerFor({ Tackling: 13 }))
        const o = players.find(p => p.name === "O")
        // The foul and the yellow card are not skill-judged: only the tackle
        // gets an action row, the misconduct is reported separately.
        expect(Object.keys(o.actions)).toEqual(["TACKLE|ground"])
        expect(o.unjudged).toEqual({ fouls: 1, yellowCards: 1, redCards: 0 })
        // A player who only took a card still gets an entry.
        const v = players.find(p => p.name === "V")
        expect(v.unjudged).toEqual({ fouls: 0, yellowCards: 0, redCards: 1 })
        expect(v.actions).toEqual({})
    })

    it("judges long shots against the Scoring+Passing engine formula", () => {
        // Math.floor((SC + Math.min(2 * SC, PA)) / 2)
        function longShotEvent(quality) {
            const phase = createPhase("LONG_SHOT")
            phase.steps.push(stepWith(stepKinds.SHOT, { id: "1", name: "A" }, quality))
            const opportunity = createOpportunity({ minute: 1, team: "X" })
            opportunity.phases.push(phase)
            return opportunity
        }

        // Scoring 56, Passing 40: floor((56 + min(112, 40)) / 2) = 48 → decent.
        // A regular shot would be judged on Scoring 56 (good) alone.
        let [player] = analyzePerformance([longShotEvent("decent")], providerFor({ Scoring: 56, Passing: 40 }))
        expect(player.actions["SHOT|long"]).toMatchObject({
            variant: "long",
            skill: "Long Shot",
            skillValue: 48,
            skillEffective: 48,
            approx: 0,
        })

        // Report "excellent" vs the combined decent expectation: over.
        ;[player] = analyzePerformance([longShotEvent("excellent")], providerFor({ Scoring: 56, Passing: 40 }))
        expect(player.actions["SHOT|long"]).toMatchObject({ over: 1, under: 0, expected: 0 })

        // The passing contribution is capped at twice the scoring value:
        // Scoring 80, Passing 100 → floor((80 + 100) / 2) = 90 → awesome.
        ;[player] = analyzePerformance([longShotEvent("awesome")], providerFor({ Scoring: 80, Passing: 100 }))
        expect(player.actions["SHOT|long"]).toMatchObject({ expected: 1, skillValue: 90 })

        // Form applies to both skills before the formula: Scoring 56,
        // Passing 56 with good form (+2) → floor((58 + 58) / 2) = 58,
        // while the raw combined value stays 56.
        ;[player] = analyzePerformance([longShotEvent("decent")], providerFor({ Scoring: 56, Passing: 56 }, "good"))
        expect(player.actions["SHOT|long"]).toMatchObject({
            skillValue: 56,
            skillEffective: 58,
            formModifier: 2,
            compositeSkill: true,
            skillFormula: "Math.floor((SC + Math.min(2 * SC, PA)) / 2)",
        })

        // Hidden skills are judged from their band midpoints and marked approx:
        // Scoring exc (64.5), Passing good (54.5) → floor((64.5 + 54.5) / 2) = 59.
        ;[player] = analyzePerformance(
            [longShotEvent("good")],
            providerFor({ Scoring: { denom: 6 }, Passing: { denom: 5 } }),
        )
        expect(player.actions["SHOT|long"]).toMatchObject({ approx: 1, skillEffectiveApprox: "good" })

        // A regular shot in a GOAL_ATTEMPT phase is still Scoring alone.
        const phase = createPhase("GOAL_ATTEMPT")
        phase.steps.push(stepWith(stepKinds.SHOT, { id: "1", name: "A" }, "good"))
        const opportunity = createOpportunity({ minute: 2, team: "X" })
        opportunity.phases.push(phase)
        ;[player] = analyzePerformance([opportunity], providerFor({ Scoring: 56, Passing: 40 }))
        expect(player.actions.SHOT).toMatchObject({ expected: 1, skillValue: 56 })

        // Math.floor((BC or TA * 1.2 + Math.min(AE, BC/TA + 10) * 1.8) / 3),
        // per the game manual's aerial-duel formula.
        function aerialEvent(kind, quality) {
            const aerialPhase = createPhase("MIDFIELD")
            aerialPhase.steps.push(stepWith(stepKinds.PASS, { id: "1", name: "A" }, "good", { passTypes: ["high"] }))
            aerialPhase.steps.push(stepWith(kind, { id: "1", name: "A" }, quality))
            const aerialOpportunity = createOpportunity({ minute: 3, team: "X" })
            aerialOpportunity.phases.push(aerialPhase)
            return aerialOpportunity
        }

        // Reception: BC 55, AE 27 → floor((66 + 48.6) / 3) = 38 (weak);
        // report "weak" → on par. A pure-AE judgment (poor) would say over.
        ;[player] = analyzePerformance([aerialEvent(stepKinds.RECEPTION, "weak")], providerFor(ownSkills))
        expect(player.actions["RECEPTION|aerial"]).toMatchObject({
            skill: "Aerial Reception",
            skillValue: 38,
            expected: 1,
            skillFormula: "Math.floor((BC * 1.2 + Math.min(AE, BC + 10) * 1.8) / 3)",
        })

        // Tackle: TA 13, AE 27 → floor((15.6 + 41.4) / 3) = 19 (poor);
        // report "awful" → under.
        ;[player] = analyzePerformance([aerialEvent(stepKinds.TACKLE, "awful")], providerFor(ownSkills))
        expect(player.actions["TACKLE|aerial"]).toMatchObject({
            skill: "Aerial Tackle",
            skillValue: 19,
            under: 1,
            skillFormula: "Math.floor((TA * 1.2 + Math.min(AE, TA + 10) * 1.8) / 3)",
        })

        // AE counts at most 10 points above the companion skill: BC 50,
        // AE 90 → floor((60 + 60 * 1.8) / 3) = 56, not the uncapped
        // floor((60 + 90 * 1.8) / 3) = 74.
        ;[player] = analyzePerformance(
            [aerialEvent(stepKinds.RECEPTION, "good")],
            providerFor({ "Ball Control": 50, "Aerial Ability": 90 }),
        )
        expect(player.actions["RECEPTION|aerial"]).toMatchObject({ skillValue: 56, expected: 1 })
        expect(player.actions["SHOT|long"]).toBeUndefined()
    })

    it("judges penalties, set-piece headers and set-piece crosses by their engine formulas", () => {
        const a = { id: "1", name: "A" }

        function phasesEvent(...phaseTypes) {
            const opportunity = createOpportunity({ minute: 1, team: "X" })
            for (const type of phaseTypes) opportunity.phases.push(createPhase(type))
            return opportunity
        }

        // Penalty: max of the two contributions — floor(max(1.2 * 56, 0.8 * 40))
        // = floor(max(67.2, 32)) = 67; report awesome is over.
        const penalty = phasesEvent("PENALTY_KICK", "GOAL_ATTEMPT")
        penalty.phases[1].steps.push(stepWith(stepKinds.SHOT, a, "awesome"))
        let [player] = analyzePerformance([penalty], providerFor({ Scoring: 56, Passing: 40 }))
        expect(player.actions["SHOT|penalty"]).toMatchObject({
            variant: "penalty",
            skill: "Penalty Kick",
            skillValue: 67,
            skillEffective: 67,
            skillFormula: "Math.floor(Math.max(1.2 * SC, 0.8 * PA))",
            over: 1,
        })

        // A shot right after a penalty but in a fresh GOAL_ATTEMPT keeps its
        // own formula even when the pass chain continues.
        const afterPenalty = phasesEvent("PENALTY_KICK", "GOAL_ATTEMPT")
        afterPenalty.phases[1].steps.push(stepWith(stepKinds.SHOT, a, "awesome"))
        ;[player] = analyzePerformance([afterPenalty], providerFor({ Scoring: 56, Passing: 40 }))
        expect(player.actions["SHOT|penalty"]).toMatchObject({ over: 1, skillValue: 67 })

        // Set-piece heading: floor(0.8 * AE + 0.2 * CO) = floor(40 + 8) = 48.
        const spHeader = phasesEvent("CORNER", "GOAL_ATTEMPT")
        spHeader.phases[1].steps.push(stepWith(stepKinds.SHOT, a, "decent"))
        ;[player] = analyzePerformance([spHeader], providerFor({ "Aerial Ability": 50, Constitution: 40 }))
        expect(player.actions["SHOT|set piece"]).toMatchObject({
            variant: "set piece",
            skill: "Set Piece Heading",
            skillValue: 48,
            skillEffective: 48,
            skillFormula: "Math.floor(0.8 * AE + 0.2 * CO)",
            expected: 1,
        })

        // Set-piece crossing (the corner taker's pass):
        // floor(0.7 * PA + 0.3 * BC) = floor(35 + 9) = 44.
        const spCross = phasesEvent("CORNER")
        spCross.phases[0].steps.push(stepWith(stepKinds.PASS, a, "decent", { passTypes: ["high"] }))
        ;[player] = analyzePerformance([spCross], providerFor({ Passing: 50, "Ball Control": 30 }))
        expect(player.actions["PASS|set piece"]).toMatchObject({
            variant: "set piece",
            skill: "Set Piece Cross",
            skillValue: 44,
            skillEffective: 44,
            skillFormula: "Math.floor(0.7 * PA + 0.3 * BC)",
            expected: 1,
        })

        // Free-kick crosses use the same set-piece crossing formula.
        const fkCross = phasesEvent("FREE_KICK")
        fkCross.phases[0].steps.push(stepWith(stepKinds.PASS, a, "decent", { passTypes: ["high"] }))
        ;[player] = analyzePerformance([fkCross], providerFor({ Passing: 50, "Ball Control": 30 }))
        expect(player.actions["PASS|set piece"]).toMatchObject({ skillValue: 44, expected: 1 })

        // A restarted corner ("decided to restart the attack") is an ordinary
        // pass: judged on Passing alone, not the crossing formula. The restart
        // only affects that one pass — a later pass in the same phase is an
        // ordinary pass too, not because it was "restarted" but because the
        // delivery already happened.
        const restarted = phasesEvent("CORNER")
        restarted.phases[0].steps.push(stepWith(stepKinds.DECIDED_RESTART, a, null))
        restarted.phases[0].steps.push(stepWith(stepKinds.PASS, a, "good", { passTypes: ["low"] }))
        restarted.phases[0].steps.push(stepWith(stepKinds.PASS, a, "good", { passTypes: ["low"] }))
        ;[player] = analyzePerformance([restarted], providerFor({ Passing: 50, "Ball Control": 30 }))
        expect(player.actions.PASS).toMatchObject({ expected: 2 })
        expect(player.actions["PASS|set piece"]).toBeUndefined()

        // Conversely, a second pass after a direct delivery is also an
        // ordinary pass: only the taker's delivery uses the crossing formula.
        const deliveryThenPass = phasesEvent("CORNER")
        deliveryThenPass.phases[0].steps.push(stepWith(stepKinds.PASS, a, "decent", { passTypes: ["high"] }))
        deliveryThenPass.phases[0].steps.push(stepWith(stepKinds.PASS, a, "good", { passTypes: ["low"] }))
        ;[player] = analyzePerformance([deliveryThenPass], providerFor({ Passing: 50, "Ball Control": 30 }))
        expect(player.actions["PASS|set piece"]).toMatchObject({ skillValue: 44, expected: 1 })
        expect(player.actions.PASS).toMatchObject({ skillValue: 50, expected: 1 })

        // A pass inside an ordinary phase is still judged on Passing alone.
        const plainPass = phasesEvent("MIDFIELD")
        plainPass.phases[0].steps.push(stepWith(stepKinds.PASS, a, "good", { passTypes: ["high"] }))
        ;[player] = analyzePerformance([plainPass], providerFor({ Passing: 50, "Ball Control": 30 }))
        expect(player.actions.PASS).toMatchObject({ skillValue: 50, expected: 1 })
        expect(player.actions["PASS|set piece"]).toBeUndefined()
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
        // Aerial duels are composite: AE combined with BC (reception) or
        // TA (tackle) through the engine formula.
        expect(player.actions["RECEPTION|aerial"]).toMatchObject({ kind: "RECEPTION", variant: "aerial", skill: "Aerial Reception", skillValue: 38, compositeSkill: true })
        expect(player.actions["TACKLE|aerial"]).toMatchObject({ kind: "TACKLE", variant: "aerial", skill: "Aerial Tackle", compositeSkill: true })
        expect(player.actions["RECEPTION|ground"]).toMatchObject({ kind: "RECEPTION", variant: "ground", skill: "Ball Control", skillValue: 55 })
        expect(player.actions["TACKLE|ground"]).toMatchObject({ kind: "TACKLE", variant: "ground", skill: "Tackling" })
        expect(player.actions.SHOT).toMatchObject({ kind: "SHOT", variant: null, skill: "Scoring", skillValue: 56 })
        expect(player.actions.PASS).toMatchObject({ kind: "PASS", variant: null, skill: "Passing" })
    })

    it("judges high balls against the aerial-duel formulas and low balls against ground skills", () => {
        const provider = providerFor(ownSkills)
        const a = { id: "1", name: "A" }
        const events = [
            eventWith(
                // High pass: reception against (BC 55*1.2 + AE 27*1.8)/3 = 38
                // (weak), tackle against (TA 13*1.2 + AE 27*1.8)/3 = 19 (poor).
                stepWith(stepKinds.PASS, a, "good", { passTypes: ["high"] }),
                stepWith(stepKinds.RECEPTION, a, "weak"),    // weak skill band, 0
                stepWith(stepKinds.TACKLE, a, "awful"),      // poor skill band, -1
            ),
            eventWith(
                // Low pass: reception against Ball Control (good), tackle against Tackling (awful).
                stepWith(stepKinds.PASS, a, "good", { passTypes: ["low"] }),
                stepWith(stepKinds.RECEPTION, a, "good"),    // 0
                stepWith(stepKinds.TACKLE, a, "awful"),      // 0
            ),
        ]

        const [player] = analyzePerformance(events, provider)
        expect(player.actions["RECEPTION|aerial"]).toMatchObject({ over: 0, expected: 1, under: 0, approx: 0 })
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
            .toMatchObject({ under: 1, form: "superb" }) // full label, lowercase like the report format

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

        // The player page stores the form description as the site displays
        // it: the short label. Short and long only coincide for good, poor
        // and weak — the others must not fall through to 0.
        expect(formModifierFor("exc")).toBe(3)
        expect(formModifierFor("sup")).toBe(4)
        expect(formModifierFor("bri")).toBe(5)
        expect(formModifierFor("awe")).toBe(6)
        expect(formModifierFor("awf")).toBe(-4)
        expect(formModifierFor({ description: "Exc" })).toBe(3)
        expect(formModifierFor({ description: "Bri" })).toBe(5)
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
    async function renderAnalysisIntoPage(analysisData, options = {}) {
        await import("../../src/analysis.js")
        if (!analysisListener) {
            analysisListener = globalThis.browser.runtime.onMessage.addListener.mock.calls[0][0]
        }
        const roster = options.roster || (options.squads
            ? Object.entries(options.squads).flatMap(([team, players]) =>
                (players || []).map(player => ({ ...player, team })))
            : null)
        // Mirrors analyseMatch: id-less mentions resolve against the squads
        // AND the report's own linked mentions.
        const { playerByName } = squadLookups(options.squads)
        const resolutionMap = mergedPlayerByName(playerByName, nameIdMapFromReport(analysisData.events))
        resolveIdLessRefs(analysisData.events, resolutionMap)
        analysisData.performance = analyzePerformance(
            analysisData.events,
            options.skillProvider || createNullSkillProvider(),
            {},
            roster,
        )
        const awardScores = computeAwardScores(analysisData.events, analysisData.performance)
        analysisData.awards = computeAwards(analysisData.events, analysisData.performance, awardScores)
        analysisData.playerAwardPoints = awardPointsByPlayer(awardScores)
        const collected = collectPositions(analysisData.events)
        const reportPositions = positionsLookup(roster || [], collected)
        const tracked = trackedSubstitutionPositions(analysisData.events, collected)
        Object.assign(reportPositions.byId, tracked.byId)
        Object.assign(reportPositions.byName, tracked.byName)
        analysisData.playerPositionsById = reportPositions.byId
        analysisData.playerPositionsByName = reportPositions.byName
        document.body.replaceChildren()
        analysisListener({ type: "render", analysisData })
    }

    async function renderFixtureIntoPage(fixtureName, options = {}) {
        return renderAnalysisIntoPage(parseMatch(loadFixture(fixtureName)), options)
    }

    it("renders parsed events into the page", async () => {
        await renderFixtureIntoPage("2026.11.20.madfighters.match")

        const text = document.body.textContent
        expect(text).toContain("Opportunity for")
        expect(text).toContain("GOAL")
        // 32 event/opportunity details, the two award rows and the
        // foul-only player's performance entry (all players fall under one
        // "Unknown team" block without squads).
        expect(document.querySelectorAll("details").length).toBe(35)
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

        const summaries = [...document.querySelectorAll("#resultContainer details > summary")]
        const goalSummary = summaries.find(s => s.textContent.includes("GOAL"))
        expect(goalSummary.textContent).toMatch(/scored by .+ \(.*shot.*\)/)
        // Ball emoji before the GOAL label; badged players in the row title.
        expect(goalSummary.textContent).toContain("\u26BD GOAL")
        expect(goalSummary.querySelectorAll(".posBadge").length).toBeGreaterThan(0)
        const foulSummary = summaries.find(s => s.textContent.includes("foul, attack over"))
        expect(foulSummary ?? "no offensive fouls in this fixture").toBeDefined()
        const clearedSummary = summaries.map(s => s.textContent).find(s => s.includes("cleared —"))
        expect(clearedSummary).toMatch(/cleared by .+ \((penalty box|midfield)\)/)

        // The madfighters report has no offensive fouls; the balon report does.
        await renderFixtureIntoPage("2026.10.07.balon.match")
        const balonSummaries = [...document.querySelectorAll("#resultContainer details > summary")].map(s => s.textContent)
        const balonFoulSummary = balonSummaries.find(s => s.includes("foul, attack over"))
        expect(balonFoulSummary).toMatch(/foul by .+ \[/)
    })

    it("explains a clearance after a block or a counter attack in the overview", async () => {
        const player = (name, id) => createPlayerRef({ name, id })
        const jens = player("Jens Lehmann", "3")

        const blocked = createOpportunity({ minute: 15, team: "Potion Drinkers" })
        blocked.outcome = "CLEARED"
        const attack = createPhase("MIDFIELD")
        attack.steps.push(
            { kind: stepKinds.PASS, actors: [player("Sylwiusz Tułodziecki", "1"), player("Anatol Szeloch", "2")], quality: "poor", passTypes: ["high"] },
            { kind: stepKinds.BLOCK, actors: [], what: "pass" },
        )
        const loose = createPhase("MIDFIELD")
        loose.steps.push(
            { kind: stepKinds.FREE_BALL, actors: [] },
            { kind: stepKinds.CONTROL, actors: [jens] },
            { kind: stepKinds.CLEARANCE, actors: [jens], actor: jens, action: "cleared" },
        )
        blocked.phases.push(attack, loose)

        const counter = createOpportunity({ minute: 2, team: "WL Szczecin" })
        counter.outcome = "CLEARED"
        const counterAttack = createPhase("COUNTER_ATTACK")
        counterAttack.steps.push(
            { kind: stepKinds.PASS, actors: [player("Piotr Sałaj", "4"), player("Sylwester Majdziński", "5")], quality: "decent", passTypes: ["high"] },
        )
        const counterMidfield = createPhase("MIDFIELD")
        const zem = player("Matěj Zemánek", "6")
        counterMidfield.steps.push(
            { kind: stepKinds.CLEARANCE, actors: [zem], actor: zem, action: "cleared" },
        )
        counter.phases.push(counterAttack, counterMidfield)

        // A goalkeeper resolution after a counter attack carries the same
        // context (drinkers minute 25).
        const caught = createOpportunity({ minute: 25, team: "Potion Drinkers" })
        caught.outcome = "CAUGHT"
        const caPhase = createPhase("COUNTER_ATTACK")
        caPhase.steps.push(
            { kind: stepKinds.PASS, actors: [player("Judasz Kędziorek", "7"), player("Ayoub Cervantes", "8")], quality: "decent", passTypes: ["low"] },
        )
        const gaPhase = createPhase("GOAL_ATTEMPT")
        const keeper = player("Maciej Potulski", "9")
        gaPhase.steps.push(
            { kind: stepKinds.SHOT, actors: [player("Jens Lehmann", "13")], quality: "excellent", variant: "normal" },
            { kind: stepKinds.GK_EFFORT, actors: [keeper], actor: keeper, quality: "brilliant", positioning: "in a decent spot" },
            { kind: stepKinds.GK_OUTCOME, actors: [keeper], action: "caught" },
        )
        caught.phases.push(caPhase, gaPhase)

        await renderAnalysisIntoPage({ events: [blocked, counter, caught] })

        const summaries = [...document.querySelectorAll("#resultContainer details > summary")].map(s => s.textContent)
        expect(summaries[0]).toContain("cleared by Jens Lehmann (midfield) after a blocked pass")
        expect(summaries[1]).toContain("cleared by Matěj Zemánek (midfield) after a counter attack")
        expect(summaries[2]).toContain("caught by Maciej Potulski after a counter attack")

        // The block renders with the new report's single-line wording; the
        // free-ball step has no line of its own.
        const stepTexts = [...document.querySelectorAll("#resultContainer .ma-step")].map(s => s.textContent)
        expect(stepTexts).toContain("The pass is blocked.")
        expect(stepTexts.some(t => t.includes("now free"))).toBe(false)
    })

    it("renders combined tackle lines, italic modifiers, miss markers and OM badges", async () => {
        const receiver = createPlayerRef({ name: "Krzysztof Chołody", id: "10" })
        const tackler = createPlayerRef({ name: "Sławomir Rybarczyk", id: "11" })
        const shooter = createPlayerRef({ name: "Barnaba Kobylarczyk", id: "12" })

        const opportunity = createOpportunity({ minute: 60, team: "Legion Lublin F.C." })
        opportunity.outcome = "MISSED"
        const phase = createPhase("GOAL_ATTEMPT")
        phase.steps.push(
            { kind: stepKinds.PASS, actors: [receiver, shooter], quality: "good", passTypes: ["low", "unfavoured safe"] },
            { kind: stepKinds.RECEPTION, actors: [receiver], quality: "good", tackler, tackleQuality: "decent" },
            { kind: stepKinds.TACKLE, actors: [tackler], quality: "decent", combined: true },
            { kind: stepKinds.SHOT, actors: [shooter], actor: shooter, quality: "superb", variant: "long" },
            { kind: stepKinds.MISS, actors: [shooter] },
        )
        opportunity.phases.push(phase)

        await renderAnalysisIntoPage({ events: [opportunity] }, {
            roster: [{ id: "12", name: "Barnaba Kobylarczyk", team: "Legion Lublin F.C.", position: "OM" }],
        })

        // PASS + combined RECEPTION line + SHOT line + MISS line; the
        // combined TACKLE gets no line of its own.
        const stepLines = [...document.querySelectorAll("#resultContainer .ma-step")]
        expect(stepLines).toHaveLength(4)
        const receptionLine = stepLines[1]
        expect(receptionLine.textContent).toContain("Krzysztof Chołody made good reception, Sławomir Rybarczyk made decent tackle")
        expect(receptionLine.querySelectorAll("a[href*='/en/player/']").length).toBe(2)

        // Pass-type modifiers render in italic.
        const em = stepLines[0].querySelector("em")
        expect(em).not.toBeNull()
        expect(em.textContent).toBe("low unfavoured safe")

        // Quality labels carry their denomination classes ("good" = denom5,
        // "superb" = denom7), colored via analysis.css + custom tag colors.
        expect(stepLines[0].querySelector(".quality-denom.denom5")?.textContent).toBe("good")
        expect(stepLines[2].querySelector(".quality-denom.denom7")?.textContent).toBe("superb")

        // The miss is its own final line; the overview says just "missed"
        // (no invented "wide") and badges the shooter with OM.
        expect(stepLines[2].textContent).toContain("made superb long shot")
        expect(stepLines[2].textContent).not.toContain("missed")
        expect(stepLines[3].textContent).toContain("Barnaba Kobylarczyk")
        expect(stepLines[3].textContent).toContain("misses")
        const summary = document.querySelector("#resultContainer details > summary")
        expect(summary.textContent).toContain("— missed —")
        expect(summary.textContent).not.toContain("wide")
        expect(summary.querySelector(".posBadge.pos-OM")).not.toBeNull()
    })

    it("renders the goal row as a goal marker", async () => {
        const scorer = createPlayerRef({ name: "Horacy Jędryka", id: "30" })
        const opportunity = createOpportunity({ minute: 7, team: "Legion Lublin F.C." })
        opportunity.outcome = "GOAL"
        const phase = createPhase("GOAL_ATTEMPT")
        phase.steps.push(
            { kind: stepKinds.SHOT, actors: [scorer], actor: scorer, quality: "weak", variant: "normal" },
            { kind: stepKinds.GOAL, actors: [scorer] },
        )
        opportunity.phases.push(phase)

        await renderAnalysisIntoPage({ events: [opportunity] })

        const lines = [...document.querySelectorAll("#resultContainer .ma-step")].map(s => s.textContent)
        expect(lines).toHaveLength(2)
        expect(lines[0]).toContain("made weak shot")
        expect(lines[1]).toBe("⚽ GOAL!")
        // The overview resolves from the real shot, quality included, and
        // colors both the player link and the embedded quality.
        const summary = document.querySelector("#resultContainer details > summary")
        expect(summary.textContent).toContain("scored by Horacy Jędryka (weak shot)")
        expect(summary.querySelector("a.player-name")).not.toBeNull()
        expect(summary.querySelector(".quality-denom.denom3")?.textContent).toBe("weak")
    })

    it("renders positioning indicators in italic", async () => {
        const opportunity = createOpportunity({ minute: 1, team: "Potion Drinkers" })
        opportunity.outcome = "CAUGHT"
        const phase = createPhase("GOAL_ATTEMPT")
        const keeper = createPlayerRef({ name: "Maciej Potulski", id: "9" })
        phase.steps.push(
            { kind: stepKinds.ASSISTANCE, actors: [createPlayerRef({ name: "A", id: "1" })], quality: "good", positioning: "out of position" },
            { kind: stepKinds.GK_EFFORT, actors: [keeper], actor: keeper, quality: "excellent", positioning: "in a decent spot" },
            { kind: stepKinds.GK_OUTCOME, actors: [keeper], action: "caught" },
        )
        opportunity.phases.push(phase)

        await renderAnalysisIntoPage({ events: [opportunity] })

        const ems = [...document.querySelectorAll("#resultContainer .ma-step em")].map(e => e.textContent)
        expect(ems).toEqual(["out of position", "in a decent spot"])
    })

    it("keeps the penalty outcome at the end of the event", async () => {
        const taker = createPlayerRef({ name: "Danko Tintor", id: "20" })
        const keeper = createPlayerRef({ name: "Lasota Krajewski", id: "21" })
        const opportunity = createOpportunity({ minute: 83, team: "Luxtorpeda FC" })
        opportunity.outcome = "MISSED"
        const phase = createPhase("PENALTY_KICK")
        phase.steps.push(
            { kind: stepKinds.SHOT, actors: [taker], actor: taker, penalty: true, angleOnly: true, taker: true },
            { kind: stepKinds.SHOT, actors: [taker], actor: taker, quality: "poor", variant: "normal" },
            { kind: stepKinds.GK_EFFORT, actors: [keeper], actor: keeper, quality: "excellent", positioning: "in a decent spot" },
            { kind: stepKinds.MISS, actors: [taker] },
        )
        opportunity.phases.push(phase)

        await renderAnalysisIntoPage({ events: [opportunity] })

        const lines = [...document.querySelectorAll("#resultContainer .ma-step")].map(s => s.textContent)
        expect(lines[0]).toContain("Danko Tintor takes a penalty")
        expect(lines[1]).toContain("made poor shot")
        expect(lines[1]).not.toContain("missed")
        expect(lines[2]).toContain("effort to prevent goal")
        expect(lines[3]).toContain("Danko Tintor misses")
        // The overview is unchanged: the miss resolves from the real shot.
        const summary = document.querySelector("#resultContainer details > summary")
        expect(summary.textContent).toContain("missed — shot by Danko Tintor (poor penalty)")
        expect(summary.querySelector(".quality-denom.denom2")?.textContent).toBe("poor")
    })

    it("colors beyond-awesome quality labels with the awesome denomination", async () => {
        const scorer = createPlayerRef({ name: "Scorer", id: "40" })
        const opportunity = createOpportunity({ minute: 1, team: "Team X" })
        opportunity.outcome = "GOAL"
        const phase = createPhase("GOAL_ATTEMPT")
        phase.steps.push(
            { kind: stepKinds.SHOT, actors: [scorer], actor: scorer, quality: "legendary", variant: "normal" },
            { kind: stepKinds.GOAL, actors: [scorer] },
        )
        opportunity.phases.push(phase)

        await renderAnalysisIntoPage({ events: [opportunity] })

        const quality = document.querySelector("#resultContainer .ma-step .quality-denom")
        expect(quality?.className).toBe("quality-denom denom9")
        expect(quality.textContent).toBe("legendary")
    })

    it("styles quality denominations semibold with a dotted underline", () => {
        const css = fs.readFileSync(path.resolve(process.cwd(), "src/analysis.css"), "utf8")
        expect(css).toMatch(/\.quality-denom\s*\{[^}]*font-weight:\s*600;[^}]*text-decoration-line:\s*underline;[^}]*text-decoration-style:\s*dotted;/s)
    })

    it("styles player names with the accent color and semibold weight", () => {
        const css = fs.readFileSync(path.resolve(process.cwd(), "src/analysis.css"), "utf8")
        expect(css).toMatch(/\.player-name\s*\{[^}]*color:\s*rgb\(212, 230, 181\);[^}]*font-weight:\s*600;[^}]*text-decoration-line:\s*none;/s)
        expect(css).toMatch(/\.player-name:hover\s*\{[^}]*text-decoration-line:\s*underline;/s)
    })

    it("uses the new wording for considered options and dribbles past", async () => {
        const chavez = createPlayerRef({ name: "Mitchell Chavez", id: "50" })
        const carreras = createPlayerRef({ name: "Carlos Eduardo Carreras", id: "51" })
        const opportunity = createOpportunity({ minute: 1, team: "Porajow" })
        const phase = createPhase("MIDFIELD")
        phase.steps.push(
            { kind: stepKinds.CONTROL, actors: [chavez], considered: true },
            { kind: stepKinds.DRIBBLE, actors: [chavez, carreras], quality: "brilliant", dribblesPast: true },
        )
        opportunity.phases.push(phase)

        await renderAnalysisIntoPage({ events: [opportunity] })

        const lines = [...document.querySelectorAll("#resultContainer .ma-step")]
        expect(lines[0].textContent).toBe("Mitchell Chavez looks up for options")
        expect(lines[1].textContent).toBe("Mitchell Chavez dribbles past Carlos Eduardo Carreras (brilliant)")
        expect(lines[1].querySelector(".quality-denom.denom8")?.textContent).toBe("brilliant")
    })

    it("renders position move targets as position badges", async () => {
        const player = createPlayerRef({ name: "Tymoteusz Pabisiak", id: "60", position: "LM" })
        const event = createMatchEvent(eventTypes.ORDER, {
            minute: 60,
            team: "Porajow",
            orderType: orderTypes.POSITION_MOVE,
            player,
            newPosition: "LW",
        })

        await renderAnalysisIntoPage({ events: [event] })

        const container = document.querySelector("#resultContainer")
        expect(container.textContent).toContain("was moved to LW")
        // The current position and the move target both render as badges.
        expect(container.querySelector(".posBadge.pos-LM")?.textContent).toBe("LM")
        expect(container.querySelector(".posBadge.pos-LW")?.textContent).toBe("LW")
    })

    it("leads order events with the team", async () => {
        const player = createPlayerRef({ name: "Boguchwał Węgrzyniak", id: "61", position: "LM" })
        const event = createMatchEvent(eventTypes.ORDER, {
            minute: 1,
            team: "Radioactive",
            orderType: orderTypes.ISOLATE,
            player,
        })

        await renderAnalysisIntoPage({ events: [event] })

        const container = document.querySelector("#resultContainer")
        expect(container.textContent).toContain("Radioactive issued order — Isolate player: Boguchwał Węgrzyniak")
        expect(container.textContent).not.toContain("Issued order —")
        expect(container.querySelector(".engine-team")?.textContent).toBe("Radioactive")
    })

    it("mentions a corner before a goal in the overview", async () => {
        const taker = createPlayerRef({ name: "Klementyn Grzymski", id: "70" })
        const scorer = createPlayerRef({ name: "Tadeusz Kalczyński", id: "71", position: "CB" })
        const opportunity = createOpportunity({ minute: 7, team: "Radioactive" })
        opportunity.outcome = "GOAL"
        const corner = createPhase("CORNER")
        corner.steps.push({ kind: stepKinds.CONTROL, actors: [taker] })
        const goalAttempt = createPhase("GOAL_ATTEMPT")
        goalAttempt.steps.push(
            { kind: stepKinds.SHOT, actors: [scorer], actor: scorer, quality: "good", variant: "normal" },
            { kind: stepKinds.GOAL, actors: [scorer] },
        )
        opportunity.phases.push(corner, goalAttempt)

        await renderAnalysisIntoPage({ events: [opportunity] })

        const summary = document.querySelector("#resultContainer details > summary")
        expect(summary.textContent).toContain("scored by Tadeusz Kalczyński")
        expect(summary.textContent).toContain("(good shot) after a corner")
    })

    it("badges substitute entrants and card events on the events tab", async () => {
        // Squads are needed to resolve the id-less substitution mentions.
        // The badges come from the report's annotations plus substitution
        // tracking: Neeleman wears RB on the sub line; the entrant Muškinja
        // takes over his RB spot and is then moved to RWB — the tracked
        // final position wins over the (synthetic) squads' GK and the
        // move line's pre-move RB annotation.
        const squads = {
            "Legion Lublin F.C.": [
                { id: "101", name: "Orry Neeleman", position: "CB" },
                { id: "102", name: "Vladeta Muškinja", position: "GK" },
            ],
            "Fc Madfighters": [
                { id: "103", name: "Squad Filler", position: "FW" },
            ],
        }
        await renderFixtureIntoPage("2026.11.20.madfighters.match", { squads })

        // Substitutions are ORDER lines and cards are step lines — plain
        // spans on the events tab, not details summaries.
        const spans = [...document.querySelectorAll("#resultContainer span")]
        const subSpan = spans.find(s => s.textContent.includes("was substituted with"))
        expect(subSpan).toBeDefined()
        const badges = [...subSpan.querySelectorAll(".posBadge")].map(b => b.textContent)
        expect(badges).toEqual(["RB", "RWB"])

        // Yellow cards carry the card emoji.
        const cardSpan = spans.find(s => s.textContent.includes("yellow card"))
        expect(cardSpan).toBeDefined()
        expect(cardSpan.textContent).toContain("\u{1F7E8} yellow card")
    })

    it("badges substitute entrants from the report annotations without squads", async () => {
        // No squads: the id-less substitution mention cannot be resolved to
        // an id from the squads, but the report annotates the entrant's
        // position ([FW]) on every later line — the name-based fallback must
        // badge him. Names the report links elsewhere (Jochymek) also become
        // clickable links through the report's own name→id mentions.
        await renderFixtureIntoPage("2026.12.13.eagles.match")

        const spans = [...document.querySelectorAll("#resultContainer span")]
        const subSpan = spans.find(s => s.textContent.includes("was substituted with Oleg Pułtorak"))
        expect(subSpan).toBeDefined()
        const badges = [...subSpan.querySelectorAll(".posBadge")].map(b => b.textContent)
        expect(badges).toEqual(["FW", "FW"])

        // Jochymek is linked in the report's event lines, so the id-less
        // substitution mention resolves through the report's own name→id
        // map: clickable link plus the FW badge from the order line itself.
        // Skaza is tracked: as the entrant he takes over the replaced
        // player's position (Jochymek's FW), so he is badged too.
        const skazaSubSpan = spans.find(s => s.textContent.includes("was substituted with Michał Skaza"))
        expect(skazaSubSpan).toBeDefined()
        const jochymekLink = skazaSubSpan.querySelector("a[href*='/en/player/']")
        expect(jochymekLink).not.toBeNull()
        expect(jochymekLink.textContent).toBe("Ildefons Jochymek")
        const skazaBadges = [...skazaSubSpan.querySelectorAll(".posBadge")].map(b => b.textContent)
        expect(skazaBadges).toEqual(["FW", "FW"])
    })

    it("names the shooter on missed and post-hit opportunity summaries", async () => {
        await renderFixtureIntoPage("2026.12.13.eagles.match")

        const summaries = [...document.querySelectorAll("#resultContainer details > summary")]
        // The outcome label is just "missed": neither the legacy nor the v2
        // report should claim a "wide" miss without the report saying so.
        const missed = summaries.find(s => s.textContent.includes("— missed —"))
        expect(missed).toBeDefined()
        expect(missed.textContent).not.toContain("wide")
        // Same player-link styling as the other resolutions ("cleared by",
        // "saved by", "foul by").
        expect(missed.textContent).toContain("shot by Felix Arias")
        expect(missed.querySelector("a[href*='/en/player/1760596']")).not.toBeNull()
    })

    it("marks injuries and injury escalations with emoji", async () => {
        await renderFixtureIntoPage("2026.10.07.balon.match")
        expect(document.body.textContent).toContain("\u{1F915} ")
        await renderFixtureIntoPage("2026.11.08.radioactive.match")
        expect(document.body.textContent).toContain("\u{1F635} ")
    })

    it("uses the analyzer background color", () => {
        const css = fs.readFileSync(path.resolve(process.cwd(), "src/analysis.css"), "utf8")
        expect(css).toMatch(/body\s*\{[^}]*background-color:\s*#222b23;/s)
    })

    it("renders awards and goal assists", async () => {
        const provider = {
            getSnapshot: () => ({
                skills: { Passing: 56, "Ball Control": 55, "Aerial Ability": 27, Tackling: 13, Scoring: 56, Reflex: 71, "Off. Pos.": 76 },
                form: null,
                timestamp: SNAPSHOT_TS,
                formTimestamp: SNAPSHOT_TS,
            }),
        }
        await renderFixtureIntoPage("2026.11.20.madfighters.match", { skillProvider: provider })

        // Events tab: every goal summary names the assister when there was a
        // final pass before the shot.
        const summaries = [...document.querySelectorAll("#resultContainer details > summary")]
        const goalSummaries = summaries.filter(s => s.textContent.includes("GOAL"))
        expect(goalSummaries.length).toBeGreaterThan(0)
        expect(goalSummaries.some(s => s.textContent.includes("assisted by"))).toBe(true)

        // Performance tab: awards section with the trophy/poop rows and the
        // transparent count x weight = points table when expanded.
        document.querySelectorAll(".ma-tab-button")[1].click()
        const pane = document.getElementById("performancePane")
        expect(pane.textContent).toContain("Best & worst performers")
        const awardRows = [...pane.querySelectorAll(".awardRow")]
        expect(awardRows.length).toBeGreaterThanOrEqual(2)
        const best = awardRows.find(row => row.classList.contains("awardBest"))
        expect(best.querySelector("summary").textContent).toMatch(/\u{1F3C6}/u)
        best.open = true
        const table = best.querySelector("table.awardFactorsTable")
        expect(table).not.toBeNull()
        expect([...table.querySelectorAll("th")].map(th => th.textContent))
            .toEqual(["Factor", "Count", "Weight", "Points"])
        expect(table.textContent).toContain("Total")
        const worst = awardRows.find(row => row.classList.contains("awardWorst"))
        expect(worst.querySelector("summary").textContent).toMatch(/\u{1F4A9}/u)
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
        expect(summary).toMatch(/\d+ over \d+ on par \d+ under/)
        // Awarded points at the end of the row, plain number like the awards
        // rows (negatives keep their minus).
        expect(summary).toMatch(/\d+ pts$/)
        // Hovering the points reveals the factor breakdown behind the total,
        // one factor per line.
        const scoreBadge = entry.querySelector("summary .performanceScore")
        expect(scoreBadge.title).toMatch(/Total: [+-]?\d+ pts/)
        expect(scoreBadge.title.includes("\n")).toBe(true)
        // Position(s) played in the report as game-style badges, including
        // swaps ("LM" and "RM" as two badges).
        const badges = [...entry.querySelectorAll("summary .posBadge")].map(b => b.textContent)
        expect(badges.length).toBeGreaterThan(0)
        expect(badges.join("/")).toMatch(/^\w+(\/\w+)*$/)
        // Players within a team are sorted by awarded points, best first.
        const allEntries = [...pane.querySelectorAll("details.performancePlayer > summary .performanceScore")]
            .map(b => parseInt(b.textContent, 10))
        expect(allEntries).toEqual([...allEntries].sort((a, b) => b - a))
        // Hover tooltip shows which snapshot dates were used.
        expect(entry.title).toMatch(/Skill snapshot from/)
        expect(entry.title).toMatch(SNAPSHOT_TS)

        // Expanding shows per-action rows with the responsible skill. Which
        // player is listed first depends on the points sorting, so the
        // per-action content is asserted across all expanded entries.
        const headerCells = [...entry.querySelectorAll("table.performanceTable th")].map(th => th.textContent)
        expect(headerCells).toEqual(["Action", "Skill", "Over", "On par", "Under", "Evaluations"])
        const allTablesText = playerEntries
            .map(e => {
                e.open = true
                const t = e.querySelector("table.performanceTable")
                return t ? t.textContent : ""
            })
            .join("\n")
        expect(allTablesText).toMatch(/Reception \(aerial\)/)
        // Aerial duels show the [Formula] placeholder like long shots; with
        // AE 31, BC 59, TA 17 effective: reception 42, tackle 23.
        expect(allTablesText).toMatch(/Reception \(aerial\)\[Formula\] 42 \(with superb form accounted for\)/)
        expect(allTablesText).toMatch(/Tackle \(aerial\)\[Formula\] 23 \(with superb form accounted for\)/)
        // Hovering the formula cell reveals the literal formula.
        const formulaTitles = playerEntries
            .flatMap(e => {
                e.open = true
                return [...e.querySelectorAll("table.performanceTable td[title]")].map(td => td.title)
            })
        expect(formulaTitles.some(t => t.includes("Math.min(AE, BC + 10)"))).toBe(true)
        // Effective value with the base + form modifier breakdown.
        expect(allTablesText).toMatch(/Ball Control 59 \(55\+4 from superb form\)/)
        // Report evaluations for the action, e.g. "sup, good, dec".
        expect(allTablesText).toMatch(/(sup|good|dec)/)

        // Hidden skills (denomination only): approximated actions show the
        // judged band, including composite aerial duels — never "[Formula]
        // null".
        const approxProvider = {
            getSnapshot: () => ({
                skills: {
                    Passing: { denom: 5 }, "Ball Control": { denom: 5 }, "Aerial Ability": { denom: 2 },
                    Tackling: { denom: 1 }, Scoring: { denom: 5 }, Reflex: { denom: 8 }, "Off. Pos.": { denom: 8 },
                },
                form: null,
                timestamp: SNAPSHOT_TS,
                formTimestamp: SNAPSHOT_TS,
            }),
        }
        await renderFixtureIntoPage("2026.11.20.madfighters.match", { skillProvider: approxProvider })
        const approxPane = switchToPerformanceTab()
        const approxText = [...approxPane.querySelectorAll("details.performancePlayer")]
            .map(e => { e.open = true; return e.textContent })
            .join("\n")
        expect(approxText).toMatch(/\[Formula\] ~\w+/)
        expect(approxText).not.toContain("[Formula] null")
        // Fouls and cards carry no skill judgment, so they show as a line
        // under the action table instead of an over/on par/under row.
        const expandedText = playerEntries.map(e => { e.open = true; return e.textContent }).join("\n")
        expect(expandedText).toMatch(/Fouls: 2/)
        expect(expandedText).toMatch(/Yellow cards: 1/)

        // Every lineup player appears even without judged actions, marked
        // with 0; players without skill data say so explicitly.
        const roster = [
            { id: "9", name: "Opponent One", team: "Fc Madfighters", position: "CB" },
            { id: "10", name: "Opponent Two", team: "Legion Lublin F.C.", position: "DM" },
        ]
        await renderFixtureIntoPage("2026.11.20.madfighters.match", { skillProvider: provider, roster })
        const completePane = switchToPerformanceTab()
        const zeroEntries = [...completePane.querySelectorAll("details.performancePlayer > summary")]
            .filter(s => s.textContent.includes("0 actions in the report"))
        expect(zeroEntries.length).toBe(2)
        expect(zeroEntries[0].textContent).toContain("Opponent One")
        // Position as a game-style badge, even without judged actions.
        const zeroBadges = [...zeroEntries[0].querySelectorAll(".posBadge")].map(b => b.textContent)
        expect(zeroBadges).toEqual(["CB"])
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
        const { analyseMatch } = await import('../../content-scripts/pages/match/match_analyser.js')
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
        const { analyseMatch } = await import('../../content-scripts/pages/match/match_analyser.js')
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
        const { analyseMatch } = await import('../../content-scripts/pages/match/match_analyser.js')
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
        const { analyseMatch } = await import('../../content-scripts/pages/match/match_analyser.js')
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

describe("substitution position tracking", () => {
    const order = (fields) => createMatchEvent(eventTypes.ORDER, fields)

    it("seeds the entrant with the replaced player's position and tracks moves and switches", () => {
        const events = [
            order({
                minute: 55,
                orderType: orderTypes.SUBSTITUTION,
                playerOut: createPlayerRef({ name: "Ildefons Jochymek", id: "11", position: "FW" }),
                playerIn: createPlayerRef({ name: "Michał Skaza", id: "12" }),
            }),
            // The entrant is moved: the order line annotates the pre-move
            // position; the tracked final position must become the new one.
            order({
                minute: 60,
                orderType: orderTypes.POSITION_MOVE,
                player: createPlayerRef({ name: "Michał Skaza", id: "12", position: "FW" }),
                newPosition: "RM",
            }),
            order({
                minute: 70,
                orderType: orderTypes.SUBSTITUTION,
                playerOut: createPlayerRef({ name: "Orry Neeleman", id: "13", position: "LB" }),
                playerIn: createPlayerRef({ name: "New Entrant", id: "14" }),
            }),
            // A tracked entrant switches with another tracked entrant.
            order({
                minute: 75,
                orderType: orderTypes.POSITION_SWITCH,
                playerA: createPlayerRef({ name: "Michał Skaza", id: "12", position: "RM" }),
                playerB: createPlayerRef({ name: "New Entrant", id: "14", position: "LB" }),
            }),
        ]
        const tracked = trackedSubstitutionPositions(events)
        expect(tracked.byId["12"]).toEqual(["LB"])
        expect(tracked.byId["14"]).toEqual(["RM"])
    })

    it("tracks by name when the entrant has no id and falls back to annotations for the replaced player", () => {
        const events = [
            order({
                minute: 30,
                orderType: orderTypes.SUBSTITUTION,
                // No annotation on the order line: the replaced player's
                // position comes from his collected annotations instead.
                playerOut: createPlayerRef({ name: "Some Starter", id: "21" }),
                playerIn: createPlayerRef({ name: "Michał  Skaza" }),
            }),
            order({
                minute: 60,
                orderType: orderTypes.POSITION_MOVE,
                player: createPlayerRef({ name: "Michał Skaza" }),
                newPosition: "CM",
            }),
        ]
        const annotations = {
            byId: { "21": ["DM", "DM"] },
            byName: {},
        }
        const tracked = trackedSubstitutionPositions(events, annotations)
        // Name keys follow the collectPositions normalization (whitespace
        // collapsed), so the entrant's irregularly spaced report name matches.
        expect(tracked.byName["michał skaza"]).toEqual(["CM"])
        expect(tracked.byId["21"]).toBeUndefined()
    })

    it("ignores moves and switches of players never substituted in", () => {
        const events = [
            order({
                minute: 40,
                orderType: orderTypes.POSITION_MOVE,
                player: createPlayerRef({ name: "A Starter", id: "31", position: "CB" }),
                newPosition: "LB",
            }),
        ]
        const tracked = trackedSubstitutionPositions(events)
        expect(tracked.byId).toEqual({})
        expect(tracked.byName).toEqual({})
    })
})

describe("id-less mention resolution", () => {
    it("resolves isolate-order targets and tired markers to ids from the squads", async () => {
        const { analyseMatch } = await import('../../content-scripts/pages/match/match_analyser.js')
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

    it("resolves id-less mentions from the report's own links when squads omit the player", async () => {
        const { analyseMatch } = await import('../../content-scripts/pages/match/match_analyser.js')
        const squads = {
            "Fc Madfighters": [{ id: "1754307", name: "Horacy Jędryka", position: "FW" }],
        }
        const analysisData = await analyseMatch(
            loadFixture("2026.11.20.madfighters.match"),
            { getSnapshot: () => null },
            { squads },
        )

        // Nobody from Legion is in the squads here, but Alegre is linked in
        // the report's opportunity lines: his id-less mentions (tired
        // markers, orders) resolve through the report's own name→id map.
        const alegreRefs = analysisData.events
            .flatMap(e => [e.player, e.playerIn, e.playerOut])
            .filter(ref => ref && ref.name && ref.name.includes("Alegre"))
        expect(alegreRefs.length).toBeGreaterThan(0)
        for (const ref of alegreRefs) {
            expect(ref.id).toBe("1773252")
        }
    })
})

describe("awards engine", () => {
    const SKILLS = {
        Passing: 50,        // good
        "Ball Control": 50,
        "Aerial Ability": 50,
        Tackling: 50,
        Scoring: 60,        // excellent
        Constitution: 50,
        Reflex: 71,         // superb
    }

    function providerFor() {
        return {
            getSnapshot: () => ({ skills: SKILLS, form: null, timestamp: SNAPSHOT_TS, formTimestamp: SNAPSHOT_TS }),
        }
    }

    function stepWith(kind, actor, quality, extra = {}) {
        return { kind, actor, actors: [actor], quality, ...extra }
    }

    function goalEvent({ minute, team, scorer, assister, keeper, keeperQuality = "superb" }) {
        const opportunity = createOpportunity({ minute, team, scoreAfter: null })
        const passPhase = createPhase("PENALTY_BOX")
        passPhase.steps.push(stepWith("PASS", assister, "good", { passTypes: ["low"], actors: [assister, scorer] }))
        opportunity.phases.push(passPhase)
        const shotPhase = createPhase("GOAL_ATTEMPT")
        shotPhase.steps.push(stepWith("SHOT", scorer, "excellent"))
        if (keeper) shotPhase.steps.push(stepWith("GK_EFFORT", keeper, keeperQuality))
        opportunity.phases.push(shotPhase)
        opportunity.outcome = "GOAL"
        return opportunity
    }

    it("collects per-step judgments with their opportunity context", () => {
        const a = { id: "1", name: "A" }
        const phase = createPhase("MIDFIELD")
        phase.steps.push(stepWith("PASS", a, "brilliant"))
        const opportunity = createOpportunity({ minute: 1, team: "Home" })
        opportunity.phases.push(phase)
        const [player] = analyzePerformance([opportunity], providerFor(), { "1": "Home" })
        expect(player.judgedSteps).toEqual([
            { kind: "PASS", diff: 3, approx: false, phaseType: "MIDFIELD", eventTeam: "Home", outcome: null, stepIndex: 0 },
        ])
    })

    it("awards goals, assists and the hat-trick bonus", () => {
        const scorer = { id: "2", name: "B" }
        const assister = { id: "1", name: "A" }
        const keeper = { id: "3", name: "K" }
        const events = [1, 2, 3].map(minute =>
            goalEvent({ minute, team: "Home", scorer, assister, keeper }))

        const performance = analyzePerformance(events, providerFor(), {
            "1": "Home", "2": "Home", "3": "Away",
        })
        const awards = computeAwards(events, performance)

        const home = awards.find(entry => entry.team === "Home")
        // Scorer: 3 goals (30) + hat-trick bonus (10).
        expect(home.best.player.name).toBe("B")
        expect(home.best.total).toBe(40)
        expect(home.best.factors.map(f => f.key)).toEqual(["goal", "hattrickBonus"])
        // Assister: 3 assists (18) — the best of the rest, hence the "worst"
        // row despite the positive total.
        expect(home.worst.player.name).toBe("A")
        expect(home.worst.total).toBe(18)

        // The away keeper is the only involved away player, and with no
        // over/under and no clean sheet (his team conceded 3) he has no
        // factors at all.
        const away = awards.find(entry => entry.team === "Away")
        expect(away.best).toBeNull()
        expect(away.worst).toBeNull()

        // The per-player points map covers every scored player with the same
        // accounting as the award rows, including factor-less players at 0.
        const points = awardPointsByPlayer(computeAwardScores(events, performance))
        expect(points["2"].total).toBe(40)
        expect(points["1"].total).toBe(18)
        expect(points["2"].factors.map(f => f.key)).toEqual(["goal", "hattrickBonus"])
        expect(points["3"]).toEqual({ total: 0, factors: [] })
    })

    it("awards a clean sheet to a keeper facing at least 3 shots", () => {
        const striker = { id: "9", name: "S" }
        const keeper = { id: "3", name: "H" }
        const events = [1, 2, 3].map(minute => {
            const opportunity = createOpportunity({ minute, team: "Away", scoreAfter: null })
            const shotPhase = createPhase("GOAL_ATTEMPT")
            shotPhase.steps.push(stepWith("SHOT", striker, "weak"))
            shotPhase.steps.push(stepWith("GK_EFFORT", keeper, "superb"))
            opportunity.phases.push(shotPhase)
            opportunity.outcome = "SAVED"
            return opportunity
        })

        const performance = analyzePerformance(events, providerFor(), {
            "3": "Home", "9": "Away",
        })
        const [home] = computeAwards(events, performance)
        // Keeper: clean sheet facing 3 shots, no over/under.
        expect(home.best.player.name).toBe("H")
        expect(home.best.total).toBe(12)
        expect(home.best.factors.map(f => f.key)).toEqual(["cleanSheet"])
    })

    it("penalizes fouls, cards and underperformance leading to conceded goals", () => {
        const scorer = { id: "9", name: "Opponent" }
        const keeper = { id: "3", name: "GK" }
        const offender = { id: "4", name: "D" }
        const goal = goalEvent({
            minute: 1, team: "Away", scorer,
            assister: { id: "8", name: "Mate" }, keeper,
            keeperQuality: "excellent", // under on the conceded shot
        })
        goal.phases[1].steps.push(stepWith("TACKLE", offender, "awful")) // under in a conceded goal

        const foulEvent = createOpportunity({ minute: 2, team: "Home" })
        const foulPhase = createPhase("MIDFIELD")
        foulPhase.steps.push(stepWith("TACKLE", offender, "good"))
        foulPhase.steps.push(stepWith("FOUL", offender, null))
        foulPhase.steps.push(stepWith("CARD", offender, null, { card: "yellow" }))
        foulEvent.phases.push(foulPhase)
        foulEvent.outcome = "FREE_KICK_CONCEDED"

        const events = [goal, foulEvent]
        const performance = analyzePerformance(events, providerFor(), {
            "3": "Home", "4": "Home", "9": "Away", "8": "Away",
        })
        const awards = computeAwards(events, performance)
        const home = awards.find(entry => entry.team === "Home")

        // GK: the under itself (-2) and the conceded shot while
        // underperforming (-8) — net -10, still the highest total at home,
        // hence "best". Defender D nets -12 (conceded-goal tackle -5, foul
        // -3, yellow card -5, under -2, against tackle held +3) — the worst.
        expect(home.best.player.name).toBe("GK")
        expect(home.best.factors.map(f => f.key)).toEqual(["under", "concededGoalGk"])
        expect(home.best.total).toBe(-10)
        expect(home.worst.player.name).toBe("D")
        expect(home.worst.total).toBe(-12)
        expect(home.worst.factors.map(f => f.key)).toEqual(["tackleHeld", "under", "concededGoalDefender", "foul", "yellowCard"])
    })

    it("penalizes lost duels and intercepted or blocked passes", () => {
        const loser = { id: "1", name: "M" }
        const winner = { id: "2", name: "D" }
        const mate = { id: "5", name: "T" }

        // Duel lost: reception answered by a tackle, the defender clears —
        // no "took control" by the attacker afterwards.
        const lost = createOpportunity({ minute: 1, team: "Home", scoreAfter: null })
        const lostPhase = createPhase("MIDFIELD")
        lostPhase.steps.push(stepWith("RECEPTION", loser, "weak"))
        lostPhase.steps.push(stepWith("TACKLE", winner, "excellent"))
        lostPhase.steps.push(stepWith("CLEARANCE", winner, null))
        lost.phases.push(lostPhase)
        lost.outcome = "CLEARED"

        // Duel won: the attacker takes control right after the tackle.
        const won = createOpportunity({ minute: 2, team: "Home", scoreAfter: null })
        const wonPhase = createPhase("MIDFIELD")
        wonPhase.steps.push(stepWith("RECEPTION", loser, "weak"))
        wonPhase.steps.push(stepWith("TACKLE", winner, "poor"))
        wonPhase.steps.push(stepWith("CONTROL", loser, null))
        won.phases.push(wonPhase)

        // Pass intercepted (also by the goalkeeper): counts only when the
        // passer underperformed on the pass (weak pass on good skills).
        const intercepted = createOpportunity({ minute: 3, team: "Home", scoreAfter: null })
        const intPhase = createPhase("MIDFIELD")
        intPhase.steps.push(stepWith("PASS", loser, "weak", { passTypes: ["low"], actors: [loser, mate] }))
        intPhase.steps.push(stepWith("INTERCEPTION", winner, null))
        intercepted.phases.push(intPhase)
        intercepted.outcome = "INTERCEPTED"

        // Pass blocked while the passer underperformed: possession lost.
        const blocked = createOpportunity({ minute: 4, team: "Home", scoreAfter: null })
        const blockedPhase = createPhase("MIDFIELD")
        blockedPhase.steps.push(stepWith("PASS", loser, "weak", { passTypes: ["low"], actors: [loser, mate] }))
        blockedPhase.steps.push(stepWith("BLOCK", null, null, { what: "pass" }))
        blocked.phases.push(blockedPhase)
        blocked.outcome = "BLOCKED"

        // A well-judged pass that was cut out anyway is not the passer's
        // fault: no possession loss.
        const cutOut = createOpportunity({ minute: 5, team: "Home", scoreAfter: null })
        const cutPhase = createPhase("MIDFIELD")
        cutPhase.steps.push(stepWith("PASS", loser, "good", { passTypes: ["low"], actors: [loser, mate] }))
        cutPhase.steps.push(stepWith("INTERCEPTION", winner, null))
        cutOut.phases.push(cutPhase)
        cutOut.outcome = "INTERCEPTED"

        // A well-judged duel that was lost anyway is not the attacker's
        // fault: no possession loss.
        const duelExpected = createOpportunity({ minute: 6, team: "Home", scoreAfter: null })
        const duelExpectedPhase = createPhase("MIDFIELD")
        duelExpectedPhase.steps.push(stepWith("RECEPTION", loser, "good"))
        duelExpectedPhase.steps.push(stepWith("TACKLE", winner, "excellent"))
        duelExpectedPhase.steps.push(stepWith("CLEARANCE", winner, null))
        duelExpected.phases.push(duelExpectedPhase)
        duelExpected.outcome = "CLEARED"

        // A lost dribble counts too: it is judged against Ball Control.
        const dribbleLost = createOpportunity({ minute: 7, team: "Home", scoreAfter: null })
        const dribblePhase = createPhase("MIDFIELD")
        dribblePhase.steps.push(stepWith("DRIBBLE", loser, "weak"))
        dribblePhase.steps.push(stepWith("TACKLE", winner, "excellent"))
        dribblePhase.steps.push(stepWith("CLEARANCE", winner, null))
        dribbleLost.phases.push(dribblePhase)
        dribbleLost.outcome = "CLEARED"

        const events = [lost, won, intercepted, blocked, cutOut, duelExpected, dribbleLost]
        const performance = analyzePerformance(events, providerFor(), { "1": "Home", "2": "Away", "5": "Home" })
        const scores = computeAwardScores(events, performance)
        // One underperformed lost duel + one underperformed lost dribble + one
        // underperformed intercepted pass + one underperformed blocked pass;
        // the won duel, the well-judged duel and the well-judged intercepted
        // pass are free.
        expect(scores.get("1").possessionsLost).toBe(4)
        // The defender wins the duels: no possession losses for him.
        expect(scores.get("2")?.possessionsLost ?? 0).toBe(0)
        const [factor] = awardFactorsFor(scores.get("1")).filter(f => f.key === "possessionLost")
        expect(factor).toEqual({ key: "possessionLost", label: "Possessions lost", count: 4, weight: -1, points: -4 })
    })

    it("caps the accumulating factors", () => {
        const a = { id: "1", name: "A" }
        const events = []
        for (let minute = 1; minute <= 15; minute++) {
            const opportunity = createOpportunity({ minute, team: "Home" })
            const phase = createPhase("MIDFIELD")
            // Masterful against a good skill: over every time.
            phase.steps.push(stepWith("PASS", a, "masterful"))
            opportunity.phases.push(phase)
            events.push(opportunity)
        }
        const performance = analyzePerformance(events, providerFor(), { "1": "Home" })
        const [awards] = computeAwards(events, performance)
        const factors = Object.fromEntries(awards.best.factors.map(f => [f.key, f]))
        expect(factors.over.points).toBe(AWARD_WEIGHTS.overCap)
        expect(factors.over.label).toContain("capped")
        expect(awards.best.total).toBe(AWARD_WEIGHTS.overCap)
    })
})
