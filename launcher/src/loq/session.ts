export interface Session {
  ended: number; seconds: number; fps: number | null; worstFps: number | null; slowFrameMs: number | null; hitches: number
  vramPeakMb: number | null; vramBudgetMb: number | null; vramFull: number | null
  gpu: number | null; gpuWatts: number | null; gpuTemperature: number | null
  cpu: number | null; cpuMhz: number | null; ramFreeMin: number | null; engineCpu: number | null
  commitFreeMinMb: number | null; damagedFile: string | null; damagedRecords: number
  pilotMoves: number; pilotLightest: number
  longHitches: number; draws: number | null; prepareMs: number | null; movedMb: number | null
  playSeconds: number; idleCopiesMb: number | null; ownCopies: [number, number] | null; steps: { name: string; ms: number }[]
  others: { name: string; cpu: number }[]; boosted: boolean; settings: string[]
}

/** What held the game back, worst first. Only from what was measured. */
export type Cause = 'file' | 'commit' | 'vram' | 'others' | 'clock' | 'ram' | 'gpu' | 'cpu'
export function causes(s: Session): Cause[] {
  const found: Cause[] = []
  if (s.damagedFile) found.push('file')
  // Windows can refuse memory to any program from here on.
  if (s.commitFreeMinMb != null && s.commitFreeMinMb < 1536) found.push('commit')
  if ((s.vramPeakMb ?? 0) > (s.vramBudgetMb ?? Infinity) || (s.vramFull ?? 0) >= 10) found.push('vram')
  if (s.others.reduce((sum, program) => sum + program.cpu, 0) >= 12) found.push('others')
  // Windows reports the average of all cores. Under load this CPU class runs well above 2.2 GHz.
  if ((s.cpu ?? 0) >= 50 && s.cpuMhz != null && s.cpuMhz < 2200) found.push('clock')
  if (s.ramFreeMin != null && s.ramFreeMin < 1.2 * 2 ** 30) found.push('ram')
  if (!found.length && (s.gpu ?? 0) >= 92) found.push('gpu')
  else if (!found.length && (s.worstFps ?? 99) < 28) found.push('cpu')
  return found
}

export const perMinute = (count: number | null, s: Session): number | null =>
  count == null || s.playSeconds < 60 ? null : Math.round(count / (s.playSeconds / 60) * 10) / 10

/**
 * What limited the rate. A card with time to spare while the rate is under its
 * limit was waiting for the CPU. Between the two there is no clear answer.
 */
export type Limit = 'cap' | 'gpu' | 'cpu' | null
export function limitedBy(s: Session): Limit {
  const cap = Number(s.settings.find(entry => entry.startsWith('frame_rate='))?.split('=')[1])
  if (s.fps == null) return null
  if (cap > 0 && s.fps >= cap * 0.95) return 'cap'
  if (s.gpu == null) return null
  return s.gpu >= 92 ? 'gpu' : s.gpu <= 85 ? 'cpu' : null
}

/** Plain text to paste in a chat. It holds no path, user name or serial. */
export function reportText(s: Session, version: string, gpu: string): string {
  const show = (value: number | null, unit = '') => value == null ? '-' : value + unit
  return [
    `LOQ Runtime ${version} · ${gpu}`,
    `tempo jogando: ${Math.round(s.playSeconds / 60)} min (aberto: ${Math.round(s.seconds / 60)} min)`,
    `fps: media ${show(s.fps)} · pior trecho ${show(s.worstFps)} · quadro lento (p99) ${show(s.slowFrameMs, ' ms')} · travadas ${s.hitches}`,
    `travadas longas (150 ms ou mais): ${s.longHitches} · ${show(perMinute(s.longHitches, s))} por min`,
    `gargalo: ${{ cap: 'nenhum, no limite de FPS', gpu: 'placa', cpu: 'processador' }[limitedBy(s)!] ?? 'sem resposta clara'}`,
    `objetos por quadro: ${show(s.draws)} · preparo ${show(s.prepareMs, ' ms')}`,
    `texturas mudadas de lugar: ${show(s.movedMb, ' MB')} · ${show(perMinute(s.movedMb, s), ' MB')} por min`,
    `vram: pico ${show(s.vramPeakMb)} de ${show(s.vramBudgetMb)} MB · cheia em ${show(s.vramFull, '%')}`,
    `copias paradas na placa: ${show(s.idleCopiesMb, ' MB')} · avulsas ${s.ownCopies ? `${s.ownCopies[0]} em ${s.ownCopies[1]} ms` : '-'}`,
    `raio-x (ms por quadro, somando threads): ${s.steps.map(step => `${step.name} ${step.ms}`).join(' · ') || '-'}`,
    `gpu: ${show(s.gpu, '%')} · ${show(s.gpuWatts, ' W')} · max ${show(s.gpuTemperature, ' C')}`,
    `cpu: ${show(s.cpu, '%')} · jogo ${show(s.engineCpu, '%')} · ${show(s.cpuMhz, ' MHz')}`,
    `ram livre minima: ${s.ramFreeMin == null ? '-' : (s.ramFreeMin / 2 ** 30).toFixed(1) + ' GB'}`,
    `memoria total livre minima: ${show(s.commitFreeMinMb, ' MB')}`,
    `arquivo com defeito: ${s.damagedFile ? `${s.damagedFile} (${s.damagedRecords})` : '-'}`,
    `outros programas: ${s.others.map(program => `${program.name} ${program.cpu}%`).join(', ') || '-'}`,
    `piloto: ${s.pilotLightest ? `${s.pilotMoves} mudancas · nivel mais leve ${s.pilotLightest} de 6` : 'nao rodou'}`,
    `modo desempenho pelo app: ${s.boosted ? 'sim' : 'nao'}`,
    `ajustes: ${s.settings.join(' ')}`,
  ].join('\n')
}
