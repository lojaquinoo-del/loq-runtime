import { applyPreset } from '../graphics-presets'
import { state } from '../state'
import { el, settingValue } from '../render'
import { isHeavy, profileChanges, profileFor, tierFor } from './profile'
import { current, fromOld, parseSaved, press, type Saved, type Switch, type Switches } from './switches'
import { esc } from '../ui'
import { l } from './text'

const key = 'loq.switches'
const old = ['loq.fasterUndo', 'loq.goalUndo'] as const
let kept: Saved | null = null // The switches still work where nothing can be stored.
function saved(): Saved | null {
  try {
    return parseSaved(localStorage.getItem(key)) ?? fromOld(localStorage.getItem(old[0]), localStorage.getItem(old[1]), state.config, settingValue) ?? kept
  } catch { return kept }
}

export const switches = (): Switches => current(saved(), state.config, settingValue).on

export function pressSwitch(which: Switch): void {
  const next = press(saved(), state.config, settingValue, which)
  kept = next.saved
  try {
    localStorage.setItem(key, JSON.stringify(next.saved))
    for (const name of old) localStorage.removeItem(name)
  } catch { /* the press still works */ }
  applyPreset(next.edit, { faster: l('More FPS', 'Mais FPS'), seriesX: 'Series X', goal: l('30 FPS goal', 'Meta 30 FPS'), sharp: l('Sharper picture', 'Imagem mais nítida') }[which])
  drawHeavyHint()
}

/** A profile sets all of these settings, so what the switches were to give back no longer holds. */
export function forgetSwitches(): void {
  kept = null
  try { for (const name of [key, ...old]) localStorage.removeItem(name) } catch { /* session only */ }
}

let fix = (): void => undefined
/** The Dashboard owns the profile. It says here how to apply the better picture. */
export const onFix = (apply: () => void): void => { fix = apply }

function needsFix(): boolean {
  const { launch } = state.config
  if (tierFor(state.hardware) !== 'low' || state.hardware?.vendorId !== 0x10de || !state.settingsLoaded) return false
  const official = launch.officialEngine && !launch.autopilot && !launch.autolab
  // The heavy picture is a choice when it is the whole profile, not a mix.
  return official || (isHeavy(settingValue) && !!profileChanges(state.config, settingValue, profileFor(state.hardware, 'photo')!).length)
}

/** Shown beside Play. It only offers: nothing changes without the press. */
export function drawHeavyHint(): void {
  const hint = el('heavy-hint')
  if (!hint) return
  const busy = state.process?.active || state.starting || state.stopping || state.editingProfile || state.updateInstalling
  hint.hidden = !!busy || !needsFix()
  if (hint.hidden || hint.childElementCount) return
  hint.innerHTML = `<span>${esc(l('This mix of settings loses FPS or picture', 'Esta mistura de ajustes perde FPS ou imagem'))}</span>
    <button type="button" class="btn sm">${esc(l('Fix it for me', 'Arrumar para mim'))}</button>`
  hint.querySelector('button')!.onclick = () => {
    fix()
    drawHeavyHint()
    el('topbar-launch')?.focus()
  }
}
