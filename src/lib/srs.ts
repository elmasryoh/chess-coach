import { db } from './db'
import type { Card, CardKind, Theme } from './types'

const DAY = 86400000
// Solved cards come back after 3, 7, 21, then 60 days. Missed cards come back tomorrow.
export const LADDER = [3, 7, 21, 60]

export function startOfToday() {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export async function ensureCard(id: string, kind: CardKind, theme?: Theme): Promise<Card> {
  const existing = await db.cards.get(id)
  if (existing) return existing
  const card: Card = { id, kind, theme, due: Date.now(), step: -1, reps: 0, lapses: 0, created: Date.now() }
  await db.cards.put(card)
  return card
}

export async function grade(id: string, kind: CardKind, correct: boolean, theme?: Theme) {
  const card = await ensureCard(id, kind, theme)
  const tomorrow = startOfToday() + DAY
  if (correct) {
    card.step = Math.min(card.step + 1, LADDER.length - 1)
    card.due = startOfToday() + LADDER[card.step] * DAY
  } else {
    card.step = -1
    card.lapses++
    card.due = tomorrow
  }
  card.reps++
  await db.cards.put(card)
  await db.attempts.add({ cardId: id, kind, theme, correct, at: Date.now() })
  return card
}

export async function dueCards(kind: CardKind): Promise<Card[]> {
  const now = Date.now()
  return (await db.cards.where('kind').equals(kind).toArray()).filter((c) => c.due <= now).sort((a, b) => a.due - b.due)
}

export function isMastered(c: Card) {
  return c.step >= 2
}
