import { getDB } from './schema.js'

export async function getMeta(key) {
  const db = await getDB()
  const row = await db.get('meta', key)
  return row ? row.value : undefined
}

export async function setMeta(key, value) {
  const db = await getDB()
  await db.put('meta', { key, value })
}

// AIRTRACE-FIX: getMeta-then-setMeta as two separate calls is NOT safe for
// a read-modify-write (e.g. appending to importHistory) - confirmed live as
// real, permanent data loss, not just a theoretical race: a night's detail
// was genuinely imported and persisted, yet every importHistory entry for
// that period said "0 nights added." A module-level in-flight guard inside
// one page (see onedrive/autoSync.js) only protects against two calls
// racing within the SAME page load - it does nothing for two separate app
// opens (the realistic trigger: reopening the app a few minutes apart while
// an earlier sync is still mid-fetch), where each page has its own fresh
// JS state and no visibility into the other's in-flight work. Doing the
// read and the write inside one IndexedDB transaction closes this for real:
// the browser queues/serializes transactions on the same store even across
// different tabs/page instances of the same origin, so a second caller's
// read is guaranteed to see the first caller's already-committed write,
// never a stale copy.
export async function updateMeta(key, updater) {
  const db = await getDB()
  const tx = db.transaction('meta', 'readwrite')
  const existing = await tx.store.get(key)
  const nextValue = updater(existing ? existing.value : undefined)
  await tx.store.put({ key, value: nextValue })
  await tx.done
  return nextValue
}

// Every meta row as-is ({ key, value } objects) — used by backup export
// so a newly-added meta key (themeMode, say) is included automatically,
// with no hardcoded key list to keep in sync.
export async function getAllMeta() {
  const db = await getDB()
  return db.getAll('meta')
}
