// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { showMissingSkillsPopup } from '../../content-scripts/pages/match/match_analyzer/missing_skills_popup.js'

const fixturesDir = join(import.meta.dirname, "../../match-analyzer-guide/match-reports")

function loadFixture(name) {
    return readFileSync(join(fixturesDir, name), "utf8")
}

function fixtureFiles() {
    return readdirSync(fixturesDir).filter(f => f.endsWith(".match"))
}

// The popup takes squads as its sole input (it always runs right after the
// match page saved the matchPlayers). Build the squads for a fixture from
// the players its report references.
async function squadsForFixture(fixtureName) {
    const { parseMatch } = await import('../../content-scripts/pages/match/match_analyzer/parser.js')
    const { collectPlayers } = await import('../../content-scripts/pages/match/match_analyzer/performance.js')
    const { events } = parseMatch(loadFixture(fixtureName))
    return { "Match Teams": collectPlayers(events).map(({ id, name }) => ({ id, name })) }
}

// A DB where all players start without skills, so every report player is
// "missing". bulkGetPlayers answers both analyseMatch and the popup poll.
function makeDbMock() {
    const players = new Map()
    return {
        players,
        sendMessage: vi.fn(async (msg) => {
            if (msg.type === "bulkGetPlayers") {
                return msg.keysArray.map(id => players.get(String(id)))
            }
            return null
        }),
    }
}

describe("missing-skills popup", () => {
    let db

    beforeEach(() => {
        document.body.replaceChildren()
        db = makeDbMock()
        globalThis.browser.runtime.sendMessage = db.sendMessage
        vi.useFakeTimers()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it("stays hidden when the database knows every player's skills and form", async () => {
        const { parseMatch } = await import('../../content-scripts/pages/match/match_analyzer/parser.js')
        const { collectPlayers } = await import('../../content-scripts/pages/match/match_analyzer/performance.js')
        const { events } = parseMatch(loadFixture("2026.11.20.madfighters.match"))
        const skills = { Passing: { value: 50, exact: true } }
        const form = { value: 70, description: "Superb" }
        for (const player of collectPlayers(events)) {
            db.players.set(player.id, { id: player.id, name: player.name, skills, form })
        }

        await showMissingSkillsPopup(null, await squadsForFixture("2026.11.20.madfighters.match"))
        await vi.advanceTimersByTimeAsync(0)

        expect(document.getElementById("MISSING-SKILLS-POPUP")).toBeNull()
    })

    it("stays visible when only skills are known, without form", async () => {
        const { parseMatch } = await import('../../content-scripts/pages/match/match_analyzer/parser.js')
        const { collectPlayers } = await import('../../content-scripts/pages/match/match_analyzer/performance.js')
        const { events } = parseMatch(loadFixture("2026.11.20.madfighters.match"))
        const skills = { Passing: { value: 50, exact: true } }
        for (const player of collectPlayers(events)) {
            db.players.set(player.id, { id: player.id, name: player.name, skills })
        }

        await showMissingSkillsPopup(null, await squadsForFixture("2026.11.20.madfighters.match"))
        await vi.advanceTimersByTimeAsync(0)

        // Both skills and form are needed to judge effective performance.
        expect(document.getElementById("MISSING-SKILLS-POPUP")).not.toBeNull()
    })

    it("lists missing players with links and clears them as skills arrive", async () => {
        await showMissingSkillsPopup(null, await squadsForFixture("2026.10.07.balon.match"))
        await vi.advanceTimersByTimeAsync(0)

        const popup = document.getElementById("MISSING-SKILLS-POPUP")
        expect(popup).not.toBeNull()
        const items = [...popup.querySelectorAll("li")]
        expect(items.length).toBeGreaterThan(0)
        for (const item of items) {
            const link = item.querySelector("a")
            expect(link.getAttribute("href")).toBe("https://www.finalwhistle.org/en/player/" + item.dataset.playerId)
        }

        // The user opens a player page and the data is saved: the poll
        // removes that player from the list (skills and form both needed).
        const first = items[0]
        db.players.set(first.dataset.playerId, {
            id: first.dataset.playerId,
            skills: { Passing: { value: 50, exact: true } },
            form: { value: 70, description: "Superb" },
        })
        await vi.advanceTimersByTimeAsync(3000)
        expect(document.getElementById("MISSING-SKILLS-POPUP")).not.toBeNull()
        expect([...popup.querySelectorAll("li")]).not.toContain(first)

        // Once everybody has skills and form, the popup removes itself.
        for (const item of [...popup.querySelectorAll("li")]) {
            db.players.set(item.dataset.playerId, {
                id: item.dataset.playerId,
                skills: { Passing: { value: 50, exact: true } },
                form: { value: 70, description: "Superb" },
            })
        }
        await vi.advanceTimersByTimeAsync(3000)
        expect(document.getElementById("MISSING-SKILLS-POPUP")).toBeNull()
    })

    it("closes on the dismiss button and stops polling", async () => {
        await showMissingSkillsPopup(null, await squadsForFixture("2026.10.07.balon.match"))
        await vi.advanceTimersByTimeAsync(0)

        const popup = document.getElementById("MISSING-SKILLS-POPUP")
        const callsBefore = db.sendMessage.mock.calls.length
        popup.querySelector(".fw-missing-skills-close").click()
        expect(document.getElementById("MISSING-SKILLS-POPUP")).toBeNull()

        await vi.advanceTimersByTimeAsync(9000)
        expect(db.sendMessage.mock.calls.length).toBe(callsBefore)
    })

    it("produces a missing list for every fixture", async () => {
        for (const file of fixtureFiles()) {
            document.body.replaceChildren()
            await showMissingSkillsPopup(null, await squadsForFixture(file))
            await vi.advanceTimersByTimeAsync(0)
            const popup = document.getElementById("MISSING-SKILLS-POPUP")
            if (popup) popup.remove()
            expect(popup !== null, file).toBe(true)
        }
    })

    it("completes without a popup when no squads were scraped", async () => {
        const onComplete = vi.fn()
        await showMissingSkillsPopup(null, null, null, onComplete)
        await vi.advanceTimersByTimeAsync(0)
        expect(document.getElementById("MISSING-SKILLS-POPUP")).toBeNull()
        // Fail-open: the Analyze button must not stay hidden.
        expect(onComplete).toHaveBeenCalledTimes(1)
    })

    it("offers every match-day squad player, even those the report never mentions", async () => {
        const squads = {
            "Fc Madfighters": [{ id: "1754307", name: "Horacy Jędryka", position: "FW" }],
            "Legion Lublin F.C.": [
                { id: "1773252", name: "Diego Estanislao Alegre", position: "LM" },
                { id: "999999", name: "Unused Substitute", position: "GK" },
            ],
        }
        await showMissingSkillsPopup(null, squads)
        await vi.advanceTimersByTimeAsync(0)

        const popup = document.getElementById("MISSING-SKILLS-POPUP")
        expect(popup).not.toBeNull()
        const listedIds = [...popup.querySelectorAll("li")].map(item => item.dataset.playerId)
        // The substitute has no report line at all; the squads know him.
        expect(listedIds).toContain("999999")
        expect(listedIds).toContain("1773252")
        // No duplicate entries for players both squads and report know.
        expect(listedIds.filter(id => id === "1773252").length).toBe(1)
    })

    it("signals completion so the match page can reveal the Analyze button", async () => {
        const onComplete = vi.fn()

        // Everything already collected: no popup, immediate completion.
        const { parseMatch } = await import('../../content-scripts/pages/match/match_analyzer/parser.js')
        const { collectPlayers } = await import('../../content-scripts/pages/match/match_analyzer/performance.js')
        const { events } = parseMatch(loadFixture("2026.11.20.madfighters.match"))
        const complete = { skills: { Passing: { value: 50, exact: true } }, form: { value: 70, description: "Superb" } }
        for (const player of collectPlayers(events)) {
            db.players.set(player.id, { id: player.id, name: player.name, ...complete })
        }
        await showMissingSkillsPopup(null, await squadsForFixture("2026.11.20.madfighters.match"), null, onComplete)
        await vi.advanceTimersByTimeAsync(0)
        expect(document.getElementById("MISSING-SKILLS-POPUP")).toBeNull()
        expect(onComplete).toHaveBeenCalledTimes(1)

        // Data missing: completion only once the last profile arrives.
        onComplete.mockClear()
        db.players.clear()
        document.body.replaceChildren()
        await showMissingSkillsPopup(null, await squadsForFixture("2026.11.20.madfighters.match"), null, onComplete)
        await vi.advanceTimersByTimeAsync(0)
        expect(onComplete).not.toHaveBeenCalled()

        // The title count tracks the poll: completing all but one player
        // leaves "(1)" at the top.
        const items = [...document.querySelectorAll(".fw-missing-skills-list li")]
        expect(items.length).toBeGreaterThan(1)
        for (const item of items.slice(1)) {
            db.players.set(item.dataset.playerId, { id: item.dataset.playerId, ...complete })
        }
        await vi.advanceTimersByTimeAsync(3000)
        expect(document.querySelector(".fw-missing-skills-title").textContent).toContain("(1)")

        for (const item of [...document.querySelectorAll(".fw-missing-skills-list li")]) {
            db.players.set(item.dataset.playerId, { id: item.dataset.playerId, ...complete })
        }
        await vi.advanceTimersByTimeAsync(3000)
        expect(document.getElementById("MISSING-SKILLS-POPUP")).toBeNull()
        expect(onComplete).toHaveBeenCalledTimes(1)

        // Dismissing the popup also completes: the user opted out, but the
        // Analyze button must not stay hidden forever.
        onComplete.mockClear()
        db.players.clear()
        document.body.replaceChildren()
        await showMissingSkillsPopup(null, await squadsForFixture("2026.11.20.madfighters.match"), null, onComplete)
        await vi.advanceTimersByTimeAsync(0)
        document.querySelector(".fw-missing-skills-close").click()
        expect(onComplete).toHaveBeenCalledTimes(1)
    })
})
