/**
 * Best/worst performer awards.
 *
 * Scores every player who was involved in the match, from two sources:
 * - the parsed match events (goals, the final pass before a goal, fouls,
 *   cards, goalkeeper appearances, shots),
 * - the per-step judgments collected by the performance engine (over- and
 *   underperformance, including underperformance inside an attack that ended
 *   in a conceded goal).
 *
 * The weights are exported in AWARD_WEIGHTS and every factor is reported with
 * its count, weight and points, so the performance tab can show exactly how
 * the total was reached.
 *
 * "Assist" here is the footballing assist — the passer of the last pass
 * before a goal is scored. The "assistance" printed in the match reports is
 * a match-engine mechanic (a skill boost to the receiver) and is unrelated;
 * ASSISTANCE steps are ignored.
 */

import { stepKinds } from "./model.js"

/**
 * Points assigned to each award factor. Positive factors drive the best
 * performer, negative ones the worst. Capped factors never accumulate past
 * their cap (over- and underperformance).
 */
export const AWARD_WEIGHTS = {
    // Best performer factors.
    goal: 10,               // per goal scored
    hattrickBonus: 10,      // flat bonus once a player reaches 3 goals
    assist: 6,              // per final pass before a goal
    cleanSheet: 12,         // flat, GK keeps 0 conceded (see cleanSheetMinShots)
    cleanSheetMinShots: 3,  // minimum opposition shots for the clean-sheet bonus
    tackleHeld: 3,          // per tackle in an attack that died (no goal)
    over: 2,                // per overperformed action, capped at overCap
    overCap: 10,

    // Worst performer factors.
    under: -2,              // per underperformed action, capped at underCap
    underCap: -10,
    concededGoalGk: -8,     // per shot the GK underperformed on and conceded
    concededGoalDefender: -5, // per outfield underperformance in a conceded goal
    foul: -3,               // per foul
    yellowCard: -5,         // per yellow card
    possessionLost: -1,     // per underperformed duel lost, intercepted or blocked pass
}

function emptyScore(player) {
    return {
        player,
        goals: 0,
        assists: 0,
        cleanSheet: false,
        shotsFaced: 0,
        tacklesHeld: 0,
        fouls: 0,
        yellowCards: 0,
        concededGk: 0,
        concededDefender: 0,
        possessionsLost: 0,
    }
}

/**
 * The passer of the last pass made before the shot in the opportunity — the
 * footballing assist when the shot results in a goal.
 */
function assistPassFor(event) {
    let lastPass = null
    for (const phase of event.phases || []) {
        for (const step of phase.steps || []) {
            if (step.kind === stepKinds.SHOT) return lastPass
            if (step.kind === stepKinds.PASS && (step.actors || []).length >= 2) {
                lastPass = step
            }
        }
    }
    return null
}

function shotActor(event) {
    for (const phase of event.phases || []) {
        for (const step of phase.steps || []) {
            if (step.kind === stepKinds.SHOT) {
                return step.actor || (step.actors || [])[0] || null
            }
        }
    }
    return null
}

/**
 * Builds one award factor row for the report table.
 */
function factor(key, label, count, weight, points) {
    return { key, label, count, weight, points }
}

/**
 * Turns a player's raw counts into the transparent factor list. Every factor
 * shows count x weight = points; capped factors say so in their label.
 * @returns {Array<Object>} [{ key, label, count, weight, points }]
 */
export function awardFactorsFor(score) {
    const w = AWARD_WEIGHTS
    const factors = []
    if (score.goals > 0) {
        factors.push(factor("goal", "Goals scored", score.goals, w.goal, score.goals * w.goal))
    }
    if (score.goals >= 3) {
        factors.push(factor("hattrickBonus", "Hat-trick bonus (3+ goals)", 1, w.hattrickBonus, w.hattrickBonus))
    }
    if (score.assists > 0) {
        factors.push(factor("assist", "Assists (final pass before a goal)", score.assists, w.assist, score.assists * w.assist))
    }
    if (score.cleanSheet) {
        factors.push(factor("cleanSheet", `Clean sheet (${score.shotsFaced} shots faced)`, 1, w.cleanSheet, w.cleanSheet))
    }
    if (score.tacklesHeld > 0) {
        factors.push(factor("tackleHeld", "Successfull tackles", score.tacklesHeld, w.tackleHeld, score.tacklesHeld * w.tackleHeld))
    }
    if (score.overCount > 0) {
        const points = Math.min(score.overCount * w.over, w.overCap)
        const capped = score.overCount * w.over > w.overCap
        factors.push(factor("over", `Overperformed actions${capped ? " (capped)" : ""}`, score.overCount, w.over, points))
    }
    if (score.underCount > 0) {
        const points = Math.max(score.underCount * w.under, w.underCap)
        const capped = score.underCount * w.under < w.underCap
        factors.push(factor("under", `Underperformed actions${capped ? " (capped)" : ""}`, score.underCount, w.under, points))
    }
    if (score.concededGk > 0) {
        factors.push(factor("concededGoalGk", "Beaten on shots while underperforming (GK)", score.concededGk, w.concededGoalGk, score.concededGk * w.concededGoalGk))
    }
    if (score.concededDefender > 0) {
        factors.push(factor("concededGoalDefender", "Underperformance leading to a conceded goal", score.concededDefender, w.concededGoalDefender, score.concededDefender * w.concededGoalDefender))
    }
    if (score.fouls > 0) {
        factors.push(factor("foul", "Fouls committed", score.fouls, w.foul, score.fouls * w.foul))
    }
    if (score.yellowCards > 0) {
        factors.push(factor("yellowCard", "Yellow cards", score.yellowCards, w.yellowCard, score.yellowCards * w.yellowCard))
    }
    if (score.possessionsLost > 0) {
        factors.push(factor("possessionLost", "Possessions lost", score.possessionsLost, w.possessionLost, score.possessionsLost * w.possessionLost))
    }
    return factors
}

function totalOf(factors) {
    return factors.reduce((sum, f) => sum + f.points, 0)
}

/**
 * Scores every player involved in the match (anyone with an award factor or
 * a performance entry): goals, assists, clean sheets, tackles in dead
 * attacks, over/underperformance, conceded-goal mistakes, fouls and cards.
 * @param {Array<Object>} events parsed events (from parseMatch)
 * @param {Array<Object>} performance analyzePerformance() result (with
 *   per-player judgedSteps)
 * @returns {Map<String, Object>} player id -> { player, goals, assists, ...,
 *   factors, total }
 */
export function computeAwardScores(events, performance) {
    const scores = new Map()
    const scoreFor = (player) => {
        const key = String(player.id)
        if (!scores.has(key)) scores.set(key, emptyScore(player))
        return scores.get(key)
    }
    // Ensure every performance player has a score entry, even an empty one —
    // selection runs over involved players only, but the map keeps teams.
    for (const player of performance || []) {
        scoreFor(player)
    }

    const goalsByTeam = new Map()   // attacking team -> goals scored
    const shotsByTeam = new Map()   // attacking team -> shots taken
    const goalkeepers = new Map()   // playerId -> player (appeared in goal)

    // Step judgments keyed by the step's global traversal index — the
    // same events→phases→steps order analyzePerformance walks — so a later
    // step (interception, block, tackle) can be traced back to the judgment
    // of the exact earlier step it punishes.
    const judgedDiffByStep = new Map()
    const stepIndexOf = new Map()
    let stepOrdinal = 0
    for (const player of performance || []) {
        for (const judged of player.judgedSteps || []) {
            if (judged.stepIndex != null) {
                judgedDiffByStep.set(`${player.id}:${judged.stepIndex}`, judged.diff)
            }
        }
    }
    for (const event of events || []) {
        for (const phase of event.phases || []) {
            for (const step of phase.steps || []) {
                stepIndexOf.set(step, stepOrdinal++)
            }
        }
    }

    const addTeamCount = (map, team, delta = 1) => {
        if (!team) return
        map.set(team, (map.get(team) || 0) + delta)
    }

    for (const event of events || []) {
        if (event.type !== "OPPORTUNITY") continue

        // Goals and the final pass before them.
        if (event.outcome === "GOAL") {
            addTeamCount(goalsByTeam, event.team)
            const shooter = event.shooter || shotActor(event)
            if (shooter && shooter.id) {
                const score = scoreFor({ id: shooter.id, name: shooter.name, team: null })
                // An own goal (shooter from the defending team) is not a
                // positive for the shooter's account.
                if (!score.player.team || score.player.team === event.team) {
                    score.goals += 1
                }
            }
            const assistPass = assistPassFor(event)
            const assister = assistPass && assistPass.actors[0]
            if (assister && assister.id && (!shooter || assister.id !== String(shooter.id))) {
                scoreFor({ id: assister.id, name: assister.name, team: null }).assists += 1
            }
        }

        // Shots per attacking team (for the clean-sheet context), goalkeepers
        // appearing (GK_EFFORT actor), fouls and cards — plus possession
        // losses: a duel (reception/dribble vs tackle) the attacker did not
        // win, a pass intercepted (also by the goalkeeper) or blocked. The
        // attacker retains possession when a later CONTROL step in the same
        // phase belongs to him (the report prints "took control of the ball"
        // right after a duel the attacker won).
        let lastPasser = null
        let lastPassStep = null
        for (const phase of event.phases || []) {
            const steps = phase.steps || []
            lastPasser = null
            lastPassStep = null
            for (let i = 0; i < steps.length; i++) {
                const step = steps[i]
                const actor = step.actor || (step.actors || [])[0]
                if (step.kind === stepKinds.SHOT) {
                    if (actor && actor.id) addTeamCount(shotsByTeam, event.team)
                } else if (step.kind === stepKinds.GK_EFFORT) {
                    if (actor && actor.id && !goalkeepers.has(String(actor.id))) {
                        goalkeepers.set(String(actor.id), { id: actor.id, name: actor.name })
                    }
                } else if (step.kind === stepKinds.FOUL) {
                    if (actor && actor.id) scoreFor({ id: actor.id, name: actor.name, team: null }).fouls += 1
                } else if (step.kind === stepKinds.CARD && step.card === "yellow") {
                    if (actor && actor.id) scoreFor({ id: actor.id, name: actor.name, team: null }).yellowCards += 1
                } else if (step.kind === stepKinds.PASS) {
                    const passer = (step.actors || [])[0]
                    if (passer && passer.id) {
                        lastPasser = passer
                        lastPassStep = step
                    }
                } else if (step.kind === stepKinds.INTERCEPTION
                    || (step.kind === stepKinds.BLOCK && step.what === "pass")) {
                    // Only a pass the passer underperformed on counts as his
                    // lost possession; a well-judged pass that was cut out
                    // anyway is not his fault.
                    if (lastPasser && lastPasser.id) {
                        const diff = judgedDiffByStep.get(
                            `${lastPasser.id}:${stepIndexOf.get(lastPassStep)}`)
                        if (diff != null && diff < 0) {
                            scoreFor({ id: lastPasser.id, name: lastPasser.name, team: null }).possessionsLost += 1
                        }
                    }
                }
                // Lost duels: a reception or dribble answered by a tackle,
                // with no later "took control of the ball" by the same
                // attacker in the phase (the defender took the ball, sent it
                // to safety/corner or won a foul). As with interceptions and
                // blocks, only a duel the attacker underperformed on counts;
                // losing a duel despite a good judgment is not his fault.
                if ((step.kind === stepKinds.RECEPTION || step.kind === stepKinds.DRIBBLE)
                    && steps[i + 1] && steps[i + 1].kind === stepKinds.TACKLE) {
                    const duelist = step.actor || (step.actors || [])[0]
                    const retained = duelist && duelist.id && steps.slice(i + 1).some(s =>
                        s.kind === stepKinds.CONTROL
                        && (s.actor || (s.actors || [])[0])
                        && String((s.actor || (s.actors || [])[0]).id) === String(duelist.id))
                    const diff = duelist && duelist.id
                        ? judgedDiffByStep.get(`${duelist.id}:${stepIndexOf.get(step)}`)
                        : null
                    if (duelist && duelist.id && !retained && diff != null && diff < 0) {
                        scoreFor({ id: duelist.id, name: duelist.name, team: null }).possessionsLost += 1
                    }
                }
            }
        }
    }

    // Merge the performance engine's per-step judgments and totals.
    for (const player of performance || []) {
        const score = scoreFor(player)
        score.overCount = player.totals.over
        score.underCount = player.totals.under
        for (const judged of player.judgedSteps || []) {
            if (judged.kind === stepKinds.TACKLE && judged.diff >= 0 && judged.outcome !== "GOAL") {
                score.tacklesHeld += 1
            }
            const concededAgainstUs = judged.outcome === "GOAL"
                && judged.eventTeam != null
                && player.team != null
                && judged.eventTeam !== player.team
            if (concededAgainstUs && judged.diff < 0) {
                if (judged.kind === stepKinds.GK_EFFORT) score.concededGk += 1
                else if (judged.kind === stepKinds.TACKLE
                    || judged.kind === stepKinds.RECEPTION
                    || judged.kind === stepKinds.PASS) {
                    score.concededDefender += 1
                }
            }
        }
    }

    // Clean sheets: a goalkeeper whose team conceded nothing despite facing
    // at least cleanSheetMinShots shots.
    for (const keeper of goalkeepers.values()) {
        const perfPlayer = (performance || []).find(p => String(p.id) === String(keeper.id))
        if (!perfPlayer || !perfPlayer.team) continue
        const conceded = [...goalsByTeam.entries()]
            .filter(([team]) => team !== perfPlayer.team)
            .reduce((sum, [, n]) => sum + n, 0)
        if (conceded > 0) continue
        const faced = [...shotsByTeam.entries()]
            .filter(([team]) => team !== perfPlayer.team)
            .reduce((sum, [, n]) => sum + n, 0)
        if (faced < AWARD_WEIGHTS.cleanSheetMinShots) continue
        const score = scoreFor(perfPlayer)
        score.cleanSheet = true
        score.shotsFaced = faced
    }

    // Factors and totals for everyone.
    for (const score of scores.values()) {
        score.factors = awardFactorsFor(score)
        score.total = totalOf(score.factors)
    }
    return scores
}

/**
 * Per-player awarded points as a plain object, for attaching to the analysis
 * data (it must survive message serialization, unlike Map instances).
 * @param {Map<String, Object>} scores computeAwardScores() result
 * @returns {Object} { [playerId]: { total, factors } } for every scored
 *   player, including those with no factors (total 0)
 */
export function awardPointsByPlayer(scores) {
    const points = {}
    for (const [id, score] of scores || []) {
        points[id] = { total: score.total, factors: score.factors }
    }
    return points
}

/**
 * Computes best and worst performer per team.
 * @param {Array<Object>} events parsed events (from parseMatch)
 * @param {Array<Object>} performance analyzePerformance() result (with
 *   per-player judgedSteps)
 * @param {Map<String, Object>} [scores] precomputed computeAwardScores()
 *   result, computed on the spot when omitted
 * @returns {Array<Object>} one entry per team, in order of first appearance:
 *   [{ team, best: { player, factors, total } | null,
 *      worst: { player, factors, total } | null }]
 */
export function computeAwards(events, performance, scores = computeAwardScores(events, performance)) {
    // One entry per team, in order of first appearance in the performance
    // data (home team first). Best = highest total, worst = lowest total;
    // only players with at least one factor count as involved, and best and
    // worst are always different players when the team has more than one.
    const byTeam = new Map()
    for (const score of scores.values()) {
        const team = score.player.team || "Unknown team"
        if (!byTeam.has(team)) byTeam.set(team, [])
        byTeam.get(team).push(score)
    }

    const awards = []
    for (const [team, teamScores] of byTeam) {
        const involved = teamScores.filter(score => score.factors.length > 0)
        const byTotalDesc = [...involved].sort((a, b) =>
            b.total - a.total
            || b.goals - a.goals
            || String(a.player.name).localeCompare(String(b.player.name)))
        const byTotalAsc = [...involved].sort((a, b) =>
            a.total - b.total
            || b.goals - a.goals
            || String(a.player.name).localeCompare(String(b.player.name)))
        const best = byTotalDesc[0] || null
        const worst = (byTotalAsc.find(score => !best || String(score.player.id) !== String(best.player.id))) || null
        const entryOf = (score) => score
            ? { player: score.player, factors: score.factors, total: score.total }
            : null
        awards.push({ team, best: entryOf(best), worst: entryOf(worst) })
    }
    return awards
}
