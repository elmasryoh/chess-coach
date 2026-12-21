import type { Eval } from './types'

export interface SearchResult {
  /** Score from the side to move's point of view. */
  cp?: number
  mate?: number
  bestUci: string
  pv: string[]
}

type Job = {
  fen: string
  depth: number
  resolve: (r: SearchResult) => void
  reject: (e: Error) => void
}

/**
 * Stockfish (lite, single-threaded WebAssembly) running in a Web Worker.
 * One search at a time; calls are queued.
 */
class Engine {
  private worker: Worker | null = null
  private ready: Promise<void> | null = null
  private queue: Job[] = []
  private busy = false
  private current: { job: Job; last: Partial<SearchResult> } | null = null

  private start(): Promise<void> {
    if (this.ready) return this.ready
    this.ready = new Promise((resolve, reject) => {
      const w = new Worker(import.meta.env.BASE_URL + 'stockfish-19-lite-single.js')
      this.worker = w
      w.onerror = (e) => reject(new Error('Stockfish failed to load: ' + e.message))
      w.onmessage = (e: MessageEvent<string>) => {
        const line = String(e.data)
        if (line === 'readyok') resolve()
        else this.onLine(line)
      }
      w.postMessage('uci')
      w.postMessage('setoption name Hash value 32')
      w.postMessage('isready')
    })
    return this.ready
  }

  private onLine(line: string) {
    const cur = this.current
    if (!cur) return
    if (line.startsWith('info') && line.includes(' pv ') && !line.includes('multipv 2')) {
      const cp = /score cp (-?\d+)/.exec(line)
      const mate = /score mate (-?\d+)/.exec(line)
      const pv = line.split(' pv ')[1]?.trim().split(/\s+/) ?? []
      cur.last = {
        cp: cp ? Number(cp[1]) : undefined,
        mate: mate ? Number(mate[1]) : undefined,
        pv,
      }
    } else if (line.startsWith('bestmove')) {
      const best = line.split(/\s+/)[1]
      const r: SearchResult = {
        cp: cur.last.cp,
        mate: cur.last.mate,
        bestUci: best === '(none)' ? '' : best,
        pv: cur.last.pv ?? (best ? [best] : []),
      }
      if (r.cp === undefined && r.mate === undefined) r.cp = 0
      this.current = null
      this.busy = false
      cur.job.resolve(r)
      this.next()
    }
  }

  private next() {
    if (this.busy || !this.worker) return
    const job = this.queue.shift()
    if (!job) return
    this.busy = true
    this.current = { job, last: {} }
    this.worker.postMessage('position fen ' + job.fen)
    this.worker.postMessage('go depth ' + job.depth)
  }

  async analyse(fen: string, depth: number): Promise<SearchResult> {
    await this.start()
    return new Promise((resolve, reject) => {
      this.queue.push({ fen, depth, resolve, reject })
      this.next()
    })
  }
}

export const engine = new Engine()

/** Convert a side-to-move score to White's point of view. */
export function toWhitePov(r: SearchResult, sideToMove: 'w' | 'b'): Eval {
  const s = sideToMove === 'w' ? 1 : -1
  if (r.mate !== undefined) {
    // "mate 0" means the side to move is already mated
    if (r.mate === 0) return { mate: sideToMove === 'w' ? -1e-9 : 1e-9 }
    return { mate: r.mate * s }
  }
  return { cp: (r.cp ?? 0) * s }
}

/** White's winning chance in [0, 1] (Lichess's model). */
export function whiteWin(e: Eval): number {
  if (e.mate !== undefined) return e.mate > 0 ? 1 : 0
  const cp = Math.max(-1500, Math.min(1500, e.cp ?? 0))
  return 1 / (1 + Math.exp(-0.00368208 * cp))
}

export function formatEval(e: Eval): string {
  if (e.mate !== undefined) return `#${e.mate > 0 ? '' : '-'}${Math.abs(Math.round(e.mate))}`
  const v = (e.cp ?? 0) / 100
  return (v > 0 ? '+' : '') + v.toFixed(1)
}
