import { db, recentGames } from './db'
import { buildTree, drillLines, type DrillLine } from './openings'
import { withAnalyses, type GameWithAnalysis } from './stats'
import { startOfToday } from './srs'
import { THEME_LABEL, type Card, type CardKind, type Moment, type Settings, type Theme } from './types'

export const TACTIC_THEMES: Theme[] = ['fork', 'pin-skewer', 'missed-capture', 'missed-mate', 'back-rank', 'forcing-check']

export async function loadRows(settings: Settings): Promise<GameWithAnalysis[]> {
  return withAnalyses(await recentGames(settings.timeClasses, settings.maxGames))
}

async function cardMap(kind: CardKind): Promise<Map<string, Card>> {
  const cards = await db.cards.where('kind').equals(kind).toArray()
  return new Map(cards.map((c) => [c.id, c]))
}

/** Due first, then new positions (newest games first, blunders before mistakes). Not-yet-due cards are skipped. */
function order(ms: Moment[], kind: CardKind, cards: Map<string, Card>): Moment[] {
  const now = Date.now()
  const due: [Moment, number][] = []
  const fresh: Moment[] = []
  for (const m of ms) {
    const c = cards.get(`${kind}:${m.id}`)
    if (!c) fresh.push(m)
    else if (c.due <= now) due.push([m, c.due])
  }
  due.sort((a, b) => a[1] - b[1])
  fresh.sort((a, b) => (a.severity === 'blunder' ? 0 : 1) - (b.severity === 'blunder' ? 0 : 1))
  return [...due.map((d) => d[0]), ...fresh]
}

export function allMistakes(rows: GameWithAnalysis[]): Moment[] {
  return rows.flatMap((r) => (r.analysis?.moments ?? []).filter((m) => m.kind === 'mistake' && m.severity !== 'inaccuracy'))
}

export function allTactics(rows: GameWithAnalysis[], theme?: Theme): Moment[] {
  return rows.flatMap((r) =>
    (r.analysis?.moments ?? []).filter((m) => m.tactical && (!theme || m.themes.includes(theme))),
  )
}

export async function mistakeQueue(rows: GameWithAnalysis[], count: number, theme?: Theme) {
  let ms = allMistakes(rows)
  if (theme) ms = ms.filter((m) => m.themes.includes(theme))
  return order(ms, 'mistake', await cardMap('mistake')).slice(0, count)
}

export async function tacticQueue(rows: GameWithAnalysis[], theme: Theme | undefined, count: number) {
  return order(allTactics(rows, theme), 'tactic', await cardMap('tactic')).slice(0, count)
}

export interface ThemeStat {
  theme: Theme
  missed: number // times you missed or allowed it in your games
  puzzles: number
  solveRate?: number
}

export async function tacticThemeStats(rows: GameWithAnalysis[]): Promise<ThemeStat[]> {
  const mistakes = allMistakes(rows)
  const attempts = await db.attempts.where('kind').equals('tactic').toArray()
  return TACTIC_THEMES.map((theme) => {
    const at = attempts.filter((a) => a.theme === theme)
    return {
      theme,
      missed: mistakes.filter((m) => m.themes.includes(theme)).length,
      puzzles: allTactics(rows, theme).length,
      solveRate: at.length ? at.filter((a) => a.correct).length / at.length : undefined,
    }
  }).sort((a, b) => b.missed - a.missed || b.puzzles - a.puzzles)
}

export async function openingLines(rows: GameWithAnalysis[]): Promise<DrillLine[]> {
  const lines = [...drillLines(buildTree(rows, 'w'), 'w'), ...drillLines(buildTree(rows, 'b'), 'b')]
  const cards = await cardMap('opening')
  const now = Date.now()
  // Weakest first: lines with a known problem, then low scores. Lines not yet due go last.
  return lines.sort((a, b) => {
    const da = (cards.get(a.id)?.due ?? 0) > now ? 1 : 0
    const dbb = (cards.get(b.id)?.due ?? 0) > now ? 1 : 0
    if (da !== dbb) return da - dbb
    if (!!a.problem !== !!b.problem) return a.problem ? -1 : 1
    return a.score - b.score
  })
}

export interface PlanBlock {
  kind: 'mistake' | 'tactic' | 'opening'
  minutes: number
  title: string
  detail: string
  momentIds?: string[]
  theme?: Theme
  lineId?: string
  doneToday: number
}

export async function todaysPlan(settings: Settings, rows: GameWithAnalysis[]): Promise<PlanBlock[]> {
  const total = settings.dailyMinutes
  const mMin = Math.round(total * 0.4)
  const tMin = Math.round(total * 0.4)
  const oMin = Math.max(2, total - mMin - tMin)
  const today = startOfToday()
  const attemptsToday = await db.attempts.where('at').aboveOrEqual(today).toArray()
  const doneOf = (k: CardKind) => attemptsToday.filter((a) => a.kind === k).length

  const blocks: PlanBlock[] = []
  // About one position a minute.
  const mq = await mistakeQueue(rows, mMin)
  const topMistakeTheme = topThemes(allMistakes(rows.slice(0, 40)), 1)[0]
  blocks.push({
    kind: 'mistake',
    minutes: mMin,
    title: 'Your own mistakes',
    detail: mq.length
      ? `${mq.length} positions from your games${topMistakeTheme ? `, mostly: ${topMistakeTheme.label.toLowerCase()}` : ''}`
      : 'No positions due. Play and sync a few games.',
    momentIds: mq.map((m) => m.id),
    doneToday: doneOf('mistake'),
  })

  const stats = await tacticThemeStats(rows)
  const weak = stats.find((s) => s.puzzles > 0)
  const tq = weak ? await tacticQueue(rows, weak.theme, tMin) : []
  blocks.push({
    kind: 'tactic',
    minutes: tMin,
    title: weak ? `Tactics: ${labelOf(weak.theme).toLowerCase()}` : 'Tactics',
    detail: weak ? `Your most-missed tactic: ${weak.missed} times in your games` : 'Tactics appear once games are analysed.',
    momentIds: tq.map((m) => m.id),
    theme: weak?.theme,
    doneToday: doneOf('tactic'),
  })

  const lines = await openingLines(rows)
  const line = lines[0]
  blocks.push({
    kind: 'opening',
    minutes: oMin,
    title: line ? `Opening drill: ${line.name}` : 'Opening drill',
    detail: line
      ? line.problem
        ? `You usually play ${line.problem.played} at move ${Math.floor(line.problem.ply / 2) + 1}; learn ${line.problem.better} instead`
        : `${line.games} games, you score ${Math.round(line.score * 100)}%`
      : 'Needs at least 3 games in the same line.',
    lineId: line?.id,
    doneToday: doneOf('opening'),
  })
  return blocks
}

function labelOf(t: Theme) {
  return THEME_LABEL[t]
}

export function topThemes(ms: Moment[], n: number) {
  const counts = new Map<Theme, number>()
  for (const m of ms) for (const t of m.themes) counts.set(t, (counts.get(t) ?? 0) + 1)
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([theme, count]) => ({ theme, count, label: THEME_LABEL[theme] }))
}
