/**
 * Over/underperformance engine.
 *
 * Compares the action quality printed in the match report against the acting
 * player's skill, via a pluggable SkillProvider. The provider hands out the
 * player's dated snapshot (skills + form) picked closest to the match date.
 * Skills can be exact numbers (own players, players revealed by other
 * managers, transfer market) or textual approximations (dec, good, exc, ...)
 * saved from the player page; approximations are judged from their band
 * midpoint and their rows carry the ~label in the report.
 *
 * Form comes from the player profile snapshot and shifts the effective skill
 * (awesome +6 ... awful -4). The modifier is applied when judging and shown
 * next to the skill in the report.
 *
 * The provider interface: getSnapshot(playerId) ->
 * { skills, form, timestamp } | null, as produced by shared/snapshots.js.
 */

import {
    SKILL_BANDS,
    skillBandForValue,
    reportBandForLabel,
    performanceDifference,
} from "./quality.js"
import { stepKinds, phaseTypes } from "./model.js"

/**
 * Step kind -> skill name used as the expectation baseline.
 * Only exact skill names from the game are used here (outfielder set:
 * Scoring, Off. Pos., Ball Control, Passing, Aerial Ability, Constitution,
 * Tackling, Def. Pos.; goalkeeper set: Reflex, Positioning, Interceptions,
 * Ball Control, Organization). This table is deliberately configurable so it
 * can be tuned as engine behavior is learned.
 *
 * RECEPTION and TACKLE depend on the ball height: after a high pass they are
 * judged against the aerial-duel composite formulas (AE + BC for receptions,
 * AE + TA for tackles, see COMPOSITE_FORMULAS); low balls are judged against
 * Ball Control / Tackling alone. The ball height is taken from the pass types
 * of the most recent PASS step in the same phase.
 */
export const actionSkillMap = {
    [stepKinds.PASS]: () => "Passing",
    [stepKinds.RECEPTION]: (highBall) => highBall ? "Aerial Ability" : "Ball Control",
    // Dribbles are ground play: the game engine scores them on Ball Control.
    [stepKinds.DRIBBLE]: () => "Ball Control",
    [stepKinds.TACKLE]: (highBall) => highBall ? "Aerial Ability" : "Tackling",
    [stepKinds.SHOT]: () => "Scoring",
    [stepKinds.GK_EFFORT]: () => "Reflex",
}

/**
 * Report quality of the form (from the player profile) -> modifier applied
 * to the player's effective skill. Constitution is not form-affected but is
 * also not part of any judged action.
 */
export const FORM_MODIFIERS = {
    awesome: 6,
    brilliant: 5,
    superb: 4,
    excellent: 3,
    good: 2,
    decent: 0,
    weak: -2,
    poor: -3,
    awful: -4,
}

/**
 * Resolves a stored numeric denomination to its band: the player page stores
 * denomination class indices (denom1=awful ... denom9=awesome); values
 * outside that range are interpreted on the skill scale.
 */
function denominationBandFor(value) {
    if (value >= 1 && value <= SKILL_BANDS.length) return SKILL_BANDS[value - 1]
    return skillBandForValue(value)
}

/**
 * Resolves a form label to its skill band. The player page stores the form
 * description exactly as the site displays it — the short label ("exc",
 * "sup", "bri", ...) — while other sources store full words ("excellent").
 * @param {String} label form label in either spelling
 * @returns {Object|null} SKILL_BANDS entry
 */
function formBandForLabel(label) {
    const normalized = String(label).trim().toLowerCase()
    return SKILL_BANDS.find(band => band.label === normalized || band.shortLabel === normalized) || null
}

/**
 * Resolves a stored form entry (band label string, { description } as read
 * from the player page, or a denomination value) to its skill modifier.
 * @param {String|Object|Number|null} formSpec stored form entry
 * @returns {Number} modifier, 0 when unknown
 */
export function formModifierFor(formSpec) {
    if (formSpec == null) return 0
    if (typeof formSpec === "string") {
        const band = formBandForLabel(formSpec)
        return band ? (FORM_MODIFIERS[band.label] ?? 0) : 0
    }
    if (typeof formSpec === "object") {
        if (typeof formSpec.description === "string") {
            const band = formBandForLabel(formSpec.description)
            if (band) return FORM_MODIFIERS[band.label] ?? 0
        }
        const denom = typeof formSpec.value === "number" ? formSpec.value : formSpec.denom
        if (typeof denom === "number") {
            const band = denominationBandFor(denom)
            if (band) return FORM_MODIFIERS[band.label] ?? 0
        }
    }
    return 0
}

/**
 * Resolves a stored form entry to its display label ("Superb", ...), matching
 * the resolution order of formModifierFor. Short labels are normalized to the
 * full word so the report always reads e.g. "from Superb form".
 * @param {String|Object|Number|null} formSpec stored form entry
 * @returns {String|null} label, null when unknown
 */
export function formLabelFor(formSpec) {
    if (formSpec == null) return null
    if (typeof formSpec === "string") {
        const band = formBandForLabel(formSpec)
        return band ? band.label : formSpec
    }
    if (typeof formSpec === "object") {
        if (typeof formSpec.description === "string") {
            const band = formBandForLabel(formSpec.description)
            return band ? band.label : formSpec.description
        }
        const denom = typeof formSpec.value === "number" ? formSpec.value : formSpec.denom
        if (typeof denom === "number") {
            const band = denominationBandFor(denom)
            if (band) return band.label
        }
    }
    return null
}

/**
 * Default provider: knows nobody.
 * @returns {Object} SkillProvider
 */
export function createNullSkillProvider() {
    return {
        getSnapshot() {
            return null
        },
    }
}

/**
 * Provider backed by a preloaded map of player snapshots (as produced by
 * shared/snapshots.js snapshotForDate over the database records).
 * @param {Object} snapshotsById snapshot objects keyed by player id
 * @returns {Object} SkillProvider
 */
export function createMapSkillProvider(snapshotsById) {
    return {
        getSnapshot(playerId) {
            return snapshotsById[playerId] || null
        },
    }
}

/**
 * Collects every player referenced by a parsed match, for preloading skill
 * data and for reporting which players are missing from the database. Teams
 * come exclusively from the squads saved with the match record (the lineups
 * read on the match page — ground truth for club membership).
 * @param {Array<Object>} events parsed events (from parseMatch)
 * @param {Object} [playerTeamsById] { [playerId]: teamName } from the squads
 * @returns {Array<Object>} [{ id, name, team }] deduplicated by id
 */
export function collectPlayers(events, playerTeamsById = {}) {
    const byId = new Map()
    const consider = (ref) => {
        if (!ref || !ref.id) return
        if (!byId.has(ref.id)) {
            byId.set(ref.id, {
                id: ref.id,
                name: ref.name || null,
                team: playerTeamsById[String(ref.id)] || null,
            })
        }
    }
    for (const event of events) {
        // Id-less report lines (tired markers, orders) are resolved against
        // the squads before analysis, so these refs carry ids too.
        consider(event.player)
        consider(event.playerOut)
        consider(event.playerIn)
        for (const phase of event.phases || []) {
            consider(phase.passer)
            consider(phase.receiver)
            consider(phase.assistant)
            consider(phase.shooter)
            consider(phase.defender)
            consider(phase.goalkeeper)
            for (const step of phase.steps || []) {
                for (const actor of step.actors || []) {
                    consider(actor)
                }
            }
        }
    }
    return [...byId.values()]
}

/**
 * Collects the positions the report annotates per player ("[FW]", "[LM]" ...
 * following the linked names). Unlike the performance entries these do not
 * depend on skill snapshots — every annotated mention counts, so substitute
 * entrants get their match position too.
 * @param {Array<Object>} events parsed events (from parseMatch)
 * @returns {Object} { byId: { [playerId]: [position, ...] },
 *   byName: { [normalizedName]: [position, ...] } } — the name keys use the
 *   same normalization as match_analyser's normalizePlayerName (lowercase,
 *   whitespace collapsed), for mentions the squads cannot resolve to an id
 */
export function collectPositions(events) {
    const byId = {}
    const byName = {}
    const add = (key, map, position) => {
        if (!map[key]) map[key] = []
        if (!map[key].includes(position)) map[key].push(position)
    }
    const consider = (ref) => {
        if (!ref || !ref.position) return
        if (ref.id != null) add(String(ref.id), byId, ref.position)
        if (ref.name) {
            const normalized = String(ref.name).toLowerCase().replace(/\s+/g, " ").trim()
            add(normalized, byName, ref.position)
        }
    }
    for (const event of events) {
        consider(event.player)
        consider(event.playerOut)
        consider(event.playerIn)
        consider(event.playerA)
        consider(event.playerB)
        consider(event.shooter)
        consider(event.goalkeeper)
        for (const phase of event.phases || []) {
            consider(phase.passer)
            consider(phase.receiver)
            consider(phase.assistant)
            consider(phase.shooter)
            consider(phase.defender)
            consider(phase.goalkeeper)
            for (const step of phase.steps || []) {
                for (const actor of step.actors || []) {
                    consider(actor)
                }
            }
        }
    }
    return { byId, byName }
}

function emptyCounts() {
    return { over: 0, expected: 0, under: 0, approx: 0, evaluations: [] }
}

function addCounts(target, source) {
    for (const key of Object.keys(target)) {
        if (Array.isArray(target[key])) continue // evaluations are merged chronologically in record()
        target[key] += source[key]
    }
}

function bandMidpoint(band) {
    const low = band.low
    const high = band.high == null ? low + 10 : band.high
    return low + (high - low) / 2
}

/**
 * Resolves a stored skill entry (exact number, { value } spec or
 * { denom, approx } approximation) to its skill band.
 * @returns {Object|null} SKILL_BANDS entry
 */
export function skillBandForSpec(spec) {
    if (spec == null) return null
    if (typeof spec === "number") return skillBandForValue(spec)
    if (typeof spec !== "object") return null
    if (typeof spec.value === "number") return skillBandForValue(spec.value)
    if (typeof spec.denom === "number") {
        // The player page stores the denomination class index (denom1=awful
        // ... denom9=awesome), not a skill-scale value.
        const band = SKILL_BANDS[spec.denom - 1]
        if (band) return band
    }
    if (typeof spec.approx === "string") {
        const normalized = spec.approx.trim().toLowerCase()
        return SKILL_BANDS.find(band => band.shortLabel === normalized || band.label === normalized) || null
    }
    return null
}

export function isExactSpec(spec) {
    if (typeof spec === "number") return true
    return Boolean(spec && typeof spec === "object" && spec.exact)
}

/**
 * Numeric value behind a skill spec: the exact number, or the band midpoint
 * for approximations (a denomination is assumed to sit in the middle of its
 * band). Returns null when the spec cannot be interpreted.
 */
export function skillValueForSpec(spec) {
    if (spec == null) return null
    if (typeof spec === "number") return spec
    if (typeof spec !== "object") return null
    if (typeof spec.value === "number") return spec.value
    const band = skillBandForSpec(spec)
    return band ? bandMidpoint(band) : null
}

/**
 * Abbreviations used by the match engine formulas, for the hover tooltip.
 */
const SKILL_ABBREVIATIONS = {
    "Scoring": "SC",
    "Passing": "PA",
    "Aerial Ability": "AE",
    "Constitution": "CO",
    "Ball Control": "BC",
    "Tackling": "TA",
}

/**
 * Composite skill formulas: actions whose effective skill is computed from
 * several skills instead of one. Each entry:
 * - skills: exact skill names consumed by the formula (all must resolve,
 *   approximations contribute their band midpoint),
 * - evaluate({ SC, PA, ... }): the engine formula over skill values with the
 *   form modifier already applied to each skill,
 * - skillName: descriptive name stored on the action,
 * - variant: action grouping variant (action key becomes "<KIND>|<variant>").
 */
export const COMPOSITE_FORMULAS = {
    longShot: {
        skillName: "Long Shot",
        variant: "long",
        skills: ["Scoring", "Passing"],
        label: "Math.floor((SC + Math.min(2 * SC, PA)) / 2)",
        evaluate: ({ SC, PA }) => Math.floor((SC + Math.min(2 * SC, PA)) / 2),
    },
    // High-ball duels (game manual): receiving uses AE and BC, tackling uses
    // AE and TA, with AE valued above BC/TA. AE only counts up to 10 points
    // above the companion skill, so a low AE cannot be carried by a high
    // BC/TA ("AE is capped as AE + 10 for the maximum effective usage").
    aerialReception: {
        skillName: "Aerial Reception",
        variant: "aerial",
        skills: ["Aerial Ability", "Ball Control"],
        label: "Math.floor((BC * 1.2 + Math.min(AE, BC + 10) * 1.8) / 3)",
        evaluate: ({ AE, BC }) => Math.floor((BC * 1.2 + Math.min(AE, BC + 10) * 1.8) / 3),
    },
    aerialTackle: {
        skillName: "Aerial Tackle",
        variant: "aerial",
        skills: ["Aerial Ability", "Tackling"],
        label: "Math.floor((TA * 1.2 + Math.min(AE, TA + 10) * 1.8) / 3)",
        evaluate: ({ AE, TA }) => Math.floor((TA * 1.2 + Math.min(AE, TA + 10) * 1.8) / 3),
    },
    headerShot: {
        skillName: "Header",
        variant: "header",
        skills: ["Scoring", "Aerial Ability"],
        label: "Math.floor(0.65 * SC + 0.35 * AE)",
        evaluate: ({ SC, AE }) => Math.floor(0.65 * SC + 0.35 * AE),
    },
    penaltyKick: {
        skillName: "Penalty Kick",
        variant: "penalty",
        skills: ["Scoring", "Passing"],
        label: "Math.floor(Math.max(1.2 * SC, 0.8 * PA))",
        evaluate: ({ SC, PA }) => Math.floor(Math.max(1.2 * SC, 0.8 * PA)),
    },
    setPieceHeading: {
        skillName: "Set Piece Heading",
        variant: "set piece",
        skills: ["Aerial Ability", "Constitution"],
        label: "Math.floor(0.8 * AE + 0.2 * CO)",
        evaluate: ({ AE, CO }) => Math.floor(0.8 * AE + 0.2 * CO),
    },
    setPieceCross: {
        skillName: "Set Piece Cross",
        variant: "set piece",
        skills: ["Passing", "Ball Control"],
        label: "Math.floor(0.7 * PA + 0.3 * BC)",
        evaluate: ({ PA, BC }) => Math.floor(0.7 * PA + 0.3 * BC),
    },
}

/**
 * Picks the composite formula for a step from its context, null when the step
 * is judged on a single skill.
 * - Shots in a LONG_SHOT phase (including free-kick shots): long-shot formula.
 * - Shots in a GOAL_ATTEMPT phase right after a PENALTY_KICK phase: penalty.
 * - Shots in a GOAL_ATTEMPT phase right after a CORNER/FREE_KICK phase:
 *   set-piece heading.
 * - Passes inside a CORNER/FREE_KICK phase: set-piece crossing, but only for
 *   the taker's delivery — the first pass of the phase, taken directly. A
 *   pass made after "decided to restart the attack", and any later pass in
 *   the phase, is an ordinary pass judged on Passing alone.
 * - Receptions and tackles after a high pass: the aerial-duel formulas
 *   (AE + BC / AE + TA, AE weighted and capped, see COMPOSITE_FORMULAS).
 * Header shots from open play are not detectable yet — the report prints them
 * like ordinary shots; they get the formula once a report sample shows how to
 * recognize them.
 * @param {Object} step parsed step
 * @param {Object} ctx { phaseType, prevPhaseType, restarted, highBall }
 * @returns {String|null} COMPOSITE_FORMULAS key
 */
export function compositeFormulaFor(step, { phaseType, prevPhaseType, restarted, delivered, highBall }) {
    if (step.kind === stepKinds.RECEPTION && highBall) return "aerialReception"
    if (step.kind === stepKinds.TACKLE && highBall) return "aerialTackle"
    if (step.kind === stepKinds.SHOT) {
        if (phaseType === phaseTypes.LONG_SHOT) return "longShot"
        if (prevPhaseType === phaseTypes.PENALTY_KICK) return "penaltyKick"
        if (prevPhaseType === phaseTypes.CORNER || prevPhaseType === phaseTypes.FREE_KICK) {
            return "setPieceHeading"
        }
    }
    if (step.kind === stepKinds.PASS
        && (phaseType === phaseTypes.CORNER || phaseType === phaseTypes.FREE_KICK)
        && !restarted && !delivered) {
        return "setPieceCross"
    }
    return null
}

/**
 * Effective skill behind a composite action. The form modifier is applied to
 * every skill before the formula (the engine shifts every skill by form).
 * Approximations (hidden skills) contribute their band midpoint.
 * @param {Object} formula COMPOSITE_FORMULAS entry
 * @param {Object} skills player's skill specs by exact name
 * @param {Number} modifier form modifier
 * @returns {Object|null} { raw, effective, approx } or null when any of the
 *   formula's skills cannot be resolved at all
 */
function compositeValueFor(formula, skills, modifier) {
    const raw = {}
    const effective = {}
    let approx = false
    for (const name of formula.skills) {
        const abbr = SKILL_ABBREVIATIONS[name]
        const spec = skills[name]
        const value = skillValueForSpec(spec)
        if (value == null) {
            return null
        }
        raw[abbr] = value
        effective[abbr] = Math.min(100, Math.max(0, value + modifier))
        approx = approx || !isExactSpec(spec)
    }
    return {
        raw: formula.evaluate(raw),
        effective: formula.evaluate(effective),
        approx,
    }
}

/**
 * Judges one action (step with quality + actor with a known snapshot). Form
 * shifts the effective skill before the comparison; report qualities above
 * awesome (masterful, unbelievable, legendary) are simply overperformance.
 * Composite actions (long shots, penalties, set pieces, headers, aerial
 * duels) are judged
 * against the engine's multi-skill formula instead of a single skill.
 * @param {Object} snapshot { skills, form } of the acting player
 * @param {String|null} formulaId COMPOSITE_FORMULAS key, null for single-skill
 * @returns {Object|null} { diff, approx, skillName, baseValue, baseBand,
 *   effective, effectiveBand, modifier, composite, formula } or null when
 *   not judgeable
 */
function judgeStep(step, skills, highBall, formSpec, formulaId) {
    const skillSelector = actionSkillMap[step.kind]
    if (!skillSelector || !step.quality) {
        return null
    }
    const modifier = formModifierFor(formSpec)
    let skillName
    let baseValue
    let effective
    let approx
    let composite = false
    let formulaLabel = null
    const formula = formulaId ? COMPOSITE_FORMULAS[formulaId] : null
    if (formula) {
        const compositeValue = compositeValueFor(formula, skills, modifier)
        if (!compositeValue) {
            return null
        }
        skillName = formula.skillName
        baseValue = compositeValue.raw
        effective = compositeValue.effective
        approx = compositeValue.approx
        composite = true
        formulaLabel = formula.label
    } else {
        skillName = skillSelector(highBall)
        const spec = skills[skillName]
        baseValue = skillValueForSpec(spec)
        if (baseValue == null) {
            return null
        }
        effective = Math.min(100, Math.max(0, baseValue + modifier))
        approx = !isExactSpec(spec)
    }
    // Composite formulas can exceed the 100 skill scale (penalties); banding
    // clamps to the top band while the display keeps the literal value.
    const baseBand = skillBandForValue(Math.min(100, baseValue))
    const effectiveBand = skillBandForValue(Math.min(100, effective))
    if (!effectiveBand) {
        return null
    }
    const reportBand = reportBandForLabel(step.quality)
    const diff = performanceDifference(effectiveBand, reportBand)
    if (diff === null) {
        return null
    }
    return { diff, approx, skillName, baseValue, baseBand, effective, effectiveBand, modifier, composite, formula: formulaLabel }
}

/**
 * Variant of an action used as the display grouping: aerial/ground for the
 * height-dependent actions, null otherwise.
 */
function variantFor(step, highBall) {
    if (step.kind !== stepKinds.RECEPTION && step.kind !== stepKinds.TACKLE) return null
    return highBall ? "aerial" : "ground"
}

/**
 * Computes per-player over/underperformance counters for a parsed match.
 * @param {Array<Object>} events parsed events (from parseMatch)
 * @param {Object} skillProvider object with getSnapshot(playerId)
 * @param {Object} [playerTeamsById] { [playerId]: teamName } from the squads
 *   saved with the match record (the lineups read on the match page) — the
 *   single source of truth for club membership
 * @param {Array<Object>} [roster] every lineup player, flattened from the
 *   squads: [{ id, name, team, position }]. Players without any judged
 *   action still get an entry (marked with hasSkills), so the report shows
 *   the complete lineups instead of silently dropping them.
 * @returns {Array<Object>} players sorted by total judged actions
 *   descending, then by name:
 *   [{ id, name, team, positions, snapshotTimestamp,
 *      actions: { "<KIND>|<variant>": { kind, variant, skill, skillValue,
 *        skillApprox, form, formModifier, over, expected, under, approx,
 *        evaluations } },
 *      totals, hasSkills }]
 *   hasSkills is only set on roster entries without judged actions: it says
 *   whether the provider could hand out usable skills for them at all.
 *   unjudged ({ fouls, yellowCards, redCards }) is present when the player
 *   committed fouls or was handed cards — actions without a skill judgment.
 */
export function analyzePerformance(events, skillProvider, playerTeamsById = {}, roster = null) {
    const byPlayer = new Map()
    // Fouls and cards carry no skill judgment (the report prints no quality
    // for them), so they cannot appear in the over/on par/under table — but
    // they are scored as award factors, so they are collected separately and
    // shown as a line under the action table.
    const unjudgedByPlayer = new Map()
    const countUnjudged = (step) => {
        const actor = step.actor || (step.actors || [])[0] || null
        if (!actor || !actor.id) return
        let entry = unjudgedByPlayer.get(actor.id)
        if (!entry) {
            entry = { id: actor.id, name: actor.name, fouls: 0, yellowCards: 0, redCards: 0 }
            unjudgedByPlayer.set(actor.id, entry)
        }
        if (step.kind === stepKinds.FOUL) entry.fouls += 1
        else if (step.kind === stepKinds.CARD) {
            if (step.card === "yellow") entry.yellowCards += 1
            else if (step.card === "red") entry.redCards += 1
        }
    }

    const record = (step, ctx) => {
        const actor = step.actor || (step.actors || [])[0] || null
        if (!actor || !actor.id) return
        if (step.kind === stepKinds.FOUL || step.kind === stepKinds.CARD) {
            countUnjudged(step)
            return
        }
        if (!actionSkillMap[step.kind]) return
        const snapshot = skillProvider.getSnapshot(actor.id)
        if (!snapshot || !snapshot.skills) return
        const judged = judgeStep(step, snapshot.skills, ctx.highBall, snapshot.form, ctx.formulaId)
        if (!judged) return

        let player = byPlayer.get(actor.id)
        if (!player) {
            player = {
                id: actor.id,
                name: actor.name,
                team: playerTeamsById[String(actor.id)] || null,
                positions: [],
                snapshotTimestamp: snapshot.timestamp || null,
                formTimestamp: snapshot.formTimestamp || null,
                actions: {},
                judgedSteps: [],
                totals: emptyCounts(),
            }
            byPlayer.set(actor.id, player)
        } else {
            if (!player.snapshotTimestamp && snapshot.timestamp) player.snapshotTimestamp = snapshot.timestamp
            if (!player.formTimestamp && snapshot.formTimestamp) player.formTimestamp = snapshot.formTimestamp
        }
        if (actor.position && !player.positions.includes(actor.position)) {
            player.positions.push(actor.position)
        }

        // Per-step judgment record with its opportunity context, consumed by
        // the awards engine (e.g. underperformance inside an attack that ended
        // in a conceded goal). stepIndex is the step's position in the global
        // events→phases→steps traversal, letting the awards engine match a
        // judgment to the exact parsed step it came from.
        player.judgedSteps.push({
            kind: step.kind,
            diff: judged.diff,
            approx: judged.approx,
            phaseType: ctx.phaseType,
            eventTeam: ctx.eventTeam,
            outcome: ctx.outcome,
            stepIndex: ctx.stepIndex,
        })

        const formula = ctx.formulaId ? COMPOSITE_FORMULAS[ctx.formulaId] : null
        const variant = formula ? formula.variant : variantFor(step, ctx.highBall)
        const key = step.kind + (variant ? `|${variant}` : "")
        if (!player.actions[key]) {
            player.actions[key] = {
                kind: step.kind,
                variant,
                skill: judged.skillName,
                skillValue: judged.approx ? null : judged.baseValue,
                skillApprox: judged.approx ? (judged.baseBand?.shortLabel || null) : null,
                skillEffective: judged.approx ? null : judged.effective,
                skillEffectiveApprox: judged.approx ? (judged.effectiveBand?.shortLabel || null) : null,
                form: formLabelFor(snapshot.form),
                formModifier: judged.modifier,
                compositeSkill: judged.composite,
                skillFormula: judged.formula,
                ...emptyCounts(),
            }
        }
        const counts = player.actions[key]
        if (judged.diff > 0) counts.over += 1
        else if (judged.diff < 0) counts.under += 1
        else counts.expected += 1
        if (judged.approx) counts.approx += 1
        counts.evaluations.push(step.quality)
        player.totals.evaluations.push(step.quality)
    }

    let stepOrdinal = 0
    for (const event of events) {
        let prevPhaseType = null
        for (const phase of event.phases || []) {
            // Ball height context: receptions and tackles after a high pass
            // are judged against the aerial-duel composite formulas (AE with
            // BC/TA), otherwise against ground skills.
            // restarted marks a "decided to restart the attack" step: the pass
            // right after it is an ordinary pass. delivered marks the taker's
            // set-piece delivery already taken: later passes are ordinary too.
            let highBall = false
            let restarted = false
            let delivered = false
            for (const step of phase.steps || []) {
                if (step.kind === stepKinds.PASS) {
                    highBall = (step.passTypes || []).includes("high")
                } else if (step.kind === stepKinds.DECIDED_RESTART) {
                    restarted = true
                }
                record(step, {
                    highBall,
                    phaseType: phase.type,
                    eventTeam: event.team,
                    outcome: event.outcome,
                    stepIndex: stepOrdinal++,
                    formulaId: compositeFormulaFor(step, {
                        phaseType: phase.type,
                        prevPhaseType,
                        restarted,
                        delivered,
                        highBall,
                    }),
                })
                if (step.kind === stepKinds.PASS) {
                    delivered = true
                }
            }
            prevPhaseType = phase.type
        }
    }

    // Merge the unjudged counters; a player who only fouled or took a card
    // still gets an entry so his misconduct is visible.
    for (const entry of unjudgedByPlayer.values()) {
        let player = byPlayer.get(entry.id)
        if (!player) {
            player = {
                id: entry.id,
                name: entry.name,
                team: playerTeamsById[String(entry.id)] || null,
                positions: [],
                snapshotTimestamp: null,
                formTimestamp: null,
                actions: {},
                judgedSteps: [],
                totals: emptyCounts(),
            }
            byPlayer.set(entry.id, player)
        }
        player.unjudged = { fouls: entry.fouls, yellowCards: entry.yellowCards, redCards: entry.redCards }
    }

    // Roster completion: every lineup player appears in the report, even
    // when the engine never judged one of their actions.
    if (roster) {
        for (const entry of roster) {
            if (entry.id == null || byPlayer.has(String(entry.id))) continue
            const id = String(entry.id)
            const snapshot = skillProvider.getSnapshot(id)
            byPlayer.set(id, {
                id,
                name: entry.name || null,
                team: entry.team || playerTeamsById[id] || null,
                positions: entry.position ? [entry.position] : [],
                snapshotTimestamp: (snapshot && snapshot.timestamp) || null,
                formTimestamp: (snapshot && snapshot.formTimestamp) || null,
                actions: {},
                totals: emptyCounts(),
                hasSkills: Boolean(snapshot && snapshot.skills && Object.keys(snapshot.skills).length > 0),
            })
        }
    }

    const players = [...byPlayer.values()]
    for (const player of players) {
        for (const counts of Object.values(player.actions)) {
            addCounts(player.totals, counts)
        }
    }
    players.sort((a, b) =>
        (b.totals.over + b.totals.expected + b.totals.under)
        - (a.totals.over + a.totals.expected + a.totals.under)
        || a.name.localeCompare(b.name)
    )
    return players
}
