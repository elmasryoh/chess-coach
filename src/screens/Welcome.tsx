import { useState } from 'react'
import { useApp } from '../lib/app'
import { findPlayer } from '../lib/chesscom'

/** Shown on first open, before any games are synced: asks whose games to coach. */
export function Welcome() {
  const { settings, setSettings } = useApp()
  const [name, setName] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim()) return
    setBusy(true)
    setNote('Looking you up on chess.com…')
    try {
      const found = await findPlayer(name)
      if (!found) {
        setNote(`No chess.com player called “${name.trim()}”. Check the spelling and try again.`)
        return
      }
      await setSettings({ ...settings, username: found })
    } catch (err) {
      setNote(`Could not reach chess.com (${err instanceof Error ? err.message : String(err)}). Try again in a moment.`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="welcome">
      <h1>Welcome to Chess Coach</h1>
      <p className="lead">
        Enter your chess.com username. Chess Coach fetches your recent games, analyses them on this computer, and builds
        training from your own mistakes. Everything stays in this browser.
      </p>
      <form className="panel form" onSubmit={submit}>
        <label>
          chess.com username
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" spellCheck={false} />
        </label>
        <button className="btn" type="submit" disabled={busy || !name.trim()}>
          Start
        </button>
        {note && <p className="muted small">{note}</p>}
      </form>
      <p className="muted small">You can change the account and which time controls to coach later in Settings.</p>
    </div>
  )
}
