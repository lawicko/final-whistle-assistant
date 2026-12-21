// @vitest-environment jsdom
import { describe, it, expect } from "vitest"
import fs from "fs"
import path from "path"

import { parseMatchV2 } from '../../content-scripts/pages/match_v2/match_v2+report_parser.js'
import { analyseParsedMatch } from '../../content-scripts/pages/match/match_analyser.js'
import { createNullSkillProvider } from '../../content-scripts/pages/match/match_analyzer/performance.js'
import { eventTypes, orderTypes } from '../../content-scripts/pages/match/match_analyzer/model.js'

const fixturesDir = path.resolve(process.cwd(), "refactoring-guides/new-match-page/match-reports")

function loadTimeline(name) {
    const html = fs.readFileSync(path.join(fixturesDir, name), "utf8")
    const doc = new DOMParser().parseFromString(html, "text/html")
    return doc.querySelector("div.match-timeline")?.innerHTML ?? ""
}

const OPTIONS = { homeTeamName: "Radioactive", awayTeamName: "Legion Lublin F.C." }
const SAMPLE = "2026.12.16.radioactive-expanded-modern-stats.match"

describe("match_v2 report parser", () => {
    it("parses period markers, tired markers and orders", () => {
        const { events } = parseMatchV2(loadTimeline(SAMPLE), OPTIONS)
        const types = events.map(e => e.type)
        expect(types).toContain(eventTypes.HALF_TIME)
        expect(types).toContain(eventTypes.FULL_TIME)

        const tired = events.filter(e => e.type === eventTypes.TIRED || e.type === eventTypes.VERY_TIRED)
        expect(tired.length).toBeGreaterThan(0)
        expect(tired[0].player.id).toBeTruthy()

        const subs = events.filter(e => e.type === eventTypes.ORDER && e.orderType === orderTypes.SUBSTITUTION)
        expect(subs.length).toBeGreaterThan(0)
        expect(subs[0].playerOut.id).toBeTruthy()
        expect(subs[0].playerIn.id).toBeTruthy()

        const moves = events.filter(e => e.orderType === orderTypes.POSITION_MOVE)
        expect(moves.length).toBeGreaterThan(0)
        expect(moves[0].newPosition).toBeTruthy()

        const orders = events.filter(e => e.orderType === orderTypes.PREFERRED_SIDE)
        expect(orders.length).toBeGreaterThan(0)
        expect(orders[0].team).toBe("Radioactive")
    })

    it("parses opportunities with phases, steps and goals", () => {
        const { events } = parseMatchV2(loadTimeline(SAMPLE), OPTIONS)
        const opportunities = events.filter(e => e.type === eventTypes.OPPORTUNITY)
        expect(opportunities.length).toBeGreaterThan(0)

        const goal = opportunities.find(o => o.outcome === "GOAL")
        expect(goal).toBeDefined()
        expect(goal.shooter?.id).toBe("1779486")
        expect(goal.scoreAfter).toEqual([1, 0])
        expect(goal.team).toBe("Radioactive")

        const steps = opportunities.flatMap(o => o.phases).flatMap(p => p.steps)
        const passes = steps.filter(s => s.kind === "PASS")
        expect(passes.length).toBeGreaterThan(0)
        expect(passes[0].actors[0].id).toBeTruthy()
        expect(passes[0].quality).toBeTruthy()
        expect(passes[0].passTypes.length).toBeGreaterThan(0)
    })

    it("mirrors the legacy step shape (actor and phase roles)", () => {
        const { events } = parseMatchV2(loadTimeline(SAMPLE), OPTIONS)
        const opportunities = events.filter(e => e.type === eventTypes.OPPORTUNITY)
        const phases = opportunities.flatMap(o => o.phases)
        const steps = phases.flatMap(p => p.steps)

        // The analyzer's overview summaries read step.actor; legacy steps
        // set it whenever a step has exactly one player.
        for (const step of steps) {
            if (step.actors.length === 1) expect(step.actor).toBe(step.actors[0])
        }
        expect(steps.some(s => s.kind === "SHOT" && s.actor?.id)).toBe(true)
        expect(steps.some(s => s.kind === "FOUL" && s.actor?.id)).toBe(true)

        expect(phases.some(p => p.passer?.id)).toBe(true)
        expect(phases.some(p => p.receiver?.id)).toBe(true)
        expect(phases.some(p => p.assistant?.id)).toBe(true)
        expect(phases.some(p => p.defender?.id)).toBe(true)
        expect(phases.some(p => p.shooter?.id)).toBe(true)
        expect(phases.some(p => p.goalkeeper?.id)).toBe(true)
    })

    it("derives an outcome for every opportunity across all samples", () => {
        // Folded samples have no timeline in the DOM and parse to zero
        // events; every expanded sample must parse without warnings and
        // every opportunity must get an outcome.
        const samples = fs.readdirSync(fixturesDir).filter(f => f.endsWith(".match"))
        expect(samples.length).toBeGreaterThan(0)
        for (const sample of samples) {
            const { events, warnings } = parseMatchV2(loadTimeline(sample), OPTIONS)
            expect(warnings, sample).toEqual([])
            const opportunities = events.filter(e => e.type === eventTypes.OPPORTUNITY)
            for (const opportunity of opportunities) {
                expect(opportunity.outcome, `${sample} minute ${opportunity.minute}`).toBeTruthy()
            }
        }

        // The legacy step→outcome mapping, incl. saves derived from a shot
        // answered by a goalkeeper effort with the ball still in play.
        const { events } = parseMatchV2(loadTimeline(SAMPLE), OPTIONS)
        const counts = {}
        for (const o of events.filter(e => e.type === eventTypes.OPPORTUNITY)) {
            counts[o.outcome] = (counts[o.outcome] || 0) + 1
        }
        expect(counts).toEqual({ CLEARED: 37, GOAL: 1, CAUGHT: 1, INTERCEPTED: 1, OFFENSIVE_FOUL: 2 })
    }, 20000)

    it("does not invent ball control and maps shots and misses like the legacy model", () => {
        const LUX = "2026.12.20.luxtorpeda-expanded-modern.stats.match"
        const { events, warnings } = parseMatchV2(loadTimeline(LUX), OPTIONS)
        expect(warnings).toEqual([])
        const opportunityAt = (minute) => events.find(e => e.type === eventTypes.OPPORTUNITY && e.minute === minute)
        const stepsOf = (minute) => opportunityAt(minute).phases.flatMap(p => p.steps)

        // Combined reception/tackle and dribble/tackle lines do not claim the
        // ball; control is only set by its own dedicated row.
        for (const minute of [1, 27]) {
            for (const step of stepsOf(minute)) {
                if (step.kind === "RECEPTION" || step.kind === "DRIBBLE") {
                    expect(step.controlled).toBeFalsy()
                }
            }
        }

        // "manages to get hold of the ball" is a caught goalkeeper outcome.
        expect(opportunityAt(1).outcome).toBe("CAUGHT")
        expect(stepsOf(1).some(s => s.kind === "GK_OUTCOME" && s.action === "caught")).toBe(true)

        // The free-kick shot keeps its variant; the miss is a final MISS marker.
        expect(opportunityAt(26).outcome).toBe("MISSED")
        const shots = stepsOf(26).filter(s => s.kind === "SHOT")
        expect(shots).toHaveLength(1)
        expect(shots[0].variant).toBe("free-kick")
        expect(stepsOf(26).find(s => s.kind === "MISS").actors[0].name).toBe("Michał Skaza")
    })

    it("parses the drinkers report: foul then save, block then clearance", () => {
        const DRINKERS = "2026.12.20.drinkers.match"
        const { events, warnings } = parseMatchV2(loadTimeline(DRINKERS), OPTIONS)
        expect(warnings).toEqual([])
        const opportunityAt = (minute) => events.find(e => e.type === eventTypes.OPPORTUNITY && e.minute === minute)

        // Minute 1: a foul mid-attack, but the opportunity ends with the
        // goalkeeper catching the free-kick shot — the caught outcome wins.
        const first = opportunityAt(1)
        expect(first.outcome).toBe("CAUGHT")
        const firstSteps = first.phases.flatMap(p => p.steps)
        expect(firstSteps.some(s => s.kind === "FOUL")).toBe(true)
        expect(firstSteps.some(s => s.kind === "GK_OUTCOME" && s.action === "caught")).toBe(true)

        // Minute 15: blocked pass, loose ball, control, clearance.
        const fifteenth = opportunityAt(15)
        expect(fifteenth.outcome).toBe("CLEARED")
        const kinds = fifteenth.phases.flatMap(p => p.steps).map(s => s.kind)
        expect(kinds).toEqual(["PASS", "BLOCK", "FREE_BALL", "CONTROL", "CLEARANCE"])
    })

    it("records angles, misses and combined tackles like the legacy model", () => {
        const DRINKERS = "2026.12.20.drinkers.match"
        const { events } = parseMatchV2(loadTimeline(DRINKERS), OPTIONS)
        const opportunityAt = (minute) => events.find(e => e.type === eventTypes.OPPORTUNITY && e.minute === minute)
        const stepsOf = (minute) => opportunityAt(minute).phases.flatMap(p => p.steps)

        // "has a weak angle" stores the angle quality in step.angle.
        const angles = stepsOf(25).filter(s => s.kind === "SHOT" && s.angleOnly)
        expect(angles.map(s => s.angle)).toEqual(["good", "weak"])

        // Multi-modifier passes keep all modifiers ("unfavoured safe").
        const passes = stepsOf(25).filter(s => s.kind === "PASS")
        expect(passes.some(s => (s.passTypes || []).includes("unfavoured safe"))).toBe(true)

        // The long shot keeps its variant; the miss is a MISS marker step.
        expect(opportunityAt(60).outcome).toBe("MISSED")
        const shots60 = stepsOf(60).filter(s => s.kind === "SHOT")
        expect(shots60).toHaveLength(1)
        expect(shots60[0].variant).toBe("long")
        expect(stepsOf(60).find(s => s.kind === "MISS").actors[0].name).toBe("Barnaba Kobylarczyk")

        // Combined reception+tackle rows keep the tackler on the reception
        // step and flag the tackle step as combined.
        const luxtorpeda = parseMatchV2(loadTimeline("2026.12.20.luxtorpeda-expanded-modern.stats.match"), OPTIONS).events
        const minute1 = luxtorpeda.find(e => e.type === eventTypes.OPPORTUNITY && e.minute === 1)
        const steps = minute1.phases.flatMap(p => p.steps)
        const reception = steps.find(s => s.kind === "RECEPTION")
        expect(reception.tackler.name).toBe("Jarosław Stachyra")
        expect(reception.tackleQuality).toBe("good")
        expect(steps.find(s => s.kind === "TACKLE").combined).toBe(true)

        // The goal row is a GOAL marker after the real shot and GK effort.
        const goalOpportunity = luxtorpeda.find(e => e.type === eventTypes.OPPORTUNITY && e.minute === 7)
        expect(goalOpportunity.outcome).toBe("GOAL")
        const goalPhase = goalOpportunity.phases.find(p => p.type === "GOAL_ATTEMPT")
        expect(goalPhase.steps.map(s => s.kind)).toEqual(["SHOT", "GK_EFFORT", "GOAL"])
        expect(goalPhase.steps[2].actors[0].name).toBe("Horacy Jędryka")

        // Penalty: taker, shot, keeper effort, then the miss marker last.
        const penalty = luxtorpeda.find(e => e.type === eventTypes.OPPORTUNITY && e.minute === 83)
        const penaltyKick = penalty.phases.find(p => p.type === "PENALTY_KICK")
        expect(penaltyKick.steps.map(s => s.kind)).toEqual(["SHOT", "SHOT", "GK_EFFORT", "MISS"])
        expect(penaltyKick.steps[0].taker).toBe(true)
    })

    it("marks dribbles-past rows with both players and the quality", () => {
        const porajowSample = "2026.12.16.porajow-expanded-modern-stats.match"
        const { events, warnings } = parseMatchV2(loadTimeline(porajowSample), OPTIONS)
        expect(warnings).toEqual([])
        const dribbles = events
            .filter(e => e.type === eventTypes.OPPORTUNITY)
            .flatMap(o => o.phases)
            .flatMap(p => p.steps)
            .filter(s => s.kind === "DRIBBLE" && s.dribblesPast)
        expect(dribbles.length).toBeGreaterThan(0)
        for (const dribble of dribbles) {
            expect(dribble.actors).toHaveLength(2)
            expect(dribble.quality).toBeTruthy()
        }
    })

    it("fills scoreAfter on every event", () => {
        const { events } = parseMatchV2(loadTimeline(SAMPLE), OPTIONS)
        for (const event of events) {
            expect(event.scoreAfter).toHaveLength(2)
        }
        const lastGoal = [...events].reverse().find(e => e.outcome === "GOAL")
        expect(lastGoal.scoreAfter).toEqual([1, 0])
    })

    it("produces analysisData through the shared analyzer pipeline", async () => {
        const parsed = parseMatchV2(loadTimeline(SAMPLE), OPTIONS)
        const result = await analyseParsedMatch(parsed, createNullSkillProvider(), {
            matchDate: "16 Dec 2026, 12:00",
            squads: {},
        })
        expect(result.events.length).toBeGreaterThan(0)
        expect(result.performance).toBeDefined()
        expect(result.awards).toBeDefined()
    })

    it("parses rows with inline position annotations after player links", () => {
        // This sample renders a <sub class="match-report-pos"> position right
        // after each player anchor (separated by Angular comment nodes). The
        // annotation must stay out of the grammar text or every action line
        // fails to match.
        const { events, warnings } = parseMatchV2(
            loadTimeline("rydzyniak-balon.match"),
            { homeTeamName: "RKS Rydzyniak Rydzyna", awayTeamName: "FC Balon" }
        )
        expect(warnings.filter(w => w.kind === "unknown opportunity line")).toEqual([])

        const steps = events
            .filter(e => e.type === eventTypes.OPPORTUNITY)
            .flatMap(o => o.phases)
            .flatMap(p => p.steps)
        expect(steps.length).toBeGreaterThan(0)
        const passes = steps.filter(s => s.kind === "PASS")
        expect(passes.length).toBeGreaterThan(0)
        expect(passes[0].actors[0].id).toBeTruthy()
        expect(passes[0].actors[0].position).toBeTruthy()
    })
})
