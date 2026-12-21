import { parseMatch } from "./match_analyzer/parser.js"
import { orderTypes } from "./match_analyzer/model.js"
import {
    analyzePerformance,
    collectPlayers,
    collectPositions,
    createMapSkillProvider,
} from "./match_analyzer/performance.js"
import { computeAwards, computeAwardScores, awardPointsByPlayer } from "./match_analyzer/awards.js"
import { snapshotForDate } from '../../shared/snapshots.js'
import { bulkGetPlayers } from '../../database/db_access.js'

/**
 * Position lookup for the events tab badges. The report's own annotations
 * (collectPositions) come first — they are the positions actually worn in
 * this match, independent of squads or skill data. The squad lineups only
 * fill players the report never annotated (e.g. unused substitutes).
 * @param {Array<Object>} roster flattened squads: [{ id, name, team, position }]
 * @param {Object} reportPositions collectPositions() result: { byId, byName }
 * @returns {{ byId: Object, byName: Object }} { [playerId]: [position, ...] }
 *   and the same keyed by normalized player name, for mentions the squads
 *   cannot resolve to an id
 */
export function positionsLookup(roster, reportPositions = {}) {
    const byId = {}
    const byName = {}
    for (const [id, positions] of Object.entries(reportPositions.byId || {})) {
        byId[id] = [...positions]
    }
    for (const [name, positions] of Object.entries(reportPositions.byName || {})) {
        byName[name] = [...positions]
    }
    for (const entry of roster || []) {
        if (entry.id == null || !entry.position) continue
        const key = String(entry.id)
        if (!byId[key]) byId[key] = [entry.position]
    }
    return { byId, byName }
}

/**
 * Tracks substitute entrants through the report's order lines to pin down
 * the position each entrant ended up playing:
 * - a SUBSTITUTION seeds the entrant with the replaced player's position
 *   (the order line annotates the player going out with the position he
 *   wore, and the entrant takes over that spot),
 * - a POSITION_MOVE of a tracked entrant updates him to e.newPosition,
 * - a POSITION_SWITCH swaps the two players' positions.
 * Events are processed in report order, so the result reflects each
 * entrant's FINAL position — more accurate than his sparse annotations,
 * which include the pre-move position on move lines.
 * @param {Array<Object>} events parsed events (chronological report order)
 * @param {Object} annotations collectPositions() result, used as the seed
 *   fallback when a substitution line annotates no position for the
 *   replaced player
 * @returns {Object} { byId, byName } — entrants only; keys follow the same
 *   normalization as collectPositions (keep in sync)
 */
export function trackedSubstitutionPositions(events, annotations = { byId: {}, byName: {} }) {
    const state = new Map() // player key (id or normalized name) -> { id?, name?, position }
    const byId = {}
    const byName = {}

    const keyOf = (ref) => {
        if (ref.id != null) return `id:${ref.id}`
        if (!ref.name) return null
        return `name:${String(ref.name).toLowerCase().replace(/\s+/g, " ").trim()}`
    }

    const tracked = (ref) => {
        const key = keyOf(ref)
        return key != null ? state.get(key) : undefined
    }

    const setPosition = (ref, position) => {
        const key = keyOf(ref)
        if (key == null || !position) return
        const entry = state.get(key) || { id: ref.id ?? null, name: ref.name ?? null }
        entry.position = position
        state.set(key, entry)
        if (entry.id != null) byId[String(entry.id)] = [position]
        if (entry.name) {
            const normalized = String(entry.name).toLowerCase().replace(/\s+/g, " ").trim()
            if (normalized) byName[normalized] = [position]
        }
    }

    const positionOf = (ref) => {
        if (!ref) return null
        const trackedEntry = tracked(ref)
        if (trackedEntry) return trackedEntry.position
        if (ref.position) return ref.position
        if (ref.id != null) {
            const annotated = annotations.byId[String(ref.id)]
            if (annotated && annotated.length > 0) return annotated[annotated.length - 1]
        }
        if (ref.name) {
            const normalized = String(ref.name).toLowerCase().replace(/\s+/g, " ").trim()
            const annotated = annotations.byName[normalized]
            if (annotated && annotated.length > 0) return annotated[annotated.length - 1]
        }
        return null
    }

    for (const event of events || []) {
        if (event.type !== "ORDER") continue
        if (event.orderType === orderTypes.SUBSTITUTION) {
            // The entrant takes over the replaced player's position.
            const position = positionOf(event.playerOut)
            if (position && event.playerIn) setPosition(event.playerIn, position)
        } else if (event.orderType === orderTypes.POSITION_MOVE) {
            if (tracked(event.player)) setPosition(event.player, event.newPosition)
        } else if (event.orderType === orderTypes.POSITION_SWITCH) {
            const a = tracked(event.playerA)
            const b = tracked(event.playerB)
            const positionA = positionOf(event.playerA)
            const positionB = positionOf(event.playerB)
            // At least one side must be a tracked entrant; the other side's
            // position comes from his own tracking or his line annotation.
            if (a || b) {
                setPosition(event.playerA, positionB)
                setPosition(event.playerB, positionA)
            }
        }
    }
    return { byId, byName }
}

/**
 * Normalizes a player name for matching between the report and the squads
 * (the site writes e.g. "Erden  ismailoğlu" with irregular spacing).
 */
function normalizePlayerName(name) {
    return String(name).toLowerCase().replace(/\s+/g, " ").trim()
}

/**
 * Builds player->team lookup tables from the squads saved with the match
 * record (the lineups read on the match page: ground truth for club
 * membership).
 * @param {Object} squads { [teamName]: [{ id, name, position }] }
 * @returns {Object} { playerTeamsById, teamByPlayerName }
 */
export function squadLookups(squads) {
    const playerTeamsById = {}
    const playerByName = {}
    for (const [teamName, players] of Object.entries(squads || {})) {
        for (const player of players || []) {
            if (player.id != null) playerTeamsById[String(player.id)] = teamName
            if (player.name) playerByName[normalizePlayerName(player.name)] = { id: player.id, team: teamName }
        }
    }
    return { playerTeamsById, playerByName }
}

/**
 * Resolves the report's id-less player mentions (tired markers, substitution
 * and isolate orders carry no links) against the squads: every featured
 * player is in the matchPlayers store, so a normalized-name lookup restores
 * their id. After this pass every referenced player has an id and a team —
 * there are no "unlinked" players.
 * @param {Array<Object>} events parsed events (mutated in place)
 * @param {Object} playerByName { [normalizedName]: { id, team } }
 * @returns {Array<String>} names that could not be resolved
 */
export function resolveIdLessRefs(events, playerByName) {
    const unresolved = []
    const resolve = (ref) => {
        if (!ref || !ref.name || ref.id) return
        const match = playerByName[normalizePlayerName(ref.name)]
        if (match) {
            ref.id = String(match.id)
        } else if (!unresolved.includes(ref.name)) {
            unresolved.push(ref.name)
        }
    }
    for (const event of events) {
        resolve(event.player)
        resolve(event.playerOut)
        resolve(event.playerIn)
    }
    return unresolved
}

/**
 * Builds { [normalizedName]: id } from the report's own linked player
 * mentions (the <a href="/en/player/..."> refs the parser annotates with
 * ids). Id-less lines (tired markers, substitution orders) usually name
 * players who are linked elsewhere in the same report, so this resolves
 * them even when no squads are saved with the match record.
 * @param {Array<Object>} events parsed events
 * @returns {Object} { [normalizedName]: String(id) } — first mention wins
 */
export function nameIdMapFromReport(events) {
    const map = {}
    const consider = (ref) => {
        if (!ref || !ref.name || ref.id == null) return
        const key = normalizePlayerName(ref.name)
        if (key && !(key in map)) map[key] = String(ref.id)
    }
    for (const event of events || []) {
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
    return map
}

/**
 * Merges the squads' name→id map with the report's own linked mentions
 * (nameIdMapFromReport). The report's ids come first — they are from this
 * very match — and the squads only fill names the report never linked.
 * @param {Object} playerByName squadLookups().playerByName
 * @param {Object} reportNameIds nameIdMapFromReport() result
 * @returns {Object} { [normalizedName]: { id, team? } }
 */
export function mergedPlayerByName(playerByName, reportNameIds = {}) {
    const merged = {}
    for (const [name, entry] of Object.entries(playerByName || {})) {
        merged[name] = { ...entry }
    }
    for (const [name, id] of Object.entries(reportNameIds)) {
        if (!(name in merged)) merged[name] = { id }
    }
    return merged
}

/**
 * Parses a match report into the structured event model and computes the
 * over/underperformance counters against the skill snapshots stored in the
 * extension database, picking the snapshot closest to the match date (exact
 * numbers and textual approximations).
 * @param {String} matchReportAsString raw match report (HTML)
 * @param {Object} [skillProvider] overrides the database-backed provider
 *   (getSnapshot(playerId) -> { skills, form, timestamp } | null); mainly
 *   for tests
 * @param {Object} [options] { matchDate, squads } — the match date used to
 *   select the skill snapshots; squads ({ teamName: [{ id, name, position }] },
 *   from the matchPlayers store) are the single source of truth for club
 *   membership and for resolving the report's id-less player mentions
 * @returns {Object} { events, warnings, teams, performance }
 */
export async function analyseMatch(matchReportAsString, skillProvider = null, options = {}) {
    const analysisData = parseMatch(matchReportAsString)
    return analyseParsedMatch(analysisData, skillProvider, options)
}

/**
 * Same pipeline as analyseMatch() but starts from an already parsed
 * analysisData ({ events, warnings, teams }), e.g. produced by the new match
 * page report parser.
 * @param {Object} analysisData parsed report events
 * @param {Object} [skillProvider] overrides the database-backed provider
 * @param {Object} [options] { matchDate, squads }
 * @returns {Object} { events, warnings, teams, performance, awards, ... }
 */
export async function analyseParsedMatch(analysisData, skillProvider = null, options = {}) {
    const { playerTeamsById, playerByName } = squadLookups(options.squads)
    if (Object.keys(playerTeamsById).length === 0) {
        console.warn("analyseMatch: no squads in options — player teams are unknown " +
            "(are the lineups saved with this match record?)")
    }
    // Id-less mentions resolve against the squads AND the report's own
    // linked mentions, so names stay clickable (and badge-able) even when
    // no squads are saved with the match record.
    const resolutionMap = mergedPlayerByName(playerByName, nameIdMapFromReport(analysisData.events))
    const unresolvedNames = resolveIdLessRefs(analysisData.events, resolutionMap)
    if (unresolvedNames.length > 0) {
        console.warn("analyseMatch: id-less report mentions not found in the squads:", unresolvedNames)
    }

    const referencedPlayers = collectPlayers(analysisData.events, playerTeamsById)

    // Every lineup player appears in the performance tab; players without
    // judged actions are marked with 0 (and with hasSkills=false when the
    // database has no usable skills for them either).
    const roster = Object.entries(options.squads || {}).flatMap(([team, players]) =>
        (players || []).map(player => ({ ...player, team })))

    let provider = skillProvider
    if (!provider) {
        // The roster is fetched too: substitutes can go a whole match
        // without a single report mention, yet the report must not flag
        // them as "no skill data" when their profiles are in the database.
        const ids = [...new Set([
            ...referencedPlayers.map(player => player.id),
            ...roster.map(player => String(player.id)),
        ].filter(id => id != null && id !== "null"))]
        const records = (await bulkGetPlayers(ids)) || []
        const snapshotsById = {}
        for (const record of records) {
            if (!record) continue
            const snapshot = snapshotForDate(record, options.matchDate)
            if (snapshot) snapshotsById[record.id] = snapshot
        }
        provider = createMapSkillProvider(snapshotsById)
    }

    analysisData.performance = analyzePerformance(analysisData.events, provider, playerTeamsById, roster)
    const awardScores = computeAwardScores(analysisData.events, analysisData.performance)
    analysisData.awards = computeAwards(analysisData.events, analysisData.performance, awardScores)
    analysisData.playerAwardPoints = awardPointsByPlayer(awardScores)
    const collected = collectPositions(analysisData.events)
    const reportPositions = positionsLookup(roster, collected)
    // An entrant's tracked final position (from the replaced player's spot,
    // updated through move/switch orders) is more accurate than his sparse
    // annotations — those include the pre-move position on move lines — so
    // tracked entrants override the collected/squad entries.
    const tracked = trackedSubstitutionPositions(analysisData.events, collected)
    Object.assign(reportPositions.byId, tracked.byId)
    Object.assign(reportPositions.byName, tracked.byName)
    analysisData.playerPositionsById = reportPositions.byId
    analysisData.playerPositionsByName = reportPositions.byName

    return analysisData
}
