import type { ConfigFit } from '../budget'

/** One "card memory summary" line of the engine, about every 30 seconds. */
export interface VramUse { used: number; budget: number; target: number }
export function parseVramUse(text: string): VramUse | null {
  if (!text.includes('card memory summary')) return null
  const read = (name: string) => Number(new RegExp(`\\b${name}=(\\d+)\\b`).exec(text)?.[1] ?? NaN)
  const use = { used: read('card_mb'), budget: read('budget_mb'), target: read('target_mb') }
  return Object.values(use).every(Number.isFinite) && use.budget > 0 && use.used > 0 ? use : null
}

export interface Measured extends VramUse { samples: number; signature: string }
/** Keep the highest use, with the limits that held at that moment. */
export function addSample(previous: Measured | null, use: VramUse, signature: string): Measured {
  const same = previous?.signature === signature ? previous : null
  const peak = same && same.used >= use.used ? same : use
  return { used: peak.used, budget: peak.budget, target: peak.target, samples: (same?.samples ?? 0) + 1, signature }
}

export function measuredVerdict({ used, budget, target }: VramUse): ConfigFit['verdict'] {
  return used > budget ? 'over' : used > target ? 'tight' : 'fits'
}

const MARGIN = 0.55 // budget.ts: the headroom under which a setup is "tight"
/**
 * VODKA's estimate assumes the engine's own streaming target: a third of the
 * card's budget on cards under 10 GB. A lower --stream-budget takes the
 * difference off the streamed textures and geometry.
 */
export function withStreamLimit(fit: ConfigFit, limitMb: number | null): ConfigFit {
  if (!limitMb || !fit.budget_gb || fit.total_vram_gb >= 10) return fit
  const saved = Math.round((fit.budget_gb / 3 - limitMb / 1024) * 100) / 100
  if (saved <= 0) return fit
  const estimated = Math.round((fit.estimated_gb - saved) * 100) / 100
  const over = estimated >= fit.budget_gb
  const tight = over || estimated + MARGIN >= fit.budget_gb
  const memory = (key: string) => key.startsWith('Estimated VRAM use') || key.startsWith('At most {0} GB')
  const others = fit.reasons.filter(reason => !memory(reason.key))
  return {
    ...fit,
    estimated_gb: estimated,
    verdict: over ? 'over' : tight || others.length ? 'tight' : 'fits',
    segments: fit.segments.map(part => part.id === 'console' ? { ...part, gb: Math.round((part.gb - saved) * 100) / 100 } : part),
    reasons: over ? fit.reasons : [
      ...(tight ? [{ key: 'At most {0} GB of VRAM headroom.', params: [String(MARGIN)] }] : []), ...others],
    trim_actions: over ? fit.trim_actions : [],
  }
}
