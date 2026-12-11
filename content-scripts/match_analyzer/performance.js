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
import { stepKinds } from "./model.js"

/**
 * Step kind -> skill name used as the expectation baseline.
 * Only exact skill names from the game are used here (outfielder set:
 * Scoring, Off. Pos., Ball Control, Passing, Aerial Ability, Constitution,
 * Tackling, Def. Pos.; goalkeeper set: Reflex, Positioning, Interceptions,
 * Ball Control, Organization). This table is deliberately configurable so it
 * can be tuned as engine behavior is learned.
 *
 * RECEPTION and TACKLE depend on the ball height: high balls are judged
 * against Aerial Ability, low balls against Ball Control / Tackling. The ball
 * height is taken from the pass types of the most recent PASS step in the
 * same phase.
 */
export const actionSkillMap = {
    [stepKinds.PASS]: () => "Passing",
    [stepKinds.RECEPTION]: (highBall) => highBall ? "Aerial Ability" : "Ball Control",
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
 * Resolves a stored form entry (band label string, { description } as read
 * from the player page, or a denomination value) to its skill modifier.
 * @param {String|Object|Number|null} formSpec stored form entry
 * @returns {Number} modifier, 0 when unknown
 */
export function formModifierFor(formSpec) {
    if (formSpec == null) return 0
    if (typeof formSpec === "string") {
        return FORM_MODIFIERS[formSpec.trim().toLowerCase()] ?? 0
    }
    if (typeof formSpec === "object") {
        if (typeof formSpec.description === "string") {
            const mod = FORM_MODIFIERS[formSpec.description.trim().toLowerCase()]
            if (mod !== undefined) return mod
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
 * the resolution order of formModifierFor.
 * @param {String|Object|Number|null} formSpec stored form entry
 * @returns {String|null} label, null when unknown
 */
export function formLabelFor(formSpec) {
    if (formSpec == null) return null
    if (typeof formSpec === "string") return formSpec
    if (typeof formSpec === "object") {
        if (typeof formSpec.description === "string") return formSpec.description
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
 * Judges one action (step with quality + actor with a known snapshot). Form
 * shifts the effective skill before the comparison; report qualities above
 * awesome (masterful, unbelievable, legendary) are simply overperformance.
 * @param {Object} snapshot { skills, form } of the acting player
 * @returns {Object|null} { diff, approx } or null when not judgeable
 */
function judgeStep(step, skills, highBall, formSpec) {
    const skillSelector = actionSkillMap[step.kind]
    if (!skillSelector || !step.quality) {
        return null
    }
    const skillName = skillSelector(highBall)
    const spec = skills[skillName]
    const baseValue = skillValueForSpec(spec)
    if (baseValue == null) {
        return null
    }
    const modifier = formModifierFor(formSpec)
    const effectiveBand = skillBandForValue(Math.min(100, Math.max(0, baseValue + modifier)))
    if (!effectiveBand) {
        return null
    }
    const reportBand = reportBandForLabel(step.quality)
    const diff = performanceDifference(effectiveBand, reportBand)
    if (diff === null) {
        return null
    }
    return { diff, approx: !isExactSpec(spec) }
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
 */
export function analyzePerformance(events, skillProvider, playerTeamsById = {}, roster = null) {
    const byPlayer = new Map()

    const record = (step, highBall) => {
        const actor = step.actor || (step.actors || [])[0] || null
        if (!actor || !actor.id) return
        if (!actionSkillMap[step.kind]) return
        const snapshot = skillProvider.getSnapshot(actor.id)
        if (!snapshot || !snapshot.skills) return
        const judged = judgeStep(step, snapshot.skills, highBall, snapshot.form)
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

        const key = step.kind + (variantFor(step, highBall) ? `|${variantFor(step, highBall)}` : "")
        const skillSelector = actionSkillMap[step.kind]
        const skillName = skillSelector(highBall)
        const spec = snapshot.skills[skillName]
        const baseValue = skillValueForSpec(spec)
        const modifier = formModifierFor(snapshot.form)
        const effective = baseValue == null
            ? null
            : Math.min(100, Math.max(0, baseValue + modifier))
        const effectiveBand = effective == null ? null : skillBandForValue(effective)
        if (!player.actions[key]) {
            player.actions[key] = {
                kind: step.kind,
                variant: variantFor(step, highBall),
                skill: skillName,
                skillValue: isExactSpec(spec) ? baseValue : null,
                skillApprox: isExactSpec(spec) ? null : (skillBandForSpec(spec)?.shortLabel || null),
                skillEffective: isExactSpec(spec) ? effective : null,
                skillEffectiveApprox: isExactSpec(spec) ? null : (effectiveBand?.shortLabel || null),
                form: formLabelFor(snapshot.form),
                formModifier: modifier,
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

    for (const event of events) {
        for (const phase of event.phases || []) {
            // Ball height context: receptions and tackles are judged against
            // aerial skill after a high pass, otherwise against ground skills.
            let highBall = false
            for (const step of phase.steps || []) {
                if (step.kind === stepKinds.PASS) {
                    highBall = (step.passTypes || []).includes("high")
                }
                record(step, highBall)
            }
        }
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
