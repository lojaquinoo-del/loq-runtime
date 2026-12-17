export interface Trial {
  arm: string; turns: number; faster: number; fps: number; baseFps: number
  long: number; baseLong: number; cardMb: number; baseCardMb: number
}
/** The automatic test ends with the game that gave its answer. `seen` is the `ended` of the last one handled. */
export const testDone = (s: Pick<Session, 'ended' | 'trials'> | null, on: boolean, seen: number): boolean =>
  on && !!s?.trials?.length && s.ended !== seen

export interface Session {
  ended: number; seconds: number; fps: number | null; worstFps: number | null; slowFrameMs: number | null; hitches: number
  vramPeakMb: number | null; vramBudgetMb: number | null; vramFull: number | null
  gpu: number | null; gpuWatts: number | null; gpuTemperature: number | null
  cpu: number | null; cpuMhz: number | null; ramFreeMin: number | null; engineCpu: number | null
  commitFreeMinMb: number | null; damagedFile: string | null; damagedRecords: number
  pilotMoves: number; pilotLightest: number
  longHitches: number; draws: number | null; prepareMs: number | null; movedMb: number | null
  playSeconds: number; idleCopiesMb: number | null; ownCopies: [number, number] | null; trials: Trial[]; steps: { name: string; ms: number }[]
  heldHeat?: number | null; heldPower?: number | null; onBattery?: number | null
  playWatts?: number | null; wattsLimit?: number | null; playGpuMhz?: number | null; playCpuMhz?: number | null
  others: { name: string; cpu: number }[]; boosted: boolean; settings: string[]
}

/** What held the game back, worst first. Only from what was measured. */
export type Cause = 'battery' | 'heat' | 'power' | 'heavy' | 'file' | 'commit' | 'vram' | 'others' | 'clock' | 'ram' | 'gpu' | 'cpu'
export function causes(s: Session): Cause[] {
  const found: Cause[] = []
  if ((s.onBattery ?? 0) >= 20) found.push('battery')
  // The driver says it, or the card was hot and far below the power it may use.
  if ((s.heldHeat ?? 0) >= 10 || ((s.gpuTemperature ?? 0) >= 87 && (s.gpu ?? 0) >= 60 &&
    (s.playWatts ?? s.gpuWatts ?? Infinity) < 0.75 * (s.wattsLimit ?? 60))) found.push('heat')
  if ((s.heldPower ?? 0) >= 50) found.push('power')
  if ((s.vramBudgetMb ?? Infinity) < 7168 && (s.vramFull ?? 0) >= 10 && s.settings.some(entry =>
    entry === 'upscaler_mode=native' || (entry.startsWith('draw_scale=') && parseFloat(entry.slice(11)) > 100))) found.push('heavy')
  if (s.damagedFile) found.push('file')
  // Windows can refuse memory to any program from here on.
  if (s.commitFreeMinMb != null && s.commitFreeMinMb < 1536) found.push('commit')
  if (!found.includes('heavy') && ((s.vramPeakMb ?? 0) > (s.vramBudgetMb ?? Infinity) || (s.vramFull ?? 0) >= 10)) found.push('vram')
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

/**
 * A verdict only where the turns agree. The base swings by itself from one
 * street to the next, so a small or mixed difference is no result.
 */
export type Verdict = 'few' | 'better' | 'worse' | 'same' | 'mixed'
export function verdict({ turns, faster, fps, baseFps }: Trial): Verdict {
  if (turns < 3) return 'few'
  const gain = fps / baseFps - 1
  if (Math.abs(gain) < 0.03) return 'same'
  if (gain > 0) return faster / turns >= 0.75 ? 'better' : 'mixed'
  return faster / turns <= 0.25 ? 'worse' : 'mixed'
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
    ...s.trials.map(t => `teste ${t.arm}: ${t.fps} fps contra ${t.baseFps} · melhor em ${t.faster} de ${t.turns} · travadas ${t.long} contra ${t.baseLong} · vram ${t.cardMb} contra ${t.baseCardMb} MB`),
    `gpu: ${show(s.gpu, '%')} · ${show(s.gpuWatts, ' W')} · max ${show(s.gpuTemperature, ' C')}`,
    `jogando: ${show(s.playWatts ?? null)} de ${show(s.wattsLimit ?? null, ' W')} · placa ${show(s.playGpuMhz ?? null, ' MHz')} · cpu ${show(s.playCpuMhz ?? null, ' MHz')} · segurada por calor ${show(s.heldHeat ?? null, '%')} · por energia ${show(s.heldPower ?? null, '%')} · na bateria ${show(s.onBattery ?? null, '%')}`,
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
