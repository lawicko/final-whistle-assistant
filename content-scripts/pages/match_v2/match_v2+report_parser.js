import { readBlockLines } from '../match/match_analyzer/segments.js'
import {
    createMatchEvent,
    createOpportunity,
    createPhase,
    eventTypes,
    orderTypes,
    outcomeTypes,
    phaseTypes,
    stepKinds
} from '../match/match_analyzer/model.js'

// Parser for the new match page report (match-report-v2 timeline). Produces
// the same event model as the legacy parseMatch() so the rest of the analyzer
// works unchanged. The new page renders the same engine messages as structured
// rows instead of legacy text lines; readBlockLines() tokenizes each row into
// {Pn} player / {Qn} quality / {Tn} pass-type placeholders, and the templates
// below map those rows onto phases and steps.

const ZONE_PHASE_TYPES = {
    "Midfield": phaseTypes.MIDFIELD,
    "Penalty Box": phaseTypes.PENALTY_BOX,
    "Goal Attempt": phaseTypes.GOAL_ATTEMPT,
    "Corner Kick": phaseTypes.CORNER,
    "Counter Attack": phaseTypes.COUNTER_ATTACK,
    "Free Kick": phaseTypes.FREE_KICK,
    "Penalty Kick": phaseTypes.PENALTY_KICK,
}

const ORDER_TYPE_BY_FIELD = {
    "Mentality": orderTypes.MENTALITY_CHANGE,
    "Preferred Side": orderTypes.PREFERRED_SIDE,
    "Middle Order": orderTypes.MIDDLE_ORDER,
}

// Step→outcome mapping, identical to the legacy parser (opportunity.js):
// the last mapped step of an opportunity wins.
function outcomeFromStep(step) {
    switch (step.kind) {
        case stepKinds.GK_OUTCOME:
            return step.action === "caught" ? outcomeTypes.CAUGHT
                : step.action === "corner" ? outcomeTypes.CORNER_CONCEDED
                : step.action === "fumble" ? outcomeTypes.GOAL
                : null // bounce_back keeps play alive
        case stepKinds.INTERCEPTION:
            return outcomeTypes.INTERCEPTED
        case stepKinds.CLEARANCE:
            return step.action === "corner" ? outcomeTypes.CORNER_CONCEDED : outcomeTypes.CLEARED
        case stepKinds.FREE_BALL:
        case stepKinds.BLOCK:
            return outcomeTypes.BLOCKED
        case stepKinds.OFFSIDE_FLAG:
            return outcomeTypes.OFFSIDE
        case stepKinds.FOUL:
            return outcomeTypes.OFFENSIVE_FOUL
        default:
            return null
    }
}

export function parseMatchV2(reportHtml, options = {}) {
    const doc = new DOMParser().parseFromString(`<body>${reportHtml}</body>`, "text/html")
    const teamBySide = {
        home: options.homeTeamName ?? null,
        away: options.awayTeamName ?? null,
    }
    const collected = []
    const warnings = []
    const teams = []
    const warn = (minute, kind, text) => warnings.push({ minute, kind, text })

    for (const group of doc.querySelectorAll("div.match-minute-group[id^='minute-']")) {
        const minute = parseInt(group.id.replace("minute-", ""))
        const body = group.querySelector(".match-minute-group__body")
        if (!body) continue
        for (const child of body.children) {
            if (child.tagName === "FW-MATCH-EVENT-ROW") {
                const result = parseDirectRow(child, minute, teamBySide, warn)
                if (result.event) collected.push(result)
            } else if (child.tagName === "FW-MATCH-OPPORTUNITY-GROUP") {
                const result = parseOpportunityGroup(child, minute, teams, warn)
                if (result.event) collected.push(result)
            }
        }
    }

    // fillScoreAfter: every event carries the running score; a goal updates
    // the carry-over before its own scoreAfter is written.
    const events = []
    let score = [0, 0]
    for (const { event, goalSide } of collected) {
        if (goalSide === "home") score = [score[0] + 1, score[1]]
        if (goalSide === "away") score = [score[0], score[1] + 1]
        event.scoreAfter = [...score]
        events.push(event)
    }

    return { events, warnings, teams }
}

function rowParts(rowElement) {
    const row = rowElement.querySelector("div.match-event-row") ?? rowElement.firstElementChild
    const textElement = row?.querySelector("div.match-event-row__text")
    if (!row || !textElement) return null
    const lines = readBlockLines(textElement)
    return { row, line: lines[0] ?? null }
}

function rowSide(row) {
    if (row.classList.contains("match-report-team--home")) return "home"
    if (row.classList.contains("match-report-team--away")) return "away"
    return null
}

function parseDirectRow(rowElement, minute, teamBySide, warn) {
    const parts = rowParts(rowElement)
    if (!parts?.line) return {}
    const { row, line } = parts
    const side = rowSide(row)
    const team = side ? teamBySide[side] : null
    const player = line.players[0] ?? null
    let m

    if (row.classList.contains("match-event-row--high")) {
        if (/Half time\./i.test(line.text)) {
            return { event: createMatchEvent(eventTypes.HALF_TIME, { minute }) }
        }
        if (/final whistle/i.test(line.text)) {
            return { event: createMatchEvent(eventTypes.FULL_TIME, { minute }) }
        }
        if (/Match finished/i.test(line.text)) {
            return { event: createMatchEvent(eventTypes.MATCH_FINISHED, { minute }) }
        }
        return {} // Kick off. has no legacy event type
    }

    if (row.classList.contains("match-event-row--medium")) {
        if ((m = line.text.match(/^\{P(\d+)\} comes on for \{P(\d+)\} \((\d+)'\)\.$/))) {
            return {
                event: createMatchEvent(eventTypes.ORDER, {
                    minute: parseInt(m[3]) || minute,
                    team,
                    orderType: orderTypes.SUBSTITUTION,
                    playerOut: line.players[+m[2]],
                    playerIn: line.players[+m[1]],
                })
            }
        }
        if (/looks (very )?tired\.$/i.test(line.text)) {
            const type = line.text.includes("very tired") ? eventTypes.VERY_TIRED : eventTypes.TIRED
            return { event: createMatchEvent(type, { minute, team, player }) }
        }
        if (/Isolate player/.test(line.text)) {
            return { event: createMatchEvent(eventTypes.ORDER, { minute, team, orderType: orderTypes.ISOLATE, player }) }
        }
    }

    if (row.classList.contains("match-event-row--low")) {
        if ((m = line.text.match(/^\{P(\d+)\} — set Arrow order to ([A-Za-z]+)\.$/))) {
            return {
                event: createMatchEvent(eventTypes.ORDER, {
                    minute, team, orderType: orderTypes.SET_ARROW,
                    direction: m[2].toLowerCase(), player: line.players[+m[1]] ?? null,
                })
            }
        }
        if ((m = line.text.match(/^\{P(\d+)\} moves from ([A-Z]+) to ([A-Z]+)\.$/))) {
            const ref = { ...line.players[+m[1]], position: m[2] }
            return {
                event: createMatchEvent(eventTypes.ORDER, {
                    minute, team, orderType: orderTypes.POSITION_MOVE, player: ref, newPosition: m[3]
                })
            }
        }
        if ((m = line.text.match(/Issued order — change (.+?) to (.+?)\.$/))) {
            const value = m[2].toUpperCase().replace(/\s+/g, "_")
            let body = null
            if (ORDER_TYPE_BY_FIELD[m[1]]) {
                body = { orderType: ORDER_TYPE_BY_FIELD[m[1]], value }
            } else if (m[1] === "Corners") {
                body = { orderType: orderTypes.SET_PIECE_ORDER, setPiece: "corner", value }
            } else if (m[1] === "Free kicks") {
                body = { orderType: orderTypes.SET_PIECE_ORDER, setPiece: "free kick", value }
            }
            if (body) {
                return { event: createMatchEvent(eventTypes.ORDER, { minute, team: line.teamNames[0] ?? team, ...body }) }
            }
        }
        if ((m = line.text.match(/^\{P(\d+)\} is set as (free kick|corner kick) taker\.$/))) {
            return {
                event: createMatchEvent(eventTypes.ORDER, {
                    minute, team, orderType: orderTypes.SET_KICK_TAKER, setPiece: m[2], player: line.players[+m[1]]
                })
            }
        }
    }

    warn(minute, "unknown event block", line.text)
    return {}
}

function parseOpportunityGroup(groupElement, minute, teams, warn) {
    const header = groupElement.querySelector(".match-opportunity-group__header")
    const teamElement = header?.querySelector(".match-opportunity-group__team")
    const team = teamElement?.textContent.trim() ?? null
    if (team && !teams.includes(team)) teams.push(team)

    const opportunity = createOpportunity({ minute, team })
    let currentPhase = null
    let goalSide = null

    const ensurePhase = () => {
        if (!currentPhase) {
            currentPhase = createPhase(phaseTypes.MIDFIELD)
            opportunity.phases.push(currentPhase)
        }
        return currentPhase
    }

    const body = groupElement.querySelector(".match-opportunity-group__body")
    if (!body) return { event: opportunity }

    // Steps are only appended, so newly pushed steps can be outcome-mapped
    // incrementally — same step→outcome mapping as the legacy parser.
    let appliedSteps = 0
    const applyStepOutcomes = () => {
        const steps = opportunity.phases.flatMap(p => p.steps)
        for (let i = appliedSteps; i < steps.length; i++) {
            const outcome = outcomeFromStep(steps[i])
            if (outcome) opportunity.outcome = outcome
        }
        appliedSteps = steps.length
    }

    for (const child of body.children) {
        if (child.classList.contains("match-zone-divider")) {
            const zone = child.getAttribute("aria-label")
            if (zone === "Loose Ball") {
                ensurePhase().steps.push({ kind: stepKinds.FREE_BALL, actors: [] })
                applyStepOutcomes()
                continue
            }
            const phaseType = ZONE_PHASE_TYPES[zone]
            if (!phaseType) {
                warn(minute, "unknown opportunity line", `zone: ${zone}`)
                continue
            }
            currentPhase = createPhase(phaseType)
            opportunity.phases.push(currentPhase)
            continue
        }
        if (child.tagName !== "FW-MATCH-EVENT-ROW") continue

        const parts = rowParts(child)
        if (!parts?.line) continue
        const { row, line } = parts
        const phase = ensurePhase()

        if (row.classList.contains("match-event-row--goal")) {
            // GOAL! {scorer} (assist: {assister}). — a GOAL marker step keeps
            // the report's order; the assist is derived from the opportunity's
            // pass steps like in the legacy parser
            const scorer = line.players[0] ?? null
            phase.shooter = scorer
            phase.steps.push({ kind: stepKinds.GOAL, actors: scorer ? [scorer] : [] })
            opportunity.outcome = outcomeTypes.GOAL
            goalSide = rowSide(row)
            continue
        }

        parseActionLine(line, phase, opportunity, minute, warn)
        applyStepOutcomes()
    }

    // A shot answered by a goalkeeper effort with the ball still in play is
    // a save; the v2 rows carry no explicit outcome marker for it.
    if (!opportunity.outcome) {
        const steps = opportunity.phases.flatMap(p => p.steps)
        const lastShotIndex = steps.map(s => s.kind).lastIndexOf(stepKinds.SHOT)
        if (lastShotIndex !== -1 && steps.slice(lastShotIndex + 1).some(s => s.kind === stepKinds.GK_EFFORT)) {
            opportunity.outcome = outcomeTypes.SAVED
        }
    }

    for (const phase of opportunity.phases) finalizePhase(phase)

    return { event: opportunity, goalSide }
}

// Mirrors the legacy attachStep() blueprint: single-actor steps carry their
// player as .actor (the analyzer's opportunity summaries read it), and phase
// roles are derived from the latest step of each kind.
function finalizePhase(phase) {
    for (const step of phase.steps) {
        if (step.actors?.length === 1) step.actor = step.actors[0]
    }
    const find = (kind) => phase.steps.filter(s => s.kind === kind).pop() || null
    const pass = find(stepKinds.PASS)
    if (pass && pass.actors.length === 2) {
        phase.passer = pass.actors[0]
        phase.receiver = pass.actors[1]
    }
    const assistance = find(stepKinds.ASSISTANCE)
    if (assistance) phase.assistant = assistance.actor
    const tackle = find(stepKinds.TACKLE)
    if (tackle) phase.defender = tackle.actor
    const shot = find(stepKinds.SHOT)
    if (shot) phase.shooter = shot.actor
    const gkEffort = find(stepKinds.GK_EFFORT)
    if (gkEffort) phase.goalkeeper = gkEffort.actor
    const reception = find(stepKinds.RECEPTION)
    if (reception && !phase.receiver) phase.receiver = reception.actor
}

function parseActionLine(line, phase, opportunity, minute, warn) {
    const text = line.text
    const P = (i) => line.players[i] ?? null
    const Q = (i) => line.qualities[i] ?? null
    const T = (i) => line.passTypes[i] ?? null
    let m

    if ((m = text.match(/^\{P(\d+)\} attempts a (low|high) \{Q(\d+)\}(?: \{T(\d+)\})? pass to \{P(\d+)\}\.$/))) {
        const passer = P(+m[1])
        const receiver = P(+m[5])
        phase.passer = passer
        phase.receiver = receiver
        phase.steps.push({
            kind: stepKinds.PASS,
            actors: [passer, receiver].filter(Boolean),
            quality: Q(+m[3]),
            // The low/high word is plain text; the engine-pass-type span is
            // optional. Both go into passTypes so "high" drives aerial formulas.
            passTypes: [m[2], T(+m[4])].filter(Boolean),
        })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} makes \{Q(\d+)\} reception, \{P(\d+)\} makes \{Q(\d+)\} tackle\.$/))) {
        // One report row, one analyzer line: the tackler rides along on the
        // reception step, while the TACKLE step stays in the model (for
        // performance judgments and the defender role) but is not rendered
        // as its own line.
        const receiver = P(+m[1])
        const tackler = P(+m[3])
        phase.steps.push({ kind: stepKinds.RECEPTION, actors: [receiver].filter(Boolean), quality: Q(+m[2]), tackler, tackleQuality: Q(+m[4]) })
        phase.steps.push({ kind: stepKinds.TACKLE, actors: [tackler].filter(Boolean), quality: Q(+m[4]), combined: true })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} makes \{Q(\d+)\} reception and takes control of the ball\.$/))) {
        phase.steps.push({ kind: stepKinds.RECEPTION, actors: [P(+m[1])].filter(Boolean), quality: Q(+m[2]), controlled: true })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} makes \{Q(\d+)\} dribble attempt, \{P(\d+)\} makes \{Q(\d+)\} tackle\.$/))) {
        const dribbler = P(+m[1])
        const tackler = P(+m[3])
        phase.steps.push({ kind: stepKinds.DRIBBLE, actors: [dribbler].filter(Boolean), quality: Q(+m[2]), tackler, tackleQuality: Q(+m[4]) })
        phase.steps.push({ kind: stepKinds.TACKLE, actors: [tackler].filter(Boolean), quality: Q(+m[4]), combined: true })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} dribbles past \{P(\d+)\} \( ?\{Q(\d+)\}\)\.$/))) {
        phase.steps.push({ kind: stepKinds.DRIBBLE, actors: [P(+m[1]), P(+m[2])].filter(Boolean), quality: Q(+m[3]), dribblesPast: true })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} receives \{Q(\d+)\} assistance and is (.+)\.$/))) {
        phase.steps.push({ kind: stepKinds.ASSISTANCE, actors: [P(+m[1])].filter(Boolean), quality: Q(+m[2]), positioning: m[3] })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} clears the ball to safety\.$/))) {
        phase.steps.push({ kind: stepKinds.CLEARANCE, actors: [P(+m[1])].filter(Boolean), action: "cleared" })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} clears the ball for a corner\.$/))) {
        phase.steps.push({ kind: stepKinds.CLEARANCE, actors: [P(+m[1])].filter(Boolean), action: "corner" })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} manages to get hold of the ball\.$/))) {
        // The goalkeeper held the ball: a GK_OUTCOME (caught), not a CONTROL
        // step — this is how the opportunity ends (legacy gkCaught).
        phase.steps.push({ kind: stepKinds.GK_OUTCOME, actors: [P(+m[1])].filter(Boolean), action: "caught" })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} takes control of the ball\.$/))) {
        phase.steps.push({ kind: stepKinds.CONTROL, actors: [P(+m[1])].filter(Boolean) })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} gets to the ball first and takes control\.$/))) {
        // Kept as a distinct variant so the analyzer can render the report's
        // "gets to the ball first" wording.
        phase.steps.push({ kind: stepKinds.CONTROL, actors: [P(+m[1])].filter(Boolean), firstToBall: true })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} parries the ball back into the box\.$/))) {
        phase.steps.push({ kind: stepKinds.GK_OUTCOME, actors: [P(+m[1])].filter(Boolean), action: "bounce_back" })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} is fooled and makes \{Q(\d+)\} effort to prevent goal\.$/))) {
        phase.steps.push({ kind: stepKinds.GK_EFFORT, actors: [P(+m[1])].filter(Boolean), positioning: "fooled", quality: Q(+m[2]) })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} is (.+) and makes \{Q(\d+)\} effort to prevent goal\.$/))) {
        phase.steps.push({ kind: stepKinds.GK_EFFORT, actors: [P(+m[1])].filter(Boolean), positioning: m[2], quality: Q(+m[3]) })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} is under a lot of pressure right now\.$/))) {
        phase.steps.push({ kind: stepKinds.GK_EFFORT, actors: [P(+m[1])].filter(Boolean), pressured: true })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} intercepts the ball\.$/))) {
        phase.steps.push({ kind: stepKinds.INTERCEPTION, actors: [P(+m[1])].filter(Boolean) })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} makes \{Q(\d+)\} (long |free-kick )?shot\.$/))) {
        const shooter = P(+m[1])
        phase.shooter = shooter
        phase.steps.push({ kind: stepKinds.SHOT, actors: [shooter].filter(Boolean), quality: Q(+m[2]), variant: m[3] ? m[3].trim() : "normal" })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} misses\.$/))) {
        // A MISS marker step keeps the miss at the end of the event, after
        // the goalkeeper's effort. The new report does not say whether it was
        // wide, so no further detail is stored.
        const shooter = P(+m[1])
        phase.steps.push({ kind: stepKinds.MISS, actors: shooter ? [shooter] : [] })
        opportunity.outcome = outcomeTypes.MISSED
        return
    }
    if ((m = text.match(/^\{P(\d+)\} has a \{Q(\d+)\} angle\.$/))) {
        const shooter = P(+m[1])
        phase.shooter = shooter
        // The angle quality goes into step.angle (legacy "angle" grammar);
        // describeStep reads it from there, not from step.quality.
        phase.steps.push({ kind: stepKinds.SHOT, actors: [shooter].filter(Boolean), angle: Q(+m[2]), angleOnly: true })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} takes a penalty\.$/))) {
        const shooter = P(+m[1])
        phase.shooter = shooter
        // The taker flag makes the step render as "takes a penalty" (the
        // report's wording) instead of the legacy "is preparing for penalty
        // kick".
        phase.steps.push({ kind: stepKinds.SHOT, actors: [shooter].filter(Boolean), penalty: true, angleOnly: true, taker: true })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} fouls \{P(\d+)\}\.$/))) {
        // Legacy foul lines name a single player; the analyzer reads
        // step.actor for the overview summary, so pin the fouler there.
        phase.steps.push({ kind: stepKinds.FOUL, actors: [P(+m[1]), P(+m[2])].filter(Boolean), actor: P(+m[1]) })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} receives a yellow card\.$/))) {
        phase.steps.push({ kind: stepKinds.CARD, actors: [P(+m[1])].filter(Boolean), card: "yellow" })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} picks up a knock\.$/))) {
        phase.steps.push({ kind: stepKinds.INJURY, actors: [P(+m[1])].filter(Boolean), severity: "light" })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} decides to restart the attack\.$/))) {
        phase.steps.push({ kind: stepKinds.DECIDED_RESTART, actors: [P(+m[1])].filter(Boolean) })
        return
    }
    if (text === "The pass is blocked." || text === "The pass was blocked by the opponent player!") {
        phase.steps.push({ kind: stepKinds.BLOCK, actors: [], what: "pass" })
        return
    }
    if (text === "The shot is blocked." || text === "The shot was blocked by the opponent player!") {
        phase.steps.push({ kind: stepKinds.BLOCK, actors: [], what: "shot" })
        return
    }
    if (text === "The ball is now free!") {
        // Some reports render the loose ball as a row instead of a divider.
        phase.steps.push({ kind: stepKinds.FREE_BALL, actors: [] })
        return
    }
    if (text === "The defence attempts an offside trap.") {
        phase.steps.push({ kind: stepKinds.OFFSIDE_TRAP, actors: [] })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} looks up for options\.$/))) {
        phase.steps.push({ kind: stepKinds.CONTROL, actors: [P(+m[1])].filter(Boolean), considered: true })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} is forced into a rushed play\.$/))) {
        phase.steps.push({ kind: stepKinds.CONTROL, actors: [P(+m[1])].filter(Boolean), pressured: true })
        return
    }
    if ((m = text.match(/^\{P(\d+)\} takes a corner\.$/)) || (m = text.match(/^\{P(\d+)\} takes a free kick\.$/))) {
        phase.passer = P(+m[1])
        return
    }

    warn(minute, "unknown opportunity line", text)
}
