import * as utils from '../core/utils.js'
import * as uiUtils from '../core/ui_utils.js'
import * as specialTalentsUtils from "./special_talents_utils.js"
import * as db from '../database/db_access.js'
import { skillIndexGoalkeepers, skillIndexOutfielders } from './skills.js'

export function parseNumber(node) {
    return Number(node.textContent.replace(/\D/g, ''))
}

/**
 * Finds and returns an age value from a given row
 * @param {Node} row the row that will be searched for the age value
 * @returns {Number} age as Number
 */
export function age(row) {
    return Number(row.querySelector("fw-player-age > span > span").textContent.trim())
}

/**
 * Finds and returns the ID of a player in a row
 * @param {Node} row the row that will be searched for the ID value
 * @returns {string} player ID as string
 */
export function id(row) {
    // The hover card content is rendered lazily by the framework, so freshly
    // inserted rows (e.g. after toggling a group on the players page) may not
    // have it yet. The row's own player link is part of the row template and
    // exists immediately, so it serves as a fallback.
    const link = row.querySelector("fw-player-hover div.hovercard a")
        ?? row.querySelector('a[href*="/player/"]')
    if (!link) {
        return null
    }
    const match = link.href.match(/\/player\/(\d+)/)
    return match ? match[1] : null
}

/**
 * 
 * @param {Node} insertionPoint the insertion point to which the details will be appended
 * @param {Object} hiddenSkills object that contains the hidden skills definitions
 * @param {Object} config defines which skills are added
 */
export function updateHiddenSkillsDetails({
    insertionPoint = undefined,
    hiddenSkills = undefined,
    config = {
        showAdvancedDevelopment: true,
        showEstimatedPotential: true
    }
} = {}) {
    if (!insertionPoint) {
        throw new Error("updateHiddenSkillsDetails called with undefined insertionPoint")
    }
    if (!hiddenSkills) {
        throw new Error("updateHiddenSkillsDetails called with undefined hiddenSkills argument")
    }

    const normalizedEstimatedPotential = Number(hiddenSkills["estimatedPotential"])
    if (config.showAdvancedDevelopment) {
        const normalizedAdvancedDevelopemnt = utils.normalizeAdvancedDevelopment(normalizedEstimatedPotential, Number(hiddenSkills["advancedDev"]))

        let advancedDevelopmentClass = utils.classFromTalent(normalizedEstimatedPotential, normalizedAdvancedDevelopemnt)
        const advancedDevelopmentConfig = {
            valueElementClass: advancedDevelopmentClass,
            tooltip: "Advanced development as seen by your scout, normalized by eliminating impossible values like 21 for potentials 5 and 6. Possible values:\n3,4: 18 or 19\n5,6: 19 or 20\n7,8,9: 19, 20, 21 or 22"
        }
        uiUtils.updateDetailedProperty(
            insertionPoint,
            "AD",
            normalizedAdvancedDevelopemnt,
            advancedDevelopmentConfig
        )
    } else {
        uiUtils.updateDetailedProperty(
            insertionPoint,
            "AD"
        )
    }

    if (config.showEstimatedPotential) {
        const denom = "denom" + hiddenSkills["estimatedPotential"]
        const estimatedPotentialConfig = {
            valueElementClass: denom,
            tooltip: "Estimated potential that your scout sees."
        }
        uiUtils.updateDetailedProperty(
            insertionPoint,
            "EP",
            normalizedEstimatedPotential,
            estimatedPotentialConfig
        )
    } else {
        uiUtils.updateDetailedProperty(
            insertionPoint,
            "EP"
        )
    }
}

export function clearTeamwork(element) {
    const spans = element.querySelectorAll("span");
    spans.forEach(span => {
        if (span.textContent.trim() === uiUtils.personalitiesSymbols["teamwork"]) {
            span.remove();
        }
    });
}

export function clearSportsmanship(element) {
    const spans = element.querySelectorAll("span");
    spans.forEach(span => {
        if (span.textContent.trim() === uiUtils.personalitiesSymbols["sportsmanship"]) {
            span.remove();
        }
    });
}

export function processTableRow(
    row,
    storedPlayerData,
    checkboxesData,
    idCallback,
    nameCallback,
    additionalInfoInsertionPointCallback,
    accountForSpecialTalents = false,
    animate = false
) {
    // console.info("checkboxesData", checkboxesData)
    // Select the first <a> inside the container whose href contains "/player/"
    const playerLink = row.querySelector('a[href*="/player/"]');
    // Match the number after /player/
    // console.info("Before processing player - link:", playerLink)
    if (!playerLink) { // When the user hovers over the player name, the hover card shows up
        return
    }

    const playerID = idCallback(row)
    var playerName = nameCallback(row)
    console.debug('Processing player:', playerName, 'with ID:', playerID)

    const playerData = storedPlayerData
    const insertionPoint = additionalInfoInsertionPointCallback(row)
    if (playerData) {
        console.debug(`Found stored player data for: ${playerName}`, playerData)
        let playerPersonalities = playerData["personalities"]
        if (!playerPersonalities) {
            console.debug(`No personalities in player profile for ${playerName}.`)
            uiUtils.addNoDataSymbol(insertionPoint)
        } else {
            uiUtils.removeNoDataSymbol(insertionPoint)

            var teamwork = playerPersonalities['teamwork']
            const showTeamwork = checkboxesData['teamwork'] ?? false
            if (teamwork) {
                if (showTeamwork) {
                    // console.info("applying teamwork to insertionPoint:", insertionPoint)
                    uiUtils.applyTeamwork(insertionPoint, teamwork)
                } else {
                    // console.info("clearing teamwork to insertionPoint:", insertionPoint)
                    clearTeamwork(insertionPoint)
                }
            }
            const sportsmanship = playerPersonalities['sportsmanship']
            const showSportsmanship = checkboxesData['sportsmanship'] ?? false
            if (sportsmanship) {
                if (showSportsmanship) {
                    // console.info("applying sportsmanship to insertionPoint:", insertionPoint)
                    uiUtils.applySportsmanship(insertionPoint, sportsmanship)
                } else {
                    // console.info("clearing sportsmanship to insertionPoint:", insertionPoint)
                    clearSportsmanship(insertionPoint)
                }
            }
        }

        const ageFromListing = age(row)
        const showAD = checkboxesData['advancedDevelopment'] ?? false
        const showEP = checkboxesData['estimatedPotential'] ?? false
        // Hidden skills
        const hiddenSkills = playerData["hiddenSkills"]
        if (hiddenSkills) {
            updateHiddenSkillsDetails({
                insertionPoint: insertionPoint,
                hiddenSkills: hiddenSkills,
                config: {
                    showAdvancedDevelopment: showAD,
                    showEstimatedPotential: showEP
                }
            })
        }

        // Special talents
        if (accountForSpecialTalents) {
            let valueNodes = row.querySelectorAll("table.table fw-player-skill > span > span:first-child")
            const applySpecialTalents = checkboxesData['specialTalents'] ?? false
            const specialTalents = playerData["specialTalents"]
            if (specialTalents) {
                updateSkillNodesWithSpecialTalents(specialTalents, valueNodes, applySpecialTalents, animate)
            }
        }
    } else {
        console.debug(`Player ${playerName} has no saved profile.`)
        uiUtils.addNoDataSymbol(insertionPoint)
    }
}

const IgnoredTalentsOutfielders = [
    // specialTalentsUtils.SpecialTalentsKeys.OneOnOne,
    // specialTalentsUtils.SpecialTalentsKeys.SetPieceSpecialist
]

const IgnoredTalentsGoalKeepers = [
    // specialTalentsUtils.SpecialTalentsKeys.OneOnOne,
    // specialTalentsUtils.SpecialTalentsKeys.SetPieceSpecialist
]

export function updateSkillNodesWithSpecialTalents(specialTalents, valueNodes, add, animate = false) {
    // console.info(`Updating (${add ? "adding" : "removing"}) talents:`, specialTalents)
    const stClass = utils.pluginNodeClass + "SpecialTalentModified"
    const stTooltipClass = stClass + "Tooltip"
    let ignoredTalents = IgnoredTalentsOutfielders
    let skillIndexArray = skillIndexOutfielders
    if (valueNodes.length < 8) { // Goalkeepers
        ignoredTalents = IgnoredTalentsGoalKeepers
        skillIndexArray = skillIndexGoalkeepers
    }
    let modifications = new Array(valueNodes.length).fill(0)
    let tooltips = new Array(valueNodes.length).fill("If you plan on changing the form you will have to reload the page to get the correct numbers.")
    for (const specialTalent of specialTalents) {
        const affectedSkills = specialTalentsUtils.SpecialTalentsDefinitions[specialTalent]
        if (!affectedSkills || IgnoredTalentsOutfielders.includes(specialTalent)) continue // for skills like tough there are no skills affected
        // console.info("talent", specialTalent, "affectedSkills", affectedSkills)
        for (const [skill, value] of Object.entries(affectedSkills)) {
            const index = skillIndexArray[skill]
            if (index === undefined) continue
            modifications[index] += value
            tooltips[index] += "\n+" + value + " from " + specialTalent
        }
    }
    // console.info("modifications", modifications)
    for (let index = 0; index < modifications.length; index++) {
        const modification = modifications[index]
        if (modification === 0) continue

        if (add && valueNodes[index] && !valueNodes[index].classList.contains(stClass)) {
            const currentValue = parseNumber(valueNodes[index])
            const updatedValue = currentValue + modification
            const paddedValue = String(updatedValue).padStart(2, "0")
            console.debug("applying", currentValue, "->", updatedValue, valueNodes[index])
            const updatedText = valueNodes[index].textContent.replace(/\d+/, paddedValue)
            valueNodes[index].textContent = updatedText
            valueNodes[index].classList.add(stClass)
            
            // Add highlight animation only if explicitly requested
            if (animate) {
                valueNodes[index].classList.add("fw-special-talent-highlight")
                setTimeout(() => {
                    valueNodes[index].classList.remove("fw-special-talent-highlight")
                }, 1000)
            }

            let tooltipNode = valueNodes[index].parentNode.querySelector(`span.${stTooltipClass}`)
            if (!tooltipNode) {
                tooltipNode = document.createElement("span")
                tooltipNode.classList.add(stTooltipClass)
                tooltipNode.textContent = uiUtils.infoSymbol
                tooltipNode.title = tooltips[index]
                valueNodes[index].after(tooltipNode)
            }

            const denomination = utils.denomination(updatedValue)
            const denomClass = "denom" + denomination
            // Find the class that starts with "denom"
            const currentDenomClass = Array.from(valueNodes[index].classList).find(cls => cls.startsWith("denom"))
            if (currentDenomClass) {
                valueNodes[index].classList.remove(currentDenomClass) // remove old denomX
                valueNodes[index].classList.add(denomClass) // add new denomX
            }
        }
        if (!add && valueNodes[index] && valueNodes[index].classList.contains(stClass)) {
            const currentValue = parseNumber(valueNodes[index])
            const updatedValue = currentValue - modification
            const paddedValue = String(updatedValue).padStart(2, "0")
            console.debug("removing", currentValue, "->", updatedValue, valueNodes[index])
            const updatedText = valueNodes[index].textContent.replace(/\d+/, paddedValue)
            valueNodes[index].textContent = updatedText
            valueNodes[index].classList.remove(stClass)
            
            // Add highlight animation only if explicitly requested
            if (animate) {
                valueNodes[index].classList.add("fw-special-talent-highlight")
                setTimeout(() => {
                    valueNodes[index].classList.remove("fw-special-talent-highlight")
                }, 1000)
            }

            const denomination = utils.denomination(updatedValue)
            const denomClass = "denom" + denomination
            /// Find the class that starts with "denom"
            const currentDenomClass = Array.from(valueNodes[index].classList).find(cls => cls.startsWith("denom"))
            if (currentDenomClass) {
                valueNodes[index].classList.remove(currentDenomClass) // remove old denomX
                valueNodes[index].classList.add(denomClass) // add new denomX
            }
        }
    }
}