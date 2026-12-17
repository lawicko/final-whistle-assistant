import * as checkboxesModule from "../../shared/checkboxes.js"
import * as discovery from "./lineup+discovery.js"
import * as formationTab from "./lineup+formation.js"
import * as playerOrdersTab from "./lineup+playerOrders.js"
import * as setPiecesTab from "./lineup+setPieces.js"
import * as triggerTab from "./lineup+triggers.js"
import * as utils from '../../core/utils.js'

// The universal observer only dispatches work on childList mutations, but a
// pass can still land in the middle of a mutation burst (e.g. while the Set
// Pieces or Player Orders tab is being swapped in) and find the page not
// ready yet. Such a pass schedules bounded retries. The retry goes through a
// debounced wrapper, like the observer-dispatched passes, so it can never run
// while a mutation burst is still in progress.
const NOT_READY_RETRY_MS = 300
const NOT_READY_MAX_RETRIES = 5
let notReadyRetries = 0
const debouncedNotReadyRetry = utils.debounceAsync(() => {
    // only retry while still on the lineup page
    if (window.location.pathname.includes("/lineup")) {
        processLineupPage()
    }
}, NOT_READY_RETRY_MS)

function scheduleRetryForNotReadyPage() {
    if (notReadyRetries >= NOT_READY_MAX_RETRIES) {
        console.warn(`${utils.version} ⚽ Lineup page still not ready after ${NOT_READY_MAX_RETRIES} retries, giving up until the next page update`)
        notReadyRetries = 0
        return
    }
    notReadyRetries++
    console.info(`${utils.version} ⚽ Lineup page not ready, retrying in ${NOT_READY_RETRY_MS}ms (attempt ${notReadyRetries}/${NOT_READY_MAX_RETRIES})`)
    debouncedNotReadyRetry()
}

export async function processLineupPage() {
    console.info(`${utils.version} ⚽ Processing lineup page...`)

    let checkboxesData = await checkboxesModule.getCheckboxesDataFromDB()
    checkboxesData = { "specialTalents": checkboxesData.specialTalents }
    const checkboxInsertionPoint = discovery.getCheckboxInsertionPoint()
    if (checkboxInsertionPoint) {
        checkboxesModule.insertCheckboxesForData(
            { node: checkboxInsertionPoint, method: "append" },
            { requestedCheckboxes: { specialTalents: true }, checkboxesDataFromStorage: checkboxesData },
            (cData, animate) => {
                processActiveTab(animate)
            }
        )
    } else {
        console.info("Could not find checkbox insertion point, likely the page is not fully loaded yet, will try again in the next pass")
    }
    const tabProcessed = await processActiveTab()

    if (!checkboxInsertionPoint || !tabProcessed) {
        scheduleRetryForNotReadyPage()
    } else {
        notReadyRetries = 0
    }
}

async function processActiveTab(animate = false) {
    if (discovery.hasActiveFormation()) {
        await formationTab.processFormationTab(animate)
        return true
    }
    if (discovery.hasActiveSetPieces()) {
        await setPiecesTab.processSetPiecesTab(animate)
        return true
    }
    if (discovery.hasActivePlayerOrders()) {
        await playerOrdersTab.processPlayerOrdersTab(animate)
        return true
    }
    if (discovery.hasActiveTriggers()) {
        await triggerTab.processTriggersTab(animate)
        return true
    }
    console.info(`${utils.version} ⚽ No active lineup tab detected, likely the page is not fully loaded yet`)
    return false
}