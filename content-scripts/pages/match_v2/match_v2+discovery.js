// ---------------------------------------------------------------------------
// Selectors
// ---------------------------------------------------------------------------

// Page root: present only on the new match page (Classic and Modern share the
// same DOM, the classic/modern switch is a CSS-only toggle). Used for
// page-version routing between the legacy match page and this one.
export const matchReportV2RootSelector = "fw-match-report-v2"

// Header meta items, identified by their leading icon
const matchMetaItemSelector = "span.match-report-v2__meta-item"
const matchDateMetaSelector = `${matchMetaItemSelector}:has(i.bi-calendar-event)`
const competitionMetaSelector = `${matchMetaItemSelector}:has(i.bi-trophy)`
const leagueMetaSelector = `${matchMetaItemSelector}:has(i.bi-trophy-fill)`
const stadiumMetaSelector = `${matchMetaItemSelector}:has(i.bi-building)`
const attendanceMetaSelector = `${matchMetaItemSelector}:has(i.bi-people)`

// Scoreboard and teams
const scoreHomeSelector = "span.match-report-v2__score-home"
const scoreAwaySelector = "span.match-report-v2__score-away"
const scoreTimeSelector = "div.match-report-v2__score-time > span"
const homeTeamIdentitySelector = "span.match-report-v2__team-identity--home"
const awayTeamIdentitySelector = "span.match-report-v2__team-identity--away"
const clubNameSelector = "span.club-name"
const clubLinkSelector = "fw-club-hover a[href^='/en/club/']"
const flagSelector = "fw-flag"
const flagLinkSelector = "fw-flag a[href]"
const flagClassSelector = "fw-flag a > span"

// Controls. Toggle state is exposed via aria-pressed; the panels they bring
// into view are ABSENT from the DOM until toggled (not hidden).
const statsToggleSelector = 'button[aria-label="Stats"]'
const tacticsToggleSelector = 'button[aria-label="Tactics"]'
const lineupToggleSelector = 'button[aria-label="Lineup"]'
const showResultButtonSelector = 'button[aria-label="Show result"], button.match-report-v2__kickoff-result'
const displaySettingsButtonSelector = 'button[aria-label="Display settings"]'
// nth-child(1) = "Match stats" (additional match statistics),
// nth-child(2) = "Player stats"
const statsMoreButtonsSelector = "button.match-report-v2__stats-more-btn"

// Section presence gates
const statisticsSectionSelector = "div.match-report-v2__stats"
const tacticsSectionSelector = "div.match-report-v2__tactics"
const homeLineupSelector = "aside.match-report-v2__lineup--home"
const awayLineupSelector = "aside.match-report-v2__lineup--away"
const additionalStatsSelector = "div.match-report-v2__more-stats"
// Folded ("kickoff") state: placeholder 0-0 at 0' and "Show result" buttons.
// Once the result is shown the kickoff block is removed from the DOM.
const kickoffBodySelector = "div.match-report-v2__body--kickoff"

// Timeline (the match report on the new page)
const minuteGroupSelector = 'div.match-minute-group[id^="minute-"]'
const eventRowSelector = "div.match-event-row"
const opportunityGroupSelector = "div.match-opportunity-group"
const timelineSelector = "div.match-timeline"
const goalEventRowSelector = "div.match-event-row--goal"
const homeTeamEventClass = "match-report-team--home"
const awayTeamEventClass = "match-report-team--away"

// Lineup rows. The aside holds the finishing eleven in __lineup-list (subs
// who came on carry sub--in), the subbed-off starters in __lineup-bench
// (sub--out), and unused substitutes in __lineup-bench--unused.
export const lineupRowSelector = "div.match-report-v2__lineup-row"
export const lineupPositionSelector = "span.badge-position"
export const playerHoverLinkSelector = "fw-player-hover div.hovercard a[href^='/en/player/']"
export const playerNameSelector = "fw-player-hover div.hovercard a span"
const lineupBadgesSelector = "span.match-report-v2__lineup-badges"
export const lineupRatingSelector = "span.match-report-v2__lineup-rating"
export const lineupSubInSelector = "span.match-report-v2__lineup-sub--in"
export const lineupSubOutSelector = "span.match-report-v2__lineup-sub--out"
export const yellowCardSelector = "i.match-report-v2__lineup-card--yellow"
export const redCardSelector = "i.match-report-v2__lineup-card--red"
const fatigueSelector = "i.match-report-v2__lineup-fatigue"
export const lightInjurySelector = "i.match-report-v2__lineup-injury--light"
export const severeInjurySelector = "i.match-report-v2__lineup-injury--severe"
export const momSelector = "i.match-report-v2__lineup-mom"
const lineupListSelector = "div.match-report-v2__lineup-list"
const lineupBenchUsedSelector = "div.match-report-v2__lineup-bench:not(.match-report-v2__lineup-bench--unused)"
const lineupBenchUnusedSelector = "div.match-report-v2__lineup-bench--unused"
export const lineupRowUnusedClass = "match-report-v2__lineup-row--unused"

// Statistics and tactics rows (shared value/label spans)
const statRowSelector = "div.match-report-v2__stat-row"
const tacticRowSelector = "div.match-report-v2__tactic-row"
export const statValueHomeSelector = "span.match-report-v2__stat-home"
export const statLabelSelector = "span.match-report-v2__stat-label"
export const statValueAwaySelector = "span.match-report-v2__stat-away"

// Additional match statistics ("Match stats" expansion)
export const moreStatsCardSelector = "div.match-report-v2__more-stats-card"
export const moreStatRowSelector = "div.match-report-v2__more-stat-row"
export const statSectionHeaderSelector = "div.match-report-v2__stat-section"
export const moreStatsGridSelector = "div.match-report-v2__more-stats-grid"
export const insightValueClass = "match-report-v2__insight-val"

// Player statistics ("Player stats" expansion). Exclusive with the additional
// match statistics panel: opening one closes the other.
const playerStatsPanelSelector = "div.match-report-v2__player-stats"
const playerStatsRowSelector = "tr.match-report-v2__ps-row"
const playerStatsTableSelector = "table.match-report-v2__player-stats-table"
const playerStatsColumnSelector = "th.match-report-v2__ps-sort"
export const playerStatsZeroClass = "match-report-v2__ps-zero"
const playerStatsTeamTabHomeSelector = "button.match-report-v2__team-tab--home"
const playerStatsTeamTabAwaySelector = "button.match-report-v2__team-tab--away"

// ---------------------------------------------------------------------------
// Page state discovery
// ---------------------------------------------------------------------------

export function isNewMatchPage() {
    return document.querySelector(matchReportV2RootSelector) != null
}

// Only meaningful on the new match page (callers should check isNewMatchPage()
// first): the folded kickoff state is the one that offers "Show result".
export function isResultShown() {
    return document.querySelector(kickoffBodySelector) == null
}

export function hasStatisticsSection() {
    return document.querySelector(statisticsSectionSelector) != null
}

export function hasTacticsSection() {
    return document.querySelector(tacticsSectionSelector) != null
}

export function hasLineups() {
    return document.querySelector(homeLineupSelector) != null &&
        document.querySelector(awayLineupSelector) != null
}

export function hasAdditionalStats() {
    return document.querySelector(additionalStatsSelector) != null
}

export function hasPlayerStats() {
    return document.querySelector(playerStatsPanelSelector) != null
}

export function isTogglePressed(toggleSelector) {
    return document.querySelector(toggleSelector)?.getAttribute("aria-pressed") === "true"
}

// ---------------------------------------------------------------------------
// Node getters
// ---------------------------------------------------------------------------

export function getMatchDateElement() {
    return document.querySelector(matchDateMetaSelector)
}

export function getCompetitionMetaElement() {
    return document.querySelector(competitionMetaSelector)
}

export function getLeagueLink() {
    return document.querySelector(leagueMetaSelector)?.querySelector("a[href^='/en/league/']") ?? null
}

export function getStadiumElement() {
    return document.querySelector(stadiumMetaSelector)
}

export function getAttendanceElement() {
    return document.querySelector(attendanceMetaSelector)
}

export function getHomeTeamIdentity() {
    return document.querySelector(homeTeamIdentitySelector)
}

export function getAwayTeamIdentity() {
    return document.querySelector(awayTeamIdentitySelector)
}

export function getClubName(teamIdentity) {
    return teamIdentity?.querySelector(clubNameSelector) ?? null
}

export function getClubLink(teamIdentity) {
    return teamIdentity?.querySelector(clubLinkSelector) ?? null
}

export function getFlagElement(teamIdentity) {
    return teamIdentity?.querySelector(flagSelector) ?? null
}

export function getFlagLink(teamIdentity) {
    return teamIdentity?.querySelector(flagLinkSelector) ?? null
}

export function getFlagClassElement(teamIdentity) {
    return teamIdentity?.querySelector(flagClassSelector) ?? null
}

export function getScoreHomeElement() {
    return document.querySelector(scoreHomeSelector)
}

export function getScoreAwayElement() {
    return document.querySelector(scoreAwaySelector)
}

export function getScoreTimeElement() {
    return document.querySelector(scoreTimeSelector)
}

export function getStatsToggle() {
    return document.querySelector(statsToggleSelector)
}

export function getTacticsToggle() {
    return document.querySelector(tacticsToggleSelector)
}

export function getLineupToggle() {
    return document.querySelector(lineupToggleSelector)
}

export function getShowResultButton() {
    return document.querySelector(showResultButtonSelector)
}

export function getDisplaySettingsButton() {
    return document.querySelector(displaySettingsButtonSelector)
}

export function getStatsMoreButtons() {
    return document.querySelectorAll(statsMoreButtonsSelector)
}

export function getMinuteGroups() {
    return document.querySelectorAll(minuteGroupSelector)
}

export function getEventRows() {
    return document.querySelectorAll(eventRowSelector)
}

export function getOpportunityGroups() {
    return document.querySelectorAll(opportunityGroupSelector)
}

export function getTimelineElement() {
    return document.querySelector(timelineSelector)
}

export function getGoalEventRows() {
    return document.querySelectorAll(goalEventRowSelector)
}

export function isHomeEventRow(row) {
    return row.classList.contains(homeTeamEventClass)
}

export function isAwayEventRow(row) {
    return row.classList.contains(awayTeamEventClass)
}

export function getHomeLineupElement() {
    return document.querySelector(homeLineupSelector)
}

export function getAwayLineupElement() {
    return document.querySelector(awayLineupSelector)
}

// All players of one team: finishing eleven, subbed-off starters, unused subs
export function getFinishingLineupRows(lineupElement) {
    return lineupElement?.querySelectorAll(lineupRowSelector) ?? []
}

// Starting eleven: finishing-list players who never came on as a sub, plus
// the starters who were subbed off. The bench containers are nested inside
// the list, so the finishing eleven are its direct row children.
export function getStartingLineupRows(lineupElement) {
    const listRows = Array.from(lineupElement?.querySelectorAll(`${lineupListSelector} > ${lineupRowSelector}`) ?? [])
    const finishedStarters = listRows.filter(row => row.querySelector(lineupSubInSelector) == null)
    const subbedOff = lineupElement?.querySelectorAll(`${lineupBenchUsedSelector} ${lineupRowSelector}`) ?? []
    return [...finishedStarters, ...subbedOff]
}

export function getUnusedSubRows(lineupElement) {
    return lineupElement?.querySelectorAll(`${lineupBenchUnusedSelector} ${lineupRowSelector}`) ?? []
}

export function isUnusedLineupRow(row) {
    return row.classList.contains(lineupRowUnusedClass)
}

export function getStatRows() {
    return document.querySelectorAll(statRowSelector)
}

export function getTacticRows() {
    return document.querySelectorAll(tacticRowSelector)
}

export function getMoreStatRows() {
    return document.querySelectorAll(moreStatRowSelector)
}

export function getMoreStatsCards() {
    return document.querySelectorAll(moreStatsCardSelector)
}

export function getStatSectionHeaders(container) {
    return container.querySelectorAll(statSectionHeaderSelector)
}

export function getAdditionalStatsContainer() {
    return document.querySelector(additionalStatsSelector)
}

export function getPlayerStatsRows() {
    return document.querySelectorAll(playerStatsRowSelector)
}

export function getPlayerStatsColumnTitles() {
    return Array.from(document.querySelectorAll(`${playerStatsTableSelector} thead ${playerStatsColumnSelector}`))
        .map(th => th.title)
}

export function getPlayerStatsTeamTabHome() {
    return document.querySelector(playerStatsTeamTabHomeSelector)
}

export function getPlayerStatsTeamTabAway() {
    return document.querySelector(playerStatsTeamTabAwaySelector)
}
