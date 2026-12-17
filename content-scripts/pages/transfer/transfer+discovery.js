// ---------------------------------------------------------------------------
// Selectors
// ---------------------------------------------------------------------------

export const transferMarketRowsSelector = "table.transfer-market-table > tbody > tr"
export const transferBidsRowsSelector = "fw-transfer-bids table.table > tbody > tr:has(fw-player-hover)"
export const transferWatchlistRowsSelector = "fw-transfer-watchlist table.transfer-watchlist-table > tbody > tr:has(fw-player-hover)"
export const transferMarketFooterSelector = "fw-transfer-market > div:has(div > div[aria-label='View mode'])"

// ---------------------------------------------------------------------------
// Page-state discovery
// ---------------------------------------------------------------------------

export function isShowingBidsTab() {
    return window.location.href.endsWith('#Bids')
}

/**
 * Collects the player rows from the main transfer market, plus the bids and
 * watchlist tables when they are present on the page.
 * @returns {Array} player row nodes
 */
export function getPlayerRows() {
    let rows = [...document.querySelectorAll(transferMarketRowsSelector)]
    const fromBidsTab = document.querySelectorAll(transferBidsRowsSelector)
    if (fromBidsTab.length > 0) {
        rows.push(...fromBidsTab)
    }
    const fromWatchlist = document.querySelectorAll(transferWatchlistRowsSelector)
    if (fromWatchlist.length > 0) {
        rows.push(...fromWatchlist)
    }
    return rows
}

export function getTransferMarketFooter() {
    return document.querySelector(transferMarketFooterSelector)
}
