import { snapshotForDate } from '../../../shared/snapshots.js'
import * as db from '../../../database/db_access.js'

const POLL_INTERVAL_MS = 3000

/**
 * A player is incomplete when the snapshot at the match date lacks skills or
 * form: without both we cannot judge the effective skills and therefore what
 * is over/underperformance.
 */
function isIncomplete(record, matchDate) {
    const snapshot = record ? snapshotForDate(record, matchDate) : null
    const hasSkills = Boolean(snapshot && snapshot.skills && Object.keys(snapshot.skills).length > 0)
    return !hasSkills || !snapshot.form
}

/**
 * Shows a popup listing players of the match day squads whose skill and form
 * data are not in the database yet, with links to their player pages. Every
 * squad player is offered, not only the ones the report mentions: bench
 * players can go an entire match without a report line, yet the performance
 * tab lists them too. Opening a player page collects both (player.js); the
 * popup polls the database and removes the player from the list once both
 * are present, removing itself when the list is empty.
 *
 * The popup is only ever shown from the match page flow, one step after the
 * matchPlayers (the squads) were scraped and saved — so the squads are the
 * sole input and there is no report-based fallback. Empty squads mean the
 * scrape failed; the popup warns and completes without collecting anything
 * rather than blocking the Analyze button.
 * @param {String} [matchDate] match date, used to pick the skill snapshot
 * @param {Object} [squads] { teamName: [{ id, name, position }] } from the
 *   matchPlayers store, freshly scraped from the match page; the single
 *   source of truth for player->team attribution
 * @param {Object} [teamDetails] { teamName: { flagClasses, nationalTeamLink } }
 *   for the club flag decoration
 * @param {Function} [onComplete] called when the popup is done: either every
 *   listed player's data has arrived, the user dismissed the popup, or the
 *   popup failed internally. The match page uses it to reveal the Analyze
 *   button, so analysis stays possible in every case.
 * @param {Object} [options] - set keepPopupOnComplete to leave the popup in
 *   the DOM when the list empties, so the caller can turn it into an Analyze
 *   button instead of the popup disappearing. Dismissal always removes it.
 */
export async function showMissingSkillsPopup(matchDate, squads = null, teamDetails = null, onComplete = null, options = {}) {
    try {
        if (!squads || Object.keys(squads).length === 0) {
            console.warn("Missing-skills popup: no squads scraped for this match — nothing to collect, " +
                "are the lineups present on the match page?")
            if (onComplete) onComplete()
            return
        }
        const candidates = Object.entries(squads).flatMap(([team, players]) =>
            (players || []).map(player => ({ ...player, team })))
        const uniqueCandidates = [...new Map(
            candidates.filter(player => player.id != null).map(player => [String(player.id), player])
        ).values()]
        const records = (await db.bulkGetPlayers(uniqueCandidates.map(player => player.id))) || []
        const recordById = new Map(records.filter(Boolean).map(record => [String(record.id), record]))
        const missing = uniqueCandidates
            .filter(player => isIncomplete(recordById.get(String(player.id)), matchDate))
            .map(player => ({ id: player.id, name: player.name, team: player.team }))
        if (missing.length === 0) {
            if (onComplete) onComplete()
            return
        }

        if (document.getElementById("MISSING-SKILLS-POPUP")) {
            // A popup from a previous invocation is already polling; it will
            // fire its own completion. Firing here too is safe — the match
            // page's completion handler is idempotent.
            if (onComplete) onComplete()
            return
        }
        const popup = document.createElement("div")
        popup.id = "MISSING-SKILLS-POPUP"
        popup.className = "fw-missing-skills-popup"

        const title = document.createElement("div")
        title.className = "fw-missing-skills-title"
        const updateTitle = () => {
            title.textContent = `Players with missing skills or form (${itemsById.size}) — open their pages to collect:`
        }
        popup.appendChild(title)

        const openAllButton = document.createElement("button")
        openAllButton.className = "fw-missing-skills-open-all"
        openAllButton.textContent = "Open all profiles"
        openAllButton.title = "Opens every listed player page in a new tab"
        openAllButton.addEventListener("click", () => {
            for (const id of itemsById.keys()) {
                window.open("https://www.finalwhistle.org/en/player/" + id, "_blank")
            }
        })
        popup.appendChild(openAllButton)

        const list = document.createElement("ul")
        list.className = "fw-missing-skills-list"
        const itemsById = new Map()
        for (const player of missing) {
            const item = document.createElement("li")
            item.dataset.playerId = player.id
            const link = document.createElement("a")
            link.href = "https://www.finalwhistle.org/en/player/" + player.id
            link.target = "_blank"
            link.textContent = player.name || player.id
            item.appendChild(link)
            if (player.team) {
                item.appendChild(document.createTextNode(" ("))
                const flag = clubFlagElement((teamDetails || {})[player.team])
                if (flag) item.appendChild(flag)
                item.appendChild(document.createTextNode(`${player.team})`))
            }
            list.appendChild(item)
            itemsById.set(player.id, item)
        }
        popup.appendChild(list)
        updateTitle()

        const missingIds = [...itemsById.keys()]
        const pollHandle = setInterval(poll, POLL_INTERVAL_MS)

        async function poll() {
            try {
                const records = await db.bulkGetPlayers(missingIds)
                for (const record of records || []) {
                    if (!isIncomplete(record, matchDate) && itemsById.has(String(record.id))) {
                        itemsById.get(String(record.id)).remove()
                        itemsById.delete(String(record.id))
                    }
                }
                updateTitle()
                if (itemsById.size === 0) {
                    clearInterval(pollHandle)
                    if (!options.keepPopupOnComplete) {
                        popup.remove()
                    }
                    if (onComplete) onComplete()
                }
            } catch (error) {
                console.warn("Missing-skills popup: DB poll failed", error)
            }
        }

        const closeButton = document.createElement("button")
        closeButton.className = "fw-missing-skills-close"
        closeButton.textContent = "×"
        closeButton.title = "Dismiss"
        closeButton.addEventListener("click", () => {
            clearInterval(pollHandle)
            popup.remove()
            // The user opted out of collecting now; still allow analysis.
            if (onComplete) onComplete()
        })
        popup.appendChild(closeButton)
        document.body.appendChild(popup)
    } catch (error) {
        console.warn("Could not show the missing-skills popup", error)
        // Fail open: never let a popup error permanently hide the Analyze
        // button.
        if (onComplete) onComplete()
    }
}

/**
 * Builds the game's club flag markup (fw-flag > a > span with the flag
 * classes saved with the match record). The popup lives on a game page, so
 * the game's own stylesheet renders the flag.
 * @param {Object} [details] { flagClasses, nationalTeamLink } | null
 * @returns {Element|null}
 */
function clubFlagElement(details) {
    if (!details || !Array.isArray(details.flagClasses) || details.flagClasses.length === 0) return null
    const flag = document.createElement("fw-flag")
    const link = document.createElement("a")
    if (details.nationalTeamLink) {
        link.href = details.nationalTeamLink
    }
    const span = document.createElement("span")
    span.classList.add(...details.flagClasses)
    link.appendChild(span)
    flag.appendChild(link)
    return flag
}
