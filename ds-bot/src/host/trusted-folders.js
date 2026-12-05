// Folders the user has approved as working folders. Their `.anbot/` files (workflow
// definitions today) load only when the folder is one of these. The list lives in the
// team file, so it is local data and never enters a repository.
import { isAbsolute, resolve } from 'node:path'

export const folderKey = (folder) => {
  if (typeof folder !== 'string' || folder.trim() === '' || !isAbsolute(folder)) return undefined
  return resolve(folder)
}

export function trustedFoldersOf(state) {
  if (!Array.isArray(state?.trustedFolders)) return []
  return state.trustedFolders.filter(folder => folderKey(folder) !== undefined)
}

export function isTrustedFolder(state, folder) {
  const key = folderKey(folder)
  if (key === undefined) return false
  return trustedFoldersOf(state).some(entry => folderKey(entry) === key)
}

// Records the folder and returns whether the list changed; the caller saves.
export function trustFolder(state, folder) {
  const key = folderKey(folder)
  if (key === undefined) return false
  if (!Array.isArray(state.trustedFolders)) state.trustedFolders = []
  if (state.trustedFolders.some(entry => folderKey(entry) === key)) return false
  state.trustedFolders.push(key)
  return true
}
