import Dexie, { type EntityTable } from 'dexie'
import type { Analysis, Attempt, Card, Game, Settings } from './types'
import { DEFAULT_SETTINGS } from './types'

interface MetaRow {
  key: string
  value: unknown
}

export const db = new Dexie('chess-coach') as Dexie & {
  games: EntityTable<Game, 'id'>
  analyses: EntityTable<Analysis, 'gameId'>
  cards: EntityTable<Card, 'id'>
  attempts: EntityTable<Attempt, 'id'>
  meta: EntityTable<MetaRow, 'key'>
}

db.version(1).stores({
  games: 'id, endTime, timeClass',
  analyses: 'gameId',
  cards: 'id, kind, due',
  attempts: '++id, cardId, kind, at',
  meta: 'key',
})

export async function getMeta<T>(key: string, fallback: T): Promise<T> {
  const row = await db.meta.get(key)
  return row ? (row.value as T) : fallback
}

export async function setMeta(key: string, value: unknown) {
  await db.meta.put({ key, value })
}

export async function getSettings(): Promise<Settings> {
  const saved = await getMeta<Partial<Settings>>('settings', {})
  // Someone who already synced but never pressed Save keeps the account they synced.
  const username = saved.username || (await getMeta<string>('syncedUser', ''))
  return { ...DEFAULT_SETTINGS, ...saved, username }
}

export async function saveSettings(s: Settings) {
  await setMeta('settings', s)
}

/** Games of the chosen time classes, newest first. */
export async function recentGames(classes: string[], limit = 100000): Promise<Game[]> {
  const all = await db.games.orderBy('endTime').reverse().toArray()
  return all.filter((g) => classes.includes(g.timeClass)).slice(0, limit)
}

export async function exportAll() {
  return {
    exportedAt: new Date().toISOString(),
    games: await db.games.toArray(),
    analyses: await db.analyses.toArray(),
    cards: await db.cards.toArray(),
    attempts: await db.attempts.toArray(),
    // Your API key stays out of backup files.
    meta: (await db.meta.toArray()).filter((r) => r.key !== 'anthropicKey'),
  }
}

export async function importAll(data: Awaited<ReturnType<typeof exportAll>>) {
  await db.transaction('rw', [db.games, db.analyses, db.cards, db.attempts, db.meta], async () => {
    await db.games.bulkPut(data.games)
    await db.analyses.bulkPut(data.analyses)
    await db.cards.bulkPut(data.cards)
    await db.attempts.bulkPut(data.attempts)
    await db.meta.bulkPut(data.meta)
  })
}
