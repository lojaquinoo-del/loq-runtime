import type { Config, Hardware, LaunchOptions, Values } from '../types'

type LaunchKey = 'console' | 'dlssInt8' | 'resolution' | 'streamBudget' | 'autopilot' | 'dlssPreset' | 'officialEngine' | 'sixFrames'
type Value = string | number | boolean | null
export interface Edit { launch: Partial<Pick<LaunchOptions, LaunchKey>>; settings: Values }
export interface Change { key: string; kind: 'launch' | 'setting'; from: Value; to: Value }

export type Level = 'balanced' | 'lightest' | 'smooth' | 'city' | 'beauty' | 'photo' | 'seriesx'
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
// Dense streets. The card was waiting, not busy (68% at 25 FPS), so this cuts
// what the CPU prepares and leaves the textures and the picture size alone.
const CITY_LOW: Values = {
  mirror_quality: 'low',
  particle_quality: 'low',
  hair_simulation_quality: 'low',
  shadow_grass_shadows: 'low',
  decal_quality: 'low',
  bvh_quality: 'low',
  rt_lod_light_shadows: 'off',
}
// Measured for 49 minutes on the LOQ with 40% and 1000 MB: 5.2 to 5.9 GB in use
// of 5.0, and 13 FPS at 7400 draws a frame against 28 FPS at 2800.
const CITY_DRAW = '30%'
const CITY_STREAM = 850

// In every drop logged on the LOQ, with a 1280x720 drawing too, the wait for the
// card was 0 ms: the CPU is what fills up. So City's picture was lowered for no
// FPS. This gives back what the card draws and keeps what spares the CPU: few
// draws, people, cars and shadow casters. Not yet measured in a game.
// 50%: at 30% roads and trees only turned detailed right in front of the car. A
// drive of an hour paid 32 ms a frame before any object and 1.8 ms per 1000, and
// 75% with every small object cost 10%, so this should cost less than that.
const BEAUTY: Values = {
  upscaler_mode: 'quality', // 1280x720 for a 1920x1080 output
  texture_detail: '1 level down',
  lighting_quality: 'medium',
  tree_quality: 'default',
  hair_simulation_quality: 'default',
  decal_quality: 'default',
  particle_quality: 'default',
  // 50% and a quarter of the people were what the player saw as a much worse picture, for no FPS: 14.3 in
  // a game of 1h40 against 18.5 with everything at 100%. The card was held by heat and memory, not by these.
  draw_scale: '100%',
  crowd_density: '65%',
  traffic_density: '65%',
  motion_blur: 'default',
  depth_of_field: 'default',
}
// The choices of the games whose picture the player approved, on Series S: 8 to 14 FPS on a 6 GB card.
const PHOTO: Values = { ...BEAUTY, upscaler_mode: 'native', texture_detail: 'full', draw_scale: '125%', crowd_density: '100%', traffic_density: '100%' }

// Coming back from the lightest level must also undo its engine settings.
const ENGINE_DEFAULT = Object.fromEntries(Object.keys({ ...ENGINE_LOW, ...CITY_LOW }).map(key => [key, 'default']))

// streamBudget is the engine's target for streamed textures and geometry, in MB.
// Left alone it takes a third of the card's budget: about 1740 MB on 6 GB.
const LIGHTEST_STREAM = 1000

/**
 * Cards under 7 GB, starting with the LOQ 15IAX9E (RTX 4050 Laptop, 6 GB).
 * Every value lowers video memory, GPU or CPU load. Nothing touches clocks,
 * power limits or voltage. The target is a steady 30 FPS. Ray tracing stays on,
 * because the game's indoor lighting depends on it.
 */
export const LOQ_PROFILE: Edit = {
  launch: { console: 'series-s', dlssInt8: 'off', resolution: '1920x1080', streamBudget: 1280 },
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

const newRtx = (hw: Hardware) => hw.vendorId === 0x10de && /\bRTX\s*[45]0[5-9]0\b/i.test(hw.gpu ?? '')

/**
 * The autopilot aims at the FPS limit. With the limit at 40 a city never gets
 * there, so it held 20% draw distance for 50 minutes and trees stayed in their
 * dotted far form. The official engine lacks this
 * app's fix for blinking textures, its smaller copies and its care for near textures.
 */
function beautyLaunch(hw: Hardware): Edit['launch'] {
  return { autopilot: false, officialEngine: false, ...(newRtx(hw) ? { dlssPreset: 'default' } : {}) }
}

/**
 * The lightest picture with the 30 FPS limit lifted to 40, and one generated
 * frame between each pair. 40 is the engine's own step between 30 and 60: a
 * higher limit would only load the CPU for frames these cards cannot reach.
 * DLSS frame generation runs natively on RTX 40 and 50. Others use AMD's.
 */
function smoothSettings(hw: Hardware): Values {
  const native = newRtx(hw)
  return { frame_rate: '40', frame_generation: '2x', frame_generator: native ? 'dlss' : 'fsr' }
}

/** Which profile fits this card, or null when there is nothing to lighten. */
export function tierFor(hw: Hardware | undefined): Tier | null {
  const gb = (hw?.vramBytes ?? 0) / 2 ** 30
  // Integrated graphics report little or no memory of their own.
  if (!hw?.gpu || gb < 3.5 || gb >= 11) return null
  return gb < 7 ? 'low' : 'mid'
}

export const FULL_TREES: Values = { lod_scale: '0.75', small_cull_threshold: '0' }
export function profileFor(hw: Hardware | undefined, wanted: Level): Edit | null {
  const level = wanted === 'photo' || wanted === 'seriesx' ? 'beauty' : wanted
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
  const light = level !== 'balanced'
  Object.assign(settings, ENGINE_DEFAULT)
  if (light) Object.assign(settings, ENGINE_LOW, { draw_scale: '50%', crowd_density: '40%', traffic_density: '40%' })
  if (level === 'city' || level === 'beauty') Object.assign(settings, CITY_LOW, { draw_scale: CITY_DRAW, crowd_density: '25%', traffic_density: '25%' })
  if (light) settings.upscaler_mode = 'quality'
  if (level === 'beauty') Object.assign(settings, BEAUTY)
  // In that drive 2x took nothing from the game's own FPS, in five turns of six.
  if (level === 'smooth' || level === 'beauty') Object.assign(settings, smoothSettings(hw!))
  // At sea the card and the CPU reached 40, so nothing is gained by stopping there.
  if (level === 'beauty') settings.frame_rate = '60'
  // The picture the player approved had 6 frames shown per real one: smooth at 9.5 real FPS.
  // 4x is the most the game offers. It costs no real FPS and about 60 MB, and adds some input delay.
  if (level === 'beauty' && newRtx(hw!)) settings.frame_generation = '4x'
  if (wanted === 'photo') Object.assign(settings, PHOTO)
  // Full trees from the Lab drew 8,600 objects a frame on Series X. These profiles set the distance themselves.
  if (level === 'beauty') Object.assign(settings, { lod_scale: 'default', small_cull_threshold: 'default' })
  // On Series X the player saw objects come in late with the default distance. The game of 15:47 had 3,090
  // objects a frame and room in memory (5.4 GB), so the far objects come back there.
  if (wanted === 'seriesx') Object.assign(settings, FULL_TREES)
  // The player's idea, from the PS5 Pro: an AI denoiser for the ray-traced shadows, which were grainy at DLSS
  // Quality. The engine falls back to plain DLSS on any frame it cannot run on (no nvngx_dlssd.dll).
  if (wanted === 'seriesx' && newRtx(hw!)) settings.ray_reconstruction = 'on'
  else if (level === 'beauty') settings.ray_reconstruction = 'default'
  return { launch: { ...LOQ_PROFILE.launch, ...(light && level !== 'beauty' ? { resolution: '1280x720' } : {}),
    ...(level === 'beauty' ? beautyLaunch(hw!) : {}),
    // The player's focus: the Series X picture, in Full HD (its own size is 3840x2160).
    ...(wanted === 'seriesx' || wanted === 'photo' ? { console: 'series-x' } : {}),
    // Photo is the approved picture of 06:36, smooth at 9.5 real FPS through 6 frames per real one.
    ...(level === 'beauty' ? { sixFrames: wanted === 'photo' && newRtx(hw!) } : {}),
    // 1000 MB in Better picture: 5.5 GB in use of 5.15 in the city.
    streamBudget: tier === 'mid' ? null : level === 'city' || level === 'beauty' ? CITY_STREAM : light ? LIGHTEST_STREAM : LOQ_PROFILE.launch.streamBudget }, settings }
}

/** What the lab turns on is the player's choice, so a level leaves it alone: the output's full size, and textures one level finer. */
export const SHARP = 'native'
/** A 6 GB card drawing every point or objects past 100%: both real games like this stayed at 8 to 14 FPS. */
export const isHeavy = (value: (key: string) => string): boolean =>
  value('upscaler_mode') === SHARP || parseFloat(value('draw_scale')) > 100
export const FINER = '1 level down'
const COARSE = '2 levels down'
/** Objects keep their detail further out and small ones stay. The draw distance then only moves the grass. */
export function withPicture(profile: Edit | null, value: (key: string) => string): Edit | null {
  if (!profile) return null
  // The better picture has its own choices. They come in and go out with it.
  const own = BEAUTY.lighting_quality
  if (profile.settings.lighting_quality === own) return profile
  if (value('lighting_quality') === own) return { ...profile, launch: { ...profile.launch, autopilot: true, dlssPreset: 'default' } }
  const kept: Values = {}
  if (value('upscaler_mode') === SHARP) kept.upscaler_mode = SHARP
  if (value('texture_detail') === FINER && profile.settings.texture_detail === COARSE) kept.texture_detail = FINER
  return Object.keys(kept).length ? { ...profile, settings: { ...profile.settings, ...kept } } : profile
}

// Every key that a profile may have replaced, in any level or tier.
const KNOWN: Edit = { launch: { ...LOQ_PROFILE.launch, autopilot: true, dlssPreset: 'default', officialEngine: false, sixFrames: false }, settings: { ...LOQ_PROFILE.settings, ...BEAUTY, ...ENGINE_LOW, ...CITY_LOW, frame_generator: 'dlss', lod_scale: 'default', small_cull_threshold: 'default', ray_reconstruction: 'default' } }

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
    const from = config.launch[key as LaunchKey]
    if (from !== to) changes.push({ key, kind: 'launch', from, to })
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
    if (kind === 'launch') Object.assign(edit.launch, { [key]: from })
    else edit.settings[key] = String(from)
  }
  return edit
}

/** Stored by an earlier session: accept only the shape this file writes. */
export function parseUndo(text: string | null, profile = KNOWN): Edit | null {
  try {
    const edit = JSON.parse(text ?? '') as Edit
    const valid = (part: unknown, allowed: object) => !!part && typeof part === 'object' &&
      Object.entries(part).every(([key, value]) => Object.hasOwn(allowed, key) && (key === 'autopilot' || key === 'officialEngine' || key === 'sixFrames' ? typeof value === 'boolean' : key === 'streamBudget' ? value === null || (Number.isInteger(value) && Number(value) > 0) : typeof value === 'string'))
    if (!valid(edit?.launch, profile.launch) || !valid(edit?.settings, profile.settings)) return null
    return Object.keys(edit.launch).length + Object.keys(edit.settings).length ? edit : null
  } catch {
    return null
  }
}
