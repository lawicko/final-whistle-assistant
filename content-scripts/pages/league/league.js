import { processPlayedMatches } from '../../shared/match_data_gathering_indicators.js'
import { pluginNodeClass, version } from '../../core/utils.js'
import { createUpdateSkipper } from '../../shared/update_skip.js'
import * as db from '../../database/db_access.js'
import * as discovery from './league+discovery.js'

const skipLeagueUpdate = createUpdateSkipper()

export async function processLeaguePage() {
    if (skipLeagueUpdate.shouldSkip()) {
        console.info(`${version} ⚽📊 Skipping league page update (skipLeagueUpdate active)`)
        return
    }

    console.info(`${version} ⚽📊 Processing league page`)

    await skipLeagueUpdate.run(async () => {
        if (discovery.isShowingOverviewLastRound() || discovery.isShowingFixtures()) {
            const playedMatchesContainers = discovery.getPlayedMatchesContainers()
            console.debug("playedMatchesContainers", playedMatchesContainers)
            if (playedMatchesContainers.length > 0) {
                await processPlayedMatches(playedMatchesContainers, {
                    matchLinkContainerQuery: discovery.matchLinkContainerQuery,
                    matchLinkElementQuery: discovery.matchLinkElementQuery,
                    commentStart: `⚽ Processing matches in the league fixtures`,
                    commentFinished: `🔴🟠🟡🟢 Processed matches in the league fixtures, missing data indicators added`
                })
            }
        }

        const leagueSelector = discovery.getLeagueTypeSelect()
        if (leagueSelector) {
            const currentSelection = leagueSelector.value
            // console.info("Current league selection:", currentSelection)

            const leagueControlRow = discovery.getLeagueControlRow()
            if (leagueControlRow) {
                let setLeagueButtonID = pluginNodeClass + "SetLeagueButton"
                if (!leagueControlRow.querySelector(`button#${setLeagueButtonID}`)) {
                    const setLeagueButton = document.createElement("button")
                    setLeagueButton.id = setLeagueButtonID
                    setLeagueButton.textContent = "Set League Shortcut"
                    setLeagueButton.addEventListener("click", async () => {
                        console.debug(`Will bind ${window.location.href} for ${currentSelection}`)
                        let shortcutsData = await db.getShortcuts() ?? {}
                        console.debug("Current shortcuts data:", shortcutsData)
                        shortcutsData["LEAGUE_" + currentSelection] = window.location.href
                        console.debug("Updated shortcuts data:", shortcutsData)
                        console.info("Saving shortcuts:", shortcutsData)
                        await db.putShortcuts(shortcutsData)
                    })
                    leagueControlRow.appendChild(setLeagueButton)
                }
            }
        }
    })
}
