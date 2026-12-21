import { Chess, type Move, type Square } from 'chess.js'
import { isFork, VALUE } from './tactics'
import type { Moment } from './types'

/**
 * Plain-language, rule-based explanations of why the engine's move is better.
 * No AI: built from the position, the engine line and simple chess facts, pitched at club level.
 */

const NAME: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }

function play(c: Chess, uci: string): Move | null {
  try {
    return c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' })
  } catch {
    return null
  }
}

function material(c: Chess, color: 'w' | 'b') {
  let s = 0
  for (const row of c.board()) for (const p of row) if (p && p.type !== 'k') s += (p.color === color ? 1 : -1) * VALUE[p.type]
  return s
}

function gainWords(d: number): string {
  if (d >= 8) return 'wins the queen'
  if (d >= 5) return 'wins a rook'
  if (d >= 3) return 'wins a piece'
  if (d >= 2) return 'wins the exchange'
  return 'wins a pawn'
}

function forkTargets(after: Chess, to: string): string[] {
  const piece = after.get(to as Square)
  if (!piece) return []
  const out: string[] = []
  // Enemy pieces that the piece on `to` attacks.
  for (const row of after.board())
    for (const t of row)
      if (t && t.color !== piece.color && VALUE[t.type] >= 3 && after.attackers(t.square, piece.color).includes(to as Square))
        out.push(`${NAME[t.type]} on ${t.square}`)
  return out
}

/** Sentences explaining the best move. `pv` is the engine line in uci starting with the best move. */
export function explainBest(fen: string, pv: string[], threatened?: { square: string; piece: string }): string[] {
  if (!pv.length) return []
  const start = new Chess(fen)
  const me = start.turn()
  const side = me === 'w' ? 'White' : 'Black'
  const them = me === 'w' ? 'Black' : 'White'
  const c = new Chess(fen)
  const first = play(c, pv[0])
  if (!first) return []
  const out: string[] = []

  if (c.isCheckmate()) return [`${first.san} is checkmate.`]

  // Forced mate along the line
  const line = new Chess(fen)
  const sans: string[] = []
  for (const u of pv.slice(0, 9)) {
    const m = play(line, u)
    if (!m) break
    sans.push(m.san)
    if (line.isCheckmate()) break
  }
  if (line.isCheckmate() && line.turn() !== me) {
    const moves = Math.ceil(sans.length / 2)
    return [`${first.san} starts a forced checkmate in ${moves}: ${sans.join(' ')}.`, `Look for checks first when the enemy king has few safe squares.`]
  }

  if (first.captured) {
    const defended = start.isAttacked(first.to as Square, me === 'w' ? 'b' : 'w')
    const what = `${NAME[first.captured]} on ${first.to}`
    if (!defended) out.push(`${first.san} takes the ${what}, which nothing defends.`)
    else if (VALUE[first.captured] > VALUE[first.piece]) out.push(`${first.san} trades your ${NAME[first.piece]} for the more valuable ${what}.`)
    else out.push(`${first.san} captures the ${what}.`)
  }

  if (isFork(c, first.to)) {
    const targets = forkTargets(c, first.to)
    if (targets.length >= 2) out.push(`It attacks the ${targets.slice(0, 2).join(' and the ')} at once, so ${them} can only save one.`)
  } else if (first.san.includes('+') && !first.captured) {
    out.push(`${first.san} is check, so ${them} must deal with it before doing anything else.`)
  }

  // What the line wins by the end
  const before = material(start, me)
  const end = new Chess(fen)
  for (const u of pv.slice(0, 6)) if (!play(end, u)) break
  const delta = material(end, me) - before
  if (delta >= 1 && (!first.captured || delta > VALUE[first.captured])) {
    const lineSan = sans.slice(0, Math.min(sans.length, 6)).join(' ')
    out.push(`The line ${lineSan} ${gainWords(delta)} for ${side}.`)
  }

  if (!out.length && threatened) {
    if (first.from === threatened.square) out.push(`${first.san} moves the ${threatened.piece} out of danger.`)
    else if (c.get(threatened.square as Square)?.color === me && c.attackers(threatened.square as Square, me).includes(first.to as Square))
      out.push(`${first.san} protects the ${threatened.piece} on ${threatened.square}, so it can't be taken for free.`)
    else if (!c.isAttacked(threatened.square as Square, me === 'w' ? 'b' : 'w')) out.push(`${first.san} takes away the threat to your ${threatened.piece}.`)
  }

  if (!out.length) {
    if (first.isKingsideCastle() || first.isQueensideCastle()) out.push(`${first.san} tucks your king away safely and brings a rook toward the centre.`)
    else if (first.piece === 'p') out.push(`${first.san} gains space and keeps your pieces active.`)
    else out.push(`${first.san} puts the ${NAME[first.piece]} on a better square without giving anything away.`)
    out.push(`There is no quick trick here; it just keeps your position safer and more active.`)
  }
  return out
}

/** One sentence on what went wrong with the move you played, from the opponent's best reply. */
interface PlayedNote {
  text: string
  generic: boolean // no concrete reason found
  threatened?: { square: string; piece: string } // the piece the opponent wins
}

export function explainPlayed(fen: string, playedSan: string, replyPv: string[]): PlayedNote | undefined {
  const c = new Chess(fen)
  let played
  try {
    played = c.move(playedSan)
  } catch {
    return undefined
  }
  if (!played || !replyPv.length) return undefined
  const me = played.color
  const fenAfter = c.fen()
  const reply = play(c, replyPv[0])
  if (!reply) return undefined
  if (c.isCheckmate()) return { text: `${playedSan} allowed ${reply.san}, checkmate.`, generic: false }
  const line = new Chess(fenAfter)
  for (const u of replyPv.slice(0, 9)) {
    if (!play(line, u)) break
    if (line.isCheckmate()) break
  }
  if (line.isCheckmate() && line.turn() === me) return { text: `${playedSan} allowed a forced checkmate starting with ${reply.san}.`, generic: false }
  if (reply.captured && VALUE[reply.captured] >= 3) {
    const defended = new Chess(fenAfter).isAttacked(reply.to as Square, me)
    const threatened = { square: reply.to, piece: NAME[reply.captured] }
    return defended
      ? { text: `${playedSan} let your opponent win material with ${reply.san}, taking your ${NAME[reply.captured]}.`, generic: false, threatened }
      : { text: `${playedSan} left your ${NAME[reply.captured]} on ${reply.to} undefended, and ${reply.san} simply takes it.`, generic: false, threatened }
  }
  if (isFork(c, reply.to)) return { text: `${playedSan} allowed ${reply.san}, which attacks two of your pieces at once.`, generic: false }
  const end = new Chess(fenAfter)
  for (const u of replyPv.slice(0, 6)) if (!play(end, u)) break
  const lost = material(new Chess(fenAfter), me) - material(end, me)
  if (lost >= 1) return { text: `${playedSan} allowed ${reply.san}, and your opponent ${gainWords(lost)} within a few moves.`, generic: false }
  return { text: `${playedSan} didn't lose material straight away, but it gave your opponent the easier game after ${reply.san}.`, generic: true }
}

export function explainMoment(m: Moment, replyPv?: string[]): string[] {
  const bad = m.kind === 'mistake' && replyPv ? explainPlayed(m.fen, m.playedSan, replyPv) : undefined
  const why = explainBest(m.fen, m.pv, bad?.threatened)
  if (!bad) return why
  // A vague note about your move adds nothing when the better move has a concrete reason.
  if (bad.generic && why.length && !why.at(-1)!.startsWith('There is no quick trick')) return why
  return [bad.text, ...why]
}
