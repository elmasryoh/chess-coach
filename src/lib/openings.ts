import { Chess } from 'chess.js'
import type { GameWithAnalysis } from './stats'
import type { Color } from './types'

const MAX_PLIES = 16

export interface OpeningNode {
  san: string // move that led here ('' for root)
  path: string[]
  fen: string // position at this node
  games: number
  points: number
  flagged: number // times the move into this node was the user's inaccuracy or worse
  betterSan?: string // engine's choice instead of the flagged move
  children: OpeningNode[]
  userMoveInto: boolean
  openingName: string
}

export function buildTree(rows: GameWithAnalysis[], color: Color): OpeningNode {
  const root: OpeningNode = { san: '', path: [], fen: new Chess().fen(), games: 0, points: 0, flagged: 0, children: [], userMoveInto: false, openingName: '' }
  for (const { game, analysis } of rows) {
    if (game.userColor !== color) continue
    const chess = new Chess()
    try {
      chess.loadPgn(game.pgn)
    } catch {
      continue
    }
    const sans = chess.history()
    const pts = game.result === 'win' ? 1 : game.result === 'draw' ? 0.5 : 0
    const flaggedPlies = new Map(
      (analysis?.moments ?? []).filter((m) => m.kind === 'mistake').map((m) => [m.ply, m.bestSan] as const),
    )
    let node = root
    root.games++
    root.points += pts
    const walker = new Chess()
    for (let i = 0; i < Math.min(sans.length, MAX_PLIES); i++) {
      walker.move(sans[i])
      let child = node.children.find((c) => c.san === sans[i])
      if (!child) {
        child = {
          san: sans[i],
          path: [...node.path, sans[i]],
          fen: walker.fen(),
          games: 0,
          points: 0,
          flagged: 0,
          children: [],
          userMoveInto: (i % 2 === 0) === (color === 'w'),
          openingName: game.opening,
        }
        node.children.push(child)
      }
      child.games++
      child.points += pts
      if (flaggedPlies.has(i)) {
        child.flagged++
        child.betterSan = flaggedPlies.get(i)
      }
      node = child
    }
  }
  const sort = (n: OpeningNode) => {
    n.children.sort((a, b) => b.games - a.games)
    n.children.forEach(sort)
  }
  sort(root)
  return root
}

export interface DrillStep {
  san: string
  user: boolean
  accepted: string[] // for user steps: moves that count as correct
  note?: string
}

export interface DrillLine {
  id: string
  color: Color
  name: string
  steps: DrillStep[]
  games: number
  score: number // 0..1
  problem?: { ply: number; played: string; better: string } // where you usually go wrong
}

function isBad(n: OpeningNode) {
  return n.userMoveInto && n.flagged >= 2 && n.flagged / n.games >= 0.4
}

/** Lines you reach at least `minGames` times, each ending at your first frequent mistake or where your games spread out. */
export function drillLines(root: OpeningNode, color: Color, minGames = 3): DrillLine[] {
  const lines: DrillLine[] = []
  const walk = (node: OpeningNode, steps: DrillStep[]) => {
    const kids = node.children.filter((c) => c.games >= minGames)
    if (!kids.length) {
      if (steps.filter((s) => s.user).length >= 2) {
        lines.push({
          id: `open:${color}:${node.path.join(' ')}`,
          color,
          name: node.openingName,
          steps,
          games: node.games,
          score: node.games ? node.points / node.games : 0,
        })
      }
      return
    }
    const userTurn = kids[0].userMoveInto
    if (userTurn) {
      // Your move: follow your usual move; good alternatives you also play count as correct.
      const okMoves = kids.filter((k) => !isBad(k)).map((k) => k.san)
      const main = kids[0]
      if (isBad(main) && main.betterSan) {
        const accepted = [main.betterSan, ...okMoves.filter((s) => s !== main.betterSan)]
        lines.push({
          id: `open:${color}:${[...node.path, main.betterSan].join(' ')}`,
          color,
          name: main.openingName,
          steps: [...steps, { san: main.betterSan, user: true, accepted, note: `You usually play ${main.san} here (${main.flagged} of ${main.games} games flagged).` }],
          games: main.games,
          score: main.games ? main.points / main.games : 0,
          problem: { ply: node.path.length, played: main.san, better: main.betterSan },
        })
        return
      }
      walk(main, [...steps, { san: main.san, user: true, accepted: okMoves.length ? okMoves : [main.san] }])
    } else {
      // Opponent's move: branch into each common reply.
      for (const k of kids) walk(k, [...steps, { san: k.san, user: false, accepted: [k.san] }])
    }
  }
  walk(root, [])
  return lines
}
