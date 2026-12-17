/**
 * Opportunity parser: converts the lines of one opportunity block into
 * an opportunity object with a chronological phase list.
 *
 * Grammar tokens: {Pn} player refs, {Tn} pass types, {Qn} quality labels
 * (produced by segments.readBlockLines).
 */

import {
    createOpportunity,
    createPhase,
    createPlayerRef,
    outcomeTypes,
    phaseTypes,
    stepKinds,
} from "./model.js"

const PLAYER = "\\{P\\d\\}"
const TYPE = "\\{T\\d\\}"
const QUALITY = "\\{Q\\d\\}"

const grammar = [
    {
        name: "attemptedPass",
        regex: new RegExp(`^${PLAYER} attempted ((?:${TYPE} )*)(${QUALITY})((?: ${TYPE})*) pass to (${PLAYER})$`),
        build: (line, m) => step(stepKinds.PASS, [0, playerIndexAt(m[4])], {
            passTypes: [...typeList(line, m[1]), ...typeList(line, m[3])],
            quality: qualityAt(line, m[2]),
        }),
    },
    {
        name: "directPass",
        regex: new RegExp(`^${PLAYER} made ((?:${TYPE} )*)(${QUALITY}) pass to (${PLAYER})$`),
        build: (line, m) => step(stepKinds.PASS, [0, playerIndexAt(m[3])], {
            passTypes: typeList(line, m[1]),
            quality: qualityAt(line, m[2]),
        }),
    },
    {
        name: "unfavoredRequest",
        regex: new RegExp(`^${PLAYER} was requested to send unfavored ((?:${TYPE} )*)pass\\.$`),
        build: (line, m) => step(stepKinds.UNFAVORED_REQUEST, [0], {
            passTypes: typeList(line, m[1]),
        }),
    },
    {
        name: "receptionControl",
        regex: new RegExp(`^${PLAYER} made (${QUALITY}) reception and took control of the ball\\.$`),
        build: (line, m) => step(stepKinds.RECEPTION, [0], { quality: qualityAt(line, m[1]), controlled: true }),
    },
    {
        name: "receptionTackle",
        regex: new RegExp(`^${PLAYER} made (${QUALITY}) reception, ${PLAYER} made (${QUALITY}) tackle\\.$`),
        build: (line, m) => step(stepKinds.RECEPTION, [0], {
            quality: qualityAt(line, m[1]),
            tackle: step(stepKinds.TACKLE, [1], { quality: qualityAt(line, m[2]) }),
        }),
    },
    {
        name: "assistance",
        regex: new RegExp(`^${PLAYER} got (${QUALITY}) assistance, and was (.+)\\.$`),
        build: (line, m) => step(stepKinds.ASSISTANCE, [0], {
            quality: qualityAt(line, m[1]),
            positioning: m[2],
        }),
    },
    {
        name: "control",
        regex: new RegExp(`^${PLAYER} took control of the ball\\.$`),
        build: () => step(stepKinds.CONTROL, [0]),
    },
    {
        name: "closeControl",
        regex: new RegExp(`^${PLAYER} was close and took control of the ball\\.$`),
        build: () => step(stepKinds.CONTROL, [0], { close: true }),
    },
    {
        name: "dribbleControl",
        regex: new RegExp(`^${PLAYER} made (${QUALITY}) dribble and took control of the ball\\.$`),
        build: (line, m) => step(stepKinds.DRIBBLE, [0], { quality: qualityAt(line, m[1]), controlled: true }),
    },
    {
        name: "dribbleAttempt",
        regex: new RegExp(`^${PLAYER} made (${QUALITY}) dribble attempt, ${PLAYER} made (${QUALITY}) tackle\\.$`),
        build: (line, m) => step(stepKinds.DRIBBLE, [0], {
            quality: qualityAt(line, m[1]),
            tackle: step(stepKinds.TACKLE, [1], { quality: qualityAt(line, m[2]) }),
        }),
    },
    {
        name: "shot",
        regex: new RegExp(`^${PLAYER} made (${QUALITY}) (lob |quick )?shot\\.$`),
        build: (line, m) => step(stepKinds.SHOT, [0], {
            quality: qualityAt(line, m[1]),
            variant: m[2] ? m[2].trim() : "normal",
        }),
    },
    {
        name: "angle",
        regex: new RegExp(`^${PLAYER} has a (${QUALITY}) angle\\.$`),
        build: (line, m) => step(stepKinds.SHOT, [0], { angle: qualityAt(line, m[1]), angleOnly: true }),
    },
    {
        name: "oneOnOne",
        regex: new RegExp(`^${PLAYER} has one on one with the keeper\\.$`),
        build: () => step(stepKinds.SHOT, [0], { oneOnOne: true, angleOnly: true }),
    },
    {
        name: "preparingPenalty",
        regex: new RegExp(`^${PLAYER} is preparing for penalty kick\\.$`),
        build: () => step(stepKinds.SHOT, [0], { penalty: true, angleOnly: true }),
    },
    {
        name: "consideredOptions",
        regex: new RegExp(`^${PLAYER} considered his options\\.$`),
        build: () => step(stepKinds.CONTROL, [0], { considered: true }),
    },
    {
        name: "pressuredPlay",
        regex: new RegExp(`^${PLAYER} was pressured to make a rushed play\\.$`),
        build: () => step(stepKinds.CONTROL, [0], { pressured: true }),
    },
    {
        name: "gkPressure",
        regex: new RegExp(`^${PLAYER} is under a lot of pressure right now\\.$`),
        build: () => step(stepKinds.GK_EFFORT, [0], { pressured: true }),
    },
    {
        name: "gkEffort",
        regex: new RegExp(`^${PLAYER} was (.+), and made (${QUALITY}) effort to prevent goal\\.$`),
        build: (line, m) => step(stepKinds.GK_EFFORT, [0], {
            positioning: m[1],
            quality: qualityAt(line, m[2]),
        }),
    },
    {
        name: "gkCaught",
        regex: new RegExp(`^${PLAYER} managed to get hold of the ball\\.$`),
        build: () => step(stepKinds.GK_OUTCOME, [0], { action: "caught" }),
    },
    {
        name: "gkCorner",
        regex: new RegExp(`^${PLAYER} directed ball to corner\\.$`),
        build: () => step(stepKinds.GK_OUTCOME, [0], { action: "corner" }),
    },
    {
        name: "gkInterception",
        regex: new RegExp(`^${PLAYER} intercepted the ball\\.$`),
        build: () => step(stepKinds.INTERCEPTION, [0], { byGoalkeeper: true }),
    },
    {
        name: "gkBounce",
        regex: new RegExp(`^${PLAYER} bounced the ball back\\.$`),
        build: () => step(stepKinds.GK_OUTCOME, [0], { action: "bounce_back" }),
    },
    {
        name: "gkFumble",
        regex: new RegExp(`^${PLAYER} could not handle the ball\\.$`),
        build: () => step(stepKinds.GK_OUTCOME, [0], { action: "fumble" }),
    },
    {
        name: "clearance",
        regex: new RegExp(`^${PLAYER} cleared the ball to safety\\.$`),
        build: () => step(stepKinds.CLEARANCE, [0], { action: "cleared" }),
    },
    {
        name: "cornerSent",
        regex: new RegExp(`^${PLAYER} sent ball to corner\\.$`),
        build: () => step(stepKinds.CLEARANCE, [0], { action: "corner" }),
    },
    {
        name: "foul",
        regex: new RegExp(`^${PLAYER} committed a foul\\.$`),
        build: () => step(stepKinds.FOUL, [0]),
    },
    {
        name: "yellowCard",
        regex: new RegExp(`^${PLAYER} was handed a yellow card by the referee\\.$`),
        build: () => step(stepKinds.CARD, [0], { card: "yellow" }),
    },
    {
        name: "injury",
        regex: new RegExp(`^${PLAYER} has suffered a (light|heavy|serious) injury\\.$`),
        build: (line, m) => step(stepKinds.INJURY, [0], { severity: m[1] }),
    },
    {
        name: "restartAttack",
        regex: new RegExp(`^${PLAYER} has decided to restart the attack$`),
        build: () => step(stepKinds.DECIDED_RESTART, [0]),
    },
    {
        name: "offsideTrap",
        regex: /^Offside trap was attempted by the defense team\.$/,
        build: () => step(stepKinds.OFFSIDE_TRAP, []),
    },
    {
        name: "offsideFlag",
        regex: /^Assistant referee signaled the offside flag\.$/,
        build: () => step(stepKinds.OFFSIDE_FLAG, []),
    },
    {
        name: "blockedPass",
        regex: /^The pass was blocked by the opponent player!$/,
        build: () => step(stepKinds.BLOCK, [], { what: "pass" }),
    },
    {
        name: "blockedShot",
        regex: /^The shot was blocked by the opponent player!$/,
        build: () => step(stepKinds.BLOCK, [], { what: "shot" }),
    },
    {
        name: "freeBall",
        regex: /^The ball is now free!$/,
        build: () => step(stepKinds.FREE_BALL, []),
    },
]

function qualityAt(line, token) {
    const index = Number(token.match(/\d+/)[0])
    return line.qualities[index] || null
}

function playerIndexAt(token) {
    const m = token && token.match(/\{P(\d+)\}/)
    return m ? Number(m[1]) : -1
}

function typeList(line, tokens) {
    return [...tokens.matchAll(/\{T(\d+)\}/g)].map(m => line.passTypes[Number(m[1])] || null)
}

function step(kind, playerIndices, extra = {}) {
    return { kind, playerIndices, ...extra }
}

const markerToPhaseType = {
    MIDFIELD: phaseTypes.MIDFIELD,
    PENALTY_BOX: phaseTypes.PENALTY_BOX,
    GOAL_ATTEMPT: phaseTypes.GOAL_ATTEMPT,
    LONG_SHOT: phaseTypes.LONG_SHOT,
    CORNER: phaseTypes.CORNER,
    FREE_KICK: phaseTypes.FREE_KICK,
    COUNTER_ATTACK: phaseTypes.COUNTER_ATTACK,
    PENALTY_KICK: phaseTypes.PENALTY_KICK,
}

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

/**
 * Parses one opportunity block.
 * @param {Array<Object>} lines lines from readBlockLines for the block
 * @param {Number|null} minute minute of the block
 * @returns {Object} { opportunity, unknownLines }
 */
export function parseOpportunity(lines, minute) {
    const opportunity = createOpportunity({ minute, team: null })
    const unknownLines = []

    let phase = null
    const ensurePhase = (type) => {
        const phaseType = markerToPhaseType[type]
        if (!phaseType) return phase
        // A counter attack restarts play: the following MIDFIELD phase belongs to it.
        phase = createPhase(phaseType)
        opportunity.phases.push(phase)
        return phase
    }

    for (const line of lines) {
        if (line.marker === "GOAL") {
            opportunity.outcome = outcomeTypes.GOAL
            continue
        }
        if (line.marker === "GOAL_MISS") {
            phase = phase || ensurePhase("MIDFIELD")
            opportunity.outcome = /post/i.test(line.markerText || "") ? outcomeTypes.POST : outcomeTypes.MISSED
            continue
        }
        if (line.marker) {
            phase = ensurePhase(line.marker)
            continue
        }

        const scoreMatch = line.text.match(/\[(\d+)-(\d+)\]/)
        if (scoreMatch && line.text.replace(/\[\d+-\d+\]/, "").trim() === "") {
            opportunity.scoreAfter = [Number(scoreMatch[1]), Number(scoreMatch[2])]
            continue
        }

        const headerMatch = line.text.match(/^Opportunity for ?.*\.?$/)
        if (headerMatch) {
            opportunity.team = line.teamNames[0] || null
            if (!opportunity.team) {
                unknownLines.push(line.text)
            }
            continue
        }

        let matched = false
        for (const g of grammar) {
            const m = line.text.match(g.regex)
            if (!m) continue
            const built = g.build(line, m)
            attachStep(phase = phase || ensurePhase("MIDFIELD"), built, line)
            const outcome = outcomeFromStep(built)
            if (outcome) opportunity.outcome = outcome
            matched = true
            break
        }
        if (!matched && line.text.trim() !== "") {
            unknownLines.push(line.text)
        }
    }

    return { opportunity, unknownLines }
}

function attachStep(phase, built, line) {
    // Expand nested tackle steps produced by reception/dribble grammars.
    const flat = built.tackle ? [built, built.tackle] : [built]
    for (const s of flat) {
        const players = s.playerIndices.map(i => createPlayerRef(line.players[i] || {}))
        const stored = { ...s }
        delete stored.playerIndices
        delete stored.tackle
        stored.actors = players
        if (players.length === 1) {
            stored.actor = players[0]
        }
        if (s.kind === stepKinds.RECEPTION && s.tackle) {
            stored.receiver = players[0]
        }
        phase.steps.push(stored)
    }

    // Blueprint-style role assignment: latest value wins.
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
