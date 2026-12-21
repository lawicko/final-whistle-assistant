import * as utils from '../core/utils.js'
import * as db from '../database/db_access.js'
import { snapshotForDate } from './snapshots.js'

/**
 * Progress of the data gathered for a match, in 25% steps:
 * 25  basic match data (tactics, starting lineups)
 * 50  + finishing lineups
 * 75  + full match report
 * 100 + every match-day squad player has a skills and form snapshot at the
 *      match date, so the analyzer can reproduce the exact match-day
 *      judgments. Player records are only fetched once the match reaches
 *      75%, so incomplete matches stay cheap to check.
 * @param {Object} matchDataFromStorage match record from the database
 * @returns {Promise<Number>} progress 0-100
 */
export async function calculateDataGatheringProgressForMatch(matchDataFromStorage) {
    let progress = 0
    if (
        matchDataFromStorage.tactics &&
        !utils.isEmpty(matchDataFromStorage.tactics) &&
        matchDataFromStorage.startingLineups &&
        !utils.isEmpty(matchDataFromStorage.startingLineups) &&
        matchDataFromStorage.startingLineups["home"] &&
        !utils.isEmpty(matchDataFromStorage.startingLineups["home"]) &&
        matchDataFromStorage.startingLineups["away"] &&
        !utils.isEmpty(matchDataFromStorage.startingLineups["away"])
    ) {
        progress += 25
    } else {
        return progress
    }

    if (
        matchDataFromStorage.finishingLineups &&
        !utils.isEmpty(matchDataFromStorage.finishingLineups) &&
        matchDataFromStorage.finishingLineups["home"] &&
        !utils.isEmpty(matchDataFromStorage.finishingLineups["home"]) &&
        matchDataFromStorage.finishingLineups["away"] &&
        !utils.isEmpty(matchDataFromStorage.finishingLineups["away"])
    ) {
        progress += 25
    } else {
        return progress
    }

    if (matchDataFromStorage.report) {
        progress += 25
    } else {
        return progress
    }

    if (await hasCompleteMatchDayPlayerProfiles(matchDataFromStorage)) {
        progress += 25
    }

    return progress
}

/**
 * Every player of the match day squads (starting and finishing lineups) has
 * a usable snapshot at the match date: skills and form present, which is what
 * the analyzer needs to judge their actions. Same completeness rule as the
 * missing-skills popup. Players without a linked profile id are skipped.
 * @param {Object} matchData match record from the database
 * @returns {Promise<Boolean>}
 */
async function hasCompleteMatchDayPlayerProfiles(matchData) {
    const ids = new Set()
    for (const key of ["startingLineups", "finishingLineups"]) {
        for (const team of ["home", "away"]) {
            for (const player of matchData[key]?.[team] || []) {
                if (player?.id != null) ids.add(String(player.id))
            }
        }
    }
    if (ids.size === 0) return false

    const records = await db.bulkGetPlayers([...ids]) || []
    const recordById = new Map(records.filter(Boolean).map(record => [String(record.id), record]))
    for (const id of ids) {
        const snapshot = snapshotForDate(recordById.get(id), matchData.date)
        const hasSkills = Boolean(snapshot?.skills && Object.keys(snapshot.skills).length > 0)
        if (!hasSkills || !snapshot?.form) return false
    }
    return true
}

export function createProgressDot(value) {
    if (value > 100) {
        throw new Error("Values > 100 are invalid")
    }
    const span = document.createElement('span');
    span.classList.add("final-whistle-assistant-played-match-indicator")

    let tooltipText = "Final Whistle Assistant has no data for this match."
    let fillColor = 'rgb(184, 165, 182)'
    if (value >= 25 && value < 50) {
        fillColor = "red"
        tooltipText = "Final Whistle Assistant only has the basic data for this match, like tactics and starting lineups. It still needs finishing lineups for injuries and minutes played information, statistics and full match report."
    } else if (value >= 50 && value < 75) {
        fillColor = "orange"
        tooltipText = "Final Whistle Assistant has some data for this match like tactics, starting and finishing lineups as well as injury and minutes played information for each player taking part. Only statistics and the full match report are missing."
    } else if (value >= 75 && value < 100) {
        fillColor = "yellow"
        tooltipText = "Final Whistle Assistant has most data for this match, including the full match report. Only the match-day player profiles (skills and form) are missing."
    } else if (value === 100) {
        fillColor = "green"
        tooltipText = "Final Whistle Assistant has all possible data for this match, including the full match report and the match-day player profiles (skills and form)."
    }
    span.style.background = `conic-gradient(${fillColor} 0% ${value}%, rgb(184, 165, 182) ${value}% 100%)`;
    span.title = tooltipText

    return span;
}