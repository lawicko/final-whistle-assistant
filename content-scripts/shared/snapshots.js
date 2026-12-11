/**
 * Dated snapshots of player attributes (skills, form).
 *
 * Players train and deteriorate, so the attributes of a player are only
 * meaningful together with the date they were observed on. The player page
 * saves a snapshot on every visit; the analysis of a match picks the snapshot
 * closest to the match date.
 *
 * Record shape after migration:
 *   { id, name, ..., snapshots: [ { timestamp, skills?, form? }, ... ] }
 * where `skills` is the skills snapshot from the player page discovery and
 * `form` is { value, description } (denomination + label of the form).
 * `timestamp` is the ISO timestamp of the page visit.
 */

/**
 * Converts the legacy flat `skills`/`skillsTimestamp` fields of a player
 * record into the snapshot list, in place.
 * @param {Object} record player record from the database
 * @returns {Object} the same record
 */
export function migrateSkillsToSnapshots(record) {
    if (!record || record.snapshots || (!record.skills && !record.form)) return record
    record.snapshots = [{
        timestamp: record.skillsTimestamp || record.formTimestamp || null,
        ...(record.skills && { skills: record.skills }),
        ...(record.form && { form: record.form }),
    }]
    delete record.skills
    delete record.skillsTimestamp
    delete record.form
    delete record.formTimestamp
    return record
}

/**
 * Adds a dated snapshot with the attributes read from a player page visit.
 * A snapshot for the exact same timestamp is merged instead of duplicated.
 * @param {Object} record player record (migrated)
 * @param {Object} pageData { timestamp, skills?, form? }
 * @returns {Object} the same record
 */
export function addSkillSnapshot(record, pageData) {
    if (!record) return record
    if (!record.snapshots) record.snapshots = []
    const { timestamp, skills, form } = pageData
    if (!skills && !form) return record

    const existing = record.snapshots.find(snapshot => snapshot.timestamp === timestamp)
    if (existing) {
        if (skills) existing.skills = skills
        if (form) existing.form = form
    } else {
        const snapshot = { timestamp }
        if (skills) snapshot.skills = skills
        if (form) snapshot.form = form
        record.snapshots.push(snapshot)
    }
    record.snapshots.sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)))
    return record
}

function closestEntryFor(snapshots, targetTime, field) {
    // An entry without a parsable timestamp is undated (e.g. a legacy flat
    // record with no skillsTimestamp): it only wins when there is no target
    // date or no dated entry at all.
    const UNDATED_DISTANCE = Number.MAX_SAFE_INTEGER / 2
    let best = null
    let bestDistance = Infinity
    for (const snapshot of snapshots) {
        if (!snapshot[field]) continue
        const time = snapshot.timestamp == null ? NaN : Date.parse(snapshot.timestamp)
        let distance
        if (Number.isNaN(time)) {
            if (!Number.isNaN(targetTime)) continue
            distance = UNDATED_DISTANCE
        } else if (Number.isNaN(targetTime)) {
            distance = -time // latest wins when there is no target date
        } else {
            distance = Math.abs(time - targetTime)
        }
        if (distance < bestDistance) {
            bestDistance = distance
            best = snapshot
        }
    }
    return best
}

/**
 * Picks, per attribute, the snapshot closest to the given date.
 * @param {Object} record player record (migrated); flat legacy skills are
 *   tolerated and treated as a single undated snapshot
 * @param {String} dateIso target date (the match date), ISO or parseable
 * @returns {Object|null} { skills, form, timestamp, formTimestamp } where
 *   `timestamp` is the date of the skills snapshot; null when the record has
 *   no snapshots at all
 */
export function snapshotForDate(record, dateIso) {
    if (!record) return null
    const snapshots = record.snapshots
        || (record.skills || record.form
            ? [{
                timestamp: record.skillsTimestamp || record.formTimestamp || null,
                ...(record.skills && { skills: record.skills }),
                ...(record.form && { form: record.form }),
            }]
            : [])
    if (snapshots.length === 0) return null

    const targetTime = dateIso ? Date.parse(dateIso) : NaN
    const skillsEntry = closestEntryFor(snapshots, targetTime, "skills")
    const formEntry = closestEntryFor(snapshots, targetTime, "form")
    if (!skillsEntry && !formEntry) return null

    return {
        skills: skillsEntry ? skillsEntry.skills : null,
        form: formEntry ? formEntry.form : null,
        timestamp: skillsEntry ? skillsEntry.timestamp : null,
        formTimestamp: formEntry ? formEntry.timestamp : null,
    }
}
