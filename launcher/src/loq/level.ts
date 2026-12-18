import type { Level } from './profile'

const key = 'loq.level'
let level: Level = 'balanced'
try {
  const saved = localStorage.getItem(key)
  if (saved === 'lightest' || saved === 'smooth' || saved === 'city' || saved === 'beauty' || saved === 'photo' || saved === 'seriesx') level = saved
} catch { /* session only */ }

export function storedLevel(): Level { return level }
export function storeLevel(next: Level): void {
  level = next
  try { localStorage.setItem(key, next) } catch { /* session only */ }
}
