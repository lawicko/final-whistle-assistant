import * as utils from '../../core/utils.js'
import * as uiUtils from '../../core/ui_utils.js'

export async function processPlayerTraining() {
    console.info(`⏳ ${utils.version} Processing player training tab...`)

    const playerTrainingTable = document.querySelector(uiUtils.playerTrainingTableQuery)
    if (!playerTrainingTable) {
        console.debug("Player training table not found, skipping...")
        return
    }
}