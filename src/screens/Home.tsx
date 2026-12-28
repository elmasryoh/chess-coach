import { useEffect, useState } from 'react'
import { useApp } from '../lib/app'
import { allMistakes, loadRows, todaysPlan, topThemes, type PlanBlock } from '../lib/plan'
import { ensureProfile, PROFILE_GAMES, PROFILE_REFRESH, type ProfileState } from '../lib/profile'
import { Review } from './Review'

/** Home: today's plan, your style, and the review of your recent games on one page. */
export function Home() {
  const { settings, version, go, analysing, syncing } = useApp()
  const [blocks, setBlocks] = useState<PlanBlock[]>([])
  const [watch, setWatch] = useState<{ label: string; count: number }[]>([])
  const [sample, setSample] = useState({ games: 0, analysed: 0, analysedAll: 0, timeShare: 0 })
  const [profile, setProfile] = useState<ProfileState | null>(null)

  useEffect(() => {
    ;(async () => {
      const rows = await loadRows(settings)
      setBlocks(await todaysPlan(settings, rows))
      const recent = rows.slice(0, 40).filter((r) => r.analysis)
      const ms = allMistakes(recent)
      setWatch(topThemes(ms.filter((m) => !m.themes.includes('positional')), 3))
      setSample({
        games: rows.length,
        analysed: recent.length,
        analysedAll: rows.filter((r) => r.analysis).length,
        timeShare: ms.length ? ms.filter((m) => m.timeTrouble).length / ms.length : 0,
      })
      setProfile(await ensureProfile(settings, rows))
    })()
  }, [settings, version])

  function start(b: PlanBlock) {
    if (b.kind === 'mistake') go('trainer', { momentIds: b.momentIds })
    else if (b.kind === 'tactic') go('tactics', { momentIds: b.momentIds })
    else if (b.lineId) go('openings', { lineId: b.lineId })
  }

  const hour = new Date().getHours()
  const greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'

  return (
    <div>
      <h1>{greet}. {settings.dailyMinutes} minutes today?</h1>
      <p className="lead">
        Your plan is built from your last {sample.analysed} analysed games
        {sample.games > sample.analysedAll ? ` (${sample.games - sample.analysedAll} older games still waiting for analysis)` : ''}.
      </p>
      {!sample.games && (
        <div className="panel">
          <h2>{syncing ? 'Fetching your games from chess.com…' : 'No games yet'}</h2>
          <p className="muted">
            The first sync pulls up to {settings.maxGames} of your recent {settings.timeClasses.join(' and ')} games. Analysis
            then runs in the background on your computer.
          </p>
        </div>
      )}
      <section className="panel">
        <h2>Today's plan</h2>
        {blocks.map((b) => (
          <div key={b.kind} className="block">
            <div className="mins">{b.minutes} min</div>
            <div className="grow">
              <div className="strong">{b.title}</div>
              <div className="muted small">{b.detail}</div>
              {b.doneToday > 0 && <div className="small">Done today: {b.doneToday}</div>}
            </div>
            <button
              className="btn"
              disabled={b.kind === 'opening' ? !b.lineId : !b.momentIds?.length}
              onClick={() => start(b)}
            >
              Start
            </button>
          </div>
        ))}
        {analysing && <p className="muted small">{analysing}. The plan updates as games finish.</p>}
      </section>
      <section className="panel">
        <h2>Style</h2>
        <div className="profile">
          {profile?.profile ? (
            <>
              <p>{profile.profile.text}</p>
              <p className="muted small">
                Based on your last {profile.profile.gameIds.length} analysed games
                {profile.profile.source === 'claude' ? ', written by Claude' : ''}. It updates after{' '}
                {PROFILE_REFRESH - profile.newSince} more new {PROFILE_REFRESH - profile.newSince === 1 ? 'game' : 'games'}.
              </p>
            </>
          ) : (
            <p className="muted">
              Your player profile appears once your last {PROFILE_GAMES} games are analysed ({profile?.analysed ?? 0} so far). It
              describes how you play, where you shine and how to use that to win more.
            </p>
          )}
        </div>
        {watch.length ? (
          <ol className="watch">
            {watch.map((w) => (
              <li key={w.label}>
                <strong>{w.label}</strong>
                <div className="muted small">{w.count} times in your last {sample.analysed} games</div>
              </li>
            ))}
            {sample.timeShare >= 0.25 && (
              <li>
                <strong>Time trouble</strong>
                <div className="muted small">{Math.round(sample.timeShare * 100)}% of your mistakes come with under 10% of your clock left</div>
              </li>
            )}
          </ol>
        ) : (
          <p className="muted">Things to watch out for appear after your first games are analysed.</p>
        )}
      </section>
      <Review />
    </div>
  )
}
