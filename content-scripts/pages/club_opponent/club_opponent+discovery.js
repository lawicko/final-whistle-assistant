// ---------------------------------------------------------------------------
// Selectors
// ---------------------------------------------------------------------------

// Container of the page tabs, used as the insertion point for the control checkboxes
const navTabsContainerSelector = "div.fw-nav-tabs-scroll"

// The squad table of the opponent club
const squadTableSelector = "table.club-squad-table"

// The fixtures table of the opponent club, passed to the fixtures processing
export const fixturesTableQuery = "table.club-fixtures-table"

// Rows of the squad table and the link to the player page inside each of them
const squadRowsSelector = "table > tbody > tr"
const squadPlayerLinkSelector = "td > div.squad-player-name-row > a"

// Header columns of the club page; the right column is removed to make space
// for the checkboxes
const headerLeftColumnSelector = "fw-club div.card-header > div.row > div.col-md-8"
const headerRightColumnSelector = "fw-club div.card-header > div.row > div.col-md-4"

// The selected tab is stored in the URL hash, e.g. /club/1234#Squad
const selectedTabPattern = /club\/\d+#(.+)/

const squadTabName = "Squad"
const fixturesTabName = "Fixtures"

// ---------------------------------------------------------------------------
// Page state discovery
// ---------------------------------------------------------------------------

/**
 * Reads the selected tab from the URL hash.
 * @returns {string|undefined} The tab name, or undefined if it could not be extracted
 */
export function getSelectedTab() {
    const match = window.location.href.match(selectedTabPattern)
    return match ? match[1] : undefined
}

export function isShowingSquadTab() {
    return getSelectedTab() === squadTabName
}

export function isShowingFixturesTab() {
    return getSelectedTab() === fixturesTabName
}

// ---------------------------------------------------------------------------
// Node getters
// ---------------------------------------------------------------------------

export function getControlCheckboxesInsertionPoint() {
    return document.querySelector(navTabsContainerSelector)
}

export function getSquadTable() {
    return document.querySelector(squadTableSelector)
}

export function getSquadRows() {
    return document.querySelectorAll(squadRowsSelector)
}

export function getSquadPlayerLink(row) {
    return row.querySelector(squadPlayerLinkSelector)
}

export function getHeaderLeftColumn() {
    return document.querySelector(headerLeftColumnSelector)
}

export function getHeaderRightColumn() {
    return document.querySelector(headerRightColumnSelector)
}
