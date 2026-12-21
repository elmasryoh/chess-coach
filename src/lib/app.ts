import { createContext, useContext } from 'react'
import type { Settings } from './types'

export type Screen = 'today' | 'review' | 'trainer' | 'tactics' | 'openings' | 'settings'

export interface NavParams {
  /** Mistake trainer / tactics: train these moment ids in order. */
  momentIds?: string[]
  theme?: string
  count?: number
  /** Opening lab: start this drill line straight away. */
  lineId?: string
}

export interface AppCtx {
  settings: Settings
  setSettings: (s: Settings) => Promise<void>
  version: number // bumps when games or analyses change
  bump: () => void
  go: (screen: Screen, params?: NavParams) => void
  params: NavParams
  syncNow: () => void
  syncing: string
  lastSync: number
  error: string
  analysing: string
}

export const Ctx = createContext<AppCtx>(null as unknown as AppCtx)
export const useApp = () => useContext(Ctx)
