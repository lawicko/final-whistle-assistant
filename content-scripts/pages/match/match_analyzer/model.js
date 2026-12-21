/**
 * Data model for the match analyzer: discriminated unions built through
 * factory functions that normalize all optional roles to null.
 * See match-analyzer-guide/refactoring-plan.md, Phase 1.
 */

export const eventTypes = {
    OPPORTUNITY: "OPPORTUNITY",
    ORDER: "ORDER",
    TIRED: "TIRED",
    VERY_TIRED: "VERY_TIRED",
    INJURY: "INJURY",
    INJURY_ESCALATION: "INJURY_ESCALATION",
    HALF_TIME: "HALF_TIME",
    FULL_TIME: "FULL_TIME",
    END_OF_REGULAR_PLAY: "END_OF_REGULAR_PLAY",
    END_OF_EXTRA_TIME: "END_OF_EXTRA_TIME",
    SHOOTOUT_START: "SHOOTOUT_START",
    SHOOTOUT_ROUND: "SHOOTOUT_ROUND",
    SHOOTOUT_KICK: "SHOOTOUT_KICK",
    MATCH_FINISHED: "MATCH_FINISHED",
}

// Subtypes of ORDER events.
export const orderTypes = {
    SUBSTITUTION: "SUBSTITUTION",
    POSITION_MOVE: "POSITION_MOVE",
    POSITION_SWITCH: "POSITION_SWITCH",
    MENTALITY_CHANGE: "MENTALITY_CHANGE",
    PREFERRED_SIDE: "PREFERRED_SIDE",
    MIDDLE_ORDER: "MIDDLE_ORDER",
    SET_PIECE_ORDER: "SET_PIECE_ORDER",
    SET_CAPTAIN: "SET_CAPTAIN",
    SET_KICK_TAKER: "SET_KICK_TAKER",
    SET_ARROW: "SET_ARROW",
    ISOLATE: "ISOLATE",
    ISOLATION_OFF: "ISOLATION_OFF",
}

// Phases of an opportunity, in typical chronological order.
export const phaseTypes = {
    MIDFIELD: "MIDFIELD",
    PENALTY_BOX: "PENALTY_BOX",
    GOAL_ATTEMPT: "GOAL_ATTEMPT",
    LONG_SHOT: "LONG_SHOT",
    CORNER: "CORNER",
    FREE_KICK: "FREE_KICK",
    COUNTER_ATTACK: "COUNTER_ATTACK",
    PENALTY_KICK: "PENALTY_KICK",
}

// Final outcomes of an opportunity.
export const outcomeTypes = {
    GOAL: "GOAL",
    SAVED: "SAVED",                 // GK effort, ball still in play
    CAUGHT: "CAUGHT",               // GK held the ball
    CORNER_CONCEDED: "CORNER_CONCEDED", // GK or defender sent ball to corner
    CLEARED: "CLEARED",
    INTERCEPTED: "INTERCEPTED",
    BLOCKED: "BLOCKED",             // pass/shot blocked, free ball
    OFFENSIVE_FOUL: "OFFENSIVE_FOUL",
    FREE_KICK_CONCEDED: "FREE_KICK_CONCEDED",
    PENALTY_CONCEDED: "PENALTY_CONCEDED",
    OFFSIDE: "OFFSIDE",
    MISSED: "MISSED",               // wide
    POST: "POST",                   // bounced off the post
}

// Kinds of individual steps inside a phase.
export const stepKinds = {
    PASS: "PASS",
    RECEPTION: "RECEPTION",
    TACKLE: "TACKLE",
    ASSISTANCE: "ASSISTANCE",
    CONTROL: "CONTROL",
    DRIBBLE: "DRIBBLE",
    SHOT: "SHOT",
    GK_EFFORT: "GK_EFFORT",
    GK_OUTCOME: "GK_OUTCOME",
    CLEARANCE: "CLEARANCE",
    INTERCEPTION: "INTERCEPTION",
    BLOCK: "BLOCK",
    FREE_BALL: "FREE_BALL",
    FOUL: "FOUL",
    CARD: "CARD",
    INJURY: "INJURY",
    OFFSIDE_TRAP: "OFFSIDE_TRAP",
    OFFSIDE_FLAG: "OFFSIDE_FLAG",
    UNFAVORED_REQUEST: "UNFAVORED_REQUEST",
    DECIDED_RESTART: "DECIDED_RESTART",
    // Outcome markers for the report's goal and miss rows. They carry no
    // skill judgment (absent from actionSkillMap) and keep the event order
    // identical to the report instead of annotating the shot step.
    GOAL: "GOAL",
    MISS: "MISS",
}

/**
 * A reference to a player appearing in the report.
 * id and position are null when the report does not link or annotate the name.
 */
export function createPlayerRef({ name = null, id = null, position = null } = {}) {
    return { name, id, position }
}

/**
 * A phase of an opportunity. All role fields are null until the parser fills them.
 * steps holds the normalized individual actions in report order.
 */
export function createPhase(type) {
    return {
        type,
        passer: null,
        receiver: null,
        assistant: null,
        defender: null,
        shooter: null,
        goalkeeper: null,
        steps: [],
    }
}

/**
 * An opportunity event with direct-access getters over its phases.
 */
export function createOpportunity({ minute, team, scoreAfter = null } = {}) {
    return {
        type: eventTypes.OPPORTUNITY,
        minute,
        team,
        scoreAfter,
        outcome: null,
        phases: [],

        get shooter() {
            const phase = this.phases.find(p => p.shooter)
            return phase ? phase.shooter : null
        },
        get goalkeeper() {
            const phase = this.phases.find(p => p.goalkeeper)
            return phase ? phase.goalkeeper : null
        },
        get cornerTaker() {
            const phase = this.phases.find(p => p.type === phaseTypes.CORNER && p.passer)
            return phase ? phase.passer : null
        },
        get primaryDefender() {
            for (let i = this.phases.length - 1; i >= 0; i--) {
                if (this.phases[i].defender) {
                    return this.phases[i].defender
                }
            }
            return null
        },
        get fouler() {
            for (let i = this.phases.length - 1; i >= 0; i--) {
                const foul = [...this.phases[i].steps].reverse()
                    .find(s => s.kind === stepKinds.FOUL)
                if (foul) {
                    return foul.actor
                }
            }
            return null
        },
    }
}

/**
 * A non-opportunity match event (order, tired marker, flow event, ...).
 * Extra fields depend on the type; absent ones stay null.
 */
export function createMatchEvent(type, { minute, ...fields } = {}) {
    return {
        type,
        minute: minute ?? null,
        ...fields,
    }
}
