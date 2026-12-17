// ---------------------------------------------------------------------------
// Selectors
// ---------------------------------------------------------------------------

export const trainingFeedSelector = "div.training-feed"
export const trainingFeedRowSelector = "article.training-feed-row"

// ---------------------------------------------------------------------------
// Page-state discovery
// ---------------------------------------------------------------------------

/**
 * Returns the selected tab as found in the URL hash,
 * e.g. "Reports" (default), "Settings" or "Drills".
 * @returns {string} selected tab
 */
export function getSelectedTab() {
    const pattern = /training(?:#(.*))?/
    const match = window.location.href.match(pattern)

    let selectedTab = "Reports"
    if (match && match[1]) {
        selectedTab = match[1]
    }
    return selectedTab
}

export function getTrainingFeed() {
    return document.querySelector(trainingFeedSelector)
}

export function getTrainingFeedRows() {
    const trainingFeed = getTrainingFeed()
    if (!trainingFeed) return []
    return trainingFeed.querySelectorAll(trainingFeedRowSelector)
}
