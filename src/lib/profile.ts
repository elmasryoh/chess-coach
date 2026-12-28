import { aiProfile } from './ai'
import { getMeta, setMeta } from './db'
import type { GameWithAnalysis } from './stats'
import { phaseOf } from './tactics'
import { THEME_LABEL, type Phase, type Settings, type Theme } from './types'

/**
 * A balanced picture of how the player plays, from their most recent analysed games.
 * Saved in the browser and only rewritten once enough new games have been analysed.
 */

export const PROFILE_VERSION = 1
export const PROFILE_GAMES = 20 // games the profile is based on
export const PROFILE_REFRESH = 5 // new analysed games before it is rewritten
const MIN_GAMES = 5
const META_KEY = 'profile'

export interface PlayerProfile {
  version: number
  username: string
  style: 'attacking' | 'solid' | 'balanced'
  text: string
  source: 'claude' | 'rules'
  facts: string[]
  gameIds: string[]
  newestEnd: number // endTime of the newest game it is based on
  writtenAt: number
}

export interface ProfileState {
  profile?: PlayerProfile
  newSince: number // analysed games newer than the profile
  analysed: number // analysed games available
}

const PHASES: Phase[] = ['opening', 'middlegame', 'endgame']
const pct = (x: number) => `${Math.round(x * 100)}%`

/** Numbers about the player's own moves and games, worked out from the saved analysis. */
export function measure(rows: GameWithAnalysis[], username: string) {
  const me = username.toLowerCase()
  let moves = 0
  let forward = 0 // moves that land in the opponent's half
  let checks = 0
  let captures = 0
  let castled = 0
  let castleMoveSum = 0
  let earlyQueen = 0
  const phaseMoves: Record<Phase, number> = { opening: 0, middlegame: 0, endgame: 0 }
  const phaseErrors: Record<Phase, number> = { opening: 0, middlegame: 0, endgame: 0 }
  const themeCount = new Map<Theme, number>()
  let chances = 0
  let found = 0
  let wins = 0
  let draws = 0
  let losses = 0
  let winsByMate = 0
  let comebacks = 0 // wins or draws from a clearly worse position
  let letSlip = 0 // clearly winning positions that were not won
  let timeTroubleErrors = 0
  let errors = 0
  const openings = new Map<string, { n: number; score: number }>()
  const asColor = { w: { n: 0, score: 0 }, b: { n: 0, score: 0 } }

  for (const { game, analysis: a } of rows) {
    if (!a) continue
    const score = game.result === 'win' ? 1 : game.result === 'draw' ? 0.5 : 0
    if (game.result === 'win') wins++
    else if (game.result === 'draw') draws++
    else losses++
    asColor[game.userColor].n++
    asColor[game.userColor].score += score
    const op = (game.opening || 'Unnamed opening').split(/ (Variation|Line|Attack|Gambit Accepted|Gambit Declined)\b/)[0]
    const o = openings.get(op) ?? { n: 0, score: 0 }
    openings.set(op, { n: o.n + 1, score: o.score + score })
    const termination = /\[Termination "([^"]*)"\]/.exec(game.pgn)?.[1]?.toLowerCase() ?? ''
    if (game.result === 'win' && termination.startsWith(me) && termination.includes('checkmate')) winsByMate++

    let minWin = 1
    let maxWin = 0
    let didCastle = false
    for (let i = 0; i < a.plies.length; i++) {
      const p = a.plies[i]
      if (p.color !== game.userColor) continue
      moves++
      const to = p.uci.slice(2, 4)
      const rank = Number(to[1])
      if (game.userColor === 'w' ? rank >= 5 : rank <= 4) forward++
      if (p.san.includes('+') || p.san.includes('#')) checks++
      if (p.san.includes('x')) captures++
      if (p.san.startsWith('O-O') && !didCastle) {
        didCastle = true
        castled++
        castleMoveSum += Math.floor(i / 2) + 1
      }
      if (p.san.startsWith('Q') && i < 12) earlyQueen++
      phaseMoves[phaseOf(p.fenBefore)]++
      // The user's winning chance from the engine's evaluation before their move.
      const e = p.evalBefore
      const cp = e.mate !== undefined ? (e.mate > 0 ? 1000 : -1000) : (e.cp ?? 0)
      const w = 1 / (1 + Math.exp(-0.00368208 * (game.userColor === 'w' ? cp : -cp)))
      if (i > 10) {
        minWin = Math.min(minWin, w)
        maxWin = Math.max(maxWin, w)
      }
    }
    if (minWin < 0.25 && game.result !== 'loss') comebacks++
    if (maxWin > 0.8 && game.result !== 'win') letSlip++

    for (const m of a.moments) {
      if (m.kind === 'mistake') {
        errors++
        phaseErrors[m.phase]++
        if (m.timeTrouble) timeTroubleErrors++
        for (const t of m.themes) if (t !== 'positional') themeCount.set(t, (themeCount.get(t) ?? 0) + 1)
      } else if (m.side === 'user') {
        chances++
        if (m.found) found++
      }
    }
  }

  const games = rows.filter((r) => r.analysis).length
  // Moves per error in each phase the player reached often enough to judge.
  const phaseRate = PHASES.filter((ph) => phaseMoves[ph] >= 15).map((ph) => ({
    phase: ph,
    movesPerError: phaseMoves[ph] / Math.max(1, phaseErrors[ph]),
    errors: phaseErrors[ph],
  }))
  const bestOpening = [...openings.entries()]
    .filter(([, v]) => v.n >= 3)
    .map(([name, v]) => ({ name, n: v.n, score: v.score / v.n }))
    .sort((x, y) => y.score - x.score || y.n - x.n)[0]

  return {
    games,
    moves,
    forwardShare: moves ? forward / moves : 0,
    checksPerGame: games ? checks / games : 0,
    captureShare: moves ? captures / moves : 0,
    castledShare: games ? castled / games : 0,
    avgCastleMove: castled ? castleMoveSum / castled : 0,
    earlyQueenPerGame: games ? earlyQueen / games : 0,
    phaseRate,
    themes: [...themeCount.entries()].sort((x, y) => y[1] - x[1]),
    chances,
    found,
    wins,
    draws,
    losses,
    winsByMate,
    comebacks,
    letSlip,
    timeTroubleShare: errors ? timeTroubleErrors / errors : 0,
    asWhite: asColor.w,
    asBlack: asColor.b,
    bestOpening,
  }
}

type Measures = ReturnType<typeof measure>

function styleOf(m: Measures): PlayerProfile['style'] {
  if (m.forwardShare >= 0.42 || m.checksPerGame >= 3.5 || m.earlyQueenPerGame >= 0.6) return 'attacking'
  if (m.forwardShare < 0.32 && m.checksPerGame < 2) return 'solid'
  return 'balanced'
}

/** Plain facts for the profile, used both for the rule-based text and as Claude's only source. */
function factsOf(m: Measures, style: PlayerProfile['style']): string[] {
  const f: string[] = []
  f.push(`Games looked at: ${m.games}. Results: ${m.wins} wins, ${m.draws} draws, ${m.losses} losses.`)
  f.push(`Style: ${style}. ${pct(m.forwardShare)} of the player's moves land in the opponent's half; about ${m.checksPerGame.toFixed(1)} checks per game; ${pct(m.captureShare)} of moves are captures.`)
  f.push(`Castled in ${Math.round(m.castledShare * m.games)} of ${m.games} games${m.avgCastleMove ? `, on average on move ${Math.round(m.avgCastleMove)}` : ''}.`)
  if (m.earlyQueenPerGame >= 0.5) f.push(`Often moves the queen in the first six moves (${m.earlyQueenPerGame.toFixed(1)} queen moves per game).`)
  const sorted = [...m.phaseRate].sort((a, b) => b.movesPerError - a.movesPerError)
  if (sorted.length) f.push(`Strongest phase: ${sorted[0].phase}, one error every ${Math.round(sorted[0].movesPerError)} moves.`)
  if (sorted.length > 1) f.push(`Weakest phase: ${sorted[sorted.length - 1].phase}, one error every ${Math.round(sorted[sorted.length - 1].movesPerError)} moves.`)
  if (m.chances) f.push(`Found the winning tactic in ${m.found} of ${m.chances} chances after the opponent erred.`)
  if (m.wins) f.push(`${m.winsByMate} of ${m.wins} wins were by checkmate.`)
  if (m.comebacks) f.push(`Saved or won ${m.comebacks} games from a clearly worse position.`)
  if (m.letSlip) f.push(`Did not win ${m.letSlip} games after reaching a clearly winning position.`)
  if (m.asWhite.n && m.asBlack.n)
    f.push(`Score with White: ${pct(m.asWhite.score / m.asWhite.n)} over ${m.asWhite.n} games; with Black: ${pct(m.asBlack.score / m.asBlack.n)} over ${m.asBlack.n} games.`)
  if (m.bestOpening) f.push(`Best-scoring opening: ${m.bestOpening.name}, ${pct(m.bestOpening.score)} over ${m.bestOpening.n} games.`)
  if (m.themes.length) f.push(`Most common error pattern: ${THEME_LABEL[m.themes[0][0]]} (${m.themes[0][1]} times).`)
  if (m.timeTroubleShare >= 0.25) f.push(`${pct(m.timeTroubleShare)} of errors came with under 10% of the clock left.`)
  return f
}

/** The rule-based write-up: 5 to 10 balanced sentences. */
function writeRules(m: Measures, style: PlayerProfile['style']): string {
  const s: string[] = []
  if (style === 'attacking')
    s.push(`You play an active, attacking game: ${pct(m.forwardShare)} of your moves go into your opponent's half and you give about ${Math.round(m.checksPerGame)} checks a game.`)
  else if (style === 'solid')
    s.push(`You play a patient, solid game: most of your moves build up on your own side of the board before you commit to anything.`)
  else s.push(`You play a balanced game, mixing quiet build-up moves with attacks when the chance appears.`)

  if (m.castledShare >= 0.7) s.push(`You look after your king well, castling in most games${m.avgCastleMove ? ` by around move ${Math.round(m.avgCastleMove)}` : ''}.`)
  else if (m.castledShare < 0.4) s.push(`You often keep your king in the centre, which suits sharp play but gives your opponent targets.`)

  const sorted = [...m.phaseRate].sort((a, b) => b.movesPerError - a.movesPerError)
  if (sorted.length) s.push(`You shine most in the ${sorted[0].phase}, where you make an error only about once every ${Math.round(sorted[0].movesPerError)} moves.`)
  if (m.chances >= 3) {
    s.push(
      m.found / m.chances >= 0.5
        ? `When an opponent slips, you usually see it: you found the winning tactic ${m.found} ${m.found === 1 ? 'time' : 'times'} out of ${m.chances}.`
        : `Your opponents give you chances (${m.chances} in these games), and you took ${m.found} of them, so there are easy points waiting.`,
    )
  }
  if (m.wins >= 2 && m.winsByMate / m.wins >= 0.3) {
    const share = m.winsByMate === m.wins ? (m.wins === 2 ? 'Both of your wins' : `All ${m.wins} of your wins`) : `${m.winsByMate} of your ${m.wins} wins`
    s.push(`${share} ended in checkmate, so you know how to finish an attack.`)
  }
  if (m.comebacks >= 2) s.push(`You don't give up: you turned ${m.comebacks} bad positions into draws or wins.`)
  if (m.bestOpening && m.bestOpening.score >= 0.5) s.push(`Your best results come from the ${m.bestOpening.name} (${pct(m.bestOpening.score)} score over ${m.bestOpening.n} games).`)

  // Where to focus, kept to one or two sentences.
  if (sorted.length > 1) {
    const weak = sorted[sorted.length - 1]
    s.push(`The area to work on is the ${weak.phase}, where most of your errors happen.`)
    if (m.themes[0]) s.push(`The pattern that costs you most is "${THEME_LABEL[m.themes[0][0]].toLowerCase()}", which the tips below help with.`)
  }
  if (m.letSlip >= 2) s.push(`In ${m.letSlip} games you reached a winning position and didn't win, so converting is where rating points are hiding.`)
  else if (m.timeTroubleShare >= 0.3) s.push(`Many of your errors come when your clock is low, so saving a little time early will pay off.`)

  // How to use the strengths.
  if (style === 'attacking')
    s.push(`Keep playing for the attack, it wins you games; just pause before each attacking move and ask what it leaves unprotected.`)
  else if (style === 'solid')
    s.push(`Stay patient and keep your pieces protected, then punish your opponent the moment they over-press.`)
  else s.push(`Trust your balanced style: build up calmly, and switch to attack as soon as your opponent leaves something loose.`)
  return s.slice(0, 10).join(' ')
}

function recentAnalysed(rows: GameWithAnalysis[]) {
  return rows
    .filter((r) => r.analysis)
    .sort((a, b) => b.game.endTime - a.game.endTime)
    .slice(0, PROFILE_GAMES)
}

/** The saved profile, and how many of your latest analysed games it hasn't seen yet. */
export async function profileState(settings: Settings, rows: GameWithAnalysis[]): Promise<ProfileState> {
  const analysed = rows.filter((r) => r.analysis).length
  const saved = await getMeta<PlayerProfile | null>(META_KEY, null)
  const profile = saved && saved.version === PROFILE_VERSION && saved.username === settings.username.toLowerCase() ? saved : undefined
  const seen = new Set(profile?.gameIds ?? [])
  const newSince = recentAnalysed(rows).filter((r) => !seen.has(r.game.id)).length
  return { profile, newSince, analysed }
}

/** Returns the saved profile, rewriting it first when there is none or 5 new games have been analysed. */
export async function ensureProfile(settings: Settings, rows: GameWithAnalysis[]): Promise<ProfileState> {
  const state = await profileState(settings, rows)
  if (state.profile && state.newSince < PROFILE_REFRESH) return state
  // The first profile waits for your 20 most recent games (or all of them, if you have fewer).
  if (state.analysed < Math.max(MIN_GAMES, Math.min(PROFILE_GAMES, rows.length))) return state
  const recent = recentAnalysed(rows)

  const m = measure(recent, settings.username)
  const style = styleOf(m)
  const facts = factsOf(m, style)
  let text = writeRules(m, style)
  let source: PlayerProfile['source'] = 'rules'
  if (settings.aiExplain) {
    const r = await aiProfile(facts, recent[0].game.userRating)
    if ('text' in r) {
      text = r.text
      source = 'claude'
    }
  }
  const profile: PlayerProfile = {
    version: PROFILE_VERSION,
    username: settings.username.toLowerCase(),
    style,
    text,
    source,
    facts,
    gameIds: recent.map((r) => r.game.id),
    newestEnd: recent[0].game.endTime,
    writtenAt: Date.now(),
  }
  await setMeta(META_KEY, profile)
  return { profile, newSince: 0, analysed: state.analysed }
}
