import { whiteWin } from './engine'
import { moveLabel } from './stats'
import { phaseOf } from './tactics'
import { THEME_LABEL, type Analysis, type Game, type GameSummary, type Moment, type Phase, type Theme } from './types'

/** Bump when the wording or contents change, so saved summaries are rewritten (the engine analysis is kept). */
export const SUMMARY_VERSION = 1

const PHASES: Phase[] = ['opening', 'middlegame', 'endgame']

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

function list(items: string[]) {
  if (items.length <= 1) return items.join('')
  return items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1]
}

/** The user's winning chance (0..1) before a ply. */
function userWin(a: Analysis, ply: number, game: Game) {
  const w = whiteWin(a.plies[ply].evalBefore)
  return game.userColor === 'w' ? w : 1 - w
}

/** A short, fact-based write-up of one game, built from the saved engine analysis. No engine work. */
export function summarise(game: Game, a: Analysis): GameSummary {
  const errors = a.moments.filter((m) => m.kind === 'mistake')
  const count = (s: Moment['severity']) => errors.filter((m) => m.severity === s).length
  const blunders = count('blunder')
  const mistakes = count('mistake')
  const inaccuracies = count('inaccuracy')
  const userPlies = a.plies.map((p, i) => ({ p, i })).filter(({ p }) => p.color === game.userColor)

  // Which phases the game reached, from the user's moves.
  const phaseAt = new Map<number, Phase>()
  for (const { p, i } of userPlies) phaseAt.set(i, phaseOf(p.fenBefore))
  const reached = PHASES.filter((ph) => [...phaseAt.values()].includes(ph))

  // Opening: name and how the position looked when it ended.
  const firstAfter = userPlies.find(({ i }) => phaseAt.get(i) !== 'opening')
  let opening = game.opening || 'Unnamed opening'
  if (firstAfter) {
    const w = userWin(a, firstAfter.i, game)
    const verdict = w >= 0.65 ? 'clearly better' : w >= 0.55 ? 'slightly better' : w > 0.45 ? 'about equal' : w > 0.35 ? 'slightly worse' : 'clearly worse'
    opening += `. You came out of the opening ${verdict} (move ${Math.floor(firstAfter.i / 2) + 1}).`
  } else {
    opening += '. The game ended before the opening was over.'
  }

  // Mistakes, with the biggest one spelled out.
  let mistakesText: string
  if (!errors.length) {
    mistakesText = 'No errors. Every move kept your winning chances.'
  } else {
    const parts = [blunders && plural(blunders, 'blunder'), mistakes && plural(mistakes, 'mistake'), inaccuracies && plural(inaccuracies, 'inaccuracy').replace('inaccuracys', 'inaccuracies')].filter(Boolean) as string[]
    const worst = [...errors].sort((x, y) => y.winLoss - x.winLoss)[0]
    mistakesText = `${list(parts)}. Biggest: ${moveLabel(worst.ply)} ${worst.playedSan} in the ${worst.phase}, which cost about ${Math.round(worst.winLoss * 100)}% of your winning chances. ${worst.bestSan} was better.`
    const tt = errors.filter((m) => m.timeTrouble).length
    if (tt) mistakesText += ` ${tt} of them came in time trouble.`
  }

  // Errors by phase.
  const byPhase = PHASES.filter((ph) => reached.includes(ph)).map((ph) => {
    const n = errors.filter((m) => m.phase === ph)
    const serious = n.filter((m) => m.severity !== 'inaccuracy').length
    return `${ph[0].toUpperCase() + ph.slice(1)}: ${n.length}${serious ? ` (${serious} serious)` : ''}`
  })
  const phasesText = byPhase.join(' · ') || 'Too short to split into phases.'

  // Patterns behind the errors, plus tactics the user missed.
  const themeCount = new Map<Theme, number>()
  for (const m of errors) for (const t of m.themes) themeCount.set(t, (themeCount.get(t) ?? 0) + 1)
  const themes = [...themeCount.entries()].sort((x, y) => y[1] - x[1])
  const concrete = themes.filter(([t]) => t !== 'positional')
  // Concrete tactics first; quiet positional slips last, so they are mentioned but don't crowd out the tactics.
  const shown = [...concrete.slice(0, 3), ...themes.filter(([t]) => t === 'positional')]
  const missed = a.moments.filter((m) => m.kind === 'chance' && m.side === 'user' && !m.found)
  let patternsText = shown.length ? shown.map(([t, n]) => `${THEME_LABEL[t]} (${n})`).join(', ') + '.' : 'No repeated patterns.'
  if (missed.length) patternsText += ` You missed ${plural(missed.length, 'chance')} to punish your opponent's errors.`

  // What went well.
  const good: string[] = []
  const found = a.moments.filter((m) => m.kind === 'chance' && m.side === 'user' && m.found)
  if (found.length) good.push(`You found ${found.map((m) => `${moveLabel(m.ply)} ${m.playedSan}`).join(', ')} when your opponent slipped.`)
  if (a.accuracy >= 85) good.push(`Excellent accuracy (${Math.round(a.accuracy)}).`)
  else if (a.accuracy >= 75) good.push(`Solid accuracy (${Math.round(a.accuracy)}).`)
  const clean = reached.filter((ph) => !errors.some((m) => m.phase === ph))
  if (clean.length && errors.length) good.push(`No errors in the ${list(clean)}.`)
  if (!blunders && errors.length) good.push('No blunders.')
  // Longest run of the user's moves without an error.
  const errPly = new Set(errors.map((m) => m.ply))
  let best = { len: 0, from: 0, to: 0 }
  let run = { len: 0, from: 0 }
  for (const { i } of userPlies) {
    if (errPly.has(i)) run = { len: 0, from: 0 }
    else {
      if (!run.len) run.from = i
      run.len++
      if (run.len > best.len) best = { len: run.len, from: run.from, to: i }
    }
  }
  if (best.len >= 8 && errors.length) good.push(`Your best stretch: ${best.len} moves in a row without an error (moves ${Math.floor(best.from / 2) + 1}–${Math.floor(best.to / 2) + 1}).`)
  if (game.result === 'win' && errors.some((m) => m.severity !== 'inaccuracy')) good.push('You won despite the errors.')
  if (!good.length) good.push('Nothing stood out this time. The errors above are the ones to train.')

  // One line for the games table.
  const headline = !errors.length
    ? 'Clean game'
    : [
        list([blunders && plural(blunders, 'blunder'), mistakes && plural(mistakes, 'mistake')].filter(Boolean) as string[]) ||
          plural(inaccuracies, 'inaccuracy').replace('inaccuracys', 'inaccuracies'),
        concrete[0] ? THEME_LABEL[concrete[0][0]].toLowerCase() : '',
      ]
        .filter(Boolean)
        .join(' · ')

  return {
    version: SUMMARY_VERSION,
    headline,
    sections: [
      { label: 'Opening', text: opening },
      { label: 'Mistakes', text: mistakesText },
      { label: 'Errors by phase', text: phasesText },
      { label: 'Patterns', text: patternsText },
      { label: 'Went well', text: good.join(' ') },
    ],
  }
}
