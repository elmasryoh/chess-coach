import { db, getMeta, setMeta } from './db'
import type { Game, Result, Settings, TimeClass } from './types'

const API = 'https://api.chess.com/pub'
const DRAWS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'])

interface ApiPlayer {
  username: string
  rating: number
  result: string
}
interface ApiGame {
  url: string
  pgn?: string
  time_control: string
  end_time: number
  time_class?: string
  rules: string
  eco?: string
  white: ApiPlayer
  black: ApiPlayer
}

// Serial requests only: chess.com allows unlimited serial requests but may rate-limit parallel ones.
async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { Accept: 'application/json' } })
  if (res.status === 404) throw new Error('Player not found on chess.com')
  if (res.status === 429) throw new Error('chess.com asked us to slow down. Try again in a minute.')
  if (!res.ok) throw new Error(`chess.com returned ${res.status}`)
  return res.json() as Promise<T>
}

function timeClassOf(g: ApiGame): TimeClass {
  if (g.time_class === 'bullet' || g.time_class === 'blitz' || g.time_class === 'rapid' || g.time_class === 'daily') {
    return g.time_class
  }
  if (g.time_control.includes('/')) return 'daily'
  const [base, inc] = g.time_control.split('+').map(Number)
  const est = base + 40 * (inc || 0)
  if (est < 180) return 'bullet'
  if (est < 600) return 'blitz'
  return 'rapid'
}

export function openingName(ecoUrl?: string): string {
  if (!ecoUrl) return 'Unknown opening'
  const slug = decodeURIComponent(ecoUrl.split('/').pop() || '')
  const words: string[] = []
  for (const w of slug.split('-')) {
    if (/^\d/.test(w)) break
    words.push(w)
  }
  return words.join(' ') || 'Unknown opening'
}

function toGame(g: ApiGame, username: string): Game | null {
  if (g.rules !== 'chess' || !g.pgn) return null
  const me = username.toLowerCase()
  const isWhite = g.white.username.toLowerCase() === me
  const user = isWhite ? g.white : g.black
  const opp = isWhite ? g.black : g.white
  const result: Result = user.result === 'win' ? 'win' : DRAWS.has(user.result) ? 'draw' : 'loss'
  const ecoTag = /\[ECO "([^"]+)"\]/.exec(g.pgn)?.[1] ?? ''
  return {
    id: g.url,
    url: g.url,
    endTime: g.end_time,
    timeClass: timeClassOf(g),
    timeControl: g.time_control,
    pgn: g.pgn,
    userColor: isWhite ? 'w' : 'b',
    result,
    userRating: user.rating,
    oppName: opp.username,
    oppRating: opp.rating,
    opening: openingName(g.eco),
    eco: ecoTag,
  }
}

export interface SyncResult {
  added: number
  lastGameEnd?: number
}

/** The account's exact username if it exists on chess.com, otherwise null. */
export async function findPlayer(username: string): Promise<string | null> {
  const res = await fetch(`${API}/player/${encodeURIComponent(username.trim().toLowerCase())}`, { headers: { Accept: 'application/json' } })
  if (res.status === 404 || res.status === 410) return null
  if (!res.ok) throw new Error(`chess.com returned ${res.status}`)
  const p = (await res.json()) as { username?: string }
  return p.username ?? username.trim()
}

/**
 * First sync walks back month by month until maxGames games of the chosen time classes are stored.
 * Later syncs only fetch the current month (and last month around a month change).
 */
export async function syncGames(settings: Settings, onStatus?: (s: string) => void): Promise<SyncResult> {
  const user = settings.username.trim().toLowerCase()
  if (!user) throw new Error('Set your chess.com username in Settings')
  const syncedUser = await getMeta<string>('syncedUser', '')
  if (syncedUser && syncedUser !== user) {
    // Different account: start fresh so stats are not mixed.
    await db.transaction('rw', [db.games, db.analyses, db.cards, db.attempts], async () => {
      await Promise.all([db.games.clear(), db.analyses.clear(), db.cards.clear(), db.attempts.clear()])
    })
  }

  onStatus?.('Checking chess.com…')
  const { archives } = await getJson<{ archives: string[] }>(`${API}/player/${user}/games/archives`)
  const firstSync = !(await getMeta<boolean>('initialSyncDone', false)) || syncedUser !== user
  const months = [...archives].reverse()
  const toFetch = firstSync ? months : months.slice(0, 2)

  let added = 0
  let kept = firstSync ? 0 : await db.games.count()
  for (const monthUrl of toFetch) {
    onStatus?.(`Fetching ${monthUrl.split('/').slice(-2).join('-')}…`)
    const { games } = await getJson<{ games: ApiGame[] }>(monthUrl)
    const parsed = games
      .map((g) => toGame(g, user))
      .filter((g): g is Game => !!g && settings.timeClasses.includes(g.timeClass))
    const existing = new Set((await db.games.bulkGet(parsed.map((g) => g.id))).filter(Boolean).map((g) => g!.id))
    const fresh = parsed.filter((g) => !existing.has(g.id))
    if (fresh.length) await db.games.bulkPut(fresh)
    added += fresh.length
    kept += firstSync ? parsed.length : 0
    if (firstSync && kept >= settings.maxGames) break
  }

  await setMeta('syncedUser', user)
  await setMeta('initialSyncDone', true)
  await setMeta('lastSync', Date.now())
  const newest = await db.games.orderBy('endTime').last()
  onStatus?.('')
  return { added, lastGameEnd: newest?.endTime }
}
