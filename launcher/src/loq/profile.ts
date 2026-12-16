import type { Config, Hardware, LaunchOptions, Values } from '../types'

type LaunchKey = 'console' | 'dlssInt8' | 'resolution'
export interface Edit { launch: Partial<Pick<LaunchOptions, LaunchKey>>; settings: Values }
export interface Change { key: string; kind: 'launch' | 'setting'; from: string; to: string }

export type Level = 'balanced' | 'lightest'
export type Tier = 'low' | 'mid'

// VODKA marks these as untested. Values come from a configuration published by
// a player with another 6 GB RTX 4050 laptop, so they are offered, not imposed.
const ENGINE_LOW: Values = {
  directional_shadow_quality: 'low',
  local_shadow_quality: 'low',
  lighting_quality: 'low',
  reflection_quality: 'low',
  volumetrics_quality: 'low',
  water_quality: 'low',
  tree_quality: 'low',
  rt_directional_shadows: 'low',
  rt_local_shadows: 'low',
  shadow_long_shadows: 'off',
  shadow_particle_shadows: 'off',
}
// Coming back from the lightest level must also undo its engine settings.
const ENGINE_DEFAULT = Object.fromEntries(Object.keys(ENGINE_LOW).map(key => [key, 'default']))

/**
 * Cards under 7 GB, starting with the LOQ 15IAX9E (RTX 4050 Laptop, 6 GB).
 * Every value lowers video memory, GPU or CPU load. Nothing touches clocks,
 * power limits or voltage. The target is a steady 30 FPS. Ray tracing stays on,
 * because the game's indoor lighting depends on it.
 */
export const LOQ_PROFILE: Edit = {
  launch: { console: 'series-s', dlssInt8: 'off', resolution: '1920x1080' },
  settings: {
    texture_detail: '2 levels down', // VODKA's own advice for cards under 7 GB
    upscaler: 'dlss',
    upscaler_mode: 'performance',
    frame_generation: 'off', // costs about 0.45 GB in VODKA's estimate
    ray_reconstruction: 'off',
    neural_rendering: 'off',
    frame_warp: 'off',
    reflex: 'on',
    frame_rate: '30',
    draw_scale: '60%',
    crowd_density: '50%',
    traffic_density: '50%',
    motion_blur: 'off',
  },
}

/** Which profile fits this card, or null when there is nothing to lighten. */
export function tierFor(hw: Hardware | undefined): Tier | null {
  const gb = (hw?.vramBytes ?? 0) / 2 ** 30
  // Integrated graphics report little or no memory of their own.
  if (!hw?.gpu || gb < 3.5 || gb >= 11) return null
  return gb < 7 ? 'low' : 'mid'
}

export function profileFor(hw: Hardware | undefined, level: Level): Edit | null {
  const tier = tierFor(hw)
  if (!tier) return null
  const settings: Values = { ...LOQ_PROFILE.settings }
  if (tier === 'mid') Object.assign(settings, {
    texture_detail: 'default', upscaler_mode: 'quality', draw_scale: '80%', crowd_density: '75%', traffic_density: '75%',
  })
  if (hw!.vendorId !== 0x10de) {
    settings.upscaler = 'fsr'
    delete settings.reflex
  }
  if (level === 'lightest') Object.assign(settings, ENGINE_LOW, { draw_scale: '50%', crowd_density: '40%', traffic_density: '40%' })
  else Object.assign(settings, ENGINE_DEFAULT)
  return { launch: { ...LOQ_PROFILE.launch, ...(level === 'lightest' ? { resolution: '1280x720' } : {}) },
    settings: level === 'lightest' ? { ...settings, upscaler_mode: 'quality' } : settings }
}

// Every key that a profile may have replaced, in any level or tier.
const KNOWN: Edit = { launch: LOQ_PROFILE.launch, settings: { ...LOQ_PROFILE.settings, ...ENGINE_LOW } }

/**
 * VODKA's estimate starts at 5.4 GB for Series S and ignores texture detail, so
 * a 6 GB card is always "over", even with nothing left to lower.
 */
export function isLightest(config: Config, value: (key: string) => string): boolean {
  return config.launch.console === 'series-s' && value('texture_detail') === '2 levels down' &&
    ['off', 'default'].includes(value('frame_generation')) &&
    value('ray_reconstruction') !== 'on' && value('neural_rendering') !== 'on' && value('frame_warp') !== 'on'
}

export function profileChanges(config: Config, value: (key: string) => string, profile: Edit = LOQ_PROFILE): Change[] {
  const changes: Change[] = []
  for (const [key, to] of Object.entries(profile.launch)) {
    const from = String(config.launch[key as LaunchKey])
    if (from !== to) changes.push({ key, kind: 'launch', from, to: String(to) })
  }
  for (const [key, to] of Object.entries(profile.settings)) {
    const from = value(key)
    if (from !== to) changes.push({ key, kind: 'setting', from, to })
  }
  return changes
}

/** Only what the profile is about to change, with the value to go back to. */
export function undoFor(changes: Change[]): Edit {
  const edit: Edit = { launch: {}, settings: {} }
  for (const { key, kind, from } of changes) {
    if (kind === 'launch') edit.launch[key as LaunchKey] = from
    else edit.settings[key] = from
  }
  return edit
}

/** Stored by an earlier session: accept only the shape this file writes. */
export function parseUndo(text: string | null, profile = KNOWN): Edit | null {
  try {
    const edit = JSON.parse(text ?? '') as Edit
    const valid = (part: unknown, allowed: object) => !!part && typeof part === 'object' &&
      Object.entries(part).every(([key, value]) => Object.hasOwn(allowed, key) && typeof value === 'string')
    if (!valid(edit?.launch, profile.launch) || !valid(edit?.settings, profile.settings)) return null
    return Object.keys(edit.launch).length + Object.keys(edit.settings).length ? edit : null
  } catch {
    return null
  }
}
