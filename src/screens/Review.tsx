import { Fragment, useEffect, useState } from 'react'
import { useApp } from '../lib/app'
import { recentGames } from '../lib/db'
import { buildReport, ensureSummaries, moveLabel, userMistakes, withAnalyses, type GameWithAnalysis, type Report } from '../lib/stats'
import { THEME_LABEL } from '../lib/types'

const COUNTS = [10, 25, 50, 100]

export function Review() {
  const { settings, version, go, analysing } = useApp()
  const [count, setCount] = useState(25)
  const [tc, setTc] = useState<string>('all')
  const [rows, setRows] = useState<GameWithAnalysis[]>([])
  const [report, setReport] = useState<Report | null>(null)
  const [open, setOpen] = useState<string | null>(null)

  useEffect(() => {
    ;(async () => {
      const classes = tc === 'all' ? settings.timeClasses : [tc]
      const r = await ensureSummaries(await withAnalyses(await recentGames(classes, count)))
      setRows(r)
      setReport(buildReport(r))
    })()
  }, [settings, version, count, tc])

  const phaseTotal = report ? Math.max(1, report.byPhase.opening + report.byPhase.middlegame + report.byPhase.endgame) : 1

  return (
    <div>
      <h2 className="pagehead">Your last {count} games</h2>
      <div className="row wrap">
        {COUNTS.map((n) => (
          <button key={n} className={'pill' + (n === count ? ' on' : '')} onClick={() => setCount(n)}>
            {n} games
          </button>
        ))}
        <span className="sep" />
        {['all', ...settings.timeClasses].map((t) => (
          <button key={t} className={'pill' + (t === tc ? ' on' : '')} onClick={() => setTc(t)}>
            {t === 'all' ? 'All' : t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>
      {report && report.analysed < report.games && (
        <p className="muted">
          {report.analysed} of {report.games} games analysed so far. {analysing ? 'Analysis is running in the background.' : ''}
        </p>
      )}
      {report && (
        <>
          <div className="tiles">
            <div className="tile"><div className="num">{report.wins}-{report.draws}-{report.losses}</div><div className="muted">wins, draws, losses</div></div>
            <div className="tile"><div className="num">{report.avgAccuracy.toFixed(0)}</div><div className="muted">average accuracy</div></div>
            <div className="tile"><div className="num">{report.blundersPerGame.toFixed(1)}</div><div className="muted">blunders per game</div></div>
            <div className="tile"><div className="num">{Math.round(report.timeTroubleShare * 100)}%</div><div className="muted">of mistakes made in time trouble</div></div>
          </div>
          <div className="cols">
            <section className="panel">
              <h2>Mistakes by phase</h2>
              {(['opening', 'middlegame', 'endgame'] as const).map((p) => (
                <div key={p} className="barrow">
                  <div className="between"><span>{p[0].toUpperCase() + p.slice(1)}</span><span className="muted">{Math.round((report.byPhase[p] / phaseTotal) * 100)}%</span></div>
                  <div className="bar"><div style={{ width: `${(report.byPhase[p] / phaseTotal) * 100}%` }} /></div>
                </div>
              ))}
              <h2 className="mt">Most common patterns</h2>
              <table>
                <thead><tr><th>Pattern</th><th>Times</th><th>Games</th><th /></tr></thead>
                <tbody>
                  {report.byTheme.slice(0, 8).map((t) => (
                    <tr key={t.theme}>
                      <td>{THEME_LABEL[t.theme]}</td>
                      <td>{t.count}</td>
                      <td>{t.games}</td>
                      <td>{t.theme !== 'positional' && <button className="link" onClick={() => go('trainer', { theme: t.theme })}>Train</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {report.byPiece.length > 0 && (
                <p className="muted small">Piece you err with most: {report.byPiece[0].piece} ({report.byPiece[0].count} times).</p>
              )}
            </section>
          </div>
          <section className="panel">
            <h2>Games</h2>
            <div className="scroll">
              <table>
                <thead><tr><th>Date</th><th>Opponent</th><th>Opening</th><th>Result</th><th>Accuracy</th><th>Summary</th><th /></tr></thead>
                <tbody>
                  {rows.map(({ game, analysis }) => {
                    const ms = userMistakes(analysis, 'inaccuracy')
                    return (
                      <Fragment key={game.id}>
                        <tr>
                          <td>{new Date(game.endTime * 1000).toLocaleDateString()}</td>
                          <td>{game.oppName} ({game.oppRating})</td>
                          <td className="small">{game.opening}</td>
                          <td className={'res ' + game.result}>{game.result}</td>
                          <td>{analysis ? analysis.accuracy.toFixed(0) : '…'}</td>
                          <td className="small">
                            {analysis?.summary ? analysis.summary.headline : 'Analysing…'}
                          </td>
                          <td className="nowrap">
                            {analysis?.summary && (
                              <button className="link" onClick={() => setOpen(open === game.id ? null : game.id)}>
                                {open === game.id ? 'Hide' : 'Read summary'}
                              </button>
                            )}{' '}
                            <a href={game.url} target="_blank" rel="noreferrer">chess.com</a>
                          </td>
                        </tr>
                        {open === game.id && (
                          <tr className="detail">
                            <td colSpan={7}>
                              <dl className="summary">
                                {analysis?.summary?.sections.map((sec) => (
                                  <Fragment key={sec.label}>
                                    <dt>{sec.label}</dt>
                                    <dd>{sec.text}</dd>
                                  </Fragment>
                                ))}
                              </dl>
                              {ms.length > 0 && <div className="strong mt">Every error</div>}
                              {ms.map((m) => (
                                <div key={m.id} className="between mrow">
                                  <span>
                                    <strong>{moveLabel(m.ply)} {m.playedSan}</strong> {m.severity}
                                    {m.timeTrouble ? ', in time trouble' : ''}. Better: {m.bestSan}.{' '}
                                    <span className="muted">{m.themes.map((t) => THEME_LABEL[t]).join(', ')}</span>
                                  </span>
                                  <button className="link" onClick={() => go('trainer', { momentIds: [m.id] })}>Train this</button>
                                </div>
                              ))}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {!rows.length && <p className="muted">No games yet. Check your username in Settings and press Sync now.</p>}
          </section>
        </>
      )}
    </div>
  )
}
