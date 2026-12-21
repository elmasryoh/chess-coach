import { Chess } from 'chess.js'
import { useEffect, useMemo, useState } from 'react'
import { aiWhy } from '../lib/ai'
import { useApp } from '../lib/app'
import { db } from '../lib/db'
import { engine, toWhitePov, whiteWin } from '../lib/engine'
import { explainMoment } from '../lib/explain'
import { grade } from '../lib/srs'
import { moveLabel } from '../lib/stats'
import { pvToSan } from '../lib/tactics'
import { THEME_LABEL, type CardKind, type Game, type Moment } from '../lib/types'
import { Board } from './Board'

interface Props {
  items: Moment[]
  kind: CardKind
  onExit: () => void
}

// solving: waiting for a guess · checking: engine is judging a guess · right/revealed: finished
type Status = 'solving' | 'checking' | 'right' | 'revealed'

export function cardId(kind: CardKind, m: Moment) {
  return `${kind}:${m.id}`
}

export function PuzzleSession({ items, kind, onExit }: Props) {
  const { go, settings } = useApp()
  const [idx, setIdx] = useState(0)
  const [fen, setFen] = useState(items[0]?.fen ?? '')
  const [status, setStatus] = useState<Status>('solving')
  const [hint, setHint] = useState(false)
  const [missed, setMissed] = useState(0) // wrong guesses on this position
  const [wrongSq, setWrongSq] = useState<string[]>([])
  const [message, setMessage] = useState('')
  const [explore, setExplore] = useState(false)
  const [score, setScore] = useState(0)
  const [games, setGames] = useState<Record<string, Game>>({})
  const [replyPv, setReplyPv] = useState<string[] | undefined>()
  const m = items[idx]

  useEffect(() => {
    db.games.bulkGet([...new Set(items.map((i) => i.gameId))]).then((gs) => {
      const map: Record<string, Game> = {}
      for (const g of gs) if (g) map[g.id] = g
      setGames(map)
    })
  }, [items])

  // The opponent's best reply to the move you played, for the "what went wrong" sentence.
  useEffect(() => {
    setReplyPv(undefined)
    if (!m || m.kind !== 'mistake') return
    db.analyses.get(m.gameId).then((a) => setReplyPv(a?.plies[m.ply + 1]?.pv))
  }, [m])

  const turn = useMemo(() => (m ? new Chess(m.fen).turn() : 'w'), [m])
  const why = useMemo(() => (m ? explainMoment(m, replyPv) : []), [m, replyPv])
  const [ai, setAi] = useState<{ state: 'off' | 'loading' | 'done' | 'error'; text?: string }>({ state: 'off' })
  const finished = status === 'right' || status === 'revealed'

  // Hybrid explanation: once the answer is shown, ask Claude to rewrite the facts (cached per position).
  useEffect(() => {
    if (!finished || !settings.aiExplain || !m || !why.length) {
      setAi({ state: 'off' })
      return
    }
    if (m.kind === 'mistake' && replyPv === undefined) return // wait for the reply line
    let live = true
    setAi({ state: 'loading' })
    aiWhy(m, why, games[m.gameId]?.userRating).then((r) => {
      if (!live) return
      setAi('text' in r ? { state: 'done', text: r.text } : { state: 'error', text: r.error === 'no-key' ? 'Add your API key in Settings to get Claude explanations.' : r.error })
    })
    return () => {
      live = false
    }
  }, [finished, settings.aiExplain, m, why, replyPv, games])

  if (!m) {
    return (
      <div className="panel">
        <h2>Nothing to train here yet</h2>
        <p className="muted">Positions appear once your games are synced and analysed.</p>
        <button className="btn" onClick={onExit}>Back</button>
      </div>
    )
  }
  const game = games[m.gameId]
  const done = status === 'right' || status === 'revealed'

  async function finish(solved: boolean, text: string) {
    setStatus(solved ? 'right' : 'revealed')
    setMessage(text)
    setWrongSq([])
    const clean = solved && missed === 0 && !hint
    if (clean) setScore((s) => s + 1)
    if (!solved) setFen(m.fen)
    await grade(cardId(kind, m), kind, clean, m.themes[0])
  }

  function wrongGuess(text: string, square: string) {
    setMissed((n) => n + 1)
    setWrongSq([square])
    setMessage(text)
    setStatus('solving')
    // Put the pieces back so you can try again.
    setTimeout(() => setFen(m.fen), 700)
  }

  function onGuess(mv: { uci: string; san: string }) {
    if (status !== 'solving') return false
    setWrongSq([])
    setMessage('')
    const c = new Chess(m.fen)
    c.move({ from: mv.uci.slice(0, 2), to: mv.uci.slice(2, 4), promotion: mv.uci[4] || 'q' })
    setFen(c.fen())
    if (mv.uci === m.bestUci || c.isCheckmate()) {
      finish(true, c.isCheckmate() ? 'Checkmate. Correct.' : `Correct: ${mv.san}.`)
      return true
    }
    if (kind === 'mistake' && mv.san === m.playedSan) {
      wrongGuess(`${mv.san} is the move you played in the game. Try again.`, mv.uci.slice(2, 4))
      return true
    }
    setStatus('checking')
    ;(async () => {
      const before = toWhitePov(await engine.analyse(m.fen, 12), turn)
      const after = toWhitePov(await engine.analyse(c.fen(), 12), c.turn())
      const w = (e: typeof before) => (turn === 'w' ? whiteWin(e) : 1 - whiteWin(e))
      if (w(before) - w(after) <= 0.03) finish(true, `${mv.san} works too. The engine's first choice was ${m.bestSan}.`)
      else wrongGuess(`${mv.san} isn't it. Try again.`, mv.uci.slice(2, 4))
    })()
    return true
  }

  // Free play: move either side, no grading.
  function onExploreMove(mv: { uci: string }) {
    const c = new Chess(fen)
    try {
      c.move({ from: mv.uci.slice(0, 2), to: mv.uci.slice(2, 4), promotion: mv.uci[4] || 'q' })
    } catch {
      return false
    }
    setFen(c.fen())
    return true
  }

  function resetBoard() {
    setFen(m.fen)
    setWrongSq([])
  }

  function next() {
    const n = idx + 1
    setIdx(n)
    setHint(false)
    setMissed(0)
    setWrongSq([])
    setMessage('')
    setExplore(false)
    setStatus('solving')
    if (n < items.length) setFen(items[n].fen)
  }

  const line = done ? pvToSan(m.fen, m.pv, 6) : []
  const date = game ? new Date(game.endTime * 1000).toLocaleDateString() : ''
  const boardMove = explore ? onExploreMove : status === 'solving' ? onGuess : undefined

  return (
    <div>
      <div className="row topbar">
        <button className="btn ghost small" onClick={() => go('today')}>← Home</button>
        <button className="btn ghost small" onClick={onExit}>{kind === 'mistake' ? 'Mistake trainer' : 'Tactics gym'}</button>
      </div>
      <div className="puzzle">
        <div className="board-wrap">
          <Board
            id={'pz' + idx}
            fen={fen}
            orientation={turn === 'w' ? 'white' : 'black'}
            onMove={boardMove}
            arrows={done && !explore ? [{ from: m.bestUci.slice(0, 2), to: m.bestUci.slice(2, 4) }] : []}
            hint={hint && !done ? [m.bestUci.slice(0, 2)] : []}
            wrong={wrongSq}
          />
        </div>
        <div className="puzzle-side">
          <div className="eyebrow">
            {idx + 1} of {items.length} · {m.themes.map((t) => THEME_LABEL[t]).join(', ')}
          </div>
          <h2>{turn === 'w' ? 'White' : 'Black'} to play.</h2>
          <p>
            {m.kind === 'mistake'
              ? `In your game you played ${moveLabel(m.ply)} ${m.playedSan}. Find a better move.`
              : m.side === 'opponent'
                ? `Your opponent had a winning tactic here and missed it. Find it.`
                : m.found
                  ? `You found this in the game. Can you still see it?`
                  : `Your opponent just slipped. Punish it.`}
          </p>
          {game && (
            <p className="muted">
              vs {game.oppName} ({game.oppRating}), {game.timeClass}, {date} ·{' '}
              <a href={game.url} target="_blank" rel="noreferrer">Open game on chess.com</a>
            </p>
          )}
          {status === 'checking' && <p className="muted">Checking your move…</p>}
          {!done && message && <div className="verdict bad">✕ {message}</div>}
          {done && (
            <div className={'verdict ' + (status === 'right' ? 'right' : '')}>
              <strong>
                {status === 'right'
                  ? missed || hint
                    ? `Solved${hint ? ' with a hint' : ''}${missed ? ` after ${missed} wrong ${missed === 1 ? 'try' : 'tries'}` : ''}`
                    : 'Solved first time'
                  : 'Answer'}
              </strong>
              <div>{message}</div>
              {line.length > 0 && <div className="mono">Line: {line.join(' ')}</div>}
              <div className="small faint">
                {status === 'right' && !missed && !hint ? 'Comes back in a few days.' : 'Comes back tomorrow.'}
              </div>
            </div>
          )}
          {done && why.length > 0 && (
            <div className="why">
              <div className="eyebrow">Why{ai.state === 'done' ? ' · coach' : ''}</div>
              {ai.state === 'loading' && <p className="muted">Your coach is writing…</p>}
              {ai.state === 'done' && <p>{ai.text}</p>}
              {(ai.state === 'off' || ai.state === 'error') && why.map((w, k) => <p key={k}>{w}</p>)}
              {ai.state === 'error' && <p className="muted small">{ai.text}</p>}
            </div>
          )}
          <div className="row wrap">
            {!done && status !== 'checking' && (
              <>
                <button className="btn" onClick={() => setHint(true)} disabled={hint}>Hint</button>
                <button className="btn ghost" onClick={() => finish(false, `The answer is ${m.bestSan}.`)}>Show answer</button>
              </>
            )}
            {done && !explore && (
              <button className="btn ghost" onClick={() => { setExplore(true); setFen(m.fen) }}>Play it out</button>
            )}
            {explore && (
              <>
                <button className="btn ghost" onClick={resetBoard}>Reset to puzzle start</button>
                <button className="btn ghost" onClick={() => { setExplore(false); setFen(m.fen) }}>Stop playing out</button>
              </>
            )}
            {done && idx + 1 < items.length && <button className="btn" onClick={next}>Next position</button>}
            {done && idx + 1 >= items.length && (
              <button className="btn" onClick={onExit}>Finish ({score} of {items.length} first time)</button>
            )}
          </div>
          {explore && <p className="muted small">Move pieces for both sides to see how the line plays out. Nothing here is scored.</p>}
        </div>
      </div>
    </div>
  )
}
