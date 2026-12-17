import * as uiUtils from '../../core/ui_utils.js'

// ---------------------------------------------------------------------------
// Selectors
// ---------------------------------------------------------------------------

// Match header: date and the two team links with their flags
const matchDateSelector = "div.col-md-2:nth-child(1) > div:nth-child(1) > div:nth-child(1) > div:nth-child(2)"
const homeTeamLinkSelector = "div.col-lg-6:nth-child(1) > div:nth-child(1) > div:nth-child(1) > h5:nth-child(1) > a:nth-child(2)"
const homeTeamFlagSelector = "div.col-lg-6:nth-child(1) > div:nth-child(1) > div:nth-child(1) > h5:nth-child(1) > fw-flag"
const awayTeamLinkSelector = "div.col-lg-6:nth-child(2) > div:nth-child(1) > div:nth-child(1) > h5:nth-child(1) > a:nth-child(2)"
const awayTeamFlagSelector = "div.col-lg-6:nth-child(2) > div:nth-child(1) > div:nth-child(1) > h5:nth-child(1) > fw-flag"

// Competition symbol in the match header and the youth/senior badge next to it
const competitionSymbolSelector = 'div[touranchor="match.header"] div.card-body small > i.bi-trophy'
const competitionBadgeSelector = "span.badge"

// Tactics rows in the match header, keyed by the icon of the tactic
const tacticsContainerSelectors = {
    teamMentality: "div.justify-content-between:has(div.tactics-label i.bi-lightning-charge-fill)",
    styleOfPlay: "div.justify-content-between:has(div.tactics-label i.bi-diagram-3-fill)",
    marking: "div.justify-content-between:has(div.tactics-label i.bi-shield-fill)",
    defenceFocus: "div.justify-content-between:has(div.tactics-label i.bi-bullseye)",
    preferredSide: "div.justify-content-between:has(div.tactics-label i.bi-arrow-left-right)"
}
export const tacticsLabelSelector = "div.tactics-label > span"
export const tacticsHomeValueSelector = "div.text-end"
export const tacticsAwayValueSelector = "div.text-start"

// Lineup sections of the match page
const startingLineupsSelector = "div.lineup-section div.starting-lineup"
const finishingLineupsSelector = "div.lineup-section div.finishing-lineup"
const substitutesSelector = "div.lineup-section div.substitutes"

// One entry of a lineup (player row) and its inner elements
export const lineupPlayerRowSelector = ".d-flex.align-items-center.mb-2"
export const badgePositionSelector = ".badge-position"
export const hovercardPlayerLinkSelector = "fw-player-hover div.hovercard a"
export const hovercardPlayerNameSelector = "fw-player-hover div.hovercard a span"
export const playerHoverSelector = "fw-player-hover"
export const statusStackSelector = "div.player-status-stack"
export const goalCountSelector = "span.status-item > span.goal-count"
export const yellowCardSelector = "span.status-item > img.img-fluid.status-icon[src='assets/images/yellow.png']"
export const lightInjurySelector = "i.bi-capsule"
export const severeInjurySelector = "img[src='assets/images/injury.png']"

// Match report and statistics
const matchReportSelectors = ["div.match-view-premium", "div.match-view"]
const statisticsTableSelector = "fw-match-statistics table.match-stats-table"
export const statisticsSectionHeaderSpanSelector = "td > span"
export const statisticsSectionHeaderBoldSelector = "td > b"

// Fast forward button of the match toolbar and the plugin analyze buttons
// added next to it
export const fastForwardButtonSelector = ".btn.btn-outline-success.disabled-state"
export const externalAnalyzeButtonID = "EXTERNAL-ANALYZE-BUTTON"
export const analyzeButtonID = "ANALYZE-BUTTON"

// ---------------------------------------------------------------------------
// Page state discovery
// ---------------------------------------------------------------------------

export function isMatchHeaderLoaded() {
    const dateElement = getMatchDateElement()
    const homeTeamElement = getHomeTeamElement()
    const awayTeamElement = getAwayTeamElement()
    return !!(dateElement && dateElement.textContent && homeTeamElement && homeTeamElement.textContent && awayTeamElement && awayTeamElement.textContent)
}

export function areTacticsLoaded() {
    return Object.values(tacticsContainerSelectors).every(selector => document.querySelector(selector) != null)
}

export function hasStartingLineups() {
    return getStartingLineupContainers().length > 0
}

export function hasFinishingLineups() {
    return getFinishingLineupContainers().length > 0
}

// ---------------------------------------------------------------------------
// Node getters
// ---------------------------------------------------------------------------

export function getMatchDateElement() {
    return document.querySelector(matchDateSelector)
}

export function getHomeTeamElement() {
    return document.querySelector(homeTeamLinkSelector)
}

export function getHomeTeamFlagElement() {
    return document.querySelector(homeTeamFlagSelector)
}

export function getAwayTeamElement() {
    return document.querySelector(awayTeamLinkSelector)
}

export function getAwayTeamFlagElement() {
    return document.querySelector(awayTeamFlagSelector)
}

export function getCompetitionSymbol() {
    return document.querySelector(competitionSymbolSelector)
}

export function getCompetitionBadge(competitionSymbol) {
    return competitionSymbol.parentNode.nextElementSibling.querySelector(competitionBadgeSelector)
}

/**
 * @returns {Array<Element>|null} The five tactics containers in the fixed
 * order (team mentality, style of play, marking, defence focus, preferred
 * side), or null when any of them is missing
 */
export function getTacticsContainers() {
    if (!areTacticsLoaded()) {
        return null
    }
    return Object.values(tacticsContainerSelectors).map(selector => document.querySelector(selector))
}

export function getStartingLineupContainers() {
    return document.querySelectorAll(startingLineupsSelector)
}

export function getFinishingLineupContainers() {
    return document.querySelectorAll(finishingLineupsSelector)
}

export function getSubstitutesContainer(lineupContainer) {
    return uiUtils.nextMatching(lineupContainer, substitutesSelector)
}

export function getMatchReportElement() {
    for (const selector of matchReportSelectors) {
        const element = document.querySelector(selector)
        if (element) {
            return element
        }
    }
    return null
}

export function getStatisticsTable() {
    return document.querySelector(statisticsTableSelector)
}
