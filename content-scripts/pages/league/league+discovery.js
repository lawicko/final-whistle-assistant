import { matchLinkQuery, navTabsQuery } from '../../core/ui_utils.js'

// ---------------------------------------------------------------------------
// Selectors
// ---------------------------------------------------------------------------

// The currently selected tabs in the page header; the league page shows
// different content depending on the selected tab
const activeTabsSelector = `${navTabsQuery} > li.nav-item > a.nav-link.active[aria-selected='true']`

const fixturesTabLabel = "Fixtures"
const overviewTabLabel = "Overview"
const lastRoundTabLabel = "Last Round"

// Rows of the league fixtures table that belong to played matches; they contain
// a link to the match page
const playedMatchesSelector = `table.league-round-table--results tr:has(td a ${matchLinkQuery})`

// The container of a played match row that holds the link to the match page,
// and the link element itself; used by processPlayedMatches
export const matchLinkContainerQuery = `td:has(a ${matchLinkQuery})`
export const matchLinkElementQuery = "a"

// The select used for switching the league type in the page header
const leagueTypeSelectSelector = "div.league-header-selects select[name='leagueTypeHeader']"

// The row in the page header that hosts the plugin buttons
const leagueControlRowSelector = "h5.league-header > div"

// ---------------------------------------------------------------------------
// Page state discovery
// ---------------------------------------------------------------------------

function getActiveTabs() {
    return document.querySelectorAll(activeTabsSelector)
}

export function isShowingFixtures() {
    const fixturesSelected = [...getActiveTabs()].filter(el => el.textContent.trim() === fixturesTabLabel).length > 0
    return fixturesSelected
}

export function isShowingOverviewLastRound() {
    const overviewSelected = [...getActiveTabs()].filter(el => el.textContent.trim() === overviewTabLabel).length > 0
    if (!overviewSelected) return false

    const lastRoundSelected = [...getActiveTabs()].filter(el => el.textContent.trim() === lastRoundTabLabel).length > 0
    return lastRoundSelected
}

// ---------------------------------------------------------------------------
// Node getters
// ---------------------------------------------------------------------------

export function getPlayedMatchesContainers() {
    return document.querySelectorAll(playedMatchesSelector)
}

export function getLeagueTypeSelect() {
    return document.querySelector(leagueTypeSelectSelector)
}

export function getLeagueControlRow() {
    return document.querySelector(leagueControlRowSelector)
}
