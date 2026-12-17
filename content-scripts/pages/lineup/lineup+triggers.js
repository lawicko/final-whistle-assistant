import * as utils from '../../core/utils.js'
import * as discovery from "./lineup+discovery.js"
import { createUpdateSkipper } from "../../shared/update_skip.js"

const skipTriggersTabUpdate = createUpdateSkipper()

export async function processTriggersTab(animate = false) {
    if (skipTriggersTabUpdate.shouldSkip()) {
        console.info(`${utils.version} ⚽♟️ Skipping triggers tab update (skipTriggersTabUpdate active)`)
        return
    }
    console.info(`${utils.version} ⚽♟️ Processing triggers tab...`)

    const actionsToolbar = discovery.getTriggersActionsToolbar()
    console.debug("actionsToolbar:", actionsToolbar)
    if (actionsToolbar) {
        const dividerElement = discovery.getSectionDivider(actionsToolbar.parentNode)
        console.debug("dividerElement:", dividerElement)
        console.debug("parentNode:", actionsToolbar.parentNode)
        // insertBefore removes and re-inserts the node even when it is already
        // in the right place, which re-triggers the page processing - only move
        // the toolbar when it is not directly before the divider yet
        if (dividerElement && actionsToolbar.nextElementSibling !== dividerElement) {
            await skipTriggersTabUpdate.run(async () => {
                actionsToolbar.parentNode.insertBefore(actionsToolbar, dividerElement)
            })
        }
    }
}
