if (typeof browser == "undefined") {
    // Chrome does not support the browser namespace yet.
    globalThis.browser = chrome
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

        applyTheme(analysisData.theme)
        renderAnalysis(analysisData)
    }
})

/**
 * Applies the theme colors probed from the game page (the site supports
 * several themes), falling back to the static stylesheet when absent.
 */
function applyTheme(theme) {
    if (!theme || (!theme.background && !theme.color && !theme.link)) return
    document.getElementById("theme-overrides")?.remove()
    const style = document.createElement('style')
    style.id = "theme-overrides"
    style.textContent = [
        theme.background ? `body { background-color: ${theme.background}; }` : null,
        theme.color ? `body { color: ${theme.color}; }` : null,
        theme.link ? `a { color: ${theme.link}; }` : null,
    ].filter(Boolean).join("\n")
    document.head.appendChild(style)
}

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

    renderPerformanceTab(performancePane, analysisData.performance, analysisData.teamDetails)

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

function eventPlayerNames(event) {
    const names = new Set()
    const collect = (ref) => {
        if (!ref) return
        if (ref.name) names.add(ref.name)
        if (ref.playerIn?.name) names.add(ref.playerIn.name)
        if (ref.playerOut?.name) names.add(ref.playerOut.name)
        if (ref.playerA?.name) names.add(ref.playerA.name)
        if (ref.playerB?.name) names.add(ref.playerB.name)
        if (ref.player?.name) names.add(ref.player.name)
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
    summary.appendChild(document.createTextNode(` — ${outcomeLabel(event.outcome)}`))
    const resolution = describeResolution(event)
    if (resolution) {
        summary.appendChild(document.createTextNode(` — ${resolution}`))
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
            stepLine.classList.add("ma-step")
            phaseElement.appendChild(stepLine)
            insertBR(phaseElement)
        }
        details.appendChild(phaseElement)
    }

    return details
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
    MISSED: "missed wide",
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
 * Performance tab: one expandable entry per player, grouped by team. The
 * entry summary shows the overall over/on-par/under counts; expanding lists
 * the individual action types with the responsible skill and form modifier.
 * Players judged on textual approximations (hidden skills) are marked, since
 * those verdicts are less precise than judgments based on exact numbers.
 * Every lineup player is listed; those without judged actions show a 0
 * marker, and those without skill data say so explicitly.
 */
function renderPerformanceTab(pane, performance, teamDetails = null) {
    pane.replaceChildren()

    const heading = document.createElement('h2')
    heading.textContent = "Over/underperformance"
    pane.appendChild(heading)

    if (!performance || performance.length === 0) {
        const hint = document.createElement('span')
        hint.textContent = "No skill data in the database yet — open the player pages to collect skills, then re-analyze the match."
        pane.appendChild(hint)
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

        for (const player of judged) {
            pane.appendChild(renderPlayerPerformance(player))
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
 * One expandable per-player entry: summary with the overall counts, action
 * rows with the responsible skill and form modifier when expanded. The
 * summary carries the used snapshot dates as a hover tooltip. Players
 * without any judged action show a 0 marker instead of an action table.
 */
function renderPlayerPerformance(player) {
    const actions = Object.values(player.actions)
        .sort((a, b) =>
            (b.over + b.expected + b.under) - (a.over + a.expected + a.under))

    const details = document.createElement('details')
    details.className = "performancePlayer"
    details.title = snapshotTooltip(player)

    const summary = document.createElement('summary')
    const summaryParts = actions.length > 0 ? [
        playerLabel(player),
        `${player.totals.over} over`,
        `${player.totals.expected} on par`,
        `${player.totals.under} under`,
    ] : [playerLabel(player), "0 actions in the report"]
    if (player.totals.approx > 0) {
        summaryParts.push(`${player.totals.approx} from approximations`)
    }
    summary.textContent = summaryParts.join(" — ")
    details.appendChild(summary)

    if (actions.length === 0) {
        return details
    }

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
        row.insertCell().textContent = skillLabel(action)
        row.insertCell().textContent = action.over
        row.insertCell().textContent = action.expected
        row.insertCell().textContent = action.under
        row.insertCell().textContent = (action.evaluations || []).join(", ")
    }
    details.appendChild(table)
    return details
}

function playerLabel(player) {
    let label = player.name || player.id
    if (player.positions && player.positions.length > 0) {
        label += ` (${player.positions.join("/")})`
    }
    return label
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
    if (hasExact) {
        // Effective value first, base + form modifier in brackets, e.g.
        // "Ball Control 51 (49+2 from good form)".
        label = `${action.skill} ${action.skillEffective != null ? action.skillEffective : action.skillValue}`
    } else if (action.skillApprox) {
        label = `${action.skill} ~${action.skillEffectiveApprox || action.skillApprox}`
    } else {
        label = action.skill
    }
    if (action.form) {
        const base = hasExact ? String(action.skillValue) : `~${action.skillApprox}`
        const sign = action.formModifier >= 0 ? "+" : ""
        label += ` (${base}${sign}${action.formModifier} from ${action.form} form)`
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

function shotDescription(step, phaseType) {
    const quality = step.quality ? `${step.quality} ` : ""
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
            return `scored by ${found.step.actor?.name || "?"} (${shotDescription(found.step, found.phase.type)})`
        }
        case "SAVED":
        case "CAUGHT": {
            const found = lastStepOfKind(event, "GK_EFFORT")
            return found ? `${event.outcome === "CAUGHT" ? "caught" : "saved"} by ${found.step.actor?.name || "?"}` : null
        }
        case "CLEARED":
        case "CORNER_CONCEDED": {
            const clearance = lastStepOfKind(event, "CLEARANCE")
            if (clearance) {
                const zone = phaseZoneLabels[clearance.phase.type]
                return `cleared by ${clearance.step.actor?.name || "?"}${zone ? ` (${zone})` : ""}`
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
        case "ORDER":
            return describeOrder(event)
        case "TIRED":
            return `${event.player?.name || "?"} looks tired.`
        case "VERY_TIRED":
            return `${event.player?.name || "?"} looks very tired.`
        case "INJURY":
            return `${event.player?.name || "?"} has suffered a ${event.severity || "light"} injury.`
        case "INJURY_ESCALATION":
            return `${event.player?.name || "?"}'s minor injury has escalated to a more serious condition.`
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
    POSITION_MOVE: (e) => `${e.player?.name || "?"} was moved to ${e.newPosition}`,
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
    return verb ? `Issued order — ${verb(event)}.` : `Issued order (${event.orderType}).`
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
    const q = (label) => label ? ` [${label}]` : ""

    switch (step.kind) {
        case "PASS":
            return `${name0} attempted ${step.passTypes?.join(" ") || ""}${q(step.quality)} pass to ${name1}`
        case "RECEPTION":
            return `${name0} made${q(step.quality)} reception${step.controlled ? " and took control of the ball" : ""}`
        case "TACKLE":
            return `${name0} made${q(step.quality)} tackle`
        case "ASSISTANCE":
            return `${name0} got${q(step.quality)} assistance, and was ${step.positioning}`
        case "CONTROL":
            if (step.pressured) return `${name0} was pressured to make a rushed play`
            if (step.considered) return `${name0} considered his options`
            return `${name0} ${step.close ? "was close and " : ""}took control of the ball`
        case "DRIBBLE":
            return `${name0} made${q(step.quality)} dribble${step.controlled ? " and took control of the ball" : `, ${name1} made tackle`}`
        case "SHOT":
            if (step.angleOnly) {
                if (step.penalty) return `${name0} is preparing for penalty kick`
                if (step.oneOnOne) return `${name0} has one on one with the keeper`
                return `${name0} has a${q(step.angle)} angle`
            }
            return `${name0} made${q(step.quality)} ${step.variant && step.variant !== "normal" ? step.variant + " " : ""}shot`
        case "GK_EFFORT":
            if (step.pressured) return `${name0} is under a lot of pressure right now`
            return `${name0} was ${step.positioning}, and made${q(step.quality)} effort to prevent goal`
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
            return `The ${step.what} was blocked by the opponent player!`
        case "FREE_BALL":
            return `The ball is now free!`
        case "FOUL":
            return `${name0} committed a foul`
        case "CARD":
            return `${name0} was handed a ${step.card} card by the referee`
        case "INJURY":
            return `${name0} has suffered a ${step.severity} injury`
        case "OFFSIDE_TRAP":
            return `Offside trap was attempted by the defense team.`
        case "OFFSIDE_FLAG":
            return `Assistant referee signaled the offside flag.`
        case "UNFAVORED_REQUEST":
            return `${name0} was requested to send unfavored ${step.passTypes?.join(" ") || ""} pass`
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
    const text = describeStep(step)
    const refs = [...(step.actors || [])].filter(r => r && r.name)
    return renderTextWithPlayers(text, refs)
}

function renderTextWithPlayers(text, playerRefs = []) {
    const span = document.createElement('span')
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
        remainder = remainder.slice(best.index + best.ref.name.length)
    }
    if (remainder) span.appendChild(document.createTextNode(remainder))
    return span
}

function createPlayerLink(player) {
    const playerLink = document.createElement('a')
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
