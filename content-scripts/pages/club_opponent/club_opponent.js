import * as utils from '../../core/utils.js'
import * as uiUtils from '../../core/ui_utils.js'
import * as listUtils from '../../shared/list_utils.js'
import { addTableRowsHighlighting } from '../../shared/row_highlight.js'
import { processFixturesPage } from "../fixtures/fixtures.js"
import { getCheckboxesDataFromDB, insertCheckboxesForData, removeCheckboxes } from "../../shared/checkboxes.js"
import * as db from '../../database/db_access.js'
import * as dbUtils from '../../database/db_utils.js'
import * as discovery from './club_opponent+discovery.js'

async function updateAdditionalInfo(checkboxesData) {
    console.info(`${utils.version} ℹ️ Updating additional info`)
    let rows = discovery.getSquadRows();
    for (let i = 0; i < rows.length; i++) {
        const row = rows[i]
        const playerID = utils.lastPathComponent(discovery.getSquadPlayerLink(row).href)
        const loadedPlayerData = await db.getPlayer(playerID)
        listUtils.processTableRow(
            row,
            loadedPlayerData,
            checkboxesData,
            (row) => playerID,
            (row) => discovery.getSquadPlayerLink(row).textContent.trim(),
            (row) => row.querySelector(uiUtils.playerStatusQuery)
        )
    }
}

export async function processOpponentClubPage() {
    console.info(`${utils.version} 🛡️ Processing opponent club page`)

    const controlCheckboxesInsertionPoint = discovery.getControlCheckboxesInsertionPoint()

    const selectedTab = discovery.getSelectedTab()
    if (!selectedTab) {
        console.warn(`Tried to extract the selected tab from the window.location.href (${window.location.href}) but failed, club page processing interrupted`)
        return
    }
    console.info(`${utils.version} 🔘 selectedTab: ${selectedTab}`)
    if (discovery.isShowingSquadTab()) {
        let tableNode = discovery.getSquadTable()
        if (!tableNode) {
            console.debug("Opponent squad table not loaded yet, returning...")
            return
        }
        if (tableNode.rows.length < 2) {
            console.debug("Opponent squad table content not loaded yet (rows.length<2), returning...")
            return
        }
        await processSquadPage({
            controlCheckboxesInsertionPoint: controlCheckboxesInsertionPoint
        })
        if (await dbUtils.isFeatureEnabled(dbUtils.FeatureFlagsKeys.RowHighlighting)) {
            await addTableRowsHighlighting()
        }
        return
    }
    if (discovery.isShowingFixturesTab()) {
        await processFixturesPage(discovery.fixturesTableQuery, `${utils.version} 🛡️📅 Processing opponent fixtures page`)
    }
    if (controlCheckboxesInsertionPoint) {
        removeCheckboxes(controlCheckboxesInsertionPoint)
    }
}

async function processSquadPage(config) {
    console.info(`${utils.version} 🛡️🧍‍♂️🧍‍♂️🧍‍♂️ Processing opponent squad page`)
    const checkboxesData = await getCheckboxesDataFromDB()
    // preparation - col-md-8 adds width 66.6% and col-md-4 33.3% so they need to be modified to make space
    const headerLeft = discovery.getHeaderLeftColumn()
    if (headerLeft) {
        headerLeft.classList.remove("col-md-8")
    }
    const headerRight = discovery.getHeaderRightColumn()
    if (headerRight) {
        headerRight.remove()
    }

    insertCheckboxesForData(
        { node: config.controlCheckboxesInsertionPoint, method: "default" },
        { checkboxesDataFromStorage: checkboxesData },
        (cData) => { updateAdditionalInfo(cData) }
    )

    updateAdditionalInfo(checkboxesData)
}
