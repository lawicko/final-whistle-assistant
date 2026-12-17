import * as utils from '../../core/utils.js'
import * as uiUtils from '../../core/ui_utils.js'
import * as listUtils from '../../shared/list_utils.js'
import { addTableRowsHighlightingForTraining } from '../../shared/row_highlight.js'
import { processTags } from '../../shared/tags.js'
import * as db from '../../database/db_access.js'
import * as dbUtils from '../../database/db_utils.js'
import * as discovery from "./training+discovery.js"

export async function processTrainingPage() {
    console.info(`${utils.version} 🏋️ Processing training page`)
    const selectedTab = discovery.getSelectedTab()
    switch (selectedTab) {
        case "Reports":
            await tryTagsProcessing()
            await tryRowHighlighting()

            const checkboxesData = {
                advancedDevelopment: "true",
                estimatedPotential: "true"
            }
            await updateAdditionalInfo(checkboxesData)
            break
        case "Settings":
            await tryTagsProcessing()
            break
        case "Drills":
            await tryTagsProcessing()
            break
        default:
            console.warn("Unknown tab selected:", selectedTab)
    }
}

async function updateAdditionalInfo(checkboxesData) {
    console.info(`${utils.version} 📝 Updating additional info`)

    const rows = discovery.getTrainingFeedRows()
    if (!rows.length) { return } // site not loaded yet
    for (const row of rows) {
        const playerID = listUtils.id(row)
        if (!playerID) continue
        const loadedPlayerData = await db.getPlayer(playerID)
        listUtils.processTableRow(
            row,
            loadedPlayerData,
            checkboxesData,
            (row) => playerID,
            (row) => row.querySelector("a span:not(.flag)").textContent.trim(),
            (row) => row.querySelector("div.training-feed-player")
        )
    }
}

async function tryTagsProcessing() {
    if (await dbUtils.isFeatureEnabled(dbUtils.FeatureFlagsKeys.TagsEnhancement)) {
        await processTags()
    }
}

async function tryRowHighlighting() {
    if (await dbUtils.isFeatureEnabled(dbUtils.FeatureFlagsKeys.RowHighlighting)) {
        await addTableRowsHighlightingForTraining({ basicHighlight: true, persistentHighlight: false })
    }
}