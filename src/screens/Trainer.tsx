import { useEffect, useState } from 'react'
import { PuzzleSession } from '../components/PuzzleSession'
import { useApp } from '../lib/app'
import { db } from '../lib/db'
import { allMistakes, loadRows, mistakeQueue, topThemes } from '../lib/plan'
import { isMastered, startOfToday } from '../lib/srs'
import { THEME_LABEL, type Moment, type Theme } from '../lib/types'

export function Trainer() {
  const { settings, params, version, go } = useApp()
  const [items, setItems] = useState<Moment[] | null>(null)
  const [themes, setThemes] = useState<{ theme: Theme; count: number; label: string }[]>([])
  const [counts, setCounts] = useState({ today: 0, week: 0, mastered: 0, total: 0 })

  useEffect(() => {
    ;(async () => {
      const rows = await loadRows(settings)
      const ms = allMistakes(rows)
      setThemes(topThemes(ms, 8).filter((t) => t.theme !== 'positional'))
      if (params.momentIds?.length) {
        const byId = new Map(ms.map((m) => [m.id, m]))
        const all = rows.flatMap((r) => r.analysis?.moments ?? [])
        const anyById = new Map(all.map((m) => [m.id, m]))
        setItems(params.momentIds.map((id) => byId.get(id) ?? anyById.get(id)).filter((m): m is Moment => !!m))
      } else if (params.theme) {
        setItems(await mistakeQueue(rows, 10, params.theme as Theme))
      }
      const cards = await db.cards.where('kind').equals('mistake').toArray()
      const endToday = startOfToday() + 86400000
      const ids = new Set(ms.map((m) => 'mistake:' + m.id))
      setCounts({
        today: cards.filter((c) => c.due < endToday).length + ms.filter((m) => !cards.some((c) => c.id === 'mistake:' + m.id)).length,
        week: cards.filter((c) => c.due < endToday + 6 * 86400000).length,
        mastered: cards.filter((c) => isMastered(c) && ids.has(c.id)).length,
        total: ms.length,
      })
    })()
  }, [settings, params, version])

  async function start(theme?: Theme) {
    const rows = await loadRows(settings)
    setItems(await mistakeQueue(rows, params.count ?? 10, theme))
  }

  if (items) return <PuzzleSession items={items} kind="mistake" onExit={() => go('trainer')} />

  return (
    <div>
      <h1>Mistake trainer</h1>
      <p className="lead">Positions from your own games, one move before your mistake. Find what you should have played.</p>
      <div className="tiles">
        <div className="tile"><div className="num">{counts.today}</div><div className="muted">ready to train</div></div>
        <div className="tile"><div className="num">{counts.week}</div><div className="muted">scheduled this week</div></div>
        <div className="tile"><div className="num">{counts.mastered}</div><div className="muted">mastered</div></div>
        <div className="tile"><div className="num">{counts.total}</div><div className="muted">mistakes and blunders found</div></div>
      </div>
      <div className="panel">
        <h2>Start a session</h2>
        <div className="row">
          <button className="btn" onClick={() => start()}>Train 10 positions</button>
        </div>
        <h3>Or pick a pattern</h3>
        <div className="row wrap">
          {themes.map((t) => (
            <button key={t.theme} className="btn ghost" onClick={() => start(t.theme)}>
              {THEME_LABEL[t.theme]} ({t.count})
            </button>
          ))}
          {!themes.length && <span className="muted">Patterns appear once games are analysed.</span>}
        </div>
        <p className="muted small">Solved positions come back after 3, 7, 21 and 60 days. Missed ones come back tomorrow.</p>
      </div>
    </div>
  )
}
