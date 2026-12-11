import Dexie from "dexie"

let database

export function getDB() {
  return database
}

export function setDB(newDb) {
  database = newDb
}

export function initDB(context) {
  const db = new Dexie("FinalWhistleAssistant")
  db.version(2).stores({
    // all expected fields: id, teamId, name, position, rating, talent, personalities, hiddenSkills, specialTalents, injuries, minutesPlayed
    players: "id, teamId, position, rating, talent",
    // all expected fields: id, date, homeTeam, awayTeam, tactics, startingLineups, finishingLineups
    matches: "id, date, competition, homeTeamID, homeTeamName, awayTeamID, awayTeamName",
    // settings
    settings: "category",
    // participation table, expected fields minutesPlayed, injury, goals, cards
    matchPlayers: "[matchId+playerId], matchId, playerId, teamId"
  }).upgrade(async tx => {
    console.info("🗄️ Migrating to version 2")
    const matches = await tx.table("matches").toArray()
    const rows = []
    function getMatchPlayer(matchId, teamId, player) {
      let mPlayer = { matchId: matchId, playerId: player.id, teamId: teamId, name: player.name, minutesPlayed: parseInt(player.minutes) }
      if (player.injury) mPlayer["injury"] = player.injury
      return mPlayer
    }

    for (const m of matches) {
      if (!m.finishingLineups) continue
      for (const p of m.finishingLineups.home) {
        let mPlayer = getMatchPlayer(m.id, m.homeTeamID, p)
        rows.push(mPlayer)
      }
      for (const p of m.finishingLineups.away) {
        let mPlayer = getMatchPlayer(m.id, m.awayTeamID, p)
        rows.push(mPlayer)
      }
    }

    await tx.table("matchPlayers").bulkAdd(rows)
    console.info("🗄️ Migration to version 2 finished")
  })

  db.version(3).stores({
    // Snapshot system: player skills and form moved from flat fields to the
    // dated `snapshots` list; the index schema itself is unchanged.
    players: "id, teamId, position, rating, talent",
  }).upgrade(async tx => {
    console.info("🗄️ Migrating to version 3 (skill snapshots)")
    const players = await tx.table("players").toArray()
    const updated = []
    for (const player of players) {
      if (player.skills && !player.snapshots) {
        player.snapshots = [{ timestamp: player.skillsTimestamp || null, skills: player.skills }]
        delete player.skills
        delete player.skillsTimestamp
        updated.push(player)
      }
    }
    if (updated.length > 0) {
      await tx.table("players").bulkPut(updated)
    }
    console.info(`🗄️ Migration to version 3 finished (${updated.length} players migrated)`)
  })

  db.on("blocked", ev => {
    console.warn("Database open is blocked by another connection", ev);
  })

  db.on("close", () => console.info("🗄️ Database was closed"));

  db.on("ready", (vipDB) => { console.info("🗄️ Database ready"); });

  database = db
  console.info("🗄️ initDB:", context)
}