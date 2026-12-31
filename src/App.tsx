import { useCallback, useEffect, useRef, useState } from 'react'
import { runAnalysisQueue } from './lib/analysis'
import { Ctx, type AppCtx, type NavParams, type Screen } from './lib/app'
import { syncGames } from './lib/chesscom'
import { protectStorage } from './lib/storage'
import { getMeta, getSettings, recentGames, saveSettings } from './lib/db'
import { DEFAULT_SETTINGS, type Settings } from './lib/types'
import { Openings } from './screens/Openings'
import { SettingsScreen } from './screens/Settings'
import { Welcome } from './screens/Welcome'
import { Tactics } from './screens/Tactics'
import { Home } from './screens/Home'
import { Trainer } from './screens/Trainer'

const NAV: [Screen, string][] = [
  ['home', 'Home'],
  ['trainer', 'Mistake trainer'],
  ['tactics', 'Tactics gym'],
  ['openings', 'Opening lab'],
  ['settings', 'Settings'],
]

// Automatic checks for new games: at most once a day. "Sync now" works any time.
const AUTO_SYNC_MS = 24 * 60 * 60 * 1000
// Older games are analysed only after this long without a click or key press (or while the tab is hidden).
const IDLE_MS = 20 * 1000

function ago(ms: number) {
  if (!ms) return 'never'
  const m = Math.round((Date.now() - ms) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`
}

export default function App() {
  const [settings, setSettingsState] = useState<Settings>(DEFAULT_SETTINGS)
  const [loaded, setLoaded] = useState(false)
  const [screen, setScreen] = useState<Screen>('home')
  const [params, setParams] = useState<NavParams>({})
  const [version, setVersion] = useState(0)
  const [syncing, setSyncing] = useState('')
  const [lastSync, setLastSync] = useState(0)
  const [error, setError] = useState('')
  const [analysing, setAnalysing] = useState('')
  const [, tick] = useState(0)
  const analysisRun = useRef(0)
  const syncBusy = useRef(false)

  const bump = useCallback(() => setVersion((v) => v + 1), [])

  const lastActivity = useRef(Date.now())
  const analysisBusy = useRef(false)
  const analysisAgain = useRef<Settings | null>(null)

  // One analysis loop at a time; a request while it runs restarts it once it finishes its current game.
  const startAnalysis = useCallback(async (s: Settings) => {
    if (analysisBusy.current) {
      analysisAgain.current = s
      analysisRun.current++
      return
    }
    analysisBusy.current = true
    try {
      let next: Settings | null = s
      while (next) {
        const cur: Settings = next
        analysisAgain.current = null
        const run = ++analysisRun.current
        const games = await recentGames(cur.timeClasses, cur.maxGames)
        let lastIdx = -1
        await runAnalysisQueue(
          games,
          cur.depth,
          ({ gameIndex, total, done, ply, plies, waiting }) => {
            if (gameIndex !== lastIdx) {
              if (lastIdx >= 0) bump()
              lastIdx = gameIndex
            }
            if (waiting) {
              setAnalysing(`${done + gameIndex} of ${done + total} games analysed. Older games continue when you take a break.`)
              return
            }
            setAnalysing(`Analysing your games: ${done + gameIndex} of ${done + total} done (game ${done + gameIndex + 1}, move ${Math.ceil(ply / 2)} of ${Math.ceil(plies / 2)})`)
          },
          () => run !== analysisRun.current,
          () => document.hidden || Date.now() - lastActivity.current > IDLE_MS,
        )
        next = analysisAgain.current
      }
    } catch (e) {
      setError('Analysis stopped: ' + (e instanceof Error ? e.message : String(e)))
    } finally {
      analysisBusy.current = false
      setAnalysing('')
      bump()
    }
  }, [bump])

  const doSync = useCallback(async (s: Settings, restartAnalysis = false) => {
    if (syncBusy.current) return
    syncBusy.current = true
    setError('')
    try {
      const r = await syncGames(s, setSyncing)
      setLastSync(Date.now())
      if (r.added) bump()
      // Restarting a running analysis only makes sense when there are new games (or new settings) to take in.
      if (r.added || restartAnalysis || !analysisBusy.current) startAnalysis(s)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setSyncing('')
    } finally {
      syncBusy.current = false
    }
  }, [bump, startAnalysis])

  // Track activity so older games are only analysed while you are not using the app.
  useEffect(() => {
    const mark = () => (lastActivity.current = Date.now())
    const events = ['pointerdown', 'keydown', 'wheel'] as const
    events.forEach((e) => window.addEventListener(e, mark, { passive: true }))
    return () => events.forEach((e) => window.removeEventListener(e, mark))
  }, [])

  useEffect(() => {
    ;(async () => {
      void protectStorage()
      const s = await getSettings()
      setSettingsState(s)
      const last = await getMeta('lastSync', 0)
      setLastSync(last)
      setLoaded(true)
      if (!s.username) return
      // Check chess.com if the last check was over a day ago; otherwise just carry on with any unfinished analysis.
      if (Date.now() - last >= AUTO_SYNC_MS) doSync(s)
      else startAnalysis(s)
    })()
  }, [doSync, startAnalysis])

  // Auto-sync: once a day, checked while the page is open and whenever you come back to the tab.
  useEffect(() => {
    if (!loaded || !settings.username) return
    const due = () => {
      if (Date.now() - lastSync >= AUTO_SYNC_MS) doSync(settings)
    }
    const id = setInterval(due, 30 * 60000)
    const onFocus = due
    window.addEventListener('focus', onFocus)
    const t = setInterval(() => tick((x) => x + 1), 30000)
    return () => {
      clearInterval(id)
      clearInterval(t)
      window.removeEventListener('focus', onFocus)
    }
  }, [loaded, settings, lastSync, doSync])

  const setSettings = useCallback(async (s: Settings) => {
    await saveSettings(s)
    setSettingsState(s)
    doSync(s, true)
  }, [doSync])

  const go = useCallback((s: Screen, p: NavParams = {}) => {
    setScreen(s)
    setParams(p)
    window.scrollTo(0, 0)
  }, [])

  const ctx: AppCtx = {
    settings, setSettings, version, bump, go, params,
    syncNow: () => doSync(settings), syncing, lastSync, error, analysing,
  }

  if (loaded && !settings.username) {
    return (
      <Ctx.Provider value={ctx}>
        <main className="main">
          <Welcome />
        </main>
      </Ctx.Provider>
    )
  }

  return (
    <Ctx.Provider value={ctx}>
      <div className="shell">
        <nav className="side" aria-label="Main">
          <div className="brand">Chess Coach</div>
          {NAV.map(([id, label]) => (
            <button key={id} className={'nav' + (screen === id ? ' active' : '')} onClick={() => go(id)}>
              {label}
            </button>
          ))}
          <div className="syncbox">
            <div>chess.com: <strong>{settings.username || 'not set'}</strong></div>
            <div>{syncing || `Last sync ${ago(lastSync)}`}</div>
            {analysing && <div>{analysing}</div>}
            {error && <div className="err">{error}</div>}
            <button className="btn small" onClick={() => doSync(settings)} disabled={!!syncing}>
              Sync now
            </button>
          </div>
        </nav>
        <main className="main">
          {!loaded ? null : screen === 'home' ? (
            <Home />
          ) : screen === 'trainer' ? (
            <Trainer key={JSON.stringify(params)} />
          ) : screen === 'tactics' ? (
            <Tactics key={JSON.stringify(params)} />
          ) : screen === 'openings' ? (
            <Openings key={JSON.stringify(params)} />
          ) : (
            <SettingsScreen />
          )}
        </main>
      </div>
    </Ctx.Provider>
  )
}
