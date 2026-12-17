import * as ui from '../../core/ui_utils.js'
import * as utils from '../../core/utils.js'

// ---------------------------------------------------------------------------
// Selectors
// ---------------------------------------------------------------------------

// Active tab link in the page navigation
const activeTabLinkSelector = `${ui.navTabsQuery} > li.nav-item a.nav-link.active`

// Card header of the page, used as the insertion point for the control checkboxes
const checkboxInsertionPointSelector = "h5.card-header"

// Toolbar above the player card list, hosts the arrogance treshold input
const formationListToolbarSelector = ".formation-list-toolbar"
const formationListToolbarEndSelector = "div.formation-list-toolbar__end"

// The list with all the player cards
export const squadMobileCardListSelector = "div.squad-mobile-card-list"

// Player card and its name element
const playerCardSelector = "fw-player-card"
const playerNameSelector = "div.p-name"

// Skill value spans and skill description spans inside a player card
export const skillValueNodesSelector = "fw-player-skill > span > span:first-child"
export const skillDenomSpanSelector = 'span[class*="denom"]'

// Link to the player page inside the hovercard of a player card
const hovercardPlayerLinkSelector = "fw-player-card fw-player-hover div.hovercard a"

// Lineup zone and substitute markers on a player card
const attackZoneSelector = ".attack-zone"
const middleZoneSelector = ".middle-zone"
const defenceZoneSelector = ".defence-zone"
const substituteSelector = ".substitute"

// Triggers tab: toolbar with the conditional actions and the section divider
// it should be moved before
const actionsToolbarSelector = "div:has(> div.conditional-toolbar-actions)"
const sectionDividerSelector = "hr.co-section-divider"

// Set pieces tab: card body of a section and the role rows inside it
export const cardBodySelector = "div.card-body"
const setPiecesRoleRowSelector = "div.set-pieces-role-row"
const setPiecesRoleRowTitleSelector = "p"

// Section headers used to locate the Player Selection and Penalty Takers containers
const sectionHeaderSelector = "h2"

// Cells of the formation skill header (see fixHeader in lineup+common.js)
export const headerSkillSelector = "div.header-skill"
export const headerSkillsContainerSelector = "div.formation-skill-header__skills"
export const headerLeadSpacingSelector = "div.formation-skill-header__lead"

// ---------------------------------------------------------------------------
// Element IDs and classes
// ---------------------------------------------------------------------------

export const arroganceTresholdImputID = "arrogance-treshold"
export const composureTresholdInputID = "composure-treshold"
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
// The game keeps all lineup tab contents mounted and switches tabs purely
// with attribute changes (see navTabsObserver in work_dispatcher.js). The
// mounted tab roots therefore usually cannot discriminate the active tab,
// so the nav link text decides. Whenever exactly one known tab root is
// mounted anyway (e.g. during initial rendering) it identifies the active
// tab unambiguously and takes precedence over the nav link.
const tabRootSelectors = [
    "fw-formation",
    "fw-set-pieces",
    "fw-player-orders"
]

function isOnlyMountedTabRoot(selector) {
    const mounted = tabRootSelectors.filter(root => document.querySelector(root) != null)
    return mounted.length === 1 && mounted[0] === selector
}

function navLinkIsActive(expectedText) {
    const link = document.querySelector(activeTabLinkSelector);
    if (!link) {
        console.debug(`navLinkIsActive(${expectedText}): No link element`)
        return false
    }

    return link.textContent.trim() === expectedText;
}

export function hasActiveFormation() {
    return isOnlyMountedTabRoot("fw-formation") || navLinkIsActive("Formation");
}

export function hasActiveSetPieces() {
    return isOnlyMountedTabRoot("fw-set-pieces") || navLinkIsActive("Set Pieces");
}

export function hasActivePlayerOrders() {
    return isOnlyMountedTabRoot("fw-player-orders") || navLinkIsActive("Player Orders");
}

export function hasActiveTriggers() {
    const link = document.querySelector(activeTabLinkSelector);
    if (!link) {
        console.debug(`hasActiveTriggers: No link element`)
        return false
    }

    return link.textContent.trim().includes("Triggers")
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

    const SC = skills[0].querySelector(skillDenomSpanSelector).textContent.trim()
    const PA = skills[3].querySelector(skillDenomSpanSelector).textContent.trim()
    const DP = skills[7].querySelector(skillDenomSpanSelector).textContent.trim()
    const penaltyKick = Math.floor(Math.max(1.2 * SC, 0.8 * PA))
    const composure_treshold = tresholds.composure ?? 50
    const arrogance_treshold = tresholds.arrogance ?? 50

    return {
        penaltyKick: penaltyKick > composure_treshold,
        DP: DP > arrogance_treshold
    }
}

export function isInAttackZone(playerRow) {
    return playerRow.querySelector(attackZoneSelector) != null
}

export function isInMidfieldZone(playerRow) {
    return playerRow.querySelector(middleZoneSelector) != null
}

export function isInDefenceZone(playerRow) {
    return playerRow.querySelector(defenceZoneSelector) != null
}

export function isSub(playerRow) {
    return playerRow.querySelector(substituteSelector) != null
}

function getContainerForHeaderName(headerName) {
    // Find all h2 elements
    const headers = document.querySelectorAll(sectionHeaderSelector)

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
        const a = playerSelect.querySelector(hovercardPlayerLinkSelector)
        return a != null &&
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
    const links = container.querySelectorAll(hovercardPlayerLinkSelector)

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
    const mainContainer = container.querySelector(cardBodySelector)
    const rolesContainers = mainContainer.querySelectorAll(setPiecesRoleRowSelector)
    const rowWithTitle = Array.from(rolesContainers)
        .find(container =>
            container.querySelector(setPiecesRoleRowTitleSelector)?.textContent.trim() === title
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

// ---------------------------------------------------------------------------
// Node getters
// ---------------------------------------------------------------------------

export function getCheckboxInsertionPoint() {
    return document.querySelector(checkboxInsertionPointSelector)
}

export function getFormationListToolbar() {
    return document.querySelector(formationListToolbarSelector)
}

export function getFormationListToolbarEnd(toolbar) {
    return toolbar.querySelector(formationListToolbarEndSelector)
}

export function getAllPlayerCards() {
    return document.querySelectorAll(playerCardSelector)
}

export function getPlayerNameElement(playerRow) {
    return playerRow.querySelector(playerNameSelector)
}

export function getTriggersActionsToolbar() {
    return document.querySelector(actionsToolbarSelector)
}

export function getSectionDivider(parentNode) {
    return parentNode.querySelector(sectionDividerSelector)
}
