export type Status = 'ok' | 'pending' | 'unsupported' | 'permission' | 'needsDriver' | 'error'
export interface Reading { value: number | null; status: Status; source: string }
export interface Machine {
  manufacturer: string | null
  model: string | null
  cpu: string | null
  performanceCores: number | null
  efficiencyCores: number | null
}
export type SensorKey =
  | 'cpuUsage' | 'cpuMhz' | 'cpuTemperature' | 'ramUsed' | 'ramTotal' | 'commitUsed' | 'commitLimit'
  | 'gpuUsage' | 'gpuMhz' | 'gpuMemoryMhz' | 'gpuTemperature' | 'gpuWatts' | 'gpuWattsLimit' | 'vramUsed' | 'vramTotal'
export type Sample = Record<SensorKey, Reading> & { onBattery: boolean | null }

export type Metric = 'gpu' | 'vram' | 'cpu' | 'ram'
export const WINDOW_SECONDS = 60

/** A percentage, or null when either side of it was not measured. */
export function share(used: Reading, total: Reading): number | null {
  if (used.value == null || !total.value) return null
  return Math.min(100, Math.max(0, 100 * used.value / total.value))
}

export function percentages(sample: Sample): Record<Metric, number | null> {
  return {
    gpu: sample.gpuUsage.value,
    vram: share(sample.vramUsed, sample.vramTotal),
    cpu: sample.cpuUsage.value,
    ram: share(sample.ramUsed, sample.ramTotal),
  }
}

export interface Point { at: number; value: number | null }

/** The last minute of one metric. A failed reading stays a gap. */
export class History {
  points: Point[] = []
  push(at: number, value: number | null): void {
    this.points.push({ at, value })
    const oldest = at - WINDOW_SECONDS * 1000
    while (this.points.length && this.points[0].at < oldest) this.points.shift()
  }
}

/** Split into runs, so a line never crosses seconds that were not measured. */
export function runs(points: Point[], now: number, width: number, height: number, maxGap = 4000): [number, number][][] {
  const out: [number, number][][] = []
  let last: number | undefined
  for (const { at, value } of points) {
    if (value == null) { last = undefined; continue }
    if (last === undefined || at - last > maxGap) out.push([])
    last = at
    out.at(-1)!.push([
      width * (1 - (now - at) / (WINDOW_SECONDS * 1000)),
      height * (1 - value / 100),
    ])
  }
  return out
}
