import * as ui from '../../core/ui_utils.js'
import * as utils from '../../core/utils.js'

export const arroganceTresholdImputID = "arrogance-treshold"
export const proposedAnchorsListID = "proposed-anchors"
export const proposedCrossTakersListID = "proposed-cross-takers"
export const proposedLongShootersListID = "proposed-long-shooters"
export const proposedPenaltyTakersListID = "proposed-penalty-takers"

export const proposedListHeaderClass = utils.pluginNodeClass + "_LineupProposedListHeader"
export const proposedListAdditionalControlsLabelClass = utils.pluginNodeClass + "_LineupProposedListAdditionalControlsLabel"

export const proposedContainerClass = utils.pluginNodeClass + "_LineupProposedContainer"

export const proposedPenaltyTakersElementID = proposedContainerClass + "_PenaltyTakers"
export const additionalPenaltyTakersElementID = proposedContainerClass + "_AdditionalPenaltyTakers"
export const allPenaltyTakersElementID = proposedContainerClass + "_AllPenaltyTakers"
export const proposedAnchorsElementID = proposedContainerClass + "_Anchors"
export const proposedCrossTakersElementID = proposedContainerClass + "_CrossTakers"
export const proposedLongShotTakersElementID = proposedContainerClass + "_LongShotTakers"

export const formIndicatorclass = "form-indicator-top"

////////////////////// Navigation ///////////////////////////////
export function hasActiveFormation() {
    const link = document.querySelector(`${ui.navTabsQuery} > li.nav-item a.nav-link.active`);
    if (!link) {
        console.debug(`hasActiveFormation: No link element`)
    }

    return link && link.textContent.trim() === "Formation";
}

export function hasActiveSetPieces() {
    const link = document.querySelector(`${ui.navTabsQuery} > li.nav-item a.nav-link.active`);
    if (!link) {
        console.debug(`hasActiveSetPieces: No link element`)
    }

    return link && link.textContent.trim() === "Set Pieces";
}

export function hasActivePlayerOrders() {
    const link = document.querySelector(`${ui.navTabsQuery} > li.nav-item a.nav-link.active`);
    if (!link) {
        console.debug(`hasActivePlayerOrders: No link element`)
    }

    return link && link.textContent.trim() === "Player Orders";
}

export function hasActiveTriggers() {
    const link = document.querySelector(`${ui.navTabsQuery} > li.nav-item a.nav-link.active`);
    if (!link) {
        console.debug(`hasActiveTriggers: No link element`)
    }

    return link && link.textContent.trim().includes("Triggers")
}

/////////////////////// Common //////////////////////////////////
export function getSkills(playerRow) {
    return Array.from(playerRow.querySelectorAll("fw-player-skill"))
}

export function isOutfielder(playerRow) {
    const skills = getSkills(playerRow)
    return skills.length == 8
}

export function isReasonableSkill(playerRow, tresholds) {
    const skills = getSkills(playerRow)

    const SC = skills[0].querySelector('span[class*="denom"]').textContent.trim()
    const PA = skills[3].querySelector('span[class*="denom"]').textContent.trim()
    const DP = skills[7].querySelector('span[class*="denom"]').textContent.trim()
    const penaltyKick = Math.floor(Math.max(1.2 * SC, 0.8 * PA))
    const composure_treshold = tresholds.composure ?? 50
    const arrogance_treshold = tresholds.arrogance ?? 50

    return {
        penaltyKick: penaltyKick > composure_treshold,
        DP: DP > arrogance_treshold
    }
}

export function isInAttackZone(playerRow) {
    return playerRow.querySelector(".attack-zone") != null
}

export function isInMidfieldZone(playerRow) {
    return playerRow.querySelector(".middle-zone") != null
}

export function isInDefenceZone(playerRow) {
    return playerRow.querySelector(".defence-zone") != null
}

export function isSub(playerRow) {
    return playerRow.querySelector(".substitute") != null
}

function getContainerForHeaderName(headerName) {
    // Find all h2 elements
    const headers = document.querySelectorAll("h2")

    // Find the one with the text "Player Selection"
    const targetHeader = Array.from(headers).find(h => h.textContent.trim() === headerName)

    if (targetHeader == null) { return }

    return targetHeader.parentNode.parentNode
}

export function getPenaltyTakersContainer() {
    return getContainerForHeaderName("Penalty Takers")
}

export function getPlayerSelectionContainer() {
    return getContainerForHeaderName("Player Selection")
}

export function getAllPlayerSelects() {
    return document.querySelectorAll("div.player-select")
}

export function getAllPlayerOrdersRows() {
    return document.querySelectorAll("div.player-orders-row")
}

export function getPlayerSelectFor(playerID) {
    const allPlayerSelects = getAllPlayerSelects()
    const playerSelect = Array.from(allPlayerSelects).find(playerSelect => {
        const a = playerSelect.querySelector('fw-player-card fw-player-hover div.hovercard a')
        return a != null,
            a.hasAttribute("href") &&
            a.getAttribute("href").trim() !== "" &&
            !a.getAttribute("href").startsWith("javascript:") &&
            utils.lastPathComponent(a.href) == playerID
    })
    console.debug("Found playerSelect", playerSelect)
    return playerSelect
}

export function getPlayerLinks(selector) {
    // Get the container
    const container = document.querySelector(selector)

    if (!container) {
        throw new Error(`Container "${selector}" not found!`)
    } else {
        console.debug(`Found container for selector: ${selector}`)
    }

    // Get all <a> descendants
    const links = container.querySelectorAll('fw-player-card fw-player-hover div.hovercard a')

    const filteredLinks = Array.from(links).filter(a =>
        a.hasAttribute("href") &&
        a.getAttribute("href").trim() !== "" &&
        !a.getAttribute("href").startsWith("javascript:")
    )

    return filteredLinks
}

export function getHrefList(selector) {
    const playerLinks = getPlayerLinks(selector)
    return playerLinks.map(a => a.href)
}

export function getSetPiecesRoleRowWith(title, container) {
    const mainContainer = container.querySelector("div.card-body")
    const rolesContainers = mainContainer.querySelectorAll("div.set-pieces-role-row")
    const rowWithTitle = Array.from(rolesContainers)
        .find(container =>
            container.querySelector('p')?.textContent.trim() === title
        )
    if (rowWithTitle) {
        console.debug("Found row:", rowWithTitle)
        return rowWithTitle
    } else {
        console.warn("No matching row (title=", title, ") found in container", container)
        return null
    }
}

////////////////////// Proposed Penalty Takers //////////////////
export function proposedPenaltyTakersDisplayed() {
    return document.querySelector(`#${proposedPenaltyTakersListID}`) != null
}

/////////////////////// Proposed Anchors ////////////////////////
export function proposedAnchorsDisplayed() {
    return document.querySelector(`#${proposedAnchorsListID}`) != null
}

/////////////////////// Proposed Cross Takers ///////////////////
export function proposedCrossTakersDisplayed() {
    return document.querySelector(`#${proposedCrossTakersListID}`) != null
}

/////////////////////// Proposed Long Shot Takers ///////////////////
export function proposedLongShotTakersDisplayed() {
    return document.querySelector(`#${proposedLongShootersListID}`) != null
}