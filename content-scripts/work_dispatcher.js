import * as utils from './core/utils.js'
import * as uiUtils from './core/ui_utils.js'
import { processTags } from './shared/tags.js'
import { processAcademyButtons } from './pages/academy/academy_buttons.js'
import { processAcademyPage } from "./pages/academy/academy.js"
import { processFixturesPage } from './pages/fixtures/fixtures.js'
import { ownClubFixturesTableQuery } from './pages/fixtures/fixtures+discovery.js'
import { processMatch } from './pages/match/match.js'
import { processMatchV2 } from './pages/match_v2/match_v2.js'
import { isNewMatchPage } from './pages/match_v2/match_v2+discovery.js'
import { processPlayersPage } from './pages/players/players.js'
import { processLineupPage } from './pages/lineup/lineup.js'
import { processPlayerPage } from './pages/player/player.js'
import { addTableRowsHighlighting } from './shared/row_highlight.js'
import { processLeaguePage } from './pages/league/league.js'
import { processOpponentClubPage } from "./pages/club_opponent/club_opponent.js"
import { processTransferPage } from './pages/transfer/transfer.js'
import { processTrainingPage } from "./pages/training/training.js"
import * as dbUtils from './database/db_utils.js'
import { setNavBarItems } from './shared/shortcuts.js'

// Options for the observer (which mutations to observe)
const observationConfig = { attributes: false, childList: true, subtree: true, characterData: false }

// Elements whose insertion/removal should not trigger page processing (tooltips, hovercards, loading indicators)
const skipSelectors = [
    "ngb-modal-window",
    "ngb-popover-window",
    "ngb-tooltip-window",
    "div.hovercard-detail",
    "div.ngx-spinner",
    "div.ngx-bar",
    "div.popover-body",
    "div.dropdown"
]

/**
 * Checks whether a node is one of the skip elements (or contains one), so the
 * processing can be skipped for mutations caused by them.
 *
 * Note that matches() only tests the node itself, so a wrapper containing a
 * skip element deeper in its subtree needs the querySelector() check as well.
 *
 * @param {Node} node - The added or removed node to check
 * @returns {boolean} True if the node matches (or contains) a skip element
 */
function isSkippableNode(node) {
    if (node.nodeType !== Node.ELEMENT_NODE) {
        return false
    }
    return skipSelectors.some(selector => node.matches(selector) || node.querySelector(selector) !== null)
}

/**
 * Wraps a MutationObserver callback so it:
 * 1. disconnects the observer
 * 2. runs custom async code
 * 3. re-attaches the observer
 *
 * @param {Node} targetNode - The node to observe again
 * @param {Object} config - The observation config
 * @param {Function} fn - Async function to run while disconnected
 * @returns {Function} The wrapped callback for the observer
 */
function createObserverCallback(targetNode, config, fn) {
    return async (mutationList, observer) => {
        observer.disconnect()

        // console.info("createObserverCallback - mutationList:", mutationList)

        let skipFunctionCall = false
        outer: for (const mutationRecord of mutationList) {
            // console.info("mutationRecord.addedNodes:", mutationRecord.addedNodes)
            // console.info("mutationRecord.removedNodes:", mutationRecord.removedNodes)
            // Mutations happening INSIDE a skip element (e.g. Angular rendering
            // content into a popover window after its insertion) are caused by
            // that element, so check the target node as well.
            const target = mutationRecord.target
            if (target.nodeType === Node.ELEMENT_NODE && skipSelectors.some(selector => target.closest(selector) !== null)) {
                // console.info("skipping because of target:", target)
                skipFunctionCall = true
                break outer
            }
            for (const node of [...mutationRecord.addedNodes, ...mutationRecord.removedNodes]) {
                if (isSkippableNode(node)) {
                    // console.info("skipping because of:", node)
                    skipFunctionCall = true
                    break outer
                }
            }
        }

        try {
            if (skipFunctionCall) {
                observer.observe(targetNode, config)
            } else {
                await fn(mutationList, observer)
            }
        } catch (e) {
            console.error("Observer callback error:", e)
        } finally {
            // Re-attach even if no debounced processor ran (e.g. no URL matched),
            // otherwise the observer would stay disconnected permanently.
            observer.observe(targetNode, config)
        }
    };
}

function makeDebouncedWithReconnect(fn, wait, targetNode, config, observer) {
    return utils.debounceAsync(async (...args) => {
        try {
            await fn(...args);
        } catch (e) {
            console.error("Error in debounced function:", e);
        } finally {
            observer.observe(targetNode, config); // ✅ reconnect here
        }
    }, wait);
}

async function dispatchWork(currentMessage) {
    if (!currentMessage || !currentMessage.url) {
        return
    }

    if (currentMessage.url.endsWith("/academy")) {
        await debouncedProcessAcademyPage()
    }

    if (currentMessage.url.endsWith("fixtures")) {
        await debouncedProcessFixturesPage()
    }

    if (currentMessage.url.includes("league")) {
        await debouncedProcessLeaguePage()
    }

    if (currentMessage.url.includes("lineup")) {
        await debouncedProcessLineupPage()
    }

    if (currentMessage.url.includes("match/")) {
        await debouncedProcessMatchPage()
    }

    if (currentMessage.url.includes("player/")) {
        await debouncedProcessPlayerPage()
    }

    if (currentMessage.url.endsWith("players")) {
        await debouncedProcessPlayersPage()
    }

    // training pattern with possible # at the end
    const trainingPattern = /training/
    if (trainingPattern.test(currentMessage.url)) {
        await debouncedProcessTrainingPage()
    }

    // transfer pattern with possible # at the end
    const transferPattern = /transfer/
    if (transferPattern.test(currentMessage.url)) {
        await debouncedProcessTransfersPage()
    }

    // club pattern with # at the end for the selected tab
    const clubPattern = /club\/\d+#/
    if (clubPattern.test(currentMessage.url)) {
        await debouncedProcessOpponentClubPage()
    }
}

const universalObserver = new MutationObserver(
    createObserverCallback(uiUtils.alwaysPresentNode, observationConfig, async () => {
        console.debug("universalObserver: dispatching work with the last known message:", lastMessageFromBackground);
        dispatchWork(lastMessageFromBackground)
    })
);

let lastMessageFromBackground = null;

/**
 * Listens for messages from the background script about URL changes. ATTENTION: This method is critial for the handling of the DOM changes. Note how the currentMessage is not assigned if the message doesn't have a URL. The extension uses the messaging system to send other types of messages like context menu actions, which are not relevant for the DOM processing. It's important to ignore those messages here and not assign them to currentMessage, otherwise the observer will try to process the DOM based on an irrelevant message and likely fail. One example of this would be changing between FW, M, B and GK on the players page which doesn't send any messages at all but only changes the DOM. If a context menu message was the last one received, the observer would try to process the DOM with that message and fail.
 */
browser.runtime.onMessage.addListener((message) => {
    if (!message) {
        console.warn("work_dispatcher: runtime.onMessage called with undefined message");
        return;
    }
    console.debug("work_dispatcher: runtime.onMessage with message:", message);

    if (!message.url) {
        console.debug("work_dispatcher: Message arrived without URL, skipping...");
        return;
    }
    lastMessageFromBackground = message;
    console.debug("work_dispatcher: runtime.onMessage assigned lastMessageFromBackground to:", message)
    dispatchWork(message)
    return true;
});
// Start observing once
universalObserver.observe(uiUtils.alwaysPresentNode, observationConfig);

// The game switches lineup tabs (Set Pieces, Player Orders, ...) by only
// changing attributes — the active class on the nav links and the visibility
// of the already-mounted tab panes. That produces no childList mutations and
// no URL change message, so the universalObserver never dispatches a pass for
// it. A dedicated observer watches for class changes on nav links and
// dispatches the lineup processing; on other pages it is a cheap no-op
// because dispatchWork routes by the last known URL.
const navTabsObserver = new MutationObserver((mutationList) => {
    const url = lastMessageFromBackground?.url
    if (!url || !url.includes("lineup")) {
        return
    }
    const navLinkClassChanged = mutationList.some(mutationRecord =>
        mutationRecord.target.nodeType === Node.ELEMENT_NODE &&
        mutationRecord.target.matches("a.nav-link")
    )
    if (navLinkClassChanged) {
        console.debug("navTabsObserver: nav link class changed, dispatching lineup processing")
        debouncedProcessLineupPage()
    }
});

navTabsObserver.observe(uiUtils.alwaysPresentNode, { attributes: true, attributeFilter: ["class"], childList: false, subtree: true });

// Debounced processors with auto-reconnect
const debouncedProcessAcademyPage = makeDebouncedWithReconnect(
    async () => {
        if (await dbUtils.isFeatureEnabled(dbUtils.FeatureFlagsKeys.AcademyButtonsSeparation)) {
            processAcademyButtons();
            processAcademyPage();
        }
        await setNavBarItems()
    }, utils.DEBOUNCE_WAIT_MS, uiUtils.alwaysPresentNode, observationConfig, universalObserver
);

const debouncedProcessFixturesPage = makeDebouncedWithReconnect(
    async () => {
        if (await dbUtils.isFeatureEnabled(dbUtils.FeatureFlagsKeys.MatchBadgeEnhancement)) {
            await processFixturesPage(ownClubFixturesTableQuery);
        }
        await setNavBarItems()
    }, utils.DEBOUNCE_WAIT_MS, uiUtils.alwaysPresentNode, observationConfig, universalObserver
);

const debouncedProcessLeaguePage = makeDebouncedWithReconnect(
    async () => {
        if (await dbUtils.isFeatureEnabled(dbUtils.FeatureFlagsKeys.MatchDataGathering)) {
            await processLeaguePage();
        }
        await setNavBarItems()
    }, utils.DEBOUNCE_WAIT_MS, uiUtils.alwaysPresentNode, observationConfig, universalObserver
);

const debouncedProcessMatchPage = makeDebouncedWithReconnect(
    async () => {
        if (await dbUtils.isFeatureEnabled(dbUtils.FeatureFlagsKeys.MatchDataGathering)) {
            // The game has two match page versions: the legacy one and the new
            // match-report-v2 page (Classic and Modern share one DOM). Route
            // by the presence of the new page's root element; the legacy
            // processor stays untouched for the old version.
            if (isNewMatchPage()) {
                await processMatchV2()
            } else {
                await processMatch();
            }
        }
        await setNavBarItems()
    }, utils.DEBOUNCE_WAIT_MS, uiUtils.alwaysPresentNode, observationConfig, universalObserver
);

const debouncedProcessPlayerPage = makeDebouncedWithReconnect(
    async () => {
        if (await dbUtils.isFeatureEnabled(dbUtils.FeatureFlagsKeys.PlayerPageAdditions)) {
            await processPlayerPage();
        }
        await setNavBarItems()
    }, utils.DEBOUNCE_WAIT_MS, uiUtils.alwaysPresentNode, observationConfig, universalObserver
);

const debouncedProcessPlayersPage = makeDebouncedWithReconnect(
    async () => {
        if (await dbUtils.isFeatureEnabled(dbUtils.FeatureFlagsKeys.PlayersPageAdditions)) {
            await processPlayersPage();
        }
        if (await dbUtils.isFeatureEnabled(dbUtils.FeatureFlagsKeys.TagsEnhancement)) {
            await processTags();
        }
        if (await dbUtils.isFeatureEnabled(dbUtils.FeatureFlagsKeys.RowHighlighting)) {
            await addTableRowsHighlighting();
        }
        await setNavBarItems()
    }, utils.DEBOUNCE_WAIT_MS, uiUtils.alwaysPresentNode, observationConfig, universalObserver
);

const debouncedProcessOpponentClubPage = makeDebouncedWithReconnect(
    async () => {
        await processOpponentClubPage()
        await setNavBarItems()
    }, utils.DEBOUNCE_WAIT_MS, uiUtils.alwaysPresentNode, observationConfig, universalObserver
);

const debouncedProcessLineupPage = makeDebouncedWithReconnect(
    async () => {
        if (await dbUtils.isFeatureEnabled(dbUtils.FeatureFlagsKeys.LineupPageAdditions)) {
            await processLineupPage()
        }
        await setNavBarItems()
    }, utils.DEBOUNCE_WAIT_MS, uiUtils.alwaysPresentNode, observationConfig, universalObserver
);

const debouncedProcessTrainingPage = makeDebouncedWithReconnect(
    async () => {
        await processTrainingPage()
        await setNavBarItems()
    }, utils.DEBOUNCE_WAIT_MS, uiUtils.alwaysPresentNode, observationConfig, universalObserver
)

const debouncedProcessTransfersPage = makeDebouncedWithReconnect(
    async () => {
        if (await dbUtils.isFeatureEnabled(dbUtils.FeatureFlagsKeys.RowHighlighting)) {
            await addTableRowsHighlighting({ basicHighlight: true, persistentHighlight: false });
        }
        await processTransferPage()
        await setNavBarItems()
    }, utils.DEBOUNCE_WAIT_MS, uiUtils.alwaysPresentNode, observationConfig, universalObserver
)