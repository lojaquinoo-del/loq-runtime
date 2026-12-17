import { applyPreset } from '../graphics-presets'
import { state } from '../state'
import { el, settingValue } from '../render'
import { fasterEdit, isFaster, isHeavy, parseUndo, profileChanges, tierFor, undoFor } from './profile'
import { esc } from '../ui'
import { l } from './text'

const fasterKey = 'loq.fasterUndo'
export function storedFaster(): string | null {
  try { return localStorage.getItem(fasterKey) } catch { return null }
}

/** One press lowers only the heaviest choices, and the next one gives back what was there. */
export function toggleFaster(): void {
  const name = l('More FPS', 'Mais FPS')
  const undo = isFaster(state.config, settingValue) ? parseUndo(storedFaster()) : null
  if (undo) {
    try { localStorage.removeItem(fasterKey) } catch { /* the press still works */ }
    applyPreset(undo, name)
    return
  }
  const edit = fasterEdit(settingValue)
  try { localStorage.setItem(fasterKey, JSON.stringify(undoFor(profileChanges(state.config, settingValue, edit)))) } catch { /* the press still works */ }
  applyPreset(edit, name)
}

/** Shown beside Play, where the choice matters. It only offers: nothing changes without the press. */
export function drawHeavyHint(): void {
  const hint = el('heavy-hint')
  if (!hint) return
  const busy = state.process?.active || state.starting || state.stopping || state.editingProfile || state.updateInstalling
  hint.hidden = !!busy || tierFor(state.hardware) !== 'low' || state.hardware?.vendorId !== 0x10de || !isHeavy(settingValue)
  if (hint.hidden || hint.childElementCount) return
  hint.innerHTML = `<span>${esc(l('Heavy picture: low FPS on this card', 'Imagem pesada: FPS baixo nesta placa'))}</span>
    <button type="button" class="btn sm">${esc(l('Turn on More FPS', 'Ligar Mais FPS'))}</button>`
  hint.querySelector('button')!.onclick = () => {
    toggleFaster()
    drawHeavyHint()
    el('topbar-launch')?.focus()
  }
}
