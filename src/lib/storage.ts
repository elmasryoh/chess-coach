/**
 * Asks the browser to keep this site's data (games, analysis, training history) instead of clearing it
 * when space runs low or the site has not been visited for a while. Chrome and Edge decide on their own,
 * usually yes for sites you visit often; Firefox may ask; Safari may still clear it after long gaps.
 */
export async function protectStorage(): Promise<boolean> {
  if (!navigator.storage?.persist) return false
  if (await navigator.storage.persisted()) return true
  try {
    return await navigator.storage.persist()
  } catch {
    return false
  }
}

export async function isProtected(): Promise<boolean> {
  return (await navigator.storage?.persisted?.()) ?? false
}

/** Approximate space used by this site, in MB. */
export async function usedMb(): Promise<number | undefined> {
  const est = await navigator.storage?.estimate?.()
  return est?.usage !== undefined ? Math.round((est.usage / 1e6) * 10) / 10 : undefined
}
