import { Chess, type Square } from 'chess.js'
import type { Color, Phase, Theme } from './types'

export const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 }

type Board = ReturnType<Chess['board']>
type Cell = Board[number][number]

const FILES = 'abcdefgh'
function sq(r: number, f: number): Square {
  return (FILES[f] + (8 - r)) as Square
}
function rc(s: string): [number, number] {
  return [8 - Number(s[1]), FILES.indexOf(s[0])]
}
function inside(r: number, f: number) {
  return r >= 0 && r < 8 && f >= 0 && f < 8
}

const KNIGHT = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]]
const KING = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
const ROOK_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]]
const BISHOP_DIRS = [[1, 1], [1, -1], [-1, 1], [-1, -1]]

/** Squares attacked by the piece standing on `from`. */
export function attacksFrom(board: Board, from: string): string[] {
  const [r, f] = rc(from)
  const p = board[r][f]
  if (!p) return []
  const out: string[] = []
  const step = (dirs: number[][]) => {
    for (const [dr, df] of dirs) if (inside(r + dr, f + df)) out.push(sq(r + dr, f + df))
  }
  const slide = (dirs: number[][]) => {
    for (const [dr, df] of dirs) {
      let rr = r + dr
      let ff = f + df
      while (inside(rr, ff)) {
        out.push(sq(rr, ff))
        if (board[rr][ff]) break
        rr += dr
        ff += df
      }
    }
  }
  if (p.type === 'n') step(KNIGHT)
  else if (p.type === 'k') step(KING)
  else if (p.type === 'b') slide(BISHOP_DIRS)
  else if (p.type === 'r') slide(ROOK_DIRS)
  else if (p.type === 'q') slide([...ROOK_DIRS, ...BISHOP_DIRS])
  else if (p.type === 'p') {
    const dr = p.color === 'w' ? -1 : 1
    for (const df of [-1, 1]) if (inside(r + dr, f + df)) out.push(sq(r + dr, f + df))
  }
  return out
}

function at(board: Board, s: string): Cell {
  const [r, f] = rc(s)
  return board[r][f]
}

function isDefended(chess: Chess, s: Square, by: Color) {
  return chess.isAttacked(s, by)
}

/** Does the piece that just moved to `to` attack two or more valuable targets? */
export function isFork(after: Chess, to: string): boolean {
  const board = after.board()
  const piece = at(board, to)
  if (!piece) return false
  const enemy = piece.color === 'w' ? 'b' : 'w'
  // A forking piece that can simply be taken (for free, or by a cheaper piece) is not a real fork.
  const attackers = after.attackers(to as Square, enemy)
  if (attackers.length && piece.type !== 'k') {
    const cheapest = Math.min(...attackers.map((s) => VALUE[at(board, s)?.type ?? 'k']))
    if (!after.isAttacked(to as Square, piece.color) || cheapest < VALUE[piece.type]) return false
  }
  let targets = 0
  for (const s of attacksFrom(board, to)) {
    const t = at(board, s)
    if (!t || t.color === piece.color) continue
    const worth = VALUE[t.type]
    if (t.type === 'k' || worth > VALUE[piece.type] || (worth >= 3 && !isDefended(after, s as Square, enemy))) targets++
  }
  return targets >= 2
}

/** Pin or skewer created by a line piece standing on `from`. */
export function isPinOrSkewer(after: Chess, from: string): boolean {
  const board = after.board()
  const piece = at(board, from)
  if (!piece || !'brq'.includes(piece.type)) return false
  const dirs = piece.type === 'b' ? BISHOP_DIRS : piece.type === 'r' ? ROOK_DIRS : [...ROOK_DIRS, ...BISHOP_DIRS]
  const [r, f] = rc(from)
  for (const [dr, df] of dirs) {
    let rr = r + dr
    let ff = f + df
    const hits: NonNullable<Cell>[] = []
    while (inside(rr, ff) && hits.length < 2) {
      const c = board[rr][ff]
      if (c) {
        if (c.color === piece.color) break
        hits.push(c)
      }
      rr += dr
      ff += df
    }
    if (hits.length === 2) {
      const [x, y] = hits
      const vx = VALUE[x.type]
      const vy = VALUE[y.type]
      const pin = x.type !== 'k' && (y.type === 'k' || vy > vx) && vx >= 3
      const skewer = (x.type === 'k' || vx > vy) && vy >= 3
      if (pin || skewer) return true
    }
  }
  return false
}

function uciMove(chess: Chess, uci: string) {
  try {
    return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' })
  } catch {
    return null
  }
}

export function uciToSan(fen: string, uci: string): string {
  if (!uci) return ''
  const m = uciMove(new Chess(fen), uci)
  return m ? m.san : uci
}

export function pvToSan(fen: string, pv: string[], max = 8): string[] {
  const c = new Chess(fen)
  const out: string[] = []
  for (const u of pv.slice(0, max)) {
    const m = uciMove(c, u)
    if (!m) break
    out.push(m.san)
  }
  return out
}

/** Back-rank mate: play the mating line and check where the final blow lands. */
export function isBackRankMate(fen: string, pv: string[]): boolean {
  const c = new Chess(fen)
  let last = null
  for (const u of pv.slice(0, 9)) {
    last = uciMove(c, u)
    if (!last) return false
    if (c.isCheckmate()) break
  }
  if (!last || !c.isCheckmate()) return false
  const loser = c.turn()
  const backRank = loser === 'w' ? '1' : '8'
  const kingSq = c.findPiece({ type: 'k', color: loser })[0]
  return (last.piece === 'r' || last.piece === 'q') && last.to[1] === backRank && kingSq?.[1] === backRank
}

/** Themes describing what a move achieves (used for the engine's best move). */
export function moveThemes(fen: string, uci: string, mateForMover: boolean, pv: string[]): Theme[] {
  const before = new Chess(fen)
  const mover = before.turn()
  const enemy = mover === 'w' ? 'b' : 'w'
  const after = new Chess(fen)
  const m = uciMove(after, uci)
  if (!m) return []
  const themes: Theme[] = []
  if (mateForMover) {
    themes.push(isBackRankMate(fen, pv) ? 'back-rank' : 'missed-mate')
  }
  if (isFork(after, m.to)) themes.push('fork')
  if (isPinOrSkewer(after, m.to)) themes.push('pin-skewer')
  if (m.captured) {
    const gain = VALUE[m.captured]
    const defended = before.isAttacked(m.to as Square, enemy)
    if (gain >= 3 && (!defended || gain > VALUE[m.piece])) themes.push('missed-capture')
  }
  if (!themes.length && m.san.includes('+')) themes.push('forcing-check')
  return themes
}

/** What the played move allowed: judged from the opponent's best reply. */
export function allowedThemes(fenAfter: string, replyUci: string, mateForReplier: boolean, replyPv: string[]): Theme[] {
  if (!replyUci) return []
  const themes: Theme[] = []
  if (mateForReplier) themes.push(isBackRankMate(fenAfter, replyPv) ? 'back-rank' : 'allowed-mate')
  const before = new Chess(fenAfter)
  const replier = before.turn()
  const victim = replier === 'w' ? 'b' : 'w'
  const after = new Chess(fenAfter)
  const m = uciMove(after, replyUci)
  if (!m) return themes
  if (m.captured && VALUE[m.captured] >= 3) {
    const defended = before.isAttacked(m.to as Square, victim)
    if (!defended || VALUE[m.captured] > VALUE[m.piece]) themes.push('hanging-piece')
  }
  if (isFork(after, m.to)) themes.push('allowed-fork')
  return themes
}

export function phaseOf(fen: string): Phase {
  const c = new Chess(fen)
  const fullmove = Number(fen.split(' ')[5] || 1)
  let material = 0
  for (const row of c.board()) for (const p of row) if (p && 'nbrq'.includes(p.type)) material += VALUE[p.type]
  if (material <= 26) return 'endgame'
  if (fullmove <= 12) return 'opening'
  return 'middlegame'
}

export function pieceName(san: string): string {
  const c = san[0]
  return c === 'N' ? 'knight' : c === 'B' ? 'bishop' : c === 'R' ? 'rook' : c === 'Q' ? 'queen' : c === 'K' || c === 'O' ? 'king' : 'pawn'
}
