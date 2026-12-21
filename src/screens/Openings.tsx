import { Chess } from 'chess.js'
import { useEffect, useRef, useState } from 'react'
import { Board } from '../components/Board'
import { useApp } from '../lib/app'
import { db } from '../lib/db'
import { buildTree, type DrillLine, type OpeningNode } from '../lib/openings'
import { loadRows, openingLines } from '../lib/plan'
import { grade } from '../lib/srs'
import type { Card, Color } from '../lib/types'

function pct(n: OpeningNode) {
  return n.games ? Math.round((n.points / n.games) * 100) : 0
}

function moveNo(path: string[]) {
  const ply = path.length - 1
  const n = Math.floor(ply / 2) + 1
  return ply % 2 === 0 ? `${n}.` : `${n}…`
}

function TreeNode({ node, depth }: { node: OpeningNode; depth: number }) {
  const [open, setOpen] = useState(depth < 3)
  const kids = node.children.filter((c) => c.games >= 2)
  const bad = node.userMoveInto && node.flagged >= 2 && node.flagged / node.games >= 0.4
  const weak = node.games >= 4 && pct(node) < 40
  return (
    <div className="tnode">
      <div className="trow" style={{ paddingLeft: depth * 16 }}>
        {kids.length ? (
          <button className="link tog" onClick={() => setOpen(!open)} aria-label={open ? 'Collapse' : 'Expand'}>
            {open ? '−' : '+'}
          </button>
        ) : (
          <span className="tog" />
        )}
        <span className={'mono' + (node.userMoveInto ? ' strong' : '')}>
          {moveNo(node.path)} {node.san}
        </span>
        <span className="muted small">
          {node.games} games · {pct(node)}%
        </span>
        {bad && <span className="badge">You often go wrong here{node.betterSan ? `: try ${node.betterSan}` : ''}</span>}
        {!bad && weak && <span className="badge ghost">Low score</span>}
      </div>
      {open && kids.map((k) => <TreeNode key={k.san} node={k} depth={depth + 1} />)}
    </div>
  )
}

function Drill({ line, onExit }: { line: DrillLine; onExit: () => void }) {
  const { go } = useApp()
  const [i, setI] = useState(0)
  const [fen, setFen] = useState(new Chess().fen())
  const [misses, setMisses] = useState(0) // wrong tries over the whole line
  const [wrongSq, setWrongSq] = useState<string[]>([])
  const [msg, setMsg] = useState('')
  const [shown, setShown] = useState(false) // "Show move" pressed on this step
  const [done, setDone] = useState(false)
  const graded = useRef(false)

  const step = line.steps[i]

  useEffect(() => {
    if (done) return
    if (!step) {
      setDone(true)
      if (!graded.current) {
        graded.current = true
        grade(line.id, 'opening', misses === 0)
      }
      return
    }
    if (!step.user) {
      const t = setTimeout(() => {
        const c = new Chess(fen)
        c.move(step.san)
        setFen(c.fen())
        setI(i + 1)
      }, 450)
      return () => clearTimeout(t)
    }
  }, [i, step, fen, done, misses, line.id])

  function onMove(mv: { san: string; to: string }) {
    if (!step || !step.user) return false
    const c = new Chess(fen)
    if (step.accepted.includes(mv.san)) {
      // Continue along the line's main move so the drill stays on your repertoire.
      c.move(step.san)
      setFen(c.fen())
      setWrongSq([])
      setShown(false)
      setMsg(mv.san === step.san ? '' : `${mv.san} is fine too; the line continues with ${step.san}.`)
      setI(i + 1)
      return true
    }
    // Wrong: red X, the piece goes back, and you try again.
    setMisses((n) => n + 1)
    setWrongSq([mv.to])
    setMsg(`${mv.san} is not your repertoire move here. Try again.`)
    return false
  }

  const hintFrom = shown && step?.user ? (() => {
    const c = new Chess(fen)
    try {
      const m = c.move(step.san)
      return { from: m.from, to: m.to }
    } catch {
      return null
    }
  })() : null

  return (
    <div>
      <div className="row topbar">
        <button className="btn ghost small" onClick={() => go('today')}>← Home</button>
        <button className="btn ghost small" onClick={onExit}>Opening lab</button>
      </div>
      <div className="puzzle">
        <div className="board-wrap">
          <Board
            fen={fen}
            orientation={line.color === 'w' ? 'white' : 'black'}
            onMove={done ? undefined : onMove}
            wrong={wrongSq}
            arrows={hintFrom ? [hintFrom] : []}
          />
        </div>
        <div className="puzzle-side">
          <div className="eyebrow">Opening drill · as {line.color === 'w' ? 'White' : 'Black'}</div>
          <h2>{line.name}</h2>
          <p className="mono small">{line.steps.map((s, k) => (k < i ? s.san : '·')).join(' ')}</p>
          {step?.user && !done && !msg && <p>Your move. Play your repertoire move.</p>}
          {msg && wrongSq.length > 0 && <div className="verdict bad">✕ {msg}</div>}
          {msg && !wrongSq.length && <div className="verdict">{msg}</div>}
          {step?.user && step.note && misses > 0 && !done && <p className="muted small">{step.note}</p>}
          {done && (
            <div className={'verdict ' + (misses ? '' : 'right')}>
              <strong>{misses ? `Line finished with ${misses} wrong ${misses === 1 ? 'try' : 'tries'}` : 'Line played perfectly'}</strong>
              <div className="small faint">{misses ? 'Comes back tomorrow.' : 'Comes back in a few days.'}</div>
            </div>
          )}
          <div className="row wrap">
            {!done && step?.user && wrongSq.length > 0 && !shown && (
              <button className="btn" onClick={() => setShown(true)}>Show move</button>
            )}
            {done && <button className="btn" onClick={() => { setI(0); setFen(new Chess().fen()); setMisses(0); setMsg(''); setWrongSq([]); setDone(false); graded.current = false }}>Drill again</button>}
            <button className="btn ghost" onClick={onExit}>{done ? 'Back to Opening lab' : 'End drill'}</button>
          </div>
        </div>
      </div>
    </div>
  )
}

export function Openings() {
  const { settings, version, params, go } = useApp()
  const [trees, setTrees] = useState<Record<Color, OpeningNode> | null>(null)
  const [lines, setLines] = useState<DrillLine[]>([])
  const [cards, setCards] = useState<Map<string, Card>>(new Map())
  const [drill, setDrill] = useState<DrillLine | null>(null)

  useEffect(() => {
    ;(async () => {
      const rows = await loadRows(settings)
      setTrees({ w: buildTree(rows, 'w'), b: buildTree(rows, 'b') })
      const ls = await openingLines(rows)
      setLines(ls)
      setCards(new Map((await db.cards.where('kind').equals('opening').toArray()).map((c) => [c.id, c])))
      if (params.lineId) setDrill(ls.find((l) => l.id === params.lineId) ?? null)
    })()
  }, [settings, version, params])

  if (drill) return <Drill line={drill} onExit={() => go('openings')} />

  return (
    <div>
      <h1>Opening lab</h1>
      <p className="lead">Your repertoire, built from the games you actually played. Bold moves are yours.</p>
      <section className="panel">
        <h2>Drills, weakest first</h2>
        {!lines.length && <p className="muted">Drills appear once you have at least 3 games in the same line.</p>}
        <table>
          <thead><tr><th>Line</th><th>As</th><th>Games</th><th>Score</th><th>Note</th><th>Next review</th><th /></tr></thead>
          <tbody>
            {lines.slice(0, 15).map((l) => {
              const c = cards.get(l.id)
              return (
                <tr key={l.id}>
                  <td>
                    <div>{l.name}</div>
                    <div className="mono small muted">{l.steps.map((s) => s.san).join(' ')}</div>
                  </td>
                  <td>{l.color === 'w' ? 'White' : 'Black'}</td>
                  <td>{l.games}</td>
                  <td>{Math.round(l.score * 100)}%</td>
                  <td className="small">{l.problem ? `You play ${l.problem.played}; better ${l.problem.better}` : ''}</td>
                  <td className="small">{c ? (c.due <= Date.now() ? 'Due now' : new Date(c.due).toLocaleDateString()) : 'New'}</td>
                  <td><button className="btn small" onClick={() => setDrill(l)}>Drill</button></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </section>
      {trees && (
        <div className="cols">
          <section className="panel">
            <h2>As White · {trees.w.games} games</h2>
            {trees.w.children.filter((c) => c.games >= 2).map((c) => <TreeNode key={c.san} node={c} depth={0} />)}
          </section>
          <section className="panel">
            <h2>As Black · {trees.b.games} games</h2>
            {trees.b.children.filter((c) => c.games >= 2).map((c) => <TreeNode key={c.san} node={c} depth={0} />)}
          </section>
        </div>
      )}
    </div>
  )
}
