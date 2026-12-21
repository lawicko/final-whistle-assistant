import * as db from '../../database/db_access.js'
import * as utils from '../../core/utils.js'
import * as discovery from './match_v2+discovery.js'
import {
    processMatchPlayers,
    saveInjuriesAndMinutesPlayedForLineups,
    formatTacticsLabel,
    squadsFromMatchData,
    teamDetailsFromMatchData
} from '../match/match.js'
import { showMissingSkillsPopup } from '../match/match_analyzer/missing_skills_popup.js'
import { analyseParsedMatch } from '../match/match_analyser.js'
import { parseMatchV2 } from './match_v2+report_parser.js'

const GUIDANCE_ELEMENT_ID = "fw-match-v2-guidance"
const SCROLL_INDICATOR_ID = "fw-match-v2-scroll-indicator"
const GUIDANCE_TARGET_CLASS = "fw-match-v2-guidance-target"

// The additional match stats and player stats panels are exclusive: opening
// one closes the other. Each is therefore tracked as "seen at least once"
// instead of "currently visible", so the guide never asks for one after the
// user has already opened the other. Player stats additionally has Home/Away
// team tabs that render only one team at a time, so each team is tracked
// separately. State is per match.
let guidanceMatchID = null
let additionalStatsSeen = false
let playerStatsTeamsSeen = { home: false, away: false }
let popupMatchID = null

// Normalizes the header date text to the legacy "DD Mon YYYY, HH:mm" format.
// The live page renders the year ("20 Dec 2026, 12:00"); saved page samples
// of current-year matches omit it ("16 Dec, 12:00"), so the year is optional
// and defaults to the current year.
export function parseMatchDate(text) {
    const match = text.trim().match(/^(\d{1,2})\s+([A-Za-z]+)\s*(?:(\d{4})\s*)?,\s*(\d{1,2}:\d{2})$/)
    if (!match) {
        console.warn(`${utils.version} ⚽ Could not parse match date text:`, text)
        return text.trim()
    }
    const [, day, month, year, time] = match
    return `${day.padStart(2, "0")} ${month} ${year ?? new Date().getFullYear()}, ${time}`
}

export async function processMatchV2() {
    if (!discovery.isNewMatchPage()) {
        return
    }
    console.info(`${utils.version} ⚽ Processing NEW match page...`)

    const dateElement = discovery.getMatchDateElement()
    const homeIdentity = discovery.getHomeTeamIdentity()
    const awayIdentity = discovery.getAwayTeamIdentity()
    if (!dateElement || !homeIdentity || !awayIdentity) {
        console.info(`📄 New match page not loaded yet (can't find match date or teams)`)
        return
    }

    const matchID = utils.lastPathComponent(window.location.href)
    if (matchID !== guidanceMatchID) {
        guidanceMatchID = matchID
        additionalStatsSeen = false
        playerStatsTeamsSeen = { home: false, away: false }
        popupMatchID = null
    }

    const storedMatch = await db.getMatch(matchID)
    if (storedMatch) {
        // Resume from what is already stored instead of asking again.
        additionalStatsSeen = additionalStatsSeen || storedMatch.additionalStatisticsSaved === true
        playerStatsTeamsSeen.home = playerStatsTeamsSeen.home || Boolean(storedMatch.playerStats?.home)
        playerStatsTeamsSeen.away = playerStatsTeamsSeen.away || Boolean(storedMatch.playerStats?.away)
        if (isMatchDataComplete(storedMatch)) {
            // Everything is gathered: skip the guides and go straight to the
            // missing players panel / Analyze button.
            updateGuidance(null)
            await maybeShowMissingSkillsPopup()
            return
        }
    }

    await saveBasicMatchData(dateElement, homeIdentity, awayIdentity)

    // Capture hooks: each panel is parsed the first time it is seen,
    // regardless of which of the two exclusive panels is open right now.
    if (discovery.hasAdditionalStats() && !additionalStatsSeen) {
        additionalStatsSeen = true
        await saveAdditionalStatistics()
    }
    if (discovery.hasPlayerStats()) {
        const homePressed = discovery.getPlayerStatsTeamTabHome()?.getAttribute("aria-pressed") === "true"
        const awayPressed = discovery.getPlayerStatsTeamTabAway()?.getAttribute("aria-pressed") === "true"
        const team = homePressed ? "home" : awayPressed ? "away" : null
        if (team && !playerStatsTeamsSeen[team]) {
            playerStatsTeamsSeen[team] = true
            await savePlayerStatsForTeam(team)
        }
    }
    if (isBaseDataReady()) {
        const baseSaved = await saveBaseMatchData()
        if (baseSaved && additionalStatsSeen && playerStatsTeamsSeen.home && playerStatsTeamsSeen.away) {
            await maybeShowMissingSkillsPopup()
        }
    }

    const guidance = nextGuidanceStep()
    updateGuidance(guidance)
    if (!guidance) {
        console.info(`✅ New match page: all data sections available`)
    }
}

async function saveBasicMatchData(dateElement, homeIdentity, awayIdentity) {
    const competitionMeta = discovery.getCompetitionMetaElement()
    const competitionText = competitionMeta?.textContent.trim() ?? ""
    const competitionBadge = competitionMeta?.querySelector("span.badge")?.textContent.trim()
    // Same normalization as the legacy processor: strip the leading badge
    // letter ("Y League" -> "League")
    const competitionName = competitionText.replace(/^[A-Za-z]\s*/, "").trim()

    const matchID = utils.lastPathComponent(window.location.href)
    const homeClubLink = discovery.getClubLink(homeIdentity)
    const awayClubLink = discovery.getClubLink(awayIdentity)

    const teamDetails = (identity) => {
        const flagClassElement = discovery.getFlagClassElement(identity)
        const flagLink = discovery.getFlagLink(identity)
        return {
            ...(flagClassElement && { flagClasses: Array.from(flagClassElement.classList) }),
            ...(flagLink && { nationalTeamLink: flagLink.href })
        }
    }

    let matchData = {
        id: matchID,
        date: parseMatchDate(dateElement.textContent),
        competition: competitionName,
        competitionBadge: competitionBadge,
        homeTeamID: homeClubLink ? utils.lastPathComponent(homeClubLink.href) : undefined,
        homeTeamName: discovery.getClubName(homeIdentity)?.textContent.trim(),
        homeTeamDetails: teamDetails(homeIdentity),
        awayTeamID: awayClubLink ? utils.lastPathComponent(awayClubLink.href) : undefined,
        awayTeamName: discovery.getClubName(awayIdentity)?.textContent.trim(),
        awayTeamDetails: teamDetails(awayIdentity)
    }

    const matchDataFromStorage = await db.getMatch(matchID)
    if (matchDataFromStorage) {
        matchData = utils.mergeObjects(matchDataFromStorage, matchData)
    }
    await db.putMatch(matchData)
    console.debug("Basic match data", matchData)
    console.info(`📅📥 Saved basic match data to storage`)
}

const ignoredMatchTypesForPlayerCalculations = ["Friendly", "Quick match", "Custom competition", "Nt friendly", "Nt"]

function isBaseDataReady() {
    return discovery.isResultShown() &&
        discovery.hasStatisticsSection() &&
        discovery.hasTacticsSection() &&
        discovery.hasLineups()
}

// A match record is complete when every section the guidance captures has
// been saved, so a reload never has to ask for it again. The report must
// actually contain events: a collapsed-minutes page yields a timeline without
// event rows, and such a record has to go through the flow again.
function isMatchDataComplete(matchData) {
    return Boolean(
        countReportEvents(matchData.report) > 0 &&
        matchData.tactics &&
        matchData.statistics &&
        matchData.startingLineups &&
        matchData.finishingLineups &&
        matchData.additionalStatisticsSaved &&
        matchData.playerStats?.home &&
        matchData.playerStats?.away
    )
}

// How many events the stored/captured report HTML yields when parsed. Zero
// means the timeline is empty (minutes collapsed) or unparseable.
function countReportEvents(reportHtml) {
    if (!reportHtml) return 0
    try {
        return parseMatchV2(reportHtml).events.length
    } catch (error) {
        console.warn(`${utils.version} ⚽ Could not parse the match report for event counting`, error)
        return 0
    }
}

// mergeObjects is shallow, so statistics sections are merged explicitly to
// preserve sections saved by earlier passes or visits
function mergeStatistics(stored, updates) {
    const merged = { ...(stored || {}) }
    for (const [section, rows] of Object.entries(updates)) {
        merged[section] = { ...(merged[section] || {}), ...rows }
    }
    return merged
}

async function saveBaseMatchData() {
    const matchID = utils.lastPathComponent(window.location.href)
    const stored = await db.getMatch(matchID)
    if (!stored) return false
    const report = discovery.getTimelineElement()?.innerHTML
    if (report && countReportEvents(report) === 0) {
        // The minutes are collapsed: the timeline has no event rows. Saving
        // now would store an empty report (and report-derived data like goal
        // scorers or minutes played) over a possibly good record, so skip and
        // let the guidance ask for the minutes to be expanded instead.
        console.info(`⏸️ Match timeline has no events (minutes collapsed?) — skipping base data save`)
        return false
    }
    const tactics = parseTactics()
    const statistics = mergeStatistics(stored.statistics, parseBaseStatistics())
    const { startingLineups, finishingLineups } = parseLineups()
    const matchData = { ...stored, tactics, statistics, startingLineups, finishingLineups, ...(report && { report }) }
    await db.putMatch(matchData)
    console.info(`🧍📋📊 Saved tactics, lineups and statistics to storage`)

    const matchPlayers = processMatchPlayers(matchData)
    await db.bulkPutMatchPlayers(matchPlayers)
    console.info(`⚽ Saved match players to storage`)

    if (ignoredMatchTypesForPlayerCalculations.includes(matchData.competition)) {
        console.info(`⏩ Skipping player minutes and injuries processing for ${matchData.competition}`)
    } else {
        await saveInjuriesAndMinutesPlayedForLineups(finishingLineups, new Date(matchData.date))
    }
    return true
}

async function saveAdditionalStatistics() {
    const matchID = utils.lastPathComponent(window.location.href)
    const stored = await db.getMatch(matchID)
    if (!stored) return
    const statistics = mergeStatistics(stored.statistics, parseAdditionalStatistics())
    await db.putMatch({ ...stored, statistics, additionalStatisticsSaved: true })
    console.info(`📊 Saved additional match statistics to storage`)
}

async function savePlayerStatsForTeam(team) {
    const matchID = utils.lastPathComponent(window.location.href)
    const stored = await db.getMatch(matchID)
    if (!stored) return
    const playerStats = { ...(stored.playerStats || {}), [team]: parsePlayerStatsRows() }
    await db.putMatch({ ...stored, playerStats })
    console.info(`🧍 Saved player statistics for the ${team} team to storage`)
}

// Once every data section has been captured, collect missing player profiles
// through the legacy popup, keeping it on screen for the Analyze button.
async function maybeShowMissingSkillsPopup() {
    const matchID = utils.lastPathComponent(window.location.href)
    if (popupMatchID === matchID) return
    popupMatchID = matchID
    const matchData = await db.getMatch(matchID)
    if (!matchData) return
    const matchPlayers = await db.getMatchPlayersForMatch(matchID)
    const squads = squadsFromMatchData(matchData, matchPlayers)
    const teamDetails = teamDetailsFromMatchData(matchData)
    await showMissingSkillsPopup(
        matchData.date,
        squads,
        teamDetails,
        showAnalyzeButton,
        { keepPopupOnComplete: true }
    )
}

// Idempotent: turns the missing-skills popup into an Analyze button, or shows
// a small popup with just the button when there was nothing to collect or the
// popup was dismissed. A Re-parse button sits below Analyze: it re-reads the
// current page and overwrites the saved base data, which also refreshes older
// matches saved by previous plugin versions.
function showAnalyzeButton() {
    if (document.getElementById("fw-match-v2-analyze-button")) return
    let popup = document.getElementById("MISSING-SKILLS-POPUP")
    if (!popup) {
        popup = document.createElement("div")
        popup.id = "MISSING-SKILLS-POPUP"
        popup.className = "fw-missing-skills-popup"
        document.body.appendChild(popup)
    }
    popup.innerHTML = ""
    const button = document.createElement("button")
    button.id = "fw-match-v2-analyze-button"
    button.className = "fw-missing-skills-open-all"
    button.textContent = "Analyze"
    button.addEventListener("click", handleAnalyzeV2)
    popup.appendChild(button)
    const reparseButton = document.createElement("button")
    reparseButton.id = "fw-match-v2-reparse-button"
    reparseButton.className = "fw-missing-skills-open-all"
    reparseButton.textContent = "Re-parse"
    reparseButton.title = "Re-read the match page and overwrite the saved report data"
    reparseButton.style.display = "block"
    reparseButton.style.marginTop = "8px"
    reparseButton.addEventListener("click", handleReparseV2)
    popup.appendChild(reparseButton)
}

async function handleReparseV2() {
    const saved = await saveBaseMatchData()
    if (!saved) {
        console.info(`⏸️ Re-parse skipped: the page has no events (minutes collapsed?)`)
    }
    // Re-run the standard flow so the guidance/popup reflect the new state.
    await processMatchV2()
}

async function handleAnalyzeV2() {
    const matchID = utils.lastPathComponent(window.location.href)
    const analysisData = await analysisDataFromMatchID(matchID)
    if (!analysisData) return
    browser.runtime.sendMessage({ type: "openAnalyzer", analysisData })
}

export async function analysisDataFromMatchID(matchID) {
    const matchData = await db.getMatch(matchID)
    if (!matchData) {
        console.error(`${utils.version} ⚽ No match with this ID in the DB:`, matchID)
        return null
    }
    if (!matchData.report) {
        console.error(`${utils.version} ⚽ No match report saved for this match:`, matchID)
        return null
    }
    const matchPlayers = await db.getMatchPlayersForMatch(matchID)
    const squads = squadsFromMatchData(matchData, matchPlayers)
    const parsed = parseMatchV2(matchData.report, {
        homeTeamName: matchData.homeTeamName,
        awayTeamName: matchData.awayTeamName,
    })
    if (parsed.events.length === 0) {
        console.error(`${utils.version} ⚽ The saved match report contains no events (minutes were collapsed?):`, matchID)
        return null
    }
    const analysisData = await analyseParsedMatch(parsed, null, {
        matchDate: matchData.date,
        squads,
    })
    // v2 report rows carry no per-mention position annotations, so players
    // with judged actions would keep empty positions (the performance tab
    // reads them from actor annotations). Fill from the lineup-derived
    // lookup — the same source the events tab badges use.
    const positionsById = analysisData.playerPositionsById || {}
    for (const player of analysisData.performance || []) {
        const positions = positionsById[String(player.id)]
        if (positions && positions.length > 0) player.positions = [...positions]
    }
    analysisData.teamDetails = teamDetailsFromMatchData(matchData)
    console.info(`${utils.version} ⚽ Analysis data: ${Object.keys(squads || {}).length} squad teams, ` +
        `${Object.keys(analysisData.playerPositionsById || {}).length} positions by id, ` +
        `${analysisData.events.length} events`)
    return analysisData
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

const TACTIC_LABEL_MAP = { "Mentality": "Team Mentality" }

export function parseTactics() {
    const tactics = { home: {}, away: {} }
    // "&" becomes a space so "Left & Right" normalizes like the legacy
    // "Left right" ("left_right")
    const formatValue = (element) => formatTacticsLabel((element?.textContent.trim() ?? "").replace(/&/g, " "))
    for (const row of discovery.getTacticRows()) {
        const rawLabel = row.querySelector(discovery.statLabelSelector)?.textContent.trim()
        if (!rawLabel) continue
        const label = formatTacticsLabel(TACTIC_LABEL_MAP[rawLabel] ?? rawLabel)
        tactics.home[label] = formatValue(row.querySelector(discovery.statValueHomeSelector))
        tactics.away[label] = formatValue(row.querySelector(discovery.statValueAwaySelector))
    }
    return tactics
}

const STAT_TITLE_MAP = {
    "Possession": "Ball Possession",
    "Shots": "Goal Attempts",
    "Free kicks": "Free Kicks"
}

function parseStatValue(text, ratioTotal = false) {
    const clean = text.trim()
    if (ratioTotal && clean.includes("/")) {
        // "on target / total" — the legacy Goal Attempts row stored the total
        return parseInt(clean.split("/").pop())
    }
    const match = clean.match(/\d+(\.\d+)?/)
    return match ? parseFloat(match[0]) : null
}

function collectGoalScorers() {
    const scorers = { home: {}, away: {} }
    for (const row of discovery.getGoalEventRows()) {
        const team = discovery.isHomeEventRow(row) ? "home" : "away"
        // The first player link is the scorer, later ones are assists
        const link = row.querySelector(discovery.playerHoverLinkSelector)
        if (!link) continue
        const id = utils.lastPathComponent(link.href)
        scorers[team][id] = (scorers[team][id] || 0) + 1
    }
    return scorers
}

export function parseBaseStatistics() {
    const general = {}
    for (const row of discovery.getStatRows()) {
        const label = row.querySelector(discovery.statLabelSelector)?.textContent.trim()
        if (!label) continue
        const title = STAT_TITLE_MAP[label] ?? label
        const ratioTotal = label === "Shots"
        general[title] = {
            home: parseStatValue(row.querySelector(discovery.statValueHomeSelector)?.textContent ?? "", ratioTotal),
            away: parseStatValue(row.querySelector(discovery.statValueAwaySelector)?.textContent ?? "", ratioTotal)
        }
    }
    // The new page has no Goals stat row; count goal events from the report
    const scorers = collectGoalScorers()
    general["Goals"] = {
        home: Object.values(scorers.home).reduce((a, b) => a + b, 0),
        away: Object.values(scorers.away).reduce((a, b) => a + b, 0)
    }
    return { General: general }
}

export function parseAdditionalStatistics() {
    const sections = {}
    const container = discovery.getAdditionalStatsContainer()
    if (!container) return sections
    let currentSection = null
    const elements = container.querySelectorAll(`${discovery.statSectionHeaderSelector}, ${discovery.moreStatsGridSelector}`)
    for (const element of elements) {
        if (element.matches(discovery.statSectionHeaderSelector)) {
            currentSection = element.textContent.trim()
            sections[currentSection] = sections[currentSection] || {}
        } else if (currentSection) {
            for (const row of element.querySelectorAll(discovery.moreStatRowSelector)) {
                const label = row.querySelector(discovery.statLabelSelector)?.textContent.trim()
                if (!label) continue
                const homeElement = row.querySelector(discovery.statValueHomeSelector)
                const awayElement = row.querySelector(discovery.statValueAwaySelector)
                const isInsight = homeElement?.classList.contains(discovery.insightValueClass)
                sections[currentSection][label] = {
                    home: isInsight ? homeElement.textContent.trim() : parseStatValue(homeElement?.textContent ?? ""),
                    away: isInsight ? awayElement.textContent.trim() : parseStatValue(awayElement?.textContent ?? "")
                }
            }
        }
    }
    return sections
}

function matchDuration() {
    const groups = discovery.getMinuteGroups()
    if (groups.length > 0) {
        const minute = parseInt(groups[groups.length - 1].id.replace("minute-", ""))
        if (minute) return minute
    }
    return 90
}

function parseMinute(text) {
    return parseInt(text.match(/\d+/)?.[0] ?? "0")
}

function parseLineupPlayer(row, duration, teamScorers) {
    const link = row.querySelector(discovery.playerHoverLinkSelector)
    const player = {
        id: link ? utils.lastPathComponent(link.href) : undefined,
        name: row.querySelector(discovery.playerNameSelector)?.textContent.trim(),
        position: row.querySelector(discovery.lineupPositionSelector)?.textContent.trim()
    }
    const subIn = row.querySelector(discovery.lineupSubInSelector)
    const subOut = row.querySelector(discovery.lineupSubOutSelector)
    if (discovery.isUnusedLineupRow(row)) {
        player.minutes = "0"
    } else if (subIn) {
        player.minutes = String(Math.max(duration - parseMinute(subIn.title || subIn.textContent), 0))
    } else if (subOut) {
        player.minutes = String(parseMinute(subOut.textContent))
    } else {
        player.minutes = String(duration)
    }
    const goals = teamScorers[player.id] || 0
    if (goals > 0) player.goals = goals
    if (row.querySelector(discovery.yellowCardSelector)) player.cards = "🟨"
    if (row.querySelector(discovery.redCardSelector)) player.cards = "🟥"
    if (row.querySelector(discovery.lightInjurySelector)) player.injury = "light"
    if (row.querySelector(discovery.severeInjurySelector)) player.injury = "severe"
    return player
}

export function parseLineups() {
    const duration = matchDuration()
    const scorers = collectGoalScorers()
    const parseTeam = (lineupElement, team) => {
        const finishing = Array.from(discovery.getFinishingLineupRows(lineupElement))
            .map(row => parseLineupPlayer(row, duration, scorers[team]))
        const starting = discovery.getStartingLineupRows(lineupElement).map(row => {
            const link = row.querySelector(discovery.playerHoverLinkSelector)
            return {
                id: link ? utils.lastPathComponent(link.href) : undefined,
                name: row.querySelector(discovery.playerNameSelector)?.textContent.trim(),
                position: row.querySelector(discovery.lineupPositionSelector)?.textContent.trim()
            }
        })
        return { starting, finishing }
    }
    const home = parseTeam(discovery.getHomeLineupElement(), "home")
    const away = parseTeam(discovery.getAwayLineupElement(), "away")
    return {
        startingLineups: { home: home.starting, away: away.starting },
        finishingLineups: { home: home.finishing, away: away.finishing }
    }
}

export function parsePlayerStatsRows() {
    const columns = discovery.getPlayerStatsColumnTitles()
    return Array.from(discovery.getPlayerStatsRows()).map(row => {
        const cells = row.querySelectorAll("td")
        const playerCell = cells[0]
        const link = playerCell?.querySelector(discovery.playerHoverLinkSelector)
        const stats = {}
        columns.forEach((title, index) => {
            const cell = cells[index + 1]
            if (!cell) return
            const rating = cell.querySelector(discovery.lineupRatingSelector)
            if (rating) {
                stats[title] = parseFloat(rating.textContent)
            } else if (cell.classList.contains(discovery.playerStatsZeroClass)) {
                stats[title] = null
            } else {
                stats[title] = cell.textContent.trim()
            }
        })
        return {
            id: link ? utils.lastPathComponent(link.href) : undefined,
            name: playerCell?.querySelector(discovery.playerNameSelector)?.textContent.trim(),
            position: playerCell?.querySelector(discovery.lineupPositionSelector)?.textContent.trim(),
            mom: playerCell?.querySelector(discovery.momSelector) != null,
            stats
        }
    })
}

// Returns the first not-yet-available data step as { target, text }, or null
// when everything the processor needs is on the page.
function nextGuidanceStep() {
    if (!discovery.isResultShown()) {
        return {
            target: discovery.getShowResultButton(),
            text: "Click “Show result” to reveal the match result"
        }
    }
    if (!discovery.hasStatisticsSection()) {
        return { target: discovery.getStatsToggle(), text: "Click “Stats” to show match statistics" }
    }
    if (!discovery.hasTacticsSection()) {
        return { target: discovery.getTacticsToggle(), text: "Click “Tactics” to show tactics" }
    }
    if (!discovery.hasLineups()) {
        return { target: discovery.getLineupToggle(), text: "Click “Lineup” to show lineups" }
    }

    // A timeline without event rows means the minutes were collapsed; the
    // base data save is skipped until the user expands them again.
    const timeline = discovery.getTimelineElement()
    if (timeline && countReportEvents(timeline.innerHTML) === 0) {
        return {
            target: discovery.getDisplaySettingsButton() || timeline,
            text: "Open “Display settings” and click “Expand all minutes” to load the match events"
        }
    }

    const statsMoreButtons = discovery.getStatsMoreButtons()
    if (!additionalStatsSeen && statsMoreButtons[0]) {
        // The panel renders lower on the page, so the user may need to scroll
        return { target: statsMoreButtons[0], text: "Scroll and click “Match stats” to show additional statistics" }
    }
    // Player stats is new (no legacy equivalent); its data is stored for
    // future use, nothing depends on it. Both team tabs must be captured.
    const teamsComplete = playerStatsTeamsSeen.home && playerStatsTeamsSeen.away
    if (!teamsComplete) {
        if (!discovery.hasPlayerStats()) {
            if (statsMoreButtons[1]) {
                return { target: statsMoreButtons[1], text: "Scroll and click “Player stats” to show player statistics" }
            }
        } else {
            // The panel is open and the pressed team was just captured above,
            // so guide to the tab that has not been captured yet.
            const homeTab = discovery.getPlayerStatsTeamTabHome()
            const awayTab = discovery.getPlayerStatsTeamTabAway()
            if (!playerStatsTeamsSeen.home && homeTab) {
                return { target: homeTab, text: "Scroll and click “Home” tab to show home player statistics" }
            }
            if (!playerStatsTeamsSeen.away && awayTab) {
                return { target: awayTab, text: "Scroll and click “Away” tab to show away player statistics" }
            }
        }
    }
    return null
}

let activeGuidanceTarget = null

function updateGuidance(guidance) {
    let element = document.getElementById(GUIDANCE_ELEMENT_ID)
    if (!guidance || !guidance.target) {
        activeGuidanceTarget?.classList.remove(GUIDANCE_TARGET_CLASS)
        activeGuidanceTarget = null
        document.getElementById(SCROLL_INDICATOR_ID)?.remove()
        element?.remove()
        return
    }
    if (activeGuidanceTarget !== guidance.target) {
        activeGuidanceTarget?.classList.remove(GUIDANCE_TARGET_CLASS)
        activeGuidanceTarget = guidance.target
        activeGuidanceTarget.classList.add(GUIDANCE_TARGET_CLASS)
    }
    if (!element) {
        element = document.createElement("div")
        element.id = GUIDANCE_ELEMENT_ID
        document.body.appendChild(element)
    }
    if (element.textContent !== guidance.text) {
        element.textContent = guidance.text
    }
    positionGuidance(element)
}

function positionGuidance(element) {
    if (!activeGuidanceTarget) {
        return
    }
    const rect = activeGuidanceTarget.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) {
        // The target is not rendered (e.g. the stats-more row is d-none below
        // the md breakpoint): a zero rect would park the popover offscreen,
        // so fall back to a fixed spot at the top center (without the arrow).
        console.debug(`${utils.version} ⚽ Guidance target not rendered, using fallback position`)
        document.getElementById(SCROLL_INDICATOR_ID)?.remove()
        element.classList.add("fallback")
        element.style.top = "16px"
        element.style.left = "50%"
        return
    }
    element.classList.remove("fallback")
    updateScrollIndicator(rect)
    // The arrow only makes sense when the guide sits directly below a fully
    // visible button; while the user needs to scroll to reach the target it
    // would point at nothing.
    const fullyVisible = rect.top >= 0 && rect.bottom <= window.innerHeight
    element.classList.toggle("no-arrow", !fullyVisible)
    const top = Math.min(Math.max(rect.bottom + 8, 8), window.innerHeight - 60)
    const left = Math.min(Math.max(rect.left + rect.width / 2, 90), window.innerWidth - 90)
    element.style.top = `${top}px`
    element.style.left = `${left}px`
}

// Animated chevron at the viewport edge pointing toward an offscreen target.
// Shown only while the target needs scrolling; hidden once it is fully visible.
function updateScrollIndicator(rect) {
    let indicator = document.getElementById(SCROLL_INDICATOR_ID)
    const fullyVisible = rect.top >= 0 && rect.bottom <= window.innerHeight
    if (fullyVisible) {
        indicator?.remove()
        return
    }
    if (!indicator) {
        indicator = document.createElement("div")
        indicator.id = SCROLL_INDICATOR_ID
        document.body.appendChild(indicator)
    }
    const above = rect.top < 0
    indicator.classList.toggle("above", above)
    indicator.classList.toggle("below", !above)
}

// Scrolling and resizing fire no DOM mutations, so no processing pass would
// reposition the popover otherwise.
window.addEventListener("resize", () => {
    const element = document.getElementById(GUIDANCE_ELEMENT_ID)
    if (element) positionGuidance(element)
})
window.addEventListener("scroll", () => {
    const element = document.getElementById(GUIDANCE_ELEMENT_ID)
    if (element) positionGuidance(element)
}, true)
