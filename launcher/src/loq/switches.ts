import type { Config } from '../types'
import { type Edit, parseUndo, SHARP } from './profile.ts'

/**
 * Four switches of the Lab share a few settings. Each is remembered by itself, and the settings
 * are worked out from all of them together, so one never turns another off.
 * The picture's drawing size goes by the sharpest wish: Sharper picture, then the goal, then More FPS.
 */
export type Switch = 'faster' | 'seriesX' | 'goal' | 'sharp'
export type Switches = Record<Switch, boolean>
/** What these settings hold with every switch off. */
export type Base = Record<typeof OWNED[number], string>
export interface Saved { base: Base; on: Switches }
type Read = (key: string) => string

const LAUNCH = ['console', 'dlssPreset'] as const
const OWNED = [...LAUNCH, 'upscaler', 'upscaler_mode', 'frame_generation', 'draw_scale', 'crowd_density', 'traffic_density'] as const
const LIGHT = ['balanced', 'performance', 'ultra performance']

const read = (config: Config, value: Read): Base => Object.fromEntries(OWNED.map(key =>
  [key, key === 'console' || key === 'dlssPreset' ? String(config.launch[key] ?? 'default') : value(key)])) as Base
const over = (text: string, most: number) => parseFloat(text) > most
/** An unset scale is the game's full one. */
const atMost = (text: string, most: number) => parseFloat(text) <= most

export function compose(base: Base, on: Switches): Base {
  const now = { ...base }
  if (on.faster) {
    Object.assign(now, { console: on.seriesX ? 'series-x' : 'series-s', dlssPreset: 'default', upscaler: 'dlss', frame_generation: '2x' })
    if (over(now.draw_scale, 100)) now.draw_scale = '100%'
    if (![...LIGHT, 'quality'].includes(now.upscaler_mode)) now.upscaler_mode = 'quality'
  }
  if (on.goal) {
    if (!LIGHT.includes(now.upscaler_mode)) now.upscaler_mode = 'balanced'
    if (!atMost(now.draw_scale, 70)) now.draw_scale = '70%'
    if (!atMost(now.crowd_density, 50)) now.crowd_density = '50%'
    if (!atMost(now.traffic_density, 50)) now.traffic_density = '50%'
  }
  if (on.sharp) now.upscaler_mode = SHARP
  return now
}

/** The switches as the settings stand now. What was changed elsewhere since becomes part of the base. */
export function current(saved: Saved | null, config: Config, value: Read): Saved {
  const now = read(config, value)
  const sharp = now.upscaler_mode === SHARP
  const on: Switches = {
    faster: !!saved?.on.faster && !over(now.draw_scale, 100),
    goal: !!saved?.on.goal && atMost(now.draw_scale, 70) && atMost(now.crowd_density, 50) && atMost(now.traffic_density, 50),
    seriesX: now.console === 'series-x',
    sharp,
  }
  const base = saved ? { ...saved.base } : { ...now }
  if (saved) {
    const expected = compose(saved.base, { ...saved.on, seriesX: on.seriesX, sharp })
    for (const key of OWNED) if (now[key] !== expected[key]) base[key] = now[key]
  }
  if (base.upscaler_mode === SHARP) base.upscaler_mode = 'quality'
  return { base, on }
}

/** What to save and what to apply after one press. Only the settings that change are in the edit. */
export function press(saved: Saved | null, config: Config, value: Read, which: Switch): { saved: Saved; edit: Edit } {
  const { base, on } = current(saved, config, value)
  const next = { base, on: { ...on, [which]: !on[which] } }
  if (which === 'faster') next.on.seriesX = false // More FPS starts on Series S. Series X is the switch under it.
  const now = read(config, value)
  const want = compose(next.base, next.on)
  const edit: Edit = { launch: {}, settings: {} }
  for (const key of OWNED) {
    if (want[key] === now[key]) continue
    if (key === 'console' || key === 'dlssPreset') Object.assign(edit.launch, { [key]: want[key] })
    else edit.settings[key] = want[key]
  }
  return { saved: next, edit }
}

export function parseSaved(text: string | null): Saved | null {
  try {
    const saved = JSON.parse(text ?? '') as Saved
    return OWNED.every(key => typeof saved.base[key] === 'string') &&
      (['faster', 'seriesX', 'goal', 'sharp'] as const).every(key => typeof saved.on[key] === 'boolean') ? saved : null
  } catch { return null }
}

/** 2.12 to 2.14 kept one undo for each of two buttons. The goal then held all of More FPS. */
export function fromOld(faster: string | null, goal: string | null, config: Config, value: Read): Saved | null {
  const now = read(config, value)
  const [wasFaster, wasGoal] = [parseUndo(faster), parseUndo(goal)]
  const light = { ...now, upscaler_mode: now.upscaler_mode === SHARP ? 'quality' : now.upscaler_mode }
  const isGoal = !!wasGoal && atMost(now.draw_scale, 70) && atMost(now.crowd_density, 50) && atMost(now.traffic_density, 50)
  const isFaster = (isGoal || !!wasFaster) && !over(now.draw_scale, 100)
  if (!isFaster) return null
  const base: Base = { ...light }
  for (const undo of [isGoal ? wasGoal : null, wasFaster]) {
    for (const key of OWNED) {
      const was = key === 'console' || key === 'dlssPreset' ? undo?.launch[key] : undo?.settings[key]
      if (typeof was === 'string') base[key] = was
    }
  }
  const sharp = now.upscaler_mode === SHARP
  if (base.upscaler_mode === SHARP) base.upscaler_mode = 'quality'
  return { base, on: { faster: true, goal: isGoal, seriesX: now.console === 'series-x', sharp } }
}
