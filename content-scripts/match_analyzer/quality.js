/**
 * Exact quality scales for the match analyzer, per the game documentation.
 * See match-analyzer-guide/refactoring-plan.md appendix.
 */

// Skills, form, experience and other evaluation scale.
// Rank = index in this array (higher is better).
export const SKILL_BANDS = [
    { shortLabel: "awf", label: "awful", low: 0, high: 14 },
    { shortLabel: "poor", label: "poor", low: 15, high: 29 },
    { shortLabel: "weak", label: "weak", low: 30, high: 39 },
    { shortLabel: "dec", label: "decent", low: 40, high: 49 },
    { shortLabel: "good", label: "good", low: 50, high: 59 },
    { shortLabel: "exc", label: "excellent", low: 60, high: 69 },
    { shortLabel: "sup", label: "superb", low: 70, high: 79 },
    { shortLabel: "bri", label: "brilliant", low: 80, high: 89 },
    { shortLabel: "awe", label: "awesome", low: 90, high: 100 },
]

// Match report action quality scale (superset of the skill scale).
// Bands with beyondSkill=true cannot be produced by raw skill alone (tops out at 100).
export const REPORT_BANDS = [
    { label: "awful", low: 0, high: 14 },
    { label: "poor", low: 15, high: 29 },
    { label: "weak", low: 30, high: 39 },
    { label: "decent", low: 40, high: 49 },
    { label: "good", low: 50, high: 59 },
    { label: "excellent", low: 60, high: 69 },
    { label: "superb", low: 70, high: 79 },
    { label: "brilliant", low: 80, high: 89 },
    { label: "awesome", low: 90, high: 99 },
    { label: "masterful", low: 100, high: 109, beyondSkill: true },
    { label: "unbelievable", low: 110, high: 119, beyondSkill: true },
    { label: "legendary", low: 120, high: null, beyondSkill: true },
]

// Outfielder positioning, best to worst.
export const OUTFIELD_POSITIONING = [
    "in perfect position",
    "ready",
    "in decent position",
    "close",
    "out of position",
]

// Goalkeeper positioning, best to worst.
export const GOALKEEPER_POSITIONING = [
    "in perfect spot",
    "on the right spot",
    "ready",
    "in decent spot",
    "hesitant",
    "fooled",
    "totally in the wrong position",
]

/**
 * @param {Number} value exact skill value, e.g. 56
 * @returns {Object|null} the skill band containing the value, e.g. {shortLabel: "good", ...}
 */
export function skillBandForValue(value) {
    if (typeof value !== "number" || Number.isNaN(value)) {
        return null
    }
    return SKILL_BANDS.find(band => value >= band.low && value <= band.high) || null
}

/**
 * @param {String} label quality label as printed in the match report, e.g. "excellent"
 * @returns {Object|null} the report band with this label
 */
export function reportBandForLabel(label) {
    if (!label) {
        return null
    }
    const normalized = label.trim().toLowerCase()
    return REPORT_BANDS.find(band => band.label === normalized) || null
}

/**
 * Difference in ranks between the quality shown in the report and the player's skill.
 * Positive = overperformance, negative = underperformance, 0 = as expected.
 * @param {Object|null} skillBand result of skillBandForValue for the relevant skill
 * @param {Object|null} reportBand result of reportBandForLabel for the action quality
 * @returns {Number|null} null when either band is unknown
 */
export function performanceDifference(skillBand, reportBand) {
    if (!skillBand || !reportBand) {
        return null
    }
    return REPORT_BANDS.indexOf(reportBand) - SKILL_BANDS.indexOf(skillBand)
}

/**
 * @param {String} label positioning text from the report, e.g. "ready"
 * @param {String} kind "outfield" or "goalkeeper"
 * @returns {Number|null} rank, 1 = best; null when unknown for that kind
 */
export function positioningRank(label, kind) {
    if (!label) {
        return null
    }
    const normalized = label.trim().toLowerCase().replace(/\s+/g, " ")
    const scale = kind === "goalkeeper" ? GOALKEEPER_POSITIONING : OUTFIELD_POSITIONING
    const index = scale.indexOf(normalized)
    return index === -1 ? null : index + 1
}
