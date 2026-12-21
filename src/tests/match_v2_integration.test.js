// @vitest-environment jsdom
import { describe, it, expect } from "vitest"
import fs from "fs"
import path from "path"

import { processMatchV2, analysisDataFromMatchID } from '../../content-scripts/pages/match_v2/match_v2.js'
import { parseMatchV2 } from '../../content-scripts/pages/match_v2/match_v2+report_parser.js'

const fixturesDir = path.resolve(process.cwd(), "refactoring-guides/new-match-page/match-reports")
const SAMPLE = "2026.12.16.radioactive-expanded-modern-stats.match"
const SKILLS = { Passing: 56, "Ball Control": 55, "Aerial Ability": 27, Tackling: 13, Scoring: 56, Reflex: 71, "Off. Pos.": 76 }

// In-memory replacement for the background script's message handlers
const matches = {}
const matchPlayers = []
const players = {}

function mockRuntime() {
    browser.runtime.sendMessage = async (message) => {
        switch (message.type) {
            case "getMatch": return matches[message.id] ?? null
            case "putMatch": matches[message.data.id] = message.data; return true
            case "getMatchPlayersForMatch": return matchPlayers.filter(p => p.matchId === message.id)
            case "bulkPutMatchPlayers":
                // The production Dexie table keys rows by [matchId+playerId],
                // so bulkPut overwrites instead of duplicating.
                for (const p of message.matchPlayers) {
                    const index = matchPlayers.findIndex(r =>
                        r.matchId === p.matchId && String(r.playerId) === String(p.playerId))
                    if (index >= 0) matchPlayers[index] = p
                    else matchPlayers.push(p)
                }
                return true
            case "bulkGetPlayers": return message.keysArray.map(id => players[id] ?? null)
            case "bulkPutPlayers":
                for (const p of message.data) players[p.id] = { ...(players[p.id] || {}), ...p }
                return true
            case "getTresholds": return {}
            case "getCheckboxes": return {}
            default: return null
        }
    }
}

describe("match_v2 full save and analyze pipeline", () => {
    it("stores the match and analyzes it with positions", async () => {
        mockRuntime()
        const html = fs.readFileSync(path.join(fixturesDir, SAMPLE), "utf8")
        document.body.innerHTML = html.replace(/<\/?body>/g, "")
        window.history.pushState({}, "", "/en/match/123")

        await processMatchV2()

        // Seed skill snapshots like the production database has, so report
        // steps actually get judged — judged players used to lose their
        // positions because v2 report rows carry no position annotations.
        for (const row of matchPlayers) {
            players[String(row.playerId)] = {
                id: String(row.playerId),
                name: row.name,
                snapshots: [{ timestamp: "2026-12-16T10:00:00.000Z", skills: SKILLS }],
            }
        }

        const stored = matches["123"]
        const analysisData = await analysisDataFromMatchID("123")

        expect(stored.finishingLineups.home.length).toBeGreaterThan(0)
        expect(stored.finishingLineups.home[0].position).toBeTruthy()
        expect(matchPlayers.length).toBeGreaterThan(0)
        expect(matchPlayers[0].position).toBeTruthy()
        expect(Object.keys(analysisData.playerPositionsById || {}).length).toBeGreaterThan(0)
        expect(analysisData.performance.some(p => (p.judgedSteps || []).length > 0)).toBe(true)
        for (const player of analysisData.performance) {
            expect(player.positions.length).toBeGreaterThan(0)
        }
    })

    it("skips the guides on reload when the match is already fully saved", async () => {
        mockRuntime()
        for (const key of Object.keys(matches)) delete matches[key]
        matchPlayers.length = 0
        for (const key of Object.keys(players)) delete players[key]

        const html = fs.readFileSync(path.join(fixturesDir, SAMPLE), "utf8")
        document.body.innerHTML = html.replace(/<\/?body>/g, "")
        window.history.pushState({}, "", "/en/match/123")
        await processMatchV2()

        // Simulate a fully gathered record from a previous visit of the match.
        matches["124"] = {
            ...matches["123"],
            id: "124",
            additionalStatisticsSaved: true,
            playerStats: { home: [], away: [] },
        }
        const lineupPlayers = [
            ...(matches["124"].startingLineups?.home || []),
            ...(matches["124"].startingLineups?.away || []),
            ...(matches["124"].finishingLineups?.home || []),
            ...(matches["124"].finishingLineups?.away || []),
        ]
        for (const player of lineupPlayers) {
            if (player?.id != null) {
                players[String(player.id)] = {
                    id: String(player.id),
                    name: player.name,
                    snapshots: [{
                        timestamp: "2026-12-16T10:00:00.000Z",
                        skills: SKILLS,
                        form: { value: 70, description: "Superb" },
                    }],
                }
            }
        }

        // Reload the already saved match: no guides, straight to Analyze.
        window.history.pushState({}, "", "/en/match/124")
        await processMatchV2()

        expect(document.getElementById("fw-match-v2-guidance")).toBeNull()
        expect(document.getElementById("fw-match-v2-analyze-button")).not.toBeNull()
    })

    it("guards against collapsed minutes and re-parses when they are expanded", async () => {
        mockRuntime()
        for (const key of Object.keys(matches)) delete matches[key]
        matchPlayers.length = 0
        for (const key of Object.keys(players)) delete players[key]

        const html = fs.readFileSync(path.join(fixturesDir, SAMPLE), "utf8")
        document.body.innerHTML = html.replace(/<\/?body>/g, "")
        // Collapse the minutes: the event and opportunity rows leave the DOM.
        document.querySelectorAll("fw-match-event-row, fw-match-opportunity-group").forEach(el => el.remove())
        window.history.pushState({}, "", "/en/match/125")
        await processMatchV2()

        // No report is saved from an empty timeline, and the guidance asks
        // for the minutes to be expanded instead of offering Analyze.
        expect(matches["125"]).toBeTruthy()
        expect(matches["125"].report).toBeUndefined()
        const guidance = document.getElementById("fw-match-v2-guidance")
        expect(guidance).not.toBeNull()
        expect(guidance.textContent).toContain("Expand all minutes")
        expect(document.getElementById("fw-match-v2-analyze-button")).toBeNull()

        // Expanding the minutes brings the rows back; the next pass re-parses.
        document.body.innerHTML = html.replace(/<\/?body>/g, "")
        await processMatchV2()

        expect(matches["125"].report).toBeTruthy()
        expect(parseMatchV2(matches["125"].report).events.length).toBeGreaterThan(0)
    })

    it("re-parses the saved report on demand via the Re-parse button", async () => {
        mockRuntime()
        for (const key of Object.keys(matches)) delete matches[key]
        matchPlayers.length = 0
        for (const key of Object.keys(players)) delete players[key]

        const html = fs.readFileSync(path.join(fixturesDir, SAMPLE), "utf8")
        document.body.innerHTML = html.replace(/<\/?body>/g, "")
        window.history.pushState({}, "", "/en/match/123")
        await processMatchV2()
        const originalReport = matches["123"].report

        // A fully saved record holding this match's report as stale data.
        matches["126"] = {
            ...matches["123"],
            id: "126",
            additionalStatisticsSaved: true,
            playerStats: { home: [], away: [] },
        }
        const lineupPlayers = [
            ...(matches["126"].startingLineups?.home || []),
            ...(matches["126"].startingLineups?.away || []),
            ...(matches["126"].finishingLineups?.home || []),
            ...(matches["126"].finishingLineups?.away || []),
        ]
        for (const player of lineupPlayers) {
            if (player?.id != null) {
                players[String(player.id)] = {
                    id: String(player.id),
                    name: player.name,
                    snapshots: [{
                        timestamp: "2026-12-16T10:00:00.000Z",
                        skills: SKILLS,
                        form: { value: 70, description: "Superb" },
                    }],
                }
            }
        }

        // Open a different match page under id 126: the stored record is
        // complete, so we go straight to Analyze + Re-parse.
        const otherHtml = fs.readFileSync(path.join(fixturesDir, "2026.12.20.drinkers.match"), "utf8")
        document.body.innerHTML = otherHtml.replace(/<\/?body>/g, "")
        // The sample was captured with the plugin active; drop its injected UI.
        document.getElementById("MISSING-SKILLS-POPUP")?.remove()
        document.getElementById("fw-match-v2-guidance")?.remove()
        window.history.pushState({}, "", "/en/match/126")
        await processMatchV2()

        expect(document.getElementById("fw-match-v2-analyze-button")).not.toBeNull()
        const reparseButton = document.getElementById("fw-match-v2-reparse-button")
        expect(reparseButton).not.toBeNull()
        expect(matches["126"].report).toBe(originalReport)

        reparseButton.click()
        // The handler is async; let its promise chain finish.
        await new Promise(resolve => setTimeout(resolve, 0))
        await new Promise(resolve => setTimeout(resolve, 0))

        const expectedReport = document.querySelector("div.match-timeline").innerHTML
        expect(matches["126"].report).toBe(expectedReport)
        expect(matches["126"].report).not.toBe(originalReport)
        expect(parseMatchV2(matches["126"].report).events.length).toBeGreaterThan(0)
        // Re-saving the players overwrites rows instead of duplicating them.
        const savedIds = matchPlayers.filter(p => p.matchId === "126").map(p => String(p.playerId))
        expect(savedIds.length).toBeGreaterThan(0)
        expect(new Set(savedIds).size).toBe(savedIds.length)
    })
})
