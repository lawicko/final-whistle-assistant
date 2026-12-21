if (typeof browser == "undefined") {
    // Chrome does not support the browser namespace yet.
    globalThis.browser = chrome
}

// Positions from the squads and the report annotations, used to badge
// players whose report line carries no position (e.g. substitute entrants).
// Set per rendered analysis; the by-name map covers mentions the squads
// could not resolve to an id. Name keys are normalized by match_analyser
// (lowercase, whitespace collapsed) — keep the normalization here in sync.
let playerPositionsById = {}
let playerPositionsByName = {}

function normalizedPlayerName(name) {
    return String(name).toLowerCase().replace(/\s+/g, " ").trim()
}

// describeStep wraps pass-type modifiers (low, unfavoured, safe, accurate…)
// in these sentinels; renderTextWithPlayers turns the wrapped segment into
// an italic <em> while player linking runs on the plain segments.
const MODIFIER_START = "\u0001"
const MODIFIER_END = "\u0002"

// Action quality denominations, denom1 (awful) → denom9 (awesome) — the same
// numbering as utils.denomination() and the game's denom classes. describeStep
// wraps colored quality labels in these sentinels; renderTextWithPlayers
// renders them as .quality-denom.denomN spans (default colors in analysis.css).
const QUALITY_START = "\u0003"
const QUALITY_END = "\u0004"

// Position annotations (e.g. the target of a position move order) render as
// position badges via the same sentinel mechanism.
const POSITION_START = "\u0005"
const POSITION_END = "\u0006"
const DENOMINATION_LABELS = ["awful", "poor", "weak", "decent", "good", "excellent", "superb", "brilliant", "awesome"]
// Report bands beyond the skill scale reuse the awesome denomination color.
const BEYOND_AWESOME_LABELS = ["masterful", "unbelievable", "legendary"]

/**
 * @param {String} label quality label
 * @returns {Number} denomination 1-9, or 0 when the label has no denomination
 */
function denominationForLabel(label) {
    const index = DENOMINATION_LABELS.indexOf(label)
    if (index !== -1) return index + 1
    return BEYOND_AWESOME_LABELS.includes(label) ? DENOMINATION_LABELS.length : 0
}

/**
 * Wraps a denominated quality label in the quality sentinels so the renderer
 * colors it; other labels pass through unchanged.
 */
function qualityText(label) {
    return denominationForLabel(label) ? `${QUALITY_START}${label}${QUALITY_END}` : label
}

browser.runtime.onMessage.addListener((msg) => {
    if (msg.type === "render") {
        const indicator = document.getElementById("activity-indicator")
        if (indicator) indicator.remove()

        const analysisData = msg["analysisData"]
        if (!analysisData || !analysisData.events) {
            const element = document.createElement('span')
            element.textContent = `No analysisData in message: ${msg}`
            document.body.appendChild(element)
            return
        }

        playerPositionsById = analysisData.playerPositionsById || {}
        playerPositionsByName = analysisData.playerPositionsByName || {}
        renderAnalysis(analysisData)
    }
})

function renderAnalysis(analysisData) {
    const tabBar = document.createElement('div')
    tabBar.id = "tabBar"
    const eventsTabButton = document.createElement('button')
    eventsTabButton.textContent = "Events"
    eventsTabButton.classList.add("ma-tab-button", "active")
    const performanceTabButton = document.createElement('button')
    performanceTabButton.textContent = "Performance"
    performanceTabButton.classList.add("ma-tab-button")
    tabBar.appendChild(eventsTabButton)
    tabBar.appendChild(performanceTabButton)
    document.body.appendChild(tabBar)

    const eventsPane = document.createElement('div')
    eventsPane.id = "eventsPane"
    document.body.appendChild(eventsPane)

    const performancePane = document.createElement('div')
    performancePane.id = "performancePane"
    performancePane.style.display = "none"
    document.body.appendChild(performancePane)

    const switchTab = (showEvents) => {
        eventsPane.style.display = showEvents ? "block" : "none"
        performancePane.style.display = showEvents ? "none" : "block"
        eventsTabButton.classList.toggle("active", showEvents)
        performanceTabButton.classList.toggle("active", !showEvents)
    }
    eventsTabButton.addEventListener("click", () => switchTab(true))
    performanceTabButton.addEventListener("click", () => switchTab(false))

    const formElement = document.createElement('form')
    formElement.id = "filtersForm"
    eventsPane.appendChild(formElement)

    const teams = [...new Set(
        analysisData.events
            .filter(e => e.type === "OPPORTUNITY")
            .map(e => e.team)
            .filter(Boolean)
    )]

    formElement.appendChild(createSelect("teamFilter", "Both teams", teams))
    formElement.appendChild(createSelect("typeFilter", "All events", [
        ["OPPORTUNITY", "Opportunities"],
        ["ORDER", "Orders"],
        ["TIRED", "Tired"],
        ["VERY_TIRED", "Very tired"],
        ["INJURY", "Injuries"],
        ["INJURY_ESCALATION", "Injury escalations"],
        ["SHOOTOUT_KICK", "Shootout kicks"],
    ]))
    formElement.appendChild(createPlayerFilter())

    insertBR(eventsPane)

    const container = document.createElement('div')
    container.id = "resultContainer"
    eventsPane.appendChild(container)

    renderPerformanceTab(performancePane, analysisData)

    const rerender = () => displayEvents(analysisData.events, getFilters(), container)
    for (const input of formElement.querySelectorAll("select, input")) {
        input.addEventListener("change", rerender)
    }
    const playerInput = formElement.querySelector("input[name=playerFilter]")
    playerInput.addEventListener("input", rerender)

    rerender()
}

function createSelect(name, defaultLabel, options) {
    const select = document.createElement('select')
    select.name = name
    const defaultOption = document.createElement('option')
    defaultOption.value = ""
    defaultOption.textContent = defaultLabel
    select.appendChild(defaultOption)
    for (const option of options) {
        const [value, label] = Array.isArray(option) ? option : [option, option]
        const element = document.createElement('option')
        element.value = value
        element.textContent = label
        select.appendChild(element)
    }
    return select
}

function createPlayerFilter() {
    const input = document.createElement('input')
    input.type = "text"
    input.name = "playerFilter"
    input.placeholder = "Player name contains..."
    return input
}

function getFilters() {
    const form = document.getElementById("filtersForm")
    return Object.fromEntries(new FormData(form).entries())
}

function displayEvents(events, filters, container) {
    container.replaceChildren()

    let visible = events
    if (filters.teamFilter) {
        visible = visible.filter(e => eventTeams(e).includes(filters.teamFilter))
    }
    if (filters.typeFilter) {
        visible = visible.filter(e => e.type === filters.typeFilter)
    }
    if (filters.playerFilter) {
        const needle = filters.playerFilter.toLowerCase()
        visible = visible.filter(e => eventPlayerNames(e).some(n => n.toLowerCase().includes(needle)))
    }

    if (visible.length === 0) {
        container.appendChild(document.createTextNode("No events match the filters."))
        return
    }

    for (const event of visible) {
        container.appendChild(renderEvent(event))
        insertBR(container)
        insertBR(container)
    }
}

function eventTeams(event) {
    return event.team ? [event.team] : []
}

function eventPlayerRefs(event) {
    const refs = []
    const collect = (ref) => {
        if (ref && ref.name) refs.push(ref)
    }
    collect(event)
    for (const phase of event.phases || []) {
        for (const role of ["passer", "receiver", "assistant", "defender", "shooter", "goalkeeper"]) {
            collect(phase[role])
        }
        for (const step of phase.steps) {
            for (const actor of step.actors || []) collect(actor)
        }
    }
    return refs
}

function eventPlayerNames(event) {
    const names = new Set()
    for (const ref of eventPlayerRefs(event)) {
        names.add(ref.name)
        if (ref.playerIn?.name) names.add(ref.playerIn.name)
        if (ref.playerOut?.name) names.add(ref.playerOut.name)
        if (ref.playerA?.name) names.add(ref.playerA.name)
        if (ref.playerB?.name) names.add(ref.playerB.name)
        if (ref.player?.name) names.add(ref.player.name)
    }
    return [...names]
}

function simpleEventRefs(event) {
    return [
        event.player,
        event.playerIn,
        event.playerOut,
        event.playerA,
        event.playerB,
        event.shooter,
        event.goalkeeper,
    ].filter(ref => ref && ref.name)
}

function renderEvent(event) {
    const element = document.createElement('div')

    if (event.type === "OPPORTUNITY") {
        element.appendChild(renderOpportunity(event))
        return element
    }

    const minuteElement = document.createElement('span')
    minuteElement.classList.add('engine-minute')
    minuteElement.textContent = `Minute ${event.minute ?? "?"}`
    element.appendChild(minuteElement)
    element.appendChild(document.createTextNode(" "))

    if (event.type === "ORDER") {
        // Orders lead with the team: "Radioactive issued order — …".
        if (event.team) {
            const teamElement = document.createElement('span')
            teamElement.classList.add('engine-team')
            teamElement.textContent = event.team
            element.appendChild(teamElement)
            element.appendChild(document.createTextNode(" "))
        }
        element.appendChild(document.createTextNode("issued order — "))
        element.appendChild(renderTextWithPlayers(describeOrder(event), simpleEventRefs(event)))
        return element
    }

    const description = describeSimpleEvent(event)
    element.appendChild(renderTextWithPlayers(description, simpleEventRefs(event)))
    if (event.team) {
        element.appendChild(document.createTextNode(" "))
        const teamElement = document.createElement('span')
        teamElement.classList.add('engine-team')
        teamElement.textContent = event.team
        element.appendChild(teamElement)
    }
    return element
}

function renderOpportunity(event) {
    const details = document.createElement('details')

    const summary = document.createElement('summary')
    const minuteElement = document.createElement('span')
    minuteElement.classList.add('engine-minute')
    minuteElement.textContent = `Minute ${event.minute ?? "?"}`
    summary.appendChild(minuteElement)
    summary.appendChild(document.createTextNode(" Opportunity for "))
    const teamElement = document.createElement('span')
    teamElement.classList.add('engine-team')
    teamElement.textContent = event.team || "?"
    summary.appendChild(teamElement)
    summary.appendChild(document.createTextNode(` — ${event.outcome === "GOAL" ? "\u26BD " : ""}${outcomeLabel(event.outcome)}`))
    const resolution = describeResolution(event)
    if (resolution) {
        summary.appendChild(document.createTextNode(" — "))
        summary.appendChild(renderTextWithPlayers(resolution, eventPlayerRefs(event)))
    }
    summary.appendChild(document.createTextNode(` [${(event.scoreAfter || []).join("-")}]`))
    details.appendChild(summary)

    for (const phase of event.phases) {
        const phaseElement = document.createElement('div')
        phaseElement.classList.add("ma-phase")
        const phaseTitle = document.createElement('span')
        phaseTitle.classList.add(`ma-marker`)
        phaseTitle.textContent = phaseLabel(phase.type)
        phaseElement.appendChild(phaseTitle)
        insertBR(phaseElement)

        for (const step of phase.steps) {
            const stepLine = renderStepLine(step)
            if (!stepLine) continue
            stepLine.classList.add("ma-step")
            phaseElement.appendChild(stepLine)
            insertBR(phaseElement)
        }
        details.appendChild(phaseElement)
    }

    return details
}

/**
 * The last pass made before the shot in the opportunity.
 */
function assistPassBeforeShot(event) {
    let lastPass = null
    for (const phase of event.phases || []) {
        for (const step of phase.steps || []) {
            if (step.kind === "SHOT") return lastPass
            if (step.kind === "PASS" && (step.actors || []).length >= 2) {
                lastPass = step
            }
        }
    }
    return null
}

const outcomeLabels = {
    GOAL: "GOAL",
    SAVED: "saved",
    CAUGHT: "caught by the keeper",
    CORNER_CONCEDED: "ball to corner",
    CLEARED: "cleared",
    INTERCEPTED: "intercepted",
    BLOCKED: "blocked, free ball",
    OFFENSIVE_FOUL: "foul, attack over",
    FREE_KICK_CONCEDED: "free kick conceded",
    PENALTY_CONCEDED: "penalty conceded",
    OFFSIDE: "offside",
    MISSED: "missed",
    POST: "off the post",
}

function outcomeLabel(outcome) {
    return outcomeLabels[outcome] || (outcome || "unknown").toLowerCase()
}

const phaseZoneLabels = {
    MIDFIELD: "midfield",
    PENALTY_BOX: "penalty box",
    CORNER: "corner",
    FREE_KICK: "free kick",
    COUNTER_ATTACK: "counter attack",
    GOAL_ATTEMPT: null,
    LONG_SHOT: null,
    PENALTY_KICK: null,
}

const actionKindLabels = {
    PASS: "Pass",
    RECEPTION: "Reception",
    TACKLE: "Tackle",
    SHOT: "Shot",
    GK_EFFORT: "GK effort",
}

/**
 * Performance tab: awards section (best/worst performer per team) followed by
 * one expandable entry per player, grouped by team. The entry summary shows
 * the overall over/on-par/under counts and the awarded points; expanding
 * lists the individual action types with the responsible skill and form
 * modifier. Players judged on textual approximations (hidden skills) are
 * marked, since those verdicts are less precise than judgments based on
 * exact numbers. Every lineup player is listed; those without judged actions
 * show a 0 marker, and those without skill data say so explicitly.
 */
function renderPerformanceTab(pane, analysisData) {
    pane.replaceChildren()

    const performance = analysisData.performance
    const teamDetails = analysisData.teamDetails
    const awardPoints = analysisData.playerAwardPoints || {}

    const heading = document.createElement('h2')
    heading.textContent = "Best & worst performers"
    pane.appendChild(heading)

    if (analysisData.awards && analysisData.awards.length > 0) {
        for (const teamAwards of analysisData.awards) {
            pane.appendChild(renderTeamAwards(teamAwards, teamDetails))
        }
    }

    const overUnderHeading = document.createElement('h2')
    overUnderHeading.textContent = "Over/underperformance"
    pane.appendChild(overUnderHeading)

    // The hint fires when nothing is skill-judged at all: unjudged-only
    // entries (fouls, cards) still render below, but the user needs to know
    // the over/under columns stay empty until skills are collected.
    const hasJudged = (performance || []).some(p => Object.keys(p.actions || {}).length > 0)
    if (!performance || performance.length === 0 || !hasJudged) {
        const hint = document.createElement('span')
        hint.textContent = "No skill data in the database yet — open the player pages to collect skills, then re-analyze the match."
        pane.appendChild(hint)
    }
    if (!performance || performance.length === 0) {
        return
    }

    const byTeam = new Map()
    const bucketFor = (team) => {
        if (!byTeam.has(team)) byTeam.set(team, { judged: [], noData: [] })
        return byTeam.get(team)
    }
    for (const player of performance) {
        const bucket = bucketFor(player.team || "Unknown team")
        if (player.hasSkills === false) bucket.noData.push(player)
        else bucket.judged.push(player)
    }

    for (const [team, { judged, noData }] of byTeam) {
        const teamHeading = document.createElement('h3')
        const flag = clubFlagElement((teamDetails || {})[team])
        if (flag) {
            flag.classList.add("clubFlag")
            teamHeading.appendChild(flag)
            teamHeading.appendChild(document.createTextNode(" "))
        }
        teamHeading.appendChild(document.createTextNode(team))
        pane.appendChild(teamHeading)

        // Best performers first: by awarded points, ties keep the previous
        // order (most judged actions first, then by name).
        const pointsOf = (player) => awardPoints[String(player.id)]?.total ?? 0
        judged.sort((a, b) => pointsOf(b) - pointsOf(a))
        for (const player of judged) {
            pane.appendChild(renderPlayerPerformance(player, awardPoints))
        }
        if (noData.length > 0) {
            const noSkills = document.createElement('div')
            noSkills.className = "performanceNoData"
            const names = noData.map(player => player.name || player.id).join(", ")
            noSkills.textContent = `No skill data yet: ${names}`
            pane.appendChild(noSkills)
        }
    }
}

/**
 * One team's block in the awards section: heading with the club flag and the
 * best/worst performer rows.
 */
function renderTeamAwards(teamAwards, teamDetails) {
    const container = document.createElement('div')
    container.className = "awardsTeam"

    const teamHeading = document.createElement('h3')
    const flag = clubFlagElement((teamDetails || {})[teamAwards.team])
    if (flag) {
        flag.classList.add("clubFlag")
        teamHeading.appendChild(flag)
        teamHeading.appendChild(document.createTextNode(" "))
    }
    teamHeading.appendChild(document.createTextNode(teamAwards.team))
    container.appendChild(teamHeading)

    container.appendChild(renderAwardRow(teamAwards.best, "best"))
    container.appendChild(renderAwardRow(teamAwards.worst, "worst"))
    return container
}

/**
 * One expandable award row. Folded it mirrors the player performance summary
 * style, marked with a trophy (best) or a poop emoji (worst); expanded it
 * lists every scoring factor as count x weight = points plus the total.
 */
function renderAwardRow(award, kind) {
    const details = document.createElement('details')
    details.className = kind === "best" ? "awardRow awardBest" : "awardRow awardWorst"

    const summary = document.createElement('summary')
    if (!award) {
        summary.textContent = kind === "best"
            ? "No standout performer"
            : "No negative standout"
        details.appendChild(summary)
        return details
    }

    const emoji = kind === "best" ? "\u{1F3C6}" : "\u{1F4A9}"
    summary.appendChild(document.createTextNode(`${emoji} `))
    appendPlayerLabelWithBadges(summary, award.player)
    summary.appendChild(document.createTextNode(" "))
    // Same signed, bold styling as the per-player rows' points badge.
    const pointsSpan = document.createElement('span')
    pointsSpan.className = "performanceScore"
    pointsSpan.textContent = `${award.total} pts`
    summary.appendChild(pointsSpan)
    details.title = snapshotTooltip(award.player)
    details.appendChild(summary)

    const table = document.createElement('table')
    table.classList.add("performanceTable", "awardFactorsTable")
    const headerRow = table.insertRow()
    for (const label of ["Factor", "Count", "Weight", "Points"]) {
        const th = document.createElement('th')
        th.textContent = label
        headerRow.appendChild(th)
    }
    for (const f of award.factors) {
        const row = table.insertRow()
        row.insertCell().textContent = f.label
        row.insertCell().textContent = String(f.count)
        row.insertCell().textContent = String(f.weight)
        row.insertCell().textContent = String(f.points)
    }
    const totalRow = table.insertRow()
    totalRow.className = "awardTotalRow"
    totalRow.insertCell().textContent = "Total"
    totalRow.insertCell()
    totalRow.insertCell()
    const totalCell = totalRow.insertCell()
    totalCell.textContent = String(award.total)
    details.appendChild(table)
    return details
}

/**
 * One expandable per-player entry: summary with the overall counts and the
 * awarded points, action rows with the responsible skill and form modifier
 * when expanded. The summary carries the used snapshot dates as a hover
 * tooltip; hovering the points shows the factor breakdown. Players without
 * any judged action show a 0 marker instead of an action table. Fouls and
 * cards (no skill judgment) are listed in a line under the table.
 */
function renderPlayerPerformance(player, awardPoints = {}) {
    const actions = Object.values(player.actions)
        .sort((a, b) =>
            (b.over + b.expected + b.under) - (a.over + a.expected + a.under))

    const details = document.createElement('details')
    details.className = "performancePlayer"
    details.title = snapshotTooltip(player)

    const summary = document.createElement('summary')
    appendPlayerLabelWithBadges(summary, player)
    const summaryParts = actions.length > 0 ? [
        `${player.totals.over} over`,
        `${player.totals.expected} on par`,
        `${player.totals.under} under`,
    ] : ["0 actions in the report"]
    if (player.totals.approx > 0) {
        summaryParts.push(`${player.totals.approx} from approximations`)
    }
    let summaryText = " " + summaryParts.join(" ")
    const points = awardPoints[String(player.id)]
    if (points) {
        summaryText += " "
    }
    summary.appendChild(document.createTextNode(summaryText))
    if (points) {
        summary.appendChild(renderAwardPointsBadge(points))
    }
    details.appendChild(summary)

    if (actions.length > 0) {
        const table = document.createElement('table')
        table.classList.add("performanceTable")
        const headerRow = table.insertRow()
        for (const label of ["Action", "Skill", "Over", "On par", "Under", "Evaluations"]) {
            const th = document.createElement('th')
            th.textContent = label
            headerRow.appendChild(th)
        }

        for (const action of actions) {
            const row = table.insertRow()
            row.insertCell().textContent = actionLabel(action)
            const skillCell = row.insertCell()
            skillCell.textContent = skillLabel(action)
            if (action.skillFormula) {
                // Composite skills stand in as "[Formula]"; hovering reveals it.
                skillCell.title = action.skillFormula
            }
            row.insertCell().textContent = action.over
            row.insertCell().textContent = action.expected
            row.insertCell().textContent = action.under
            row.insertCell().textContent = (action.evaluations || []).join(", ")
        }
        details.appendChild(table)
    }

    // Fouls and cards have no skill judgment, so they never appear in the
    // over/on par/under table — but they are scored, so list them separately.
    const unjudgedLine = unjudgedLabel(player.unjudged)
    if (unjudgedLine) {
        const line = document.createElement('p')
        line.className = "performanceUnjudged"
        line.textContent = unjudgedLine
        details.appendChild(line)
    }
    return details
}

/**
 * "Fouls: 1, Yellow cards: 1" style line for a player's unjudged actions,
 * or null when he has none.
 */
function unjudgedLabel(unjudged) {
    if (!unjudged) return null
    const parts = []
    if (unjudged.fouls > 0) parts.push(`Fouls: ${unjudged.fouls}`)
    if (unjudged.yellowCards > 0) parts.push(`Yellow cards: ${unjudged.yellowCards}`)
    if (unjudged.redCards > 0) parts.push(`Red cards: ${unjudged.redCards}`)
    return parts.length > 0 ? parts.join(", ") : null
}

/**
 * The folded player row's awarded points (the same accounting as the
 * best/worst awards). Hovering shows the factor breakdown behind the total.
 */
function renderAwardPointsBadge(points) {
    const span = document.createElement('span')
    span.className = "performanceScore"
    span.textContent = `${points.total} pts`
    const breakdown = (points.factors || [])
        .map(f => `${f.label}: ${f.count} × ${f.weight} = ${f.points}`)
        .join("\n")
    span.title = breakdown
        ? `${breakdown}\nTotal: ${points.total} pts`
        : "No award factors for this player"
    return span
}

const POSITION_BADGE_CLASSES = new Set([
    "GK", "FW",
    "LM", "RM", "CM", "DM", "AM", "OM",
    "LW", "RW",
    "LB", "RB", "CB", "LWB", "RWB",
    "SUB",
])

/**
 * The game's colored position indicator (see the lineup screen): a small
 * badge whose color encodes the position group.
 */
function positionBadgeElement(position) {
    const span = document.createElement("span")
    span.className = "posBadge"
    if (POSITION_BADGE_CLASSES.has(position)) {
        span.classList.add(`pos-${position}`)
    }
    span.textContent = position
    return span
}

/**
 * Player name followed by one badge per position played in the report.
 */
function appendPlayerLabelWithBadges(parent, player) {
    const name = document.createElement("span")
    name.className = "player-name"
    name.textContent = player.name || player.id
    parent.appendChild(name)
    for (const position of player.positions || []) {
        parent.appendChild(document.createTextNode(" "))
        parent.appendChild(positionBadgeElement(position))
    }
}

function snapshotTooltip(player) {
    const parts = []
    if (player.snapshotTimestamp) {
        parts.push(`Skill snapshot from ${player.snapshotTimestamp}`)
    } else {
        parts.push("No dated skill snapshot")
    }
    if (player.formTimestamp && player.formTimestamp !== player.snapshotTimestamp) {
        parts.push(`form snapshot from ${player.formTimestamp}`)
    }
    return parts.join("; ")
}

function actionLabel(action) {
    const base = actionKindLabels[action.kind] || action.kind
    return action.variant ? `${base} (${action.variant})` : base
}

function skillLabel(action) {
    if (!action.skill) return ""
    const hasExact = action.skillValue != null
    let label
    if (action.compositeSkill) {
        // Composite skills cannot be named by one skill: the literal
        // "[Formula]" stands in, the hover title shows the actual formula.
        // Hidden skills (no exact values) show the judged band instead of a
        // number, like single-skill actions.
        if (hasExact) {
            label = `[Formula] ${action.skillEffective != null ? action.skillEffective : action.skillValue}`
        } else {
            const band = action.skillEffectiveApprox || action.skillApprox
            label = band ? `[Formula] ~${band}` : "[Formula]"
        }
    } else if (hasExact) {
        // Effective value first, base + form modifier in brackets, e.g.
        // "Ball Control 51 (49+2 from good form)".
        label = `${action.skill} ${action.skillEffective != null ? action.skillEffective : action.skillValue}`
    } else if (action.skillApprox) {
        label = `${action.skill} ~${action.skillEffectiveApprox || action.skillApprox}`
    } else {
        label = action.skill
    }
    if (action.form) {
        if (action.compositeSkill) {
            // Composite skills (e.g. long shots combine Scoring and Passing
            // through a formula) cannot be split into base + modifier.
            label += ` (with ${action.form} form accounted for)`
        } else {
            const base = hasExact ? String(action.skillValue) : `~${action.skillApprox}`
            const sign = action.formModifier >= 0 ? "+" : ""
            label += ` (${base}${sign}${action.formModifier} from ${action.form} form)`
        }
    }
    return label
}

/**
 * Finds the last step of the given kind in the opportunity, together with the
 * phase that contains it.
 */function lastStepOfKind(event, kind) {
    for (let i = event.phases.length - 1; i >= 0; i--) {
        const step = [...(event.phases[i].steps || [])].reverse().find(s => s.kind === kind)
        if (step) return { step, phase: event.phases[i] }
    }
    return null
}

/**
 * What happened before the given step ended the opportunity: a corner, a
 * counter attack or a block earlier in the opportunity. Lets the overview
 * explain e.g. why a defending player is the one clearing the ball, that a
 * goal or save came after a corner, or after a counter attack.
 */
function resolutionContext(event, found) {
    const contexts = []
    for (const phase of event.phases || []) {
        const isResolutionPhase = phase === found.phase
        // The resolution phase's own zone is already shown as a label for
        // clearances.
        if (phase.type === "CORNER" && !isResolutionPhase) contexts.push("a corner")
        if (phase.type === "COUNTER_ATTACK" && !isResolutionPhase) contexts.push("a counter attack")
        for (const step of phase.steps || []) {
            if (step === found.step) {
                return contexts.length ? `after ${contexts.join(" and ")}` : null
            }
            if (step.kind === "BLOCK") contexts.push(`a blocked ${step.what || "play"}`)
        }
        if (isResolutionPhase) break
    }
    return contexts.length ? `after ${contexts.join(" and ")}` : null
}

function shotDescription(step, phaseType) {
    // The quality is embedded in the overview resolution text; wrap it in the
    // quality sentinels so it gets the denomination coloring as well.
    const quality = step.quality ? `${qualityText(step.quality)} ` : ""
    if (phaseType === "LONG_SHOT") return `${quality}long shot`
    if (phaseType === "PENALTY_KICK") return `${quality}penalty`
    const variant = step.variant && step.variant !== "normal" ? `${step.variant} shot` : "shot"
    return `${quality}${variant}`
}

function describeResolution(event) {
    switch (event.outcome) {
        case "GOAL": {
            const found = lastStepOfKind(event, "SHOT")
            if (!found || found.step.angleOnly) return null
            let description = `scored by ${found.step.actor?.name || "?"} (${shotDescription(found.step, found.phase.type)}`
            // Footballing assist: the passer of the final pass before the
            // scoring shot (the report's "assistance" is an unrelated engine
            // mechanic).
            const assistPass = assistPassBeforeShot(event)
            const assister = assistPass && assistPass.actors[0]
            if (assister && assister.name !== found.step.actor?.name) {
                description += `, assisted by ${assister.name}`
            }
            description += ")"
            const context = resolutionContext(event, found)
            if (context) description += ` ${context}`
            return description
        }
        case "SAVED":
        case "CAUGHT": {
            const found = lastStepOfKind(event, "GK_EFFORT")
            if (!found) return null
            let description = `${event.outcome === "CAUGHT" ? "caught" : "saved"} by ${found.step.actor?.name || "?"}`
            const context = resolutionContext(event, found)
            if (context) description += ` ${context}`
            return description
        }
        case "CLEARED":
        case "CORNER_CONCEDED": {
            const clearance = lastStepOfKind(event, "CLEARANCE")
            if (clearance) {
                const zone = phaseZoneLabels[clearance.phase.type]
                let description = `cleared by ${clearance.step.actor?.name || "?"}${zone ? ` (${zone})` : ""}`
                const context = resolutionContext(event, clearance)
                if (context) description += ` ${context}`
                return description
            }
            const gkCorner = lastStepOfKind(event, "GK_OUTCOME")
            if (gkCorner && gkCorner.step.action === "corner") {
                return `directed to corner by ${gkCorner.step.actor?.name || "?"}`
            }
            return null
        }
        case "OFFENSIVE_FOUL": {
            const foul = lastStepOfKind(event, "FOUL")
            return foul ? `foul by ${foul.step.actor?.name || "?"}` : null
        }
        case "INTERCEPTED": {
            const interception = lastStepOfKind(event, "INTERCEPTION")
            return interception ? `intercepted by ${interception.step.actor?.name || "?"}` : null
        }
        case "MISSED":
        case "POST": {
            const found = lastStepOfKind(event, "SHOT")
            if (!found || found.step.angleOnly) return null
            let description = `shot by ${found.step.actor?.name || "?"} (${shotDescription(found.step, found.phase.type)})`
            const context = resolutionContext(event, found)
            if (context) description += ` ${context}`
            return description
        }
        default:
            return null
    }
}

const phaseLabels = {
    MIDFIELD: "Midfield",
    PENALTY_BOX: "Penalty Box",
    GOAL_ATTEMPT: "Goal Attempt",
    LONG_SHOT: "Long Shot Goal Attempt",
    CORNER: "Corner",
    FREE_KICK: "Free Kick",
    COUNTER_ATTACK: "Counter attack",
    PENALTY_KICK: "Penalty",
}

function phaseLabel(type) {
    return phaseLabels[type] || type
}

function describeSimpleEvent(event) {
    switch (event.type) {
        case "TIRED":
            return `${event.player?.name || "?"} looks tired.`
        case "VERY_TIRED":
            return `${event.player?.name || "?"} looks very tired.`
        case "INJURY":
            return `\u{1F915} ${event.player?.name || "?"} has suffered a ${event.severity || "light"} injury.`
        case "INJURY_ESCALATION":
            return `\u{1F635} ${event.player?.name || "?"}'s minor injury has escalated to a more serious condition.`
        case "HALF_TIME":
            return "Half Time."
        case "FULL_TIME":
            return "The referee blew the final whistle."
        case "END_OF_REGULAR_PLAY":
            return "End of regular play, extra time will be played."
        case "END_OF_EXTRA_TIME":
            return "End of extra time segment."
        case "SHOOTOUT_START":
            return "Penalties are about to start."
        case "SHOOTOUT_ROUND":
            return `Shootout round ${event.round}.`
        case "SHOOTOUT_KICK":
            return describeShootoutKick(event)
        case "MATCH_FINISHED":
            return "Match finished!"
        default:
            return `${event.type}`
    }
}

const orderVerbs = {
    SUBSTITUTION: (e) => `${e.playerOut?.name || "?"} was substituted with ${e.playerIn?.name || "?"}`,
    POSITION_MOVE: (e) => `${e.player?.name || "?"} was moved to ${e.newPosition ? `${POSITION_START}${e.newPosition}${POSITION_END}` : "?"}`,
    POSITION_SWITCH: (e) => `${e.playerA?.name || "?"} switched position with ${e.playerB?.name || "?"}`,
    MENTALITY_CHANGE: (e) => `Change mentality to ${e.value}`,
    PREFERRED_SIDE: (e) => `Change preferred side to ${e.value}`,
    MIDDLE_ORDER: (e) => `Change middle order to ${e.value}`,
    SET_PIECE_ORDER: (e) => `Change ${e.setPiece} order to ${e.value}`,
    SET_CAPTAIN: (e) => `Set captain: ${e.player?.name || "?"}`,
    SET_KICK_TAKER: (e) => `Set ${e.setPiece} taker: ${e.player?.name || "?"}`,
    SET_ARROW: (e) => `Set arrow to ${e.direction}: ${e.player?.name || "?"}`,
    ISOLATE: (e) => `Isolate player: ${e.player?.name || "?"}`,
    ISOLATION_OFF: () => "Isolation set to none.",
}

function describeOrder(event) {
    const verb = orderVerbs[event.orderType]
    return verb ? `${verb(event)}.` : `(${event.orderType}).`
}

function describeShootoutKick(event) {
    const shooter = event.shooter?.name || "?"
    const keeper = event.goalkeeper?.name || "?"
    const outcome = event.outcome === "GOAL" ? "GOAL"
        : event.outcome === "CAUGHT" ? "caught"
        : event.outcome === "MISSED" ? "missed"
        : (event.outcome || "?").toLowerCase()
    return `Penalty: ${shooter} (${event.shotQuality || "?"} shot) vs ${keeper} (${event.gkPositioning || "?"}, ${event.gkQuality || "?"} effort) — ${outcome}`
}

function describeStep(step) {
    const actorNames = (step.actors || []).map(a => a?.name || "?")
    const name0 = actorNames[0] || "?"
    const name1 = actorNames[1] || ""
    const q = (label) => {
        if (!label) return ""
        // Denominated qualities get a colored span; labels without a
        // denomination stay plain. No square brackets around the label.
        return ` ${qualityText(label)}`
    }

    switch (step.kind) {
        case "PASS": {
            const modifiers = (step.passTypes || []).join(" ")
            const modifierText = modifiers ? `${MODIFIER_START}${modifiers}${MODIFIER_END}` : ""
            return `${name0} attempted ${modifierText}${q(step.quality)} pass to ${name1}`
        }
        case "RECEPTION": {
            // Combined reception+tackle rows render on one line; the tackler
            // rides along on the reception step (see the v2 report parser).
            const tackle = step.tackler ? `, ${step.tackler.name} made${q(step.tackleQuality)} tackle` : ""
            return `${name0} made${q(step.quality)} reception${step.controlled ? " and took control of the ball" : ""}${tackle}`
        }
        case "TACKLE":
            return `${name0} made${q(step.quality)} tackle`
        case "ASSISTANCE": {
            const positioning = step.positioning ? `${MODIFIER_START}${step.positioning}${MODIFIER_END}` : ""
            return `${name0} got${q(step.quality)} assistance, and was ${positioning}`
        }
        case "CONTROL":
            if (step.firstToBall) return `${name0} gets to the ball first and takes control`
            if (step.pressured) return `${name0} was pressured to make a rushed play`
            if (step.considered) return `${name0} looks up for options`
            return `${name0} ${step.close ? "was close and " : ""}took control of the ball`
        case "DRIBBLE": {
            if (step.dribblesPast) {
                const quality = step.quality ? ` (${qualityText(step.quality)})` : ""
                return `${name0} dribbles past ${name1}${quality}`
            }
            const tackle = step.tackler ? `, ${step.tackler.name} made${q(step.tackleQuality)} tackle` : ""
            return `${name0} made${q(step.quality)} dribble${step.controlled ? " and took control of the ball" : ""}${tackle}`
        }
        case "SHOT": {
            let description
            if (step.angleOnly) {
                if (step.penalty) description = step.taker ? `${name0} takes a penalty` : `${name0} is preparing for penalty kick`
                else if (step.oneOnOne) description = `${name0} has one on one with the keeper`
                else description = `${name0} has a${q(step.angle)} angle`
            } else {
                description = `${name0} made${q(step.quality)} ${step.variant && step.variant !== "normal" ? step.variant + " " : ""}shot`
            }
            return description
        }
        // Outcome markers from the report's goal/miss rows (v2 parser).
        case "GOAL":
            return "⚽ GOAL!"
        case "MISS":
            return `${name0} misses`
        case "GK_EFFORT": {
            if (step.pressured) return `${name0} is under a lot of pressure right now`
            const positioning = step.positioning ? `${MODIFIER_START}${step.positioning}${MODIFIER_END}` : ""
            return `${name0} was ${positioning}, and made${q(step.quality)} effort to prevent goal`
        }
        case "GK_OUTCOME":
            return `${name0} ${{
                caught: "managed to get hold of the ball",
                corner: "directed ball to corner",
                bounce_back: "bounced the ball back",
                fumble: "could not handle the ball",
            }[step.action] || step.action}`
        case "CLEARANCE":
            return `${name0} ${step.action === "corner" ? "sent ball to corner" : "cleared the ball to safety"}`
        case "INTERCEPTION":
            return `${name0} intercepted the ball`
        case "BLOCK":
            // The new match report says just "The pass is blocked." — the
            // old two-line "was blocked by the opponent player!" +
            // "The ball is now free!" wording is not used.
            return `The ${step.what} is blocked.`
        case "FREE_BALL":
            return `The ball is now free!`
        case "FOUL":
            return `${name0} committed a foul`
        case "CARD":
            return `${name0} was handed a ${step.card === "yellow" ? "\u{1F7E8} " : step.card === "red" ? "\u{1F7E5} " : ""}${step.card} card by the referee`
        case "INJURY":
            return `\u{1F915} ${name0} has suffered a ${step.severity} injury`
        case "OFFSIDE_TRAP":
            return `Offside trap was attempted by the defense team.`
        case "OFFSIDE_FLAG":
            return `Assistant referee signaled the offside flag.`
        case "UNFAVORED_REQUEST": {
            const modifiers = (step.passTypes || []).join(" ")
            const modifierText = modifiers ? `${MODIFIER_START}${modifiers}${MODIFIER_END} ` : ""
            return `${name0} was requested to send unfavored ${modifierText}pass`
        }
        case "DECIDED_RESTART":
            return `${name0} has decided to restart the attack`
        default:
            return `${step.kind}`
    }
}

/**
 * Renders a step description, replacing player name occurrences with links.
 */
function renderStepLine(step) {
    // Combined steps (e.g. the tackle half of a reception+tackle row) are
    // rendered inside the previous step's line. Free-ball steps stay in the
    // model (outcome and context) but have no line of their own — the new
    // report shows only the block.
    if (step.combined || step.kind === "FREE_BALL") return null
    const text = describeStep(step)
    const refs = [...(step.actors || []), step.tackler].filter(r => r && r.name)
    return renderTextWithPlayers(text, refs)
}

function renderTextWithPlayers(text, playerRefs = []) {
    const span = document.createElement('span')
    const segments = text.split(/(\u0001[^\u0002]*\u0002|\u0003[^\u0004]*\u0004|\u0005[^\u0006]*\u0006)/)
    for (const segment of segments) {
        if (!segment) continue
        if (segment.startsWith(MODIFIER_START)) {
            const em = document.createElement("em")
            em.textContent = segment.slice(MODIFIER_START.length, -MODIFIER_END.length)
            span.appendChild(em)
        } else if (segment.startsWith(QUALITY_START)) {
            const label = segment.slice(QUALITY_START.length, -QUALITY_END.length)
            const quality = document.createElement("span")
            quality.className = `quality-denom denom${denominationForLabel(label)}`
            quality.textContent = label
            span.appendChild(quality)
        } else if (segment.startsWith(POSITION_START)) {
            span.appendChild(positionBadgeElement(segment.slice(POSITION_START.length, -POSITION_END.length)))
        } else {
            appendLinkedText(span, segment, playerRefs)
        }
    }
    return span
}

function appendLinkedText(span, text, playerRefs) {
    let remainder = text
    let guard = 0
    while (guard++ < 50) {
        let best = null
        for (const ref of playerRefs) {
            if (!ref.name) continue
            const index = remainder.indexOf(ref.name)
            if (index !== -1 && (best === null || index < best.index)) {
                best = { index, ref }
            }
        }
        if (best === null) break
        span.appendChild(document.createTextNode(remainder.slice(0, best.index)))
        span.appendChild(createPlayerLink(best.ref))
        // The report annotates most mentions with a position; the rest fall
        // back to the collected annotations, the squad lineups, or — for
        // mentions without any id — the player's annotated name.
        let positions = null
        if (best.ref.position) {
            positions = [best.ref.position]
        } else if (best.ref.id != null && playerPositionsById[String(best.ref.id)]) {
            positions = playerPositionsById[String(best.ref.id)]
        } else if (best.ref.name) {
            positions = playerPositionsByName[normalizedPlayerName(best.ref.name)] || null
        }
        for (const position of positions || []) {
            span.appendChild(positionBadgeElement(position))
        }
        remainder = remainder.slice(best.index + best.ref.name.length)
    }
    if (remainder) span.appendChild(document.createTextNode(remainder))
    return span
}

function createPlayerLink(player) {
    const playerLink = document.createElement('a')
    playerLink.classList.add("player-name")
    playerLink.textContent = player.name
    if (player.id) {
        playerLink.href = "https://www.finalwhistle.org/en/player/" + player.id
        playerLink.target = "_blank"
        playerLink.rel = "noopener noreferrer"
    }
    return playerLink
}

const capitalizeFirst = s => s ? s[0].toUpperCase() + s.slice(1) : ""

function titleCase(str) {
    return str
        .split(" ")
        .map(w => capitalizeFirst(w))
        .join(" ")
}

function insertBR(targetElement) {
    targetElement.appendChild(document.createElement('br'))
}

/**
 * Builds the game's club flag markup (fw-flag > a > span with the flag
 * classes saved with the match record). This page is not a game page, so the
 * game's stylesheet is absent — analysis.css provides the sizing; the flag
 * artwork comes from the classes themselves.
 * @param {Object} [details] { flagClasses, nationalTeamLink } | null
 * @returns {Element|null}
 */
function clubFlagElement(details) {
    if (!details || !Array.isArray(details.flagClasses) || details.flagClasses.length === 0) return null
    const flag = document.createElement("fw-flag")
    const link = document.createElement("a")
    if (details.nationalTeamLink) {
        link.href = details.nationalTeamLink
        link.target = "_blank"
    }
    const span = document.createElement("span")
    // The game styles its flags as "flag flag-xx"; this page uses the
    // vendored flag-icons stylesheet with the equivalent "fi fi-xx" classes.
    for (const cls of details.flagClasses) {
        if (cls === "flag") span.classList.add("fi")
        else if (cls.startsWith("flag-")) span.classList.add("fi-" + cls.slice(5))
        else span.classList.add(cls)
    }
    link.appendChild(span)
    flag.appendChild(link)
    return flag
}
