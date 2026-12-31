import { useEffect, useState } from 'react'
import { getApiKey, setApiKey, testKey } from '../lib/ai'
import { PRIORITY_GAMES } from '../lib/analysis'
import { isProtected, protectStorage, usedMb } from '../lib/storage'
import { useApp } from '../lib/app'
import { db, exportAll, importAll } from '../lib/db'
import type { Settings, TimeClass } from '../lib/types'

const CLASSES: TimeClass[] = ['bullet', 'blitz', 'rapid', 'daily']

export function SettingsScreen() {
  const { settings, setSettings, bump, version } = useApp()
  const [s, setS] = useState<Settings>(settings)
  const [note, setNote] = useState('')
  const [key, setKey] = useState('')
  const [keyNote, setKeyNote] = useState('')

  const [stored, setStored] = useState<{ games: number; analysed: number; protected: boolean; mb?: number } | null>(null)

  useEffect(() => {
    getApiKey().then(setKey)
  }, [])

  useEffect(() => {
    ;(async () => {
      const [games, analysed, prot, mb] = await Promise.all([db.games.count(), db.analyses.count(), isProtected(), usedMb()])
      setStored({ games, analysed, protected: prot, mb })
    })()
  }, [version])

  async function protect() {
    const ok = await protectStorage()
    setStored((x) => (x ? { ...x, protected: ok } : x))
    setNote(ok ? 'Your data is now protected.' : 'This browser declined. Keep a backup to be safe.')
  }

  async function saveKey() {
    await setApiKey(key)
    setKeyNote(key.trim() ? 'Checking the key…' : 'Key removed.')
    if (key.trim()) setKeyNote(await testKey(key))
  }

  async function save() {
    await setSettings({ ...s, username: s.username.trim() })
    setNote('Saved. Syncing…')
  }

  async function doExport() {
    const data = await exportAll()
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `chess-coach-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
  }

  async function doImport(file: File) {
    await importAll(JSON.parse(await file.text()))
    bump()
    setNote('Backup restored.')
  }

  async function reset() {
    if (!window.confirm('Delete all games, analysis and training history from this browser?')) return
    await Promise.all([db.games.clear(), db.analyses.clear(), db.cards.clear(), db.attempts.clear(), db.meta.clear()])
    bump()
    setNote('All data cleared. Press Sync now to start again.')
  }

  return (
    <div>
      <h1>Settings</h1>
      <section className="panel form">
        <label>
          chess.com username
          <input value={s.username} onChange={(e) => setS({ ...s, username: e.target.value })} />
        </label>
        <fieldset>
          <legend>Time controls to coach</legend>
          {CLASSES.map((c) => (
            <label key={c} className="check">
              <input
                type="checkbox"
                checked={s.timeClasses.includes(c)}
                onChange={(e) =>
                  setS({ ...s, timeClasses: e.target.checked ? [...s.timeClasses, c] : s.timeClasses.filter((x) => x !== c) })
                }
              />
              {c[0].toUpperCase() + c.slice(1)}
            </label>
          ))}
        </fieldset>
        <label>
          Training minutes per day
          <input type="number" min={5} max={120} value={s.dailyMinutes} onChange={(e) => setS({ ...s, dailyMinutes: Number(e.target.value) })} />
        </label>
        <label>
          Games to keep and analyse
          <input type="number" min={20} max={1000} value={s.maxGames} onChange={(e) => setS({ ...s, maxGames: Number(e.target.value) })} />
        </label>
        <label>
          <span>
            Engine depth: <strong>{s.depth}</strong>{' '}
            <span className="muted small">
              ({s.depth <= 10 ? 'fast, rougher' : s.depth <= 13 ? 'balanced' : s.depth <= 16 ? 'thorough, slower' : 'very slow'}; raising it re-analyses your games)
            </span>
          </span>
          <input type="range" min={8} max={20} step={1} value={s.depth} onChange={(e) => setS({ ...s, depth: Number(e.target.value) })} />
          <span className="between muted small"><span>8 · faster</span><span>20 · deeper</span></span>
        </label>
        <p className="muted small">
          New games are fetched from chess.com automatically once a day, or any time you press Sync now. Games that are
          already analysed are kept; only new ones are analysed.
        </p>
        <div className="row">
          <button className="btn" onClick={save}>Save</button>
          {note && <span className="muted">{note}</span>}
        </div>
      </section>
      <section className="panel form">
        <h2>Explanations by Claude</h2>
        <p className="muted">
          Off: the "why" under each answer comes from simple chess rules, free and offline. On: the app still works out the facts
          from the engine, then Claude Haiku rewrites them as two plain sentences at your level. Each position is explained once
          and saved, so you only pay for it once. Your key is stored in this browser only and is left out of backups.
        </p>
        <label className="check">
          <input type="checkbox" checked={s.aiExplain} onChange={(e) => setS({ ...s, aiExplain: e.target.checked })} />
          Use Claude for explanations (press Save above to apply)
        </label>
        <label>
          Anthropic API key
          <input type="password" autoComplete="off" placeholder="sk-ant-…" value={key} onChange={(e) => setKey(e.target.value)} />
        </label>
        <div className="row">
          <button className="btn ghost" onClick={saveKey}>Save key</button>
          {keyNote && <span className="muted">{keyNote}</span>}
        </div>
        <p className="muted small">Get a key at console.anthropic.com under API keys. Usage is billed to your Anthropic account.</p>
      </section>
      <section className="panel">
        <h2>Your data</h2>
        {stored && (
          <p>
            Saved in this browser: <strong>{stored.games}</strong> games, <strong>{stored.analysed}</strong> analysed
            {stored.mb !== undefined ? ` (${stored.mb} MB)` : ''}. Analysed games are kept, so only new games are analysed.
            Your newest {PRIORITY_GAMES} are analysed straight away and older ones while you're not using the app.
          </p>
        )}
        {stored && (
          <p className={stored.protected ? 'muted' : ''}>
            {stored.protected
              ? 'Protected: the browser has agreed not to clear this data on its own.'
              : 'Not protected yet: the browser may clear this data if space runs low or you stay away for a long time.'}{' '}
            {!stored.protected && (
              <button className="link" onClick={protect}>
                Ask to protect it
              </button>
            )}
          </p>
        )}
        <p className="muted">Everything is stored in this browser only. Export a backup before clearing browser data or moving to another computer.</p>
        <div className="row wrap">
          <button className="btn ghost" onClick={doExport}>Export backup</button>
          <label className="btn ghost">
            Import backup
            <input type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && doImport(e.target.files[0])} />
          </label>
          <button className="btn ghost" onClick={reset}>Clear all data</button>
        </div>
      </section>
    </div>
  )
}
