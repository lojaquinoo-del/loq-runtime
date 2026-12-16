import type { Level } from './profile'

const key = 'loq.level'
let level: Level = 'balanced'
try { if (localStorage.getItem(key) === 'lightest') level = 'lightest' } catch { /* session only */ }

export function storedLevel(): Level { return level }
export function storeLevel(next: Level): void {
  level = next
  try { localStorage.setItem(key, next) } catch { /* session only */ }
}
