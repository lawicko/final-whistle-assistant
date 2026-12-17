import * as playerUtils from "./player+utils.js"
import * as utils from '../../core/utils.js'
import * as uiUtils from '../../core/ui_utils.js'
import * as discovery from "./player+discovery.js"

export async function processPlayerReports(currentPlayerRepresentationInStorage) {
    console.info(`⏳ ${utils.version} Processing player reports tab...`)
    const reportElements = discovery.getReportElements()
    if (!reportElements.length) {
        console.info(`Did not find any report elements, skipping...`)
        return currentPlayerRepresentationInStorage
    }

    console.debug(`report elements`, reportElements)
    const reports = new Map()
    for (const reportElement of [...reportElements]) {
        const rows = reportElement.querySelectorAll(`${uiUtils.playerReportTableQuery} tr:has(td)`)
        const accuracyLabelCell = Array.from(rows)
            .map(tr => Array.from(tr.querySelectorAll("td"))
                .find(td => td.textContent.trim() === "Report Accuracy")
            )
            .find(td => td !== undefined)
        const reportAccuracy = accuracyLabelCell
            ? parseFloat(accuracyLabelCell.nextElementSibling.textContent.trim())
            : 100.0
        reports.set(reportAccuracy, reportElement)
    }

    // Sort by key
    const sortedEntries = [...reports.entries()].sort(([a], [b]) => b - a)
    const bestReport = sortedEntries[0]
    const bestReportElement = bestReport[1]
    console.debug("bestReportElement", bestReportElement)
    let parsedScoutReport = playerUtils.parseScoutReport(bestReportElement)
    console.info("Parsed scout report:", parsedScoutReport)

    const newPlayerRepresentationInStorage = utils.mergeObjects(currentPlayerRepresentationInStorage, parsedScoutReport)
    return newPlayerRepresentationInStorage
}
