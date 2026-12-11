/**
 * Classification and parsing of non-opportunity report lines.
 * All functions are pure: lines in (from segments.readBlockLines), data out.
 */

import { createMatchEvent, createPlayerRef, eventTypes, orderTypes } from "./model.js"

const flowPatterns = [
    { regex: /^Half Time,/i, type: eventTypes.HALF_TIME },
    { regex: /^The referee blew the final whistle/i, type: eventTypes.FULL_TIME },
    { regex: /^The referee whistled and marked the end of regular play/i, type: eventTypes.END_OF_REGULAR_PLAY },
    { regex: /^End of (first|second) extra time/i, type: eventTypes.END_OF_EXTRA_TIME },
    { regex: /^Penalties are about to start/i, type: eventTypes.SHOOTOUT_START },
    { regex: /^Match finished!?$/i, type: eventTypes.MATCH_FINISHED },
]

/**
 * Decides what a block contains, based on its lines.
 * @param {Array<Object>} lines lines from readBlockLines
 * @returns {String} an eventTypes value; OPPORTUNITY is decided by the caller
 *   (it needs the phase markers), everything else is classified here
 */
export function classifyLines(lines) {
    if (lines.length === 0) {
        return null
    }
    for (const line of lines) {
        if (line.marker === "GOAL_MISS" || line.marker === "GOAL") {
            return eventTypes.OPPORTUNITY
        }
        if (/^Opportunity for\b/i.test(line.text)) {
            return eventTypes.OPPORTUNITY
        }
        if (/Round \d+/.test(line.text)) {
            return eventTypes.SHOOTOUT_ROUND
        }
        if (/looks (very )?tired\.$/i.test(line.text)) {
            return line.text.includes("very tired") ? eventTypes.VERY_TIRED : eventTypes.TIRED
        }
        if (/has suffered a .* injury\.$/i.test(line.text)) {
            return eventTypes.INJURY
        }
        if (/minor injury has escalated/i.test(line.text)) {
            return eventTypes.INJURY_ESCALATION
        }
        if (/Issued order-/i.test(line.text) || /^Isolate Player - /.test(line.text)) {
            return eventTypes.ORDER
        }
        if (line.marker === "PENALTY_KICK") {
            return eventTypes.OPPORTUNITY
        }
        for (const flow of flowPatterns) {
            if (flow.regex.test(line.text)) {
                return flow.type
            }
        }
    }
    return null
}

/**
 * Resolves the team of a line: prefers the engine-team span, then falls back
 * to a plain-text "{team} - ..." prefix matched against the report's known
 * team names.
 */
function resolveTeam(line, knownTeams) {
    if (line.teamNames[0]) return line.teamNames[0]
    const prefix = line.text.split(" - ")[0]
    const name = prefix ? prefix.trim() : null
    return name && knownTeams && knownTeams.has(name) ? name : null
}

/**
 * Parses "{team} - {name} [POS] looks [very ]tired." lines.
 * @returns {Array<Object>} TIRED/VERY_TIRED events
 */
export function parseTiredLines(lines, minute, knownTeams) {
    const events = []
    for (const line of lines) {
        const match = line.text.match(/ - (.+?)\[ ?([A-Z]+)\]? ?looks (very )?tired\./i)
            || line.text.match(/^(.+?)\[ ?([A-Z]+)\]? ?looks (very )?tired\./i)
        if (!match) continue
        events.push(createMatchEvent(
            match[3] ? eventTypes.VERY_TIRED : eventTypes.TIRED,
            {
                minute,
                team: resolveTeam(line, knownTeams),
                player: createPlayerRef({ name: match[1].trim(), position: match[2] }),
            }
        ))
    }
    return events
}

const namePattern = "[A-Za-zÀ-ɏ'’\\- ]+?"

/**
 * Parses a single "Issued order- ..." payload into a typed ORDER event body,
 * or null when the payload is not recognized.
 */
export function parseOrderPayload(payload) {
    let match

    match = payload.match(new RegExp(`^(${namePattern})\\[ ?([A-Z]+)\\]? ?was substituted with (${namePattern})$`, "i"))
    if (match) {
        return {
            orderType: orderTypes.SUBSTITUTION,
            playerOut: createPlayerRef({ name: match[1].trim(), position: match[2] }),
            playerIn: createPlayerRef({ name: match[3].trim() }),
        }
    }

    match = payload.match(new RegExp(`^(${namePattern})\\[ ?([A-Z]+)\\]? ?was moved to ([A-Z]+)$`, "i"))
    if (match) {
        return {
            orderType: orderTypes.POSITION_MOVE,
            player: createPlayerRef({ name: match[1].trim(), position: match[2] }),
            newPosition: match[3],
        }
    }

    match = payload.match(new RegExp(`^(${namePattern})\\[ ?([A-Z]+)\\]? ?switched position with (${namePattern})\\[ ?([A-Z]+)\\]?$`, "i"))
    if (match) {
        return {
            orderType: orderTypes.POSITION_SWITCH,
            playerA: createPlayerRef({ name: match[1].trim(), position: match[2] }),
            playerB: createPlayerRef({ name: match[3].trim(), position: match[4] }),
        }
    }

    match = payload.match(/^Change mentality to ([A-Z_]+)$/i)
    if (match) {
        return { orderType: orderTypes.MENTALITY_CHANGE, value: match[1] }
    }

    match = payload.match(/^Change preferred side to ([A-Z_]+)$/i)
    if (match) {
        return { orderType: orderTypes.PREFERRED_SIDE, value: match[1] }
    }

    match = payload.match(/^Change middle order to ([A-Z_]+)$/i)
    if (match) {
        return { orderType: orderTypes.MIDDLE_ORDER, value: match[1] }
    }

    match = payload.match(/^Change (corner|free kick) order to ([A-Z_]+)$/i)
    if (match) {
        return { orderType: orderTypes.SET_PIECE_ORDER, setPiece: match[1].toLowerCase(), value: match[2] }
    }

    match = payload.match(/^Set captain \[([A-Z]+)\] ?(${namePattern})$/i)
    if (match) {
        return { orderType: orderTypes.SET_CAPTAIN, player: createPlayerRef({ name: match[2].trim(), position: match[1] }) }
    }

    match = payload.match(/^Set (corner kick|free kick) taker \[([A-Z]+)\] ?(${namePattern})$/i)
    if (match) {
        return {
            orderType: orderTypes.SET_KICK_TAKER,
            setPiece: match[1].toLowerCase(),
            player: createPlayerRef({ name: match[3].trim(), position: match[2] }),
        }
    }

    match = payload.match(/^Set arrow to ([a-z]+) \[([A-Z]+)\] ?(${namePattern})$/i)
    if (match) {
        return {
            orderType: orderTypes.SET_ARROW,
            direction: match[1].toLowerCase(),
            player: createPlayerRef({ name: match[3].trim(), position: match[2] }),
        }
    }

    match = payload.match(/^Isolate \[([A-Z]+)\] ?(${namePattern})$/i)
    if (match) {
        return { orderType: orderTypes.ISOLATE, player: createPlayerRef({ name: match[2].trim(), position: match[1] }) }
    }

    if (/^Isolation set to none\.?$/i.test(payload)) {
        return { orderType: orderTypes.ISOLATION_OFF }
    }

    return null
}

/**
 * Parses all order lines in a block into ORDER events.
 * Handles both "{team} - Issued order- {payload}" and "Isolate Player - {name} [POS]".
 * @returns {Array<Object>} ORDER events
 */
export function parseOrderLines(lines, minute, knownTeams) {
    const events = []
    for (const line of lines) {
        const issued = line.text.match(/Issued order- ?(.+)$/i)
        if (issued) {
            const body = parseOrderPayload(issued[1].trim())
            if (body) {
                events.push(createMatchEvent(eventTypes.ORDER, {
                    minute,
                    team: resolveTeam(line, knownTeams),
                    ...body,
                }))
            }
            continue
        }

        const isolate = line.text.match(/^Isolate Player - (.+?)\[ ?([A-Z]+)\]?$/i)
        if (isolate) {
            events.push(createMatchEvent(eventTypes.ORDER, {
                minute,
                team: resolveTeam(line, knownTeams),
                orderType: orderTypes.ISOLATE,
                player: createPlayerRef({ name: isolate[1].trim(), position: isolate[2] }),
            }))
        }
    }
    return events
}

/**
 * Parses "{P} minor injury has escalated to a more serious condition." lines.
 * @returns {Array<Object>} INJURY_ESCALATION events
 */
export function parseInjuryEscalationLines(lines, minute, knownTeams) {
    const events = []
    for (const line of lines) {
        if (!/minor injury has escalated/i.test(line.text)) continue
        const player = line.players[0] || null
        events.push(createMatchEvent(eventTypes.INJURY_ESCALATION, {
            minute,
            team: resolveTeam(line, knownTeams),
            player: player ? createPlayerRef(player) : null,
        }))
    }
    return events
}

/**
 * Parses standalone injury lines "{team} - {name} [POS] has suffered a light injury."
 * (injuries inside opportunities are handled by the opportunity parser).
 * @returns {Array<Object>} INJURY events
 */
export function parseInjuryLines(lines, minute, knownTeams) {
    const events = []
    for (const line of lines) {
        const match = line.text.match(/^(?:.*? - )?(.+?)\[ ?([A-Z]+)\]? ?has suffered a (light|heavy|serious) injury\./i)
        if (!match) continue
        events.push(createMatchEvent(eventTypes.INJURY, {
            minute,
            team: resolveTeam(line, knownTeams),
            player: createPlayerRef({ name: match[1].trim(), position: match[2] }),
            severity: match[3].toLowerCase(),
        }))
    }
    return events
}
