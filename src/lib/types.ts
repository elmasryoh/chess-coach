export type TimeClass = 'bullet' | 'blitz' | 'rapid' | 'daily'
export type Color = 'w' | 'b'
export type Result = 'win' | 'loss' | 'draw'

export interface Game {
  id: string // chess.com game url
  url: string
  endTime: number // unix seconds
  timeClass: TimeClass
  timeControl: string
  pgn: string
  userColor: Color
  result: Result
  userRating: number
  oppName: string
  oppRating: number
  opening: string // human-readable opening name from the PGN ECOUrl tag
  eco: string
}

/** Engine evaluation from White's point of view. */
export interface Eval {
  cp?: number
  mate?: number // positive = White mates
}

export interface Ply {
  fenBefore: string
  san: string
  uci: string
  color: Color
  evalBefore: Eval
  bestUci: string
  bestSan: string
  pv: string[] // engine line from fenBefore, in uci
  clock?: number // seconds left after this move
}

export type Severity = 'inaccuracy' | 'mistake' | 'blunder'
export type Phase = 'opening' | 'middlegame' | 'endgame'

export type Theme =
  | 'hanging-piece'
  | 'missed-capture'
  | 'fork'
  | 'pin-skewer'
  | 'back-rank'
  | 'missed-mate'
  | 'allowed-mate'
  | 'forcing-check'
  | 'allowed-fork'
  | 'positional'

export interface Moment {
  id: string // gameId#ply
  gameId: string
  ply: number
  fen: string // position before the move, side to move = who erred / who had the chance
  side: 'user' | 'opponent' // who is to move in this position
  kind: 'mistake' | 'chance' // mistake = the mover erred; chance = a tactic the mover had after the other side erred
  found: boolean // for chances: did the mover play the best move?
  playedSan: string
  bestUci: string
  bestSan: string
  pv: string[]
  severity: Severity
  winLoss: number // drop in win chance for the mover, 0..1
  themes: Theme[]
  tactical: boolean // best move was a concrete tactic (usable as a puzzle)
  phase: Phase
  timeTrouble: boolean
  piece: string
}

export interface Analysis {
  gameId: string
  version: number
  depth: number
  plies: Ply[]
  moments: Moment[]
  accuracy: number // user's accuracy 0..100
  analysedAt: number
  summary?: GameSummary // written once from the analysis and saved with it
}

export interface GameSummary {
  version: number
  headline: string // one line for the games table
  sections: { label: string; text: string }[]
}

export type CardKind = 'mistake' | 'tactic' | 'opening'

export interface Card {
  id: string // mistake/tactic: moment id; opening: 'open:' + color + line
  kind: CardKind
  due: number // ms epoch
  step: number // index into the interval ladder
  reps: number
  lapses: number
  theme?: Theme
  created: number
}

export interface Attempt {
  id?: number
  cardId: string
  kind: CardKind
  theme?: Theme
  correct: boolean
  at: number
}

export interface Settings {
  username: string
  timeClasses: TimeClass[]
  depth: number
  dailyMinutes: number
  pollMinutes: number
  maxGames: number
  aiExplain: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  username: '', // asked for on first open
  timeClasses: ['blitz', 'rapid'],
  depth: 12,
  dailyMinutes: 20,
  pollMinutes: 5,
  maxGames: 200,
  aiExplain: false,
}

export const THEME_LABEL: Record<Theme, string> = {
  'hanging-piece': 'Leaving a piece hanging',
  'missed-capture': 'Missing free material',
  fork: 'Forks',
  'pin-skewer': 'Pins and skewers',
  'back-rank': 'Back-rank threats',
  'missed-mate': 'Missed checkmates',
  'allowed-mate': 'Allowing checkmate',
  'forcing-check': 'Forcing checks',
  'allowed-fork': 'Walking into forks',
  positional: 'Positional slips',
}
