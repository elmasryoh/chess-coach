import Anthropic from '@anthropic-ai/sdk'
import { db, getMeta, setMeta } from './db'
import { pvToSan } from './tactics'
import { THEME_LABEL, type Moment } from './types'

/**
 * Hybrid explanations: the engine line and the rule-based facts are worked out locally,
 * then Claude Haiku rewrites them as two plain sentences pitched at the player's rating.
 * Each position is explained once and cached in IndexedDB.
 */

const MODEL = 'claude-haiku-5-5'
const KEY_META = 'anthropicKey' // kept out of backups (see exportAll)
const CACHE_PREFIX = 'why:'

export async function getApiKey(): Promise<string> {
  return getMeta<string>(KEY_META, '')
}

export async function setApiKey(key: string) {
  await setMeta(KEY_META, key.trim())
}

const SYSTEM = `You are a friendly chess coach explaining one position to a club player.
Rewrite the facts you are given as at most two short sentences, 45 words in total.
Rules:
- Use only the facts, moves and line given. Never add moves, evaluations, plans or ideas that are not in them.
- Pitch it at the player's rating: plain words, concrete pieces and squares, no jargon such as "prophylaxis", "zwischenzug" or "initiative".
- Speak to the player as "you". If they played a mistake, say plainly what it allowed, then what the better move does.
- No headings, lists, quotes, praise, exclamation marks or closing advice. Plain text only.`

function sideName(fen: string) {
  return fen.split(' ')[1] === 'w' ? 'White' : 'Black'
}

function buildPrompt(m: Moment, facts: string[], rating?: number) {
  const line = pvToSan(m.fen, m.pv, 6).join(' ')
  const parts = [
    `Player rating: about ${rating ?? 900}.`,
    `Position (FEN): ${m.fen}`,
    `${sideName(m.fen)} to move.`,
    m.kind === 'mistake' ? `The player played ${m.playedSan}, which was a ${m.severity}.` : `This is a tactic the player can find.`,
    `Better move: ${m.bestSan}. Engine line: ${line}.`,
    `Themes: ${m.themes.map((t) => THEME_LABEL[t]).join(', ')}.`,
    `Facts:`,
    ...facts.map((f) => `- ${f}`),
  ]
  return parts.join('\n')
}

export type AiResult = { text: string; source: 'claude' } | { error: string }

export async function cachedWhy(m: Moment): Promise<string | undefined> {
  const row = await db.meta.get(CACHE_PREFIX + m.id)
  return row ? (row.value as string) : undefined
}

export async function aiWhy(m: Moment, facts: string[], rating?: number): Promise<AiResult> {
  const cached = await cachedWhy(m)
  if (cached) return { text: cached, source: 'claude' }
  const apiKey = await getApiKey()
  if (!apiKey) return { error: 'no-key' }

  // Runs in your own browser with your own key, which never leaves this computer except to call Anthropic.
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true })
  try {
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 1024,
      output_config: { effort: 'low' },
      system: SYSTEM,
      messages: [{ role: 'user', content: buildPrompt(m, facts, rating) }],
    })
    if (response.stop_reason === 'refusal') return { error: 'refused' }
    const text = response.content
      .flatMap((b) => (b.type === 'text' ? [b.text] : []))
      .join(' ')
      .trim()
    if (!text) return { error: 'empty' }
    await setMeta(CACHE_PREFIX + m.id, text)
    return { text, source: 'claude' }
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return { error: 'The API key was not accepted. Check it in Settings.' }
    if (e instanceof Anthropic.RateLimitError) return { error: 'Claude is busy right now (rate limited).' }
    if (e instanceof Anthropic.APIError) return { error: `Claude returned an error (${e.status}).` }
    return { error: 'Could not reach Claude. Check your internet connection.' }
  }
}

const PROFILE_SYSTEM = `You are a friendly, encouraging chess coach describing a club player's style to them.
Write one paragraph of 5 to 10 short sentences, addressed to the player as "you".
Rules:
- Use only the facts given. Never invent games, moves, openings or numbers.
- Be balanced and constructive: lead with what kind of player they are and where they shine, give at most two sentences on what to focus on, and end with how they can use their strengths to win more games.
- Pitch it at the player's rating: plain words, no jargon such as "prophylaxis", "initiative" or "positional understanding".
- No headings, lists, quotes or exclamation marks. Plain text only.`

/** Claude writes the player profile from locally computed facts. */
export async function aiProfile(facts: string[], rating?: number): Promise<AiResult> {
  const apiKey = await getApiKey()
  if (!apiKey) return { error: 'no-key' }
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true })
  try {
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 1024,
      output_config: { effort: 'low' },
      system: PROFILE_SYSTEM,
      messages: [{ role: 'user', content: [`Player rating: about ${rating ?? 900}.`, 'Facts:', ...facts.map((f) => `- ${f}`)].join('\n') }],
    })
    if (response.stop_reason === 'refusal') return { error: 'refused' }
    const text = response.content
      .flatMap((b) => (b.type === 'text' ? [b.text] : []))
      .join(' ')
      .trim()
    return text ? { text, source: 'claude' } : { error: 'empty' }
  } catch {
    return { error: 'Could not reach Claude.' }
  }
}

/** A one-off call to check that a pasted key works. */
export async function testKey(key: string): Promise<string> {
  const client = new Anthropic({ apiKey: key.trim(), dangerouslyAllowBrowser: true })
  try {
    await client.messages.create({
      model: MODEL,
      max_tokens: 64,
      output_config: { effort: 'low' },
      messages: [{ role: 'user', content: 'Reply with the word ok.' }],
    })
    return 'Key works.'
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return 'That key was not accepted.'
    if (e instanceof Anthropic.APIError) return `Claude returned an error (${e.status}).`
    return 'Could not reach Claude.'
  }
}
