import { applyPreset } from '../graphics-presets'
import { state } from '../state'
import { el, settingValue } from '../render'
import { fasterEdit, goalEdit, isFaster, isGoal, isHeavy, parseUndo, profileChanges, tierFor, undoFor } from './profile'
import { esc } from '../ui'
import { l } from './text'

const keys = { faster: 'loq.fasterUndo', goal: 'loq.goalUndo' }
type Step = keyof typeof keys
export function storedStep(step: Step): string | null {
  try { return localStorage.getItem(keys[step]) } catch { return null }
}

/** One press lowers the choices of that step, and the next one gives back what was there. */
export function toggleStep(step: Step): void {
  const [on, edit, name] = step === 'faster'
    ? [isFaster, fasterEdit, l('More FPS', 'Mais FPS')] as const
    : [isGoal, goalEdit, l('30 FPS goal', 'Meta 30 FPS')] as const
  const undo = on(state.config, settingValue) ? parseUndo(storedStep(step)) : null
  if (undo) {
    try { localStorage.removeItem(keys[step]) } catch { /* the press still works */ }
    applyPreset(undo, name)
    return
  }
  const lighter = edit(settingValue)
  try { localStorage.setItem(keys[step], JSON.stringify(undoFor(profileChanges(state.config, settingValue, lighter)))) } catch { /* the press still works */ }
  applyPreset(lighter, name)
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
    toggleStep('faster')
    drawHeavyHint()
    el('topbar-launch')?.focus()
  }
}
