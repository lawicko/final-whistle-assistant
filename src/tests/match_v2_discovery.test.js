// @vitest-environment jsdom
import { describe, it, expect } from "vitest"
import fs from "fs"
import path from "path"

import * as discovery from '../../content-scripts/pages/match_v2/match_v2+discovery.js'
import {
    parseMatchDate,
    parseTactics,
    parseBaseStatistics,
    parseAdditionalStatistics,
    parseLineups,
    parsePlayerStatsRows
} from '../../content-scripts/pages/match_v2/match_v2.js'

const fixturesDir = path.resolve(process.cwd(), "refactoring-guides/new-match-page/match-reports")
const oldFixture = path.resolve(process.cwd(), "refactoring-guides/new-match-page/old/old-match.page")

function loadFixture(filePath) {
    const html = fs.readFileSync(filePath, "utf8").replace(/<\/?body>/g, "")
    document.body.innerHTML = html
}

describe("match_v2 page-version routing", () => {
    it("detects the legacy match page as not-new", () => {
        loadFixture(oldFixture)
        expect(discovery.isNewMatchPage()).toBe(false)
    })

    it("detects the new match page", () => {
        loadFixture(path.join(fixturesDir, "2026.12.16.radioactive-folded-classic.match"))
        expect(discovery.isNewMatchPage()).toBe(true)
    })
})

describe("match_v2 folded (kickoff) state", () => {
    it("reports basic data but no result and no sections", () => {
        loadFixture(path.join(fixturesDir, "2026.12.16.radioactive-folded-classic.match"))

        expect(discovery.isResultShown()).toBe(false)
        expect(discovery.hasStatisticsSection()).toBe(false)
        expect(discovery.hasTacticsSection()).toBe(false)
        expect(discovery.hasLineups()).toBe(false)
        expect(discovery.hasAdditionalStats()).toBe(false)

        expect(discovery.getMatchDateElement()?.textContent).toContain("16 Dec")
        expect(discovery.getClubName(discovery.getHomeTeamIdentity())?.textContent.trim()).toBe("Radioactive")
        expect(discovery.getClubName(discovery.getAwayTeamIdentity())?.textContent.trim()).toBe("Legion Lublin F.C.")
        expect(discovery.getMinuteGroups().length).toBe(0)
    })
})

describe("match_v2 parsing", () => {
    const expandedStats = path.join(fixturesDir, "2026.12.16.radioactive-expanded-modern-stats.match")

    it("parses tactics with legacy label and value normalization", () => {
        loadFixture(expandedStats)
        const tactics = parseTactics()
        expect(tactics.home.team_mentality).toBe("attacking")
        expect(tactics.away.team_mentality).toBe("normal")
        expect(tactics.home.preferred_side).toBe("neutral")
        expect(tactics.away.preferred_side).toBe("left_right")
    })

    it("parses base statistics into the legacy sections and titles", () => {
        loadFixture(expandedStats)
        const statistics = parseBaseStatistics()
        expect(statistics.General["Ball Possession"]).toEqual({ home: 43, away: 57 })
        expect(statistics.General["Goal Attempts"]).toEqual({ home: 2, away: 1 })
        expect(statistics.General["Goals"]).toEqual({ home: 1, away: 0 })
        expect(statistics.General["Free Kicks"]).toEqual({ home: 0, away: 1 })
    })

    it("parses additional statistics sections including text insights", () => {
        loadFixture(expandedStats)
        const sections = parseAdditionalStatistics()
        expect(sections["General"]["Counter Attacks"]).toEqual({ home: 0, away: 2 })
        expect(sections["Middle Ball Type"]["High Pass"]).toEqual({ home: 2, away: 2 })
        expect(sections["Penalty Box Ball Type"]["Low Pass"]).toEqual({ home: 0, away: 21 })
        expect(sections["Match Insights"]["Avg Pass"]).toEqual({ home: "decent", away: "good" })
    })

    it("parses starting and finishing lineups with minutes and goals", () => {
        loadFixture(expandedStats)
        const { startingLineups, finishingLineups } = parseLineups()
        expect(startingLineups.home.length).toBe(11)
        expect(finishingLineups.home.length).toBe(18)
        expect(finishingLineups.home.find(p => p.id === "2019959").minutes).toBe("10") // on at 80' of 90
        expect(finishingLineups.home.find(p => p.id === "1740898").minutes).toBe("72") // off at 72'
        expect(finishingLineups.home.filter(p => p.minutes === "0").length).toBe(2) // unused subs
        expect(finishingLineups.home.find(p => p.id === "1779486").goals).toBe(1) // match winner
    })

    it("parses player stats rows", () => {
        loadFixture(path.join(fixturesDir, "match-page-player-stats-open.body"))
        const rows = parsePlayerStatsRows()
        expect(rows.length).toBe(12)
        expect(rows[0].id).toBe("1754307")
        expect(rows[0].stats["Goals"]).toBe("1")
        expect(rows[0].stats["Assists"]).toBeNull()
        expect(rows[0].stats["Rating"]).toBe(7)
        expect(rows[0].mom).toBe(true)
    })
})

describe("match_v2 player stats panel", () => {
    it("is exclusive with the additional match stats panel", () => {
        loadFixture(path.join(fixturesDir, "match-page-player-stats-open.body"))

        expect(discovery.hasPlayerStats()).toBe(true)
        expect(discovery.hasAdditionalStats()).toBe(false)

        const buttons = discovery.getStatsMoreButtons()
        expect(buttons[0].getAttribute("aria-expanded")).toBe("false")
        expect(buttons[1].getAttribute("aria-expanded")).toBe("true")

        expect(discovery.getPlayerStatsRows().length).toBeGreaterThan(0)
        expect(discovery.getPlayerStatsTeamTabHome().getAttribute("aria-pressed")).toBe("true")
        expect(discovery.getPlayerStatsTeamTabAway().getAttribute("aria-pressed")).toBe("false")
    })
})

describe("match_v2 date parsing", () => {
    it("keeps a full date with year", () => {
        expect(parseMatchDate("20 Dec 2026, 12:00")).toBe("20 Dec 2026, 12:00")
    })

    it("defaults a missing year to the current year", () => {
        expect(parseMatchDate("16 Dec, 12:00")).toBe(`16 Dec ${new Date().getFullYear()}, 12:00`)
    })

    it("pads single-digit days", () => {
        expect(parseMatchDate("2 Dec 2026, 09:00")).toBe("02 Dec 2026, 09:00")
    })

    it("returns unparseable text unchanged", () => {
        expect(parseMatchDate("not a date")).toBe("not a date")
    })
})

describe("match_v2 expanded state with additional stats", () => {
    it("reports all sections and their rows", () => {
        loadFixture(path.join(fixturesDir, "2026.12.16.radioactive-expanded-modern-stats.match"))

        expect(discovery.isResultShown()).toBe(true)
        expect(discovery.hasStatisticsSection()).toBe(true)
        expect(discovery.hasTacticsSection()).toBe(true)
        expect(discovery.hasLineups()).toBe(true)
        expect(discovery.hasAdditionalStats()).toBe(true)
        expect(discovery.hasPlayerStats()).toBe(false)

        expect(discovery.getScoreHomeElement()?.textContent.trim()).toBe("1")
        expect(discovery.getScoreAwayElement()?.textContent.trim()).toBe("0")
        expect(discovery.getScoreTimeElement()?.textContent.trim()).toBe("FT")

        expect(discovery.getTacticRows().length).toBe(5)
        expect(discovery.getStatRows().length).toBeGreaterThan(0)
        expect(discovery.getMoreStatRows().length).toBe(30)
        expect(discovery.getMinuteGroups().length).toBeGreaterThan(0)

        const homeLineup = discovery.getHomeLineupElement()
        expect(discovery.getStartingLineupRows(homeLineup).length).toBe(11)
        expect(discovery.getFinishingLineupRows(homeLineup).length).toBe(18)
        expect(discovery.getUnusedSubRows(homeLineup).length).toBe(2)
    })
})
