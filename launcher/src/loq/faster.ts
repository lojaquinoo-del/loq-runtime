import { applyPreset } from '../graphics-presets'
import { state } from '../state'
import { el, settingValue } from '../render'
import { isHeavy, tierFor } from './profile'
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

/** Shown beside Play until More FPS is on. It only offers: nothing changes without the press. */
export function drawHeavyHint(): void {
  const hint = el('heavy-hint')
  if (!hint) return
  const busy = state.process?.active || state.starting || state.stopping || state.editingProfile || state.updateInstalling
  hint.hidden = !!busy || tierFor(state.hardware) !== 'low' || state.hardware?.vendorId !== 0x10de || !isHeavy(settingValue) || switches().faster
  if (hint.hidden || hint.childElementCount) return
  hint.innerHTML = `<span>${esc(l('Heavy picture: low FPS on this card', 'Imagem pesada: FPS baixo nesta placa'))}</span>
    <button type="button" class="btn sm">${esc(l('Turn on More FPS', 'Ligar Mais FPS'))}</button>`
  hint.querySelector('button')!.onclick = () => {
    if (!switches().faster) pressSwitch('faster')
    el('topbar-launch')?.focus()
  }
}
