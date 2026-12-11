import { parseMatch } from "./match_analyzer/parser.js"
import {
    analyzePerformance,
    collectPlayers,
    createMapSkillProvider,
} from "./match_analyzer/performance.js"
import { snapshotForDate } from "./shared/snapshots.js"
import { bulkGetPlayers } from "./db_access.js"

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
    const { playerTeamsById, playerByName } = squadLookups(options.squads)
    if (Object.keys(playerTeamsById).length === 0) {
        console.warn("analyseMatch: no squads in options — player teams are unknown " +
            "(are the lineups saved with this match record?)")
    }
    const unresolvedNames = resolveIdLessRefs(analysisData.events, playerByName)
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

    return analysisData
}
