import { useEffect, useState } from 'react'
import { PuzzleSession } from '../components/PuzzleSession'
import { useApp } from '../lib/app'
import { allTactics, loadRows, tacticQueue, tacticThemeStats, type ThemeStat } from '../lib/plan'
import { THEME_LABEL, type Moment, type Theme } from '../lib/types'

export function Tactics() {
  const { settings, params, version, go } = useApp()
  const [stats, setStats] = useState<ThemeStat[]>([])
  const [items, setItems] = useState<Moment[] | null>(null)

  useEffect(() => {
    ;(async () => {
      const rows = await loadRows(settings)
      setStats(await tacticThemeStats(rows))
      if (params.momentIds?.length) {
        const byId = new Map(allTactics(rows).map((m) => [m.id, m]))
        setItems(params.momentIds.map((id) => byId.get(id)).filter((m): m is Moment => !!m))
      }
    })()
  }, [settings, params, version])

  async function start(theme?: Theme) {
    const rows = await loadRows(settings)
    setItems(await tacticQueue(rows, theme, 10))
  }

  if (items) return <PuzzleSession items={items} kind="tactic" onExit={() => go('tactics')} />

  const max = Math.max(1, ...stats.map((s) => s.missed))
  return (
    <div>
      <h1>Tactics gym</h1>
      <p className="lead">
        Themes are ordered by how often you miss them in real games. Every puzzle comes from your own games: tactics you
        missed, tactics your opponents missed against you, and chances after your opponent slipped.
      </p>
      <div className="grid3">
        {stats.map((s) => (
          <div key={s.theme} className="panel card">
            <h2>{THEME_LABEL[s.theme]}</h2>
            <div className="muted">Missed or allowed in your games: {s.missed}</div>
            <div className="bar"><div style={{ width: `${(s.missed / max) * 100}%` }} /></div>
            <div className="muted small">
              {s.puzzles} puzzles available
              {s.solveRate !== undefined && ` · you solve ${Math.round(s.solveRate * 100)}%`}
            </div>
            <button className="btn ghost" disabled={!s.puzzles} onClick={() => start(s.theme)}>
              Train 10 puzzles
            </button>
          </div>
        ))}
      </div>
      <div className="row">
        <button className="btn" onClick={() => start()}>Mixed session: 10 puzzles</button>
      </div>
    </div>
  )
}
