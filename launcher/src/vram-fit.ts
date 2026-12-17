import { evaluateConfigFit, fitSignature, trimEdits, type ConfigFit } from './budget'
import { icons } from './controls'
import { applyPreset } from './graphics-presets'
import { getLanguage } from './i18n'
import { isLightest, profileChanges, profileFor, withPicture } from './loq/profile'
import { addSample, measuredVerdict, parseVramUse, withStreamLimit, type Measured } from './loq/vram'
import { storedLevel } from './loq/level'
import { l } from './loq/text'
import { settingValue, tx } from './render'
import { esc } from './ui'
import { state } from './state'
import { views } from './views'
import './vram-fit.css'

const storageKey = 'vodka.dismissedVramFit'
let dismissed: string | null = null
try { dismissed = localStorage.getItem(storageKey) } catch { /* session only */ }
let lastTrim: { signature: string; dataDir: string; undo: ReturnType<typeof trimEdits>['undo'] } | undefined

// Identical fit signatures can belong to different profiles.
export function clearTrimUndo(): void {
  lastTrim = undefined
}

function rememberDismissal(signature: string | null) {
  dismissed = signature
  try {
    if (signature) localStorage.setItem(storageKey, signature)
    else localStorage.removeItem(storageKey)
  } catch { /* session only */ }
}

function fitValues() {
  return { ...state.values, ...state.pendingSettingWrites }
}

function signature() {
  return fitSignature(state.hardware, state.config, fitValues())
}

export function currentFit(): ConfigFit {
  // Hardware detection and the first settings read race at startup. Don't
  // discard a dismissal or offer to trim based on temporary defaults.
  const hardware = state.settingsLoaded && !state.hardwarePending ? state.hardware : undefined
  if (hardware) {
    const key = signature()
    if (dismissed && dismissed !== key) rememberDismissal(null)
    if (lastTrim && (lastTrim.signature !== key || lastTrim.dataDir !== state.config.paths.dataDir)) lastTrim = undefined
  }
  return withStreamLimit(evaluateConfigFit(hardware, state.config, fitValues()), state.config.launch.streamBudget ?? null)
}

// What the engine itself measured in the last game, with these same settings.
const measuredKey = 'loq.vramMeasured'
let measured: Measured | null = null
try { measured = JSON.parse(localStorage.getItem(measuredKey) ?? 'null') } catch { /* session only */ }
let playing = ''

function measureSignature(): string {
  return signature() + '|' + (state.config.launch.streamBudget ?? '') + '|' + settingValue('texture_detail')
}

/** Settings changed during play only count for the next one. */
export function startVramMeasure(): void { playing = measureSignature() }

export function ingestVramUse(text: string): void {
  const use = parseVramUse(text)
  if (!use || !playing) return
  measured = addSample(measured, use, playing)
  try { localStorage.setItem(measuredKey, JSON.stringify(measured)) } catch { /* session only */ }
}

function renderMeasured(use: Measured): string {
  const verdict = measuredVerdict(use)
  const gb = (mb: number) => number(Math.round(mb / 10.24) / 100)
  const scale = Math.max(use.used, use.budget) * 1.08
  const text = verdict === 'fits' ? l('It fit in the card with these settings.', 'Coube na placa com estes ajustes.')
    : verdict === 'tight' ? l('It fit, but very close to the limit.', 'Coube, mas muito perto do limite.')
    : storedLevel() === 'city'
    ? l('It went over the limit at some point. You already use the lightest level, City. This is not the use right now.', 'Passou do limite em algum momento. Você já usa o nível mais leve de todos, o Cidade. Não é o uso de agora.')
    : l('It went over the limit at some point. Try the City level on the Dashboard. This is not the use right now.', 'Passou do limite em algum momento. Tente o nível Cidade no Painel. Não é o uso de agora.')
  return `<div class="fit-meter ${verdict}">
    <div class="fit-summary"><strong>${esc(l('Peak of your last games', 'Pico das suas últimas partidas'))}</strong>
      <span>${esc(l(`Peak ${gb(use.used)} / ${gb(use.budget)} GB`, `Pico de ${gb(use.used)} / ${gb(use.budget)} GB`))}</span></div>
    <div class="fit-track" aria-hidden="true" style="--limit:${100 * use.budget / scale}%"><i style="width:${100 * use.used / scale}%;--shade:90%"></i></div>
    <div class="fit-reason">${esc(text)}</div>
    ${renderApply()}
  </div>`
}

function renderApply(): string {
  const profile = withPicture(profileFor(state.hardware, storedLevel()), settingValue)
  if (!profile || !profileChanges(state.config, settingValue, profile).length) return ''
  return `<div class="fit-profile">
      <span>${esc(l('The automatic profile for your card is not applied yet.', 'O perfil automático da sua placa ainda não foi aplicado.'))}</span>
      <button type="button" class="btn sm primary" data-action="apply-profile">${esc(l('Apply profile', 'Aplicar perfil'))}</button>
    </div>`
}

function number(value: number) {
  return value.toLocaleString(getLanguage(), { maximumFractionDigits: 2 })
}

function reasonText({ key, params }: ConfigFit['reasons'][number]) {
  return tx(key, ...params.map(value => Number.isFinite(Number(value)) ? number(Number(value)) : value))
}

export function renderFitBar(fit: ConfigFit): string {
  if (!fit.budget_gb) return ''
  if (measured && measured.signature === measureSignature()) return renderMeasured(measured)
  // Keep the estimate itself untouched and say what it leaves out.
  const lightest = fit.verdict === 'over' && isLightest(state.config, settingValue)
  const scale = Math.max(fit.estimated_gb, fit.total_vram_gb)
  const percent = (gb: number) => 100 * gb / scale
  // Keep all contributors visible even if the estimate exceeds physical memory.
  const shade = (index: number) => '--shade:' + [78, 48, 100, 59, 90, 52, 100][index] + '%'
  const parts = fit.segments.map((part, index) =>
    `<i style="width:${percent(part.gb)}%;${shade(index)}"></i>`).join('')
  const legend = fit.segments.map((part, index) =>
    `<span style="${shade(index)}">${tx(part.labelKey)} <bdi>${number(part.gb)}</bdi></span>`).join('')
  return `<div class="fit-meter ${lightest ? 'tight' : fit.verdict}">
    <div class="fit-summary"><strong>${tx('Approx. VRAM fit')}</strong>
      <span>${tx('{0} / {1} GB usable', number(fit.estimated_gb), number(fit.budget_gb))}</span>
    </div>
    <div class="fit-track" aria-hidden="true" style="--limit:${percent(fit.budget_gb)}%">${parts}</div>
    <div class="fit-legend">${legend}</div>
    ${lightest ? `<div class="fit-reason">${esc(l(
      'Video memory is already set to the lightest level. This estimate does not subtract the reduced textures. Press F9 in the game to see the real use.',
      'A memória de vídeo já está no nível mais leve. Esta estimativa não desconta as texturas reduzidas. Aperte F9 no jogo para ver o uso real.'))}</div>` : fit.reasons.map(reason => `<div class="fit-reason">${reasonText(reason)}</div>`).join('')}
    ${renderApply()}
  </div>`
}

export function renderFitHint(): string {
  const fit = currentFit()
  if (!fit.budget_gb || dismissed || (!lastTrim && isLightest(state.config, settingValue)) || (!lastTrim && fit.verdict !== 'over')) return ''
  const over = fit.verdict === 'over'
  return `<div class="fit-hint${over ? ' over' : ''}">
    <span>${over ? reasonText(fit.reasons[0]) : tx('Graphics settings trimmed.')}</span>
    ${lastTrim ? `<button type="button" class="link-btn" data-action="undo-fit">${tx('Undo')}</button>`
      : fit.trim_actions.length ? `<button type="button" class="link-btn" data-action="trim-fit">${tx('Trim to fit')}</button>` : ''}
    <button type="button" class="btn sm ghost icon-only" data-action="dismiss-fit" aria-label="${tx('Dismiss')}">${icons.close}</button>
  </div>`
}

export function handleFitAction(action: 'trim-fit' | 'undo-fit' | 'dismiss-fit') {
  if (!state.settingsLoaded || state.hardwarePending || !state.hardware) return
  const fit = currentFit()
  if (action === 'dismiss-fit') {
    if (fit.verdict === 'over') rememberDismissal(signature())
    lastTrim = undefined
  } else if (action === 'undo-fit' && lastTrim) {
    applyPreset(lastTrim.undo)
    lastTrim = undefined
  } else if (action === 'trim-fit' && fit.verdict === 'over' && fit.trim_actions.length && !lastTrim) {
    const { apply, undo } = trimEdits(state.config, fitValues(), fit.trim_actions)
    applyPreset(apply)
    lastTrim = { signature: signature(), dataDir: state.config.paths.dataDir, undo }
  }
  views.updateQuickGraphics()
}
