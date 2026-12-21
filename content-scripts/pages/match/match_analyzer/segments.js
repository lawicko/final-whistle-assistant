/**
 * Turns one normalized report block (the HTML between two <hr> separators)
 * into a list of line segments with structured player/quality/team information.
 *
 * Every player reference in a line is replaced with a {P0}, {P1}, ... placeholder
 * so that the line grammars can match on stable templates.
 */

const playerAnchorSelector = 'a[href^="/en/player/"]'

const markerClasses = {
    "engine-midfield": "MIDFIELD",
    "engine-pb": "PENALTY_BOX",
    "engine-goal-attempt": "GOAL_ATTEMPT",
    "engine-long-shot-attempt": "LONG_SHOT",
    "engine-corner": "CORNER",
    "engine-free-kick": "FREE_KICK",
    "engine-counter-attack": "COUNTER_ATTACK",
    "engine-penalty-kick": "PENALTY_KICK",
    "engine-goal": "GOAL",
    "engine-goal-miss": "GOAL_MISS",
}

function normalizeText(text) {
    return text.replace(/\s+/g, " ").replace(/ ,/g, ",").trim()
}

function playerRefFromAnchor(anchor, document) {
    const sub = anchor.nextElementSibling
    const position = sub && sub.tagName === "SUB"
        ? sub.textContent.replace(/[[\]]/g, "").trim()
        : null
    return {
        name: normalizeText(anchor.textContent),
        id: (anchor.getAttribute("href").match(/player\/(\d+)/) || [null, null])[1],
        position,
    }
}

/**
 * Reads the raw text lines of a block, annotating each with the players,
 * quality labels, pass type labels, team names and engine markers it contains.
 * @param {Element} block element containing one report event
 * @returns {Array<Object>} lines: { text, players, qualities, passTypes, teamNames, marker }
 */
export function readBlockLines(block) {
    const lines = []
    let current = null

    const startLine = () => {
        current = {
            text: "",
            raw: "",
            players: [],
            qualities: [],
            passTypes: [],
            teamNames: [],
            marker: null,
        }
        lines.push(current)
    }
    const endLine = () => {
        if (current) {
            current.text = normalizeText(current.text)
            const meaningful = current.text !== ""
                || current.marker
                || current.teamNames.length > 0
                || current.players.length > 0
                || current.qualities.length > 0
                || current.passTypes.length > 0
            if (!meaningful) {
                lines.pop()
            }
        }
        current = null
    }

    const walk = (node) => {
        for (let child = node.firstChild; child; child = child.nextSibling) {
            if (child.nodeType === 3) { // text node
                if (!current) startLine()
                current.raw += child.textContent
                current.text += child.textContent
                continue
            }
            if (child.nodeType !== 1) continue // element only

            if (child.tagName === "BR" || child.tagName === "HR") {
                endLine()
                continue
            }

            if (child.tagName === "A" && child.matches(playerAnchorSelector)) {
                if (!current) startLine()
                const index = current.players.length
                current.players.push(playerRefFromAnchor(child, block.ownerDocument))
                current.text += `{P${index}}`
                // A SUB position annotation right after the anchor is consumed
                // by the anchor itself; skip it so it is not duplicated in text.
                // Angular inserts comment nodes between the anchor and the SUB,
                // so skip those first.
                let next = child.nextSibling
                while (next && next.nodeType === 8) {
                    next = next.nextSibling
                }
                if (next && next.nodeType === 1 && next.tagName === "SUB") {
                    child = next
                }
                continue
            }

            if (child.tagName === "SPAN") {
                const classes = [...child.classList]
                if (classes.includes("engine-minute")) continue
                if (classes.includes("engine-team")) {
                    if (!current) startLine()
                    current.teamNames.push(normalizeText(child.textContent))
                    continue
                }
                if (classes.includes("engine-pass-type")) {
                    if (!current) startLine()
                    current.passTypes.push(normalizeText(child.textContent).toLowerCase())
                    current.text += ` {T${current.passTypes.length - 1}}`
                    continue
                }
                const markerClass = classes.find(c => markerClasses[c])
                if (markerClass) {
                    if (!current) startLine()
                    current.marker = markerClasses[markerClass]
                    current.markerText = normalizeText(child.textContent)
                    continue
                }
                const denom = classes.find(c => /^denom\d+$/.test(c))
                if (denom) {
                    if (!current) startLine()
                    current.qualities.push(normalizeText(child.textContent).toLowerCase())
                    current.text += ` {Q${current.qualities.length - 1}}`
                    continue
                }
                // unknown span: descend into it
                walk(child)
                continue
            }

            if (child.tagName === "SUB") {
                // Plain-text position annotation (used by tired/order lines where
                // the player is not linked); keep it in the text for those parsers.
                if (!current) startLine()
                current.text += child.textContent
                continue
            }

            if (child.tagName === "I" || child.tagName === "STRONG" || child.tagName === "B" || child.tagName === "EM") {
                walk(child)
                continue
            }

            walk(child)
        }
    }

    walk(block)
    endLine()
    return lines
}

/**
 * Replaces the {Pn} placeholders in a line text with a stable token
 * (position-agnostic) so grammars can match player slots.
 */
export function grammarText(line) {
    return line.text.replace(/\{P(\d+)\}/g, "PLAYER")
}

/**
 * Resolves the player references used by a parsed grammar match.
 * @param {Object} line a line from readBlockLines
 * @param {Array<Number>} indices player indices in the order the grammar expects
 * @returns {Array<Object>} player refs
 */
export function playersAt(line, indices) {
    return indices.map(i => line.players[i] || { name: null, id: null, position: null })
}
