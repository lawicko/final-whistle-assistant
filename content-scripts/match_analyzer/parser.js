/**
 * Whole-match parser: normalizes a raw match report string and converts it
 * into an ordered list of structured events (the new analyzer data model).
 *
 * Entry point: parseMatch(reportString).
 */

import { readBlockLines } from "./segments.js"
import {
    classifyLines,
    parseInjuryEscalationLines,
    parseInjuryLines,
    parseOrderLines,
    parseTiredLines,
} from "./discovery.js"
import { parseOpportunity } from "./opportunity.js"
import { createMatchEvent, eventTypes } from "./model.js"

const QUALITY = "\\{Q\\d\\}"
const PLAYER = "\\{P\\d\\}"

/**
 * The events of the report may not end with <hr>; inserting one in front of
 * every minute span makes block splitting reliable.
 * @param {String} matchReport raw report string
 * @returns {String} normalized report
 */
export function normalizeMatchReport(matchReport) {
    return matchReport.replace(
        /(<span\s+class=['"]?engine-minute['"]?>Minute\s*\d+<\/span>)/g,
        "<hr>$1"
    )
}

function parseShootoutBlock(lines, events) {
    let kick = null
    const finishKick = () => {
        if (kick) events.push(kick)
        kick = null
    }

    for (const line of lines) {
        const roundMatch = line.text.match(/^Round (\d+)$/)
        if (roundMatch) {
            finishKick()
            events.push(createMatchEvent(eventTypes.SHOOTOUT_ROUND, {
                minute: null,
                round: Number(roundMatch[1]),
            }))
            continue
        }

        if (/^Penalty for ?.*\.$/.test(line.text)) {
            finishKick()
            kick = createMatchEvent(eventTypes.SHOOTOUT_KICK, {
                minute: null,
                team: line.teamNames[0] || null,
                shooter: null,
                shotQuality: null,
                goalkeeper: null,
                gkPositioning: null,
                gkQuality: null,
                outcome: null,
                scoreAfter: null,
            })
            continue
        }
        if (!kick) continue

        const preparing = line.text.match(new RegExp(`^${PLAYER} is preparing for penalty kick\\.$`))
        if (preparing) {
            kick.shooter = line.players[0] ? { ...line.players[0] } : null
            continue
        }
        const shot = line.text.match(new RegExp(`^${PLAYER} made (${QUALITY}) (lob |quick )?shot\\.$`))
        if (shot) {
            kick.shooter = line.players[0] ? { ...line.players[0] } : null
            kick.shotQuality = line.qualities[Number(shot[1].match(/\d+/)[0])] || null
            continue
        }
        const gkEffort = line.text.match(new RegExp(`^${PLAYER} was (.+), and made (${QUALITY}) effort to prevent goal\\.$`))
        if (gkEffort) {
            kick.goalkeeper = line.players[0] ? { ...line.players[0] } : null
            kick.gkPositioning = gkEffort[1]
            kick.gkQuality = line.qualities[Number(gkEffort[2].match(/\d+/)[0])] || null
            continue
        }
        if (line.marker === "GOAL") {
            kick.outcome = "GOAL"
            continue
        }
        if (line.marker === "GOAL_MISS") {
            kick.outcome = "MISSED"
            continue
        }
        if (/managed to get hold of the ball\.$/.test(line.text)) {
            kick.goalkeeper = line.players[0] ? { ...line.players[0] } : null
            kick.outcome = "CAUGHT"
            continue
        }
        const score = line.text.match(/Home score: (\d+) Away score: (\d+)/)
        if (score) {
            kick.scoreAfter = [Number(score[1]), Number(score[2])]
            continue
        }
        const bracket = line.text.match(/\[(\d+)-(\d+)\]/)
        if (bracket && kick.outcome === null) {
            kick.outcome = "MISSED"
        }
    }
    finishKick()
}

/**
 * Parses a full match report into the new event model.
 * @param {String} reportString raw match report (HTML)
 * @returns {Object} { events, warnings, teams }
 */
export function parseMatch(reportString) {
    const domParser = new DOMParser()
    const normalized = normalizeMatchReport(reportString)
    const fragments = normalized.split("<hr>").filter(f => f.trim() !== "")

    // First pass: read every block and collect all team names announced in
    // engine-team spans, so later blocks can resolve plain-text team prefixes
    // (tired/order/injury lines are written as "{team} - ..." without a span).
    const blocks = []
    const teams = new Set()
    for (const fragment of fragments) {
        const doc = domParser.parseFromString(fragment, "text/html")
        const minuteElement = doc.querySelector(".engine-minute")
        const minute = minuteElement
            ? Number((minuteElement.textContent.match(/(\d+)/) || [null, null])[1])
            : null

        const lines = readBlockLines(doc.body)
        if (lines.length === 0) continue
        for (const line of lines) {
            for (const name of line.teamNames) {
                if (name) teams.add(name)
            }
        }
        blocks.push({ minute, lines })
    }

    const events = []
    const warnings = []

    for (const { minute, lines } of blocks) {
        const classification = classifyLines(lines)

        if (classification === eventTypes.OPPORTUNITY) {
            const { opportunity, unknownLines } = parseOpportunity(lines, minute)
            if (opportunity.team) teams.add(opportunity.team)
            events.push(opportunity)
            for (const text of unknownLines) {
                warnings.push({ minute, kind: "unknown opportunity line", text })
            }
            continue
        }

        if (classification === eventTypes.SHOOTOUT_ROUND) {
            parseShootoutBlock(lines, events)
            continue
        }

        if (classification === eventTypes.TIRED || classification === eventTypes.VERY_TIRED) {
            events.push(...parseTiredLines(lines, minute, teams))
            continue
        }

        if (classification === eventTypes.ORDER) {
            events.push(...parseOrderLines(lines, minute, teams))
            continue
        }

        if (classification === eventTypes.INJURY) {
            events.push(...parseInjuryLines(lines, minute, teams))
            continue
        }

        if (classification === eventTypes.INJURY_ESCALATION) {
            events.push(...parseInjuryEscalationLines(lines, minute, teams))
            continue
        }

        if (classification) {
            events.push(createMatchEvent(classification, { minute }))
            continue
        }

        warnings.push({ minute, kind: "unknown event block", text: lines.map(l => l.text).join(" | ") })
    }

    fillScoreAfter(events)
    return { events, warnings, teams: [...teams] }
}

/**
 * Carries the last known score onto every event that does not report one.
 */
function fillScoreAfter(events) {
    let lastScore = [0, 0]
    for (const event of events) {
        if (event.type === eventTypes.OPPORTUNITY && event.scoreAfter) {
            lastScore = event.scoreAfter
        } else if (event.type === eventTypes.SHOOTOUT_KICK && event.scoreAfter) {
            lastScore = event.scoreAfter
        } else {
            event.scoreAfter = [...lastScore]
        }
    }
}
