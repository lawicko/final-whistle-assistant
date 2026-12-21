// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest"
import { calculateDataGatheringProgressForMatch, createProgressDot } from '../../content-scripts/shared/match_utils.js'

const MATCH_DATE = "16 Dec 2026, 12:00"

function makeMatchData(overrides = {}) {
    return {
        id: "1",
        date: MATCH_DATE,
        tactics: { home: { Mentality: "Attacking" }, away: { Mentality: "Neutral" } },
        startingLineups: {
            home: [{ id: "1", name: "Home FW", position: "FW" }],
            away: [{ id: "2", name: "Away GK", position: "GK" }],
        },
        ...overrides,
    }
}

function makeFinishingLineups() {
    return {
        home: [{ id: "1", name: "Home FW", position: "FW" }],
        away: [{ id: "2", name: "Away GK", position: "GK" }],
    }
}

const completeRecord = (id, name) => ({
    id,
    name,
    snapshots: [{
        timestamp: "2026-12-16T10:00:00.000Z",
        skills: { Passing: 50 },
        form: { value: 70, description: "Superb" },
    }],
})

describe("calculateDataGatheringProgressForMatch", () => {
    let players
    let sendMessage

    beforeEach(() => {
        players = new Map()
        sendMessage = vi.fn(async (msg) => {
            if (msg.type === "bulkGetPlayers") {
                return msg.keysArray.map(id => players.get(String(id)) ?? null)
            }
            return null
        })
        globalThis.browser.runtime.sendMessage = sendMessage
    })

    it("returns 0 without basic data", async () => {
        expect(await calculateDataGatheringProgressForMatch({})).toBe(0)
    })

    it("returns 25 with tactics and starting lineups only, without fetching players", async () => {
        expect(await calculateDataGatheringProgressForMatch(makeMatchData())).toBe(25)
        expect(sendMessage).not.toHaveBeenCalled()
    })

    it("returns 50 with finishing lineups added", async () => {
        const matchData = makeMatchData({ finishingLineups: makeFinishingLineups() })
        expect(await calculateDataGatheringProgressForMatch(matchData)).toBe(50)
        expect(sendMessage).not.toHaveBeenCalled()
    })

    it("returns 75 with the report but no player profiles", async () => {
        const matchData = makeMatchData({
            finishingLineups: makeFinishingLineups(),
            report: "<div>report</div>",
        })
        expect(await calculateDataGatheringProgressForMatch(matchData)).toBe(75)
    })

    it("returns 100 when every squad player has skills and form at the match date", async () => {
        players.set("1", completeRecord("1", "Home FW"))
        players.set("2", completeRecord("2", "Away GK"))
        const matchData = makeMatchData({
            finishingLineups: makeFinishingLineups(),
            report: "<div>report</div>",
        })
        expect(await calculateDataGatheringProgressForMatch(matchData)).toBe(100)
    })

    it("stays at 75 when one player lacks form", async () => {
        players.set("1", completeRecord("1", "Home FW"))
        players.set("2", {
            id: "2",
            name: "Away GK",
            snapshots: [{ timestamp: "2026-12-16T10:00:00.000Z", skills: { Passing: 50 } }],
        })
        const matchData = makeMatchData({
            finishingLineups: makeFinishingLineups(),
            report: "<div>report</div>",
        })
        expect(await calculateDataGatheringProgressForMatch(matchData)).toBe(75)
    })

    it("skips lineup players without a linked profile id", async () => {
        players.set("1", completeRecord("1", "Home FW"))
        players.set("2", completeRecord("2", "Away GK"))
        const matchData = makeMatchData({
            startingLineups: {
                home: [{ id: "1", name: "Home FW", position: "FW" }, { name: "No profile link" }],
                away: [{ id: "2", name: "Away GK", position: "GK" }],
            },
            finishingLineups: makeFinishingLineups(),
            report: "<div>report</div>",
        })
        expect(await calculateDataGatheringProgressForMatch(matchData)).toBe(100)
    })
})

describe("createProgressDot", () => {
    it("marks 100% as complete, including the match-day player profiles", () => {
        const dot = createProgressDot(100)
        expect(dot.title).toContain("match-day player profiles")
        expect(dot.style.background).toContain("green")
    })

    it("marks 75% as missing only the match-day player profiles", () => {
        const dot = createProgressDot(75)
        expect(dot.title).toContain("Only the match-day player profiles")
    })
})
