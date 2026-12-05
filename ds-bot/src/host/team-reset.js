// The team reset: a full backup of the Bot data folder, checked file by file, then the
// product's own delete paths for every Bot, group chat, goal and work ticket, and a fresh
// first Anbot. A mismatch stops the reset before anything is deleted.
import { cp, lstat, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

export async function countTree(root) {
  let files = 0
  let bytes = 0
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(path)
        continue
      }
      // Symlinks count as the files they are; cp copies them as links, not targets.
      const stat = await lstat(path)
      files += 1
      bytes += stat.size
    }
  }
  await walk(root)
  return { files, bytes }
}

const backupStamp = (date = new Date()) => date.toISOString().replace(/[:.]/g, '-')

// Copies `home` to its sibling `<name>-backup-<timestamp>` and returns only when the copy
// holds the same number of files and bytes. The copy is never forced over an existing
// path, so a second reset cannot replace the first backup.
export async function backupHome(home, { copy = cp, now = () => new Date() } = {}) {
  if (typeof home !== 'string' || home === '') {
    throw Object.assign(new Error('There is no Bot data folder to back up.'), { code: 'bot/reset-backup' })
  }
  const parent = dirname(home)
  const base = `${basename(home)}-backup-${backupStamp(now())}`
  let target = join(parent, base)
  for (let suffix = 2; existsSync(target); suffix += 1) {
    if (suffix > 1000) {
      throw Object.assign(new Error(`Could not find a free backup folder beside ${home}.`), { code: 'bot/reset-backup' })
    }
    target = join(parent, `${base}-${suffix}`)
  }
  await copy(home, target, { recursive: true, force: false, errorOnExist: true, dereference: false })
  const source = await countTree(home)
  const copied = await countTree(target)
  if (source.files !== copied.files || source.bytes !== copied.bytes) {
    throw Object.assign(
      new Error(`The backup at ${target} does not match the data folder: ${copied.files} files and ${copied.bytes} bytes copied, ${source.files} files and ${source.bytes} bytes in the folder. Nothing was deleted.`),
      { code: 'bot/reset-backup-mismatch', details: { source, copied, target } },
    )
  }
  return { path: target, files: copied.files, bytes: copied.bytes }
}

export function install(rt) {
  const state = rt.state
  let running

  const goalCount = () => Object.values(state.rooms ?? {}).reduce((count, room) => {
    if (room === null || typeof room !== 'object') return count
    return count + (room.goal === undefined ? 0 : 1) + (Array.isArray(room.pastGoals) ? room.pastGoals.length : 0)
  }, 0)

  async function reset() {
    const readOnly = rt.readOnly()
    if (readOnly !== undefined) throw Object.assign(new Error(readOnly), { code: 'bot/read-only' })
    const at = Date.now()
    // Counted before the list is touched: the result names what this reset removed.
    const deleted = {
      bots: Object.keys(state.bots ?? {}).length,
      groups: Object.keys(state.rooms ?? {}).length,
      goals: goalCount(),
      works: Object.keys(state.works ?? {}).length,
    }
    const backup = await backupHome(rt.home)
    // Rooms first: their sessions and goals go with them, and the Bot delete does not
    // then have to touch them. Works next, so no work outlives the Bots that held it.
    for (const id of Object.keys(state.rooms ?? {})) await rt.deleteRoom(id)
    await rt.resetWorks?.()
    for (const id of Object.keys(state.bots ?? {})) await rt.deleteBot(id, { allowMain: true })
    await rt.bootstrap()
    const record = { at, backup: backup.path, files: backup.files, bytes: backup.bytes, deleted }
    state.teamReset = record
    await rt.save({ required: true })
    return record
  }

  // Two requests at once make one reset, not two copies and two sets of deletes.
  rt.resetTeam = () => {
    running ??= reset().finally(() => { running = undefined })
    return running
  }
}
