import { Chess } from 'chess.js'
import { db } from './db'
import { engine, toWhitePov, whiteWin } from './engine'
import { summarise } from './summary'
import { allowedThemes, moveThemes, phaseOf, pieceName, uciToSan } from './tactics'
import type { Analysis, Eval, Game, Moment, Ply, Severity, Theme } from './types'

export const ANALYSIS_VERSION = 2

// Drops in the mover's winning chance (0..1), same scale as Lichess's 0.1/0.2/0.3 on its -1..1 scale.
const THRESH: [Severity, number][] = [
  ['blunder', 0.15],
  ['mistake', 0.1],
  ['inaccuracy', 0.05],
]

function severityOf(loss: number): Severity | null {
  for (const [s, t] of THRESH) if (loss >= t) return s
  return null
}

function clocks(pgn: string): number[] {
  const out: number[] = []
  const re = /\[%clk (\d+):(\d+):(\d+(?:\.\d+)?)\]/g
  let m
  while ((m = re.exec(pgn))) out.push(Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]))
  return out
}

function baseSeconds(tc: string): number {
  if (tc.includes('/')) return 86400
  return Number(tc.split('+')[0]) || 600
}

export function moveAccuracy(winBeforePct: number, winAfterPct: number): number {
  const diff = Math.max(0, winBeforePct - winAfterPct)
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * diff) - 3.1669))
}

/** Blend of the arithmetic and harmonic mean, so a few big blunders pull the score down like on Lichess/chess.com. */
export function gameAccuracy(moves: number[]): number {
  if (!moves.length) return 0
  const mean = moves.reduce((a, b) => a + b, 0) / moves.length
  const harmonic = moves.length / moves.reduce((a, b) => a + 1 / Math.max(1, b), 0)
  return (mean + harmonic) / 2
}

function moverWin(e: Eval, mover: 'w' | 'b') {
  const w = whiteWin(e)
  return mover === 'w' ? w : 1 - w
}

function mateFor(e: Eval, side: 'w' | 'b') {
  return e.mate !== undefined && (side === 'w' ? e.mate > 0 : e.mate < 0)
}

export async function analyseGame(game: Game, depth: number, onPly?: (done: number, total: number) => void): Promise<Analysis> {
  const chess = new Chess()
  chess.loadPgn(game.pgn)
  const history = chess.history({ verbose: true })
  const clk = clocks(game.pgn)
  const fens = history.map((m) => m.before)
  const finalFen = history.length ? history[history.length - 1].after : chess.fen()
  const positions = [...fens, finalFen]

  // Evaluate every position once.
  const evals: Eval[] = []
  const best: { uci: string; pv: string[] }[] = []
  for (let i = 0; i < positions.length; i++) {
    const fen = positions[i]
    const c = new Chess(fen)
    const turn = c.turn()
    if (c.isCheckmate()) {
      evals.push({ mate: turn === 'w' ? -1e-9 : 1e-9 })
      best.push({ uci: '', pv: [] })
    } else if (c.isDraw() || c.isStalemate()) {
      evals.push({ cp: 0 })
      best.push({ uci: '', pv: [] })
    } else {
      const r = await engine.analyse(fen, depth)
      evals.push(toWhitePov(r, turn))
      best.push({ uci: r.bestUci, pv: r.pv })
    }
    onPly?.(i + 1, positions.length)
  }

  const base = baseSeconds(game.timeControl)
  const plies: Ply[] = history.map((m, i) => ({
    fenBefore: m.before,
    san: m.san,
    uci: m.from + m.to + (m.promotion ?? ''),
    color: m.color,
    evalBefore: evals[i],
    bestUci: best[i].uci,
    bestSan: uciToSan(m.before, best[i].uci),
    pv: best[i].pv,
    clock: clk[i],
  }))

  const moments: Moment[] = []
  const userAcc: number[] = []
  let prevLoss = 0
  for (let i = 0; i < plies.length; i++) {
    const p = plies[i]
    const mover = p.color
    const side = mover === game.userColor ? 'user' : 'opponent'
    const wb = moverWin(evals[i], mover)
    const wa = moverWin(evals[i + 1], mover)
    const loss = Math.max(0, wb - wa)
    if (side === 'user') userAcc.push(moveAccuracy(wb * 100, wa * 100))
    const playedBest = p.uci === p.bestUci
    const sev = playedBest ? null : severityOf(loss)

    const bestThemes = p.bestUci ? moveThemes(p.fenBefore, p.bestUci, mateFor(evals[i], mover), p.pv) : []
    const common = {
      id: `${game.id}#${i}`,
      gameId: game.id,
      ply: i,
      fen: p.fenBefore,
      side: side as Moment['side'],
      playedSan: p.san,
      bestUci: p.bestUci,
      bestSan: p.bestSan,
      pv: p.pv,
      winLoss: loss,
      phase: phaseOf(p.fenBefore),
      timeTrouble: p.clock !== undefined && p.clock <= base * 0.1,
      piece: pieceName(p.san),
    }

    if (sev) {
      // Only the user's own errors become mistakes; opponent errors only matter as chances for the user.
      if (side === 'user') {
        const nextBest = best[i + 1]
        const allowed = allowedThemes(history[i].after, nextBest.uci, mateFor(evals[i + 1], mover === 'w' ? 'b' : 'w'), nextBest.pv)
        let themes: Theme[] = [...new Set([...allowed, ...bestThemes])]
        if (!themes.length) themes = ['positional']
        moments.push({ ...common, kind: 'mistake', found: false, severity: sev, themes, tactical: bestThemes.length > 0 && sev !== 'inaccuracy' })
      } else if (bestThemes.length && (sev === 'mistake' || sev === 'blunder')) {
        // The opponent missed a tactic: a puzzle from their side of the board.
        moments.push({ ...common, kind: 'chance', found: false, severity: sev, themes: bestThemes, tactical: true })
      }
    } else if (prevLoss >= 0.1 && bestThemes.length && p.bestUci) {
      // The other side just erred and a tactic was available: a puzzle (found or not).
      moments.push({ ...common, kind: 'chance', found: playedBest, severity: 'inaccuracy', themes: bestThemes, tactical: true })
    }
    prevLoss = loss
  }

  const accuracy = gameAccuracy(userAcc)
  const analysis: Analysis = {
    gameId: game.id,
    version: ANALYSIS_VERSION,
    depth,
    plies,
    moments,
    accuracy: Math.round(accuracy * 10) / 10,
    analysedAt: Date.now(),
  }
  analysis.summary = summarise(game, analysis)
  await db.analyses.put(analysis)
  return analysis
}

/** Your newest games are analysed straight away; older ones only while you are not using the app. */
export const PRIORITY_GAMES = 50

/**
 * Analyse unanalysed games, newest first, until stopped.
 * Games past the newest PRIORITY_GAMES wait while canRunBackground() is false, so the engine stays free for training.
 */
export async function runAnalysisQueue(
  games: Game[],
  depth: number,
  onProgress: (p: { gameIndex: number; total: number; done: number; ply: number; plies: number; waiting?: boolean }) => void,
  shouldStop: () => boolean,
  canRunBackground: () => boolean = () => true,
) {
  const done = new Set(
    (await db.analyses.toArray()).filter((a) => a.version === ANALYSIS_VERSION && a.depth >= depth).map((a) => a.gameId),
  )
  const rank = new Map(games.map((g, i) => [g.id, i]))
  const todo = games.filter((g) => !done.has(g.id))
  const already = games.length - todo.length // games already analysed and kept
  for (let gi = 0; gi < todo.length; gi++) {
    if (shouldStop()) return
    if ((rank.get(todo[gi].id) ?? 0) >= PRIORITY_GAMES) {
      while (!canRunBackground()) {
        onProgress({ gameIndex: gi, total: todo.length, done: already, ply: 0, plies: 0, waiting: true })
        await new Promise((r) => setTimeout(r, 2000))
        if (shouldStop()) return
      }
    }
    try {
      await analyseGame(todo[gi], depth, (ply, plies) => onProgress({ gameIndex: gi, total: todo.length, done: already, ply, plies }))
    } catch (e) {
      // A game the PGN parser cannot read (odd variants, broken PGN) is skipped, not fatal.
      console.warn('Skipping game', todo[gi].url, e)
    }
  }
}
