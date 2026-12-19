import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { FULL_TREES, isHeavy, LOQ_PROFILE, isLightest, parseUndo, profileChanges, profileFor, tierFor, undoFor, withPicture } from '../src/loq/profile.ts'
import { current, fromOld, parseSaved, press } from '../src/loq/switches.ts'
import { causes, limitedBy, perMinute, reportText, testDone, verdict } from '../src/loq/session.ts'
import { friendlyName, kindOf } from '../src/loq/programs.ts'
import { History, percentages, runs, share } from '../src/loq/sensors.ts'

const ok = value => ({ value, status: 'ok', source: 'x' })
const none = { value: null, status: 'unsupported', source: 'x' }

test('an unmeasured sensor never becomes zero or a percentage', () => {
  assert.equal(share(none, ok(6)), null)
  assert.equal(share(ok(3), none), null)
  assert.equal(share(ok(3), ok(0)), null)
  assert.equal(share(ok(3), ok(6)), 50)
  const sample = { gpuUsage: none, vramUsed: none, vramTotal: none, cpuUsage: ok(0), ramUsed: ok(8), ramTotal: ok(16) }
  assert.deepEqual(percentages(sample), { gpu: null, vram: null, cpu: 0, ram: 50 })
})

test('history keeps one minute and the line breaks where nothing was measured', () => {
  const history = new History()
  for (let s = 0; s <= 90; s++) history.push(s * 1000, s === 80 ? null : 50)
  assert.equal(history.points[0].at, 30_000)
  const lines = runs(history.points, 90_000, 300, 100)
  assert.equal(lines.length, 2)
  assert.deepEqual(lines[0][0], [0, 50])
  assert.deepEqual(lines[1].at(-1), [300, 50])
  // Leaving the page stops sampling. Coming back must not draw a bridge.
  assert.equal(runs([{ at: 0, value: 1 }, { at: 30_000, value: 1 }], 30_000, 300, 100).length, 2)
})

const card = (gpu, gb, vendorId = 0x10de) => ({ gpu, vendorId, vramBytes: gb * 2 ** 30 })
test('the profile follows the detected video memory and vendor', () => {
  const loq = card('NVIDIA GeForce RTX 4050 Laptop GPU', 5.78)
  assert.equal(tierFor(loq), 'low')
  assert.deepEqual(profileFor(loq, 'balanced').launch, LOQ_PROFILE.launch)
  for (const [key, value] of Object.entries(LOQ_PROFILE.settings)) assert.equal(profileFor(loq, 'balanced').settings[key], value)
  assert.equal(tierFor(card('RTX 3070', 8)), 'mid')
  assert.equal(profileFor(card('RTX 3070', 8), 'balanced').settings.texture_detail, 'default')
  for (const hw of [undefined, card(null, 6), card('Intel UHD', 0.1, 0x8086), card('RTX 4090', 24)]) {
    assert.equal(tierFor(hw), null)
    assert.equal(profileFor(hw, 'lightest'), null)
  }
  const radeon = profileFor(card('Radeon RX 7600', 8, 0x1002), 'balanced').settings
  assert.equal(radeon.upscaler, 'fsr')
  assert.ok(!('reflex' in radeon))
})

test('going back to Light clears every engine setting of the lightest level', () => {
  const loq = card('RTX 4050', 6)
  const heavy = profileFor(loq, 'lightest'), light = profileFor(loq, 'balanced')
  assert.deepEqual(Object.keys(heavy.settings).sort(), Object.keys(light.settings).sort())
  assert.equal(light.settings.lighting_quality, 'default')
  const undo = undoFor(profileChanges({ launch: { ...heavy.launch } }, key => heavy.settings[key], light))
  assert.equal(undo.settings.lighting_quality, 'low')
  assert.deepEqual(parseUndo(JSON.stringify(undo)), undo)
})

test('every profile value exists in the engine settings', () => {
  const source = readFileSync(new URL('../../crates/larp-game/src/settings.rs', import.meta.url), 'utf8')
  for (const [key, value] of Object.entries(profileFor(card('RTX 4050', 6), 'lightest').settings)) {
    assert.ok(source.includes(`key: "${key}"`) || source.includes(`untested("${key}"`), key)
    assert.ok(source.includes(`"${value}"`) || /^\d+%$/.test(value), key + ' ' + value)
  }
})

test('Smooth lifts the limit, generates frames and can be left again', () => {
  const loq = card('NVIDIA GeForce RTX 4050 Laptop GPU', 6)
  const { launch, settings } = profileFor(loq, 'smooth')
  assert.deepEqual([settings.frame_rate, settings.frame_generation, settings.frame_generator, launch.resolution], ['40', '2x', 'dlss', '1280x720'])
  assert.equal(profileFor(card('NVIDIA GeForce RTX 3050', 6), 'smooth').settings.frame_generator, 'fsr')
  assert.equal(profileFor(card('Radeon RX 7600', 8, 0x1002), 'smooth').settings.frame_generator, 'fsr')
  const undo = undoFor(profileChanges({ launch }, () => 'default', profileFor(loq, 'smooth')))
  assert.deepEqual(parseUndo(JSON.stringify(undo)), undo)
  assert.equal(profileFor(loq, 'balanced').settings.frame_generation, 'off')
  assert.equal(profileFor(loq, 'balanced').settings.frame_rate, '30')
  const source = readFileSync(new URL('../../crates/larp-game/src/settings.rs', import.meta.url), 'utf8')
  assert.match(source, /key: "frame_rate"[\s\S]{0,700}c\("40", 40\.0\)/)
})

test('City keeps the picture of Lightest and the other levels undo it', () => {
  const loq = card('NVIDIA GeForce RTX 4050 Laptop GPU', 6)
  const city = profileFor(loq, 'city'), lightest = profileFor(loq, 'lightest')
  assert.deepEqual({ ...city.launch, streamBudget: 1000 }, lightest.launch)
  assert.equal(city.launch.streamBudget, 850)
  for (const key of ['texture_detail', 'upscaler', 'upscaler_mode', 'frame_rate', 'frame_generation']) assert.equal(city.settings[key], lightest.settings[key])
  assert.deepEqual([city.settings.draw_scale, city.settings.crowd_density, city.settings.bvh_quality], ['30%', '25%', 'low'])
  for (const level of ['balanced', 'lightest', 'smooth']) assert.equal(profileFor(loq, level).settings.bvh_quality, 'default')
  assert.equal(lightest.settings.tree_quality, 'low')
  const source = readFileSync(new URL('../../crates/larp-game/src/settings.rs', import.meta.url), 'utf8')
  for (const key of Object.keys(city.settings)) assert.ok(source.includes(`key: "${key}"`) || source.includes(`untested("${key}"`), key)
})

test('Better picture keeps the full distance on this app engine, and Photo is the approved picture', () => {
  const loq = card('NVIDIA GeForce RTX 4050 Laptop GPU', 6)
  const city = profileFor(loq, 'city'), beauty = profileFor(loq, 'beauty'), photo = profileFor(loq, 'photo')
  assert.deepEqual(beauty.launch, { ...city.launch, resolution: '1920x1080', autopilot: false, officialEngine: false, dlssPreset: 'default', sixFrames: false })
  assert.deepEqual(photo.launch, { ...beauty.launch, console: 'series-x', sixFrames: true })
  const x = profileFor(loq, 'seriesx')
  assert.deepEqual(x.launch, { ...photo.launch, sixFrames: false })
  assert.deepEqual(x.settings, { ...beauty.settings, lod_scale: '0.75', small_cull_threshold: '0', ray_reconstruction: 'on' })
  const look = level => ['upscaler_mode', 'texture_detail', 'draw_scale', 'crowd_density', 'traffic_density', 'frame_generation', 'motion_blur', 'lighting_quality'].map(key => level.settings[key])
  assert.deepEqual(look(beauty), ['quality', '1 level down', '100%', '65%', '65%', '4x', 'default', 'medium'])
  assert.deepEqual(look(photo), ['native', 'full', '125%', '100%', '100%', '4x', 'default', 'medium'])
  for (const level of [beauty, photo]) {
    assert.equal(withPicture(level, () => 'native'), level)
    const undo = undoFor(profileChanges({ launch: { ...city.launch, autopilot: true, dlssPreset: 'M', officialEngine: true, sixFrames: false } }, key => city.settings[key] ?? 'off', level))
    assert.equal(undo.launch.officialEngine, true)
    assert.deepEqual(parseUndo(JSON.stringify(undo)), undo)
    const left = withPicture(city, key => level.settings[key])
    assert.deepEqual([left.launch.autopilot, left.launch.dlssPreset, left.settings.texture_detail], [true, 'default', '2 levels down'])
  }
  assert.equal(isHeavy(key => beauty.settings[key]), false)
  assert.equal(isHeavy(key => photo.settings[key]), true)
  for (const old of [card('NVIDIA GeForce RTX 3050', 6), card('Radeon RX 7600', 8, 0x1002)]) assert.ok(!('dlssPreset' in profileFor(old, 'beauty').launch))
  const source = readFileSync(new URL('../../crates/larp-game/src/settings.rs', import.meta.url), 'utf8')
  for (const key of Object.keys(photo.settings)) assert.ok(source.includes(`key: "${key}"`) || source.includes(`untested("${key}"`), key)
})

test('the session report only blames what was measured', () => {
  const empty = { ended: 1, seconds: 600, fps: 30, worstFps: 30, slowFrameMs: 34, hitches: 0, vramPeakMb: null, vramBudgetMb: null, vramFull: null,
    gpu: null, gpuWatts: null, gpuTemperature: null, cpu: null, cpuMhz: null, ramFreeMin: null, engineCpu: null, commitFreeMinMb: null, damagedFile: null, damagedRecords: 0, pilotMoves: 0, pilotLightest: 0, longHitches: 0, draws: null, prepareMs: null, movedMb: null, playSeconds: 600, idleCopiesMb: null, ownCopies: null, trials: [], steps: [], others: [], boosted: false, settings: [] }
  assert.deepEqual(causes(empty), [])
  assert.deepEqual(causes({ ...empty, vramPeakMb: 5427, vramBudgetMb: 5120, cpu: 88, cpuMhz: 1800, others: [{ name: 'chrome.exe', cpu: 30 }] }), ['vram', 'others', 'clock'])
  assert.deepEqual(causes({ ...empty, damagedFile: 'levels.rpf', damagedRecords: 10, commitFreeMinMb: 286 }), ['file', 'commit'])
  assert.deepEqual(causes({ ...empty, commitFreeMinMb: 4000 }), [])
  const heavy = { ...empty, vramPeakMb: 6777, vramBudgetMb: 5152, vramFull: 95, settings: ['upscaler_mode=native', 'draw_scale=125%'] }
  assert.deepEqual(causes(heavy), ['heavy'])
  assert.deepEqual(causes({ ...heavy, settings: ['upscaler_mode=quality', 'draw_scale=100%'] }), ['vram'])
  assert.equal(isHeavy(key => ({ upscaler_mode: 'native' })[key] ?? 'default'), true)
  assert.equal(isHeavy(key => ({ upscaler_mode: 'quality', draw_scale: '100%' })[key] ?? 'default'), false)
  assert.deepEqual(causes({ ...empty, worstFps: 11, gpu: 60 }), ['cpu'])
  assert.deepEqual(causes({ ...empty, worstFps: 20, gpu: 97 }), ['gpu'])
  assert.match(reportText(empty, '1.8.0', 'RTX 4050'), /fps: media 30 · pior trecho 30/)
  assert.match(reportText({ ...empty, pilotMoves: 7, pilotLightest: 5 }, "2.0.0", "x"), /piloto: 7 mudancas · nivel mais leve 5 de 6/)
})

test('the limit is named only when the readings are clear', () => {
  const s = (fps, gpu, settings = ['frame_rate=30']) => limitedBy({ fps, gpu, settings })
  assert.deepEqual([s(29.5, 60), s(20, 66), s(20, 97), s(20, 88), s(20, null), s(null, 50)], ['cap', 'cpu', 'gpu', null, null, null])
  assert.equal(perMinute(91, { playSeconds: 2400 }), 2.3)
  assert.equal(perMinute(null, { playSeconds: 2400 }), null)
})

test('only known programs get advice about closing them', () => {
  assert.deepEqual(['chrome.exe', 'svchost.exe', 'vodka.exe', 'driver-tool.exe', 'constructor'].map(kindOf), ['close', 'system', 'app', 'other', 'other'])
  assert.equal(friendlyName('Discord.exe'), 'Discord')
  assert.equal(friendlyName('driver-tool.exe'), 'driver-tool')
})

test('undo restores exactly the values that the profile replaced', () => {
  const config = { launch: { console: 'series-x', dlssInt8: 'off', resolution: 'default', streamBudget: null } }
  const values = { upscaler: 'dlss', draw_scale: '125%' }
  const changes = profileChanges(config, key => values[key] ?? 'default')
  assert.ok(!changes.some(c => c.key === 'upscaler' || c.key === 'dlssInt8'))
  const undo = undoFor(changes)
  assert.deepEqual(undo.launch, { console: 'series-x', resolution: 'default', streamBudget: null })
  assert.equal(undo.settings.draw_scale, '125%')
  assert.equal(undo.settings.reflex, 'default')
  assert.deepEqual(parseUndo(JSON.stringify(undo)), undo)
  const applied = { launch: { ...config.launch, ...LOQ_PROFILE.launch } }
  assert.deepEqual(profileChanges(applied, key => LOQ_PROFILE.settings[key]), [])
})

test('damaged or foreign undo data is ignored', () => {
  for (const text of [null, '', '{', '{}', '{"launch":{},"settings":{}}', '{"launch":{"__proto__x":"1"},"settings":{}}',
    '{"launch":{},"settings":{"reflex":1}}', '{"launch":{"mfgUnlocker":"C:/x.dll"},"settings":{}}']) assert.equal(parseUndo(text), null, text)
})

test('only the lightest memory setup replaces the red warning', () => {
  const config = { launch: { ...LOQ_PROFILE.launch } }
  const check = (changed = {}, launch = config) => isLightest(launch, key => ({ ...LOQ_PROFILE.settings, ...changed })[key] ?? 'default')
  assert.ok(check())
  for (const changed of [{ texture_detail: 'default' }, { texture_detail: '1 level down' }, { frame_generation: '2x' },
    { ray_reconstruction: 'on' }, { neural_rendering: 'on' }, { frame_warp: 'on' }]) assert.ok(!check(changed), JSON.stringify(changed))
  assert.ok(!check({}, { launch: { console: 'series-x' } }))
})

test('the default theme is blue everywhere and the orange one cannot return', () => {
  const sources = ['main.ts', 'shell.ts', 'palette.ts', 'pages/settings/defaults.ts'].map(f => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8'))
  for (const source of sources) assert.doesNotMatch(source, /buildThemeForPreset\('ember'\)|id: 'ember'/)
  assert.match(sources[3], /buildThemeForPreset\('loq'\)/)
  assert.doesNotMatch(readFileSync(new URL('../src/theme.css', import.meta.url), 'utf8'), /data-theme="ember"/)
})

test('a test only has a winner when its turns agree', () => {
  const of = (turns, faster, fps, baseFps = 20) => verdict({ turns, faster, fps, baseFps })
  assert.deepEqual([of(2, 2, 30), of(4, 4, 24), of(4, 0, 16), of(4, 2, 20.4), of(4, 2, 23), of(4, 2, 17)], ['few', 'better', 'worse', 'same', 'mixed', 'mixed'])
})

test('the automatic test ends once per game that has its result', () => {
  const s = { ended: 5, trials: [{}] }
  assert.deepEqual([testDone(s, true, 0), testDone(s, true, 5), testDone(s, false, 0), testDone({ ended: 6, trials: [] }, true, 5), testDone(null, true, 0)],
    [true, false, false, false, false])
})

test('full trees use values that the engine has', () => {
  const source = readFileSync(new URL('../../crates/larp-game/src/settings.rs', import.meta.url), 'utf8')
  for (const [key, value] of Object.entries(FULL_TREES)) {
    const line = source.split('\n').find(text => text.includes(`untested("${key}"`))
    assert.ok(line?.includes(`c("${value}",`), key)
    assert.ok(!(key in profileFor(card('RTX 4050', 6), 'city').settings), key)
  }
})

test('the sharper picture stays when a level is applied', () => {
  const city = profileFor(card('RTX 4050', 6), 'city')
  assert.equal(withPicture(city, key => city.settings[key]), city)
  assert.equal(withPicture(city, () => 'native').settings.upscaler_mode, 'native')
  assert.equal(withPicture(city, () => '1 level down').settings.texture_detail, '1 level down')
  const mid = profileFor(card('RTX 3070', 8), 'balanced')
  assert.equal(withPicture(mid, () => '1 level down').settings.texture_detail, 'default')
  assert.equal(withPicture(null, () => 'native'), null)
  assert.equal(city.settings.upscaler_mode, 'quality')
})

const HEAVY = { upscaler: 'dlss', upscaler_mode: 'native', frame_generation: '4x', draw_scale: '125%', texture_detail: 'full' }
function lab(settings = HEAVY, launch = { console: 'series-x', dlssPreset: 'M' }) {
  const now = { ...settings }
  const config = { launch: { ...launch } }
  const value = key => now[key] ?? 'default'
  let saved = null
  return {
    now, config, value, on: () => current(saved, config, value).on, load: to => { saved = to },
    press(which) {
      const next = press(saved, config, value, which)
      saved = parseSaved(JSON.stringify(next.saved))
      Object.assign(config.launch, next.edit.launch)
      for (const [key, to] of Object.entries(next.edit.settings)) to === 'default' ? delete now[key] : now[key] = to
      return next.edit
    },
  }
}

test('More FPS lowers only the heaviest choices and goes back', () => {
  const l = lab()
  l.press('sharp')
  l.press('faster')
  assert.deepEqual([l.config.launch.console, l.now.upscaler_mode, l.now.frame_generation, l.now.draw_scale, l.now.texture_detail], ['series-s', 'quality', '2x', '100%', 'full'])
  l.press('faster')
  assert.deepEqual([l.config.launch, l.now.frame_generation, l.now.draw_scale], [{ console: 'series-x', dlssPreset: 'M' }, '4x', '125%'])
  const light = lab({ upscaler: 'dlss', upscaler_mode: 'performance', frame_generation: '2x', draw_scale: '50%' }, { console: 'series-s', dlssPreset: 'default' })
  assert.deepEqual(light.press('faster'), { launch: {}, settings: {} })
  assert.equal(light.on().faster, true)
})

test('no Lab switch ever changes another one, in any order', () => {
  const names = ['faster', 'goal', 'sharp', 'seriesX']
  for (const start of [HEAVY, { ...HEAVY, upscaler_mode: 'quality', draw_scale: '60%', crowd_density: '25%' }, {}]) {
    let seed = 7
    const l = lab(start)
    for (let i = 0; i < 400; i++) {
      seed = (seed * 1103515245 + 12345) % 2147483648
      // Series X has a switch only while More FPS is on.
      const which = names[Math.floor(seed / 65536) % (l.on().faster ? 4 : 3)]
      const before = l.on()
      l.press(which)
      const after = l.on()
      for (const name of ['faster', 'goal', 'sharp']) assert.equal(after[name], name === which ? !before[name] : before[name], `${i}: ${which} changed ${name}`)
    }
    for (const name of ['faster', 'goal', 'sharp']) if (l.on()[name]) l.press(name)
    for (const key of ['draw_scale', 'crowd_density', 'traffic_density', 'frame_generation', 'upscaler']) assert.equal(l.value(key), start[key] ?? 'default', key)
    assert.deepEqual(l.config.launch, { console: 'series-x', dlssPreset: 'M' })
  }
})

test('all three on keep the sharp picture with the light choices, and choices made elsewhere are kept', () => {
  const l = lab({ ...HEAVY, upscaler_mode: 'quality' })
  for (const name of ['faster', 'goal', 'sharp']) l.press(name)
  assert.deepEqual([l.now.upscaler_mode, l.now.draw_scale, l.now.crowd_density, l.config.launch.console], ['native', '70%', '50%', 'series-s'])
  l.now.frame_generation = 'off'
  l.press('faster')
  assert.equal(l.now.frame_generation, 'off')
  assert.deepEqual([l.on().goal, l.on().sharp, l.now.draw_scale], [true, true, '70%'])
})

test('the buttons of 2.14.0 come over with what they were to give back', () => {
  const l = lab({ ...HEAVY, upscaler_mode: 'native', frame_generation: '2x', draw_scale: '70%', crowd_density: '50%', traffic_density: '50%' }, { console: 'series-s', dlssPreset: 'default' })
  const faster = JSON.stringify({ launch: { console: 'series-x' }, settings: { upscaler_mode: 'native', draw_scale: '125%' } })
  const goal = JSON.stringify({ launch: {}, settings: { upscaler_mode: 'quality', draw_scale: '100%', crowd_density: 'default', traffic_density: 'default' } })
  l.load(fromOld(faster, goal, l.config, l.value))
  assert.deepEqual(l.on(), { faster: true, goal: true, seriesX: false, sharp: true })
  l.press('goal')
  assert.deepEqual([l.now.draw_scale, l.value('crowd_density'), l.on().faster, l.on().sharp], ['100%', 'default', true, true])
  l.press('faster')
  assert.deepEqual([l.now.draw_scale, l.config.launch.console], ['125%', 'series-x'])
  assert.equal(fromOld(null, null, l.config, l.value), null)
  assert.equal(parseSaved('{"base":{}}'), null)
})

test('a hot card far under its power, and a game on battery, are told first', () => {
  const s = { others: [], damagedFile: null, gpu: 93, gpuTemperature: 93, gpuWatts: 35.4, settings: [] }
  assert.equal(causes(s)[0], 'heat')
  assert.equal(causes({ ...s, playWatts: 63, wattsLimit: 65 }).includes('heat'), false)
  assert.equal(causes({ ...s, gpuTemperature: 70, heldHeat: 40 })[0], 'heat')
  assert.equal(causes({ ...s, gpuTemperature: 60, onBattery: 100 })[0], 'battery')
  assert.deepEqual(causes({ ...s, gpuTemperature: 89, playWatts: 41.6, wattsLimit: 45.5, heldHeat: 24.1, heldPower: 73.9, gpu: 80 }), ['heat', 'power'])
})
