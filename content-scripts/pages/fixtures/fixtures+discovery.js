import { matchLinkQuery } from '../../core/ui_utils.js'

// ---------------------------------------------------------------------------
// Selectors
// ---------------------------------------------------------------------------

// The fixtures table of the own club; the opponent club fixtures table lives
// in the club_opponent+discovery.js and is passed to processFixturesPage
export const ownClubFixturesTableQuery = "table.fixture-table"

// Dots in the match badges that mark senior and youth matches
const youthSquadDotSelector = "span.fixture-squad-dot.bg-primary"
const seniorSquadDotSelector = "span.fixture-squad-dot.bg-success"

// Rows of already played matches, eligible for the data gathering indicators
const finishedMatchRowsSelector = "tbody > tr.finished-match"

// Container of the match report link inside a played match row
export const matchLinkContainerQuery = `td:has(a ${matchLinkQuery})`
export const matchLinkElementQuery = "a"

export const matchBadgeQueries = {
    youthNodeQuery: youthSquadDotSelector,
    seniorNodeQuery: seniorSquadDotSelector
}

// ---------------------------------------------------------------------------
// Page state discovery
// ---------------------------------------------------------------------------

// The fixtures page has no tabs or other states - the table to process is
// decided by the tableQuery parameter passed to processFixturesPage

// ---------------------------------------------------------------------------
// Node getters
// ---------------------------------------------------------------------------

export function getFixturesTable(tableQuery) {
    return document.querySelector(tableQuery)
}

export function getFinishedMatchRows(tableNode) {
    return tableNode.querySelectorAll(finishedMatchRowsSelector)
}
