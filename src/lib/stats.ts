import { db } from './db'
import { SUMMARY_VERSION, summarise } from './summary'
import type { Analysis, Game, Moment, Phase, Theme } from './types'

export interface GameWithAnalysis {
  game: Game
  analysis?: Analysis
}

export async function withAnalyses(games: Game[]): Promise<GameWithAnalysis[]> {
  const as = await db.analyses.bulkGet(games.map((g) => g.id))
  return games.map((game, i) => ({ game, analysis: as[i] ?? undefined }))
}

/** Writes and saves summaries for analysed games that have none yet (or an older version). Uses the saved analysis only. */
export async function ensureSummaries(rows: GameWithAnalysis[]): Promise<GameWithAnalysis[]> {
  const stale = rows.filter((r) => r.analysis && r.analysis.summary?.version !== SUMMARY_VERSION)
  if (!stale.length) return rows
  for (const r of stale) r.analysis = { ...r.analysis!, summary: summarise(r.game, r.analysis!) }
  await db.analyses.bulkPut(stale.map((r) => r.analysis!))
  return rows
}

export interface Report {
  games: number
  analysed: number
  wins: number
  draws: number
  losses: number
  avgAccuracy: number
  mistakesPerGame: number
  blundersPerGame: number
  byPhase: Record<Phase, number>
  byTheme: { theme: Theme; count: number; games: number }[]
  timeTroubleShare: number // share of mistakes+blunders made in time trouble
  byPiece: { piece: string; count: number }[]
}

export function userMistakes(a: Analysis | undefined, minSeverity: 'inaccuracy' | 'mistake' = 'mistake'): Moment[] {
  if (!a) return []
  return a.moments.filter((m) => m.kind === 'mistake' && (minSeverity === 'inaccuracy' || m.severity !== 'inaccuracy'))
}

export function buildReport(rows: GameWithAnalysis[]): Report {
  const analysed = rows.filter((r) => r.analysis)
  const ms = analysed.flatMap((r) => userMistakes(r.analysis))
  const byPhase: Record<Phase, number> = { opening: 0, middlegame: 0, endgame: 0 }
  const themeCount = new Map<Theme, { count: number; games: Set<string> }>()
  const pieceCount = new Map<string, number>()
  for (const m of ms) {
    byPhase[m.phase]++
    for (const t of m.themes) {
      const e = themeCount.get(t) ?? { count: 0, games: new Set() }
      e.count++
      e.games.add(m.gameId)
      themeCount.set(t, e)
    }
    pieceCount.set(m.piece, (pieceCount.get(m.piece) ?? 0) + 1)
  }
  const n = analysed.length || 1
  return {
    games: rows.length,
    analysed: analysed.length,
    wins: rows.filter((r) => r.game.result === 'win').length,
    draws: rows.filter((r) => r.game.result === 'draw').length,
    losses: rows.filter((r) => r.game.result === 'loss').length,
    avgAccuracy: analysed.length ? analysed.reduce((s, r) => s + r.analysis!.accuracy, 0) / analysed.length : 0,
    mistakesPerGame: ms.filter((m) => m.severity === 'mistake').length / n,
    blundersPerGame: ms.filter((m) => m.severity === 'blunder').length / n,
    byPhase,
    byTheme: [...themeCount.entries()]
      .map(([theme, v]) => ({ theme, count: v.count, games: v.games.size }))
      .sort((a, b) => b.count - a.count),
    timeTroubleShare: ms.length ? ms.filter((m) => m.timeTrouble).length / ms.length : 0,
    byPiece: [...pieceCount.entries()].map(([piece, count]) => ({ piece, count })).sort((a, b) => b.count - a.count),
  }
}

export function moveLabel(ply: number) {
  const n = Math.floor(ply / 2) + 1
  return ply % 2 === 0 ? `${n}.` : `${n}…`
}
