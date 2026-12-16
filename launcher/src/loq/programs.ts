export interface Program { name: string; count: number; memory: number; cpu: number | null }
export type Kind = 'app' | 'system' | 'close' | 'other'

const key = (name: string) => name.toLowerCase().replace(/\.exe$/, '')

const app = new Set(['vodka', 'larp', 'loq-runtime'])
// Only names that ship with Windows. Anything unknown gets no advice.
const system = new Set(['system', 'registry', 'memory compression', 'memcompression', 'secure system', 'svchost', 'dwm', 'explorer', 'csrss',
  'lsass', 'services', 'wininit', 'winlogon', 'smss', 'msmpeng', 'mpdefendercoreservice', 'searchindexer', 'searchhost',
  'startmenuexperiencehost', 'shellexperiencehost', 'shellhost', 'runtimebroker', 'audiodg', 'fontdrvhost', 'sihost',
  'taskhostw', 'ctfmon', 'wmiprvse', 'spoolsv', 'textinputhost', 'tiworker', 'trustedinstaller', 'conhost', 'securityhealthservice'])
const closable: Record<string, string> = {
  chrome: 'Google Chrome', msedge: 'Microsoft Edge', firefox: 'Firefox', opera: 'Opera', brave: 'Brave',
  discord: 'Discord', claude: 'Claude', chatgpt: 'ChatGPT', whatsapp: 'WhatsApp', 'whatsapp.root': 'WhatsApp', telegram: 'Telegram',
  spotify: 'Spotify', code: 'VS Code', steam: 'Steam', steamwebhelper: 'Steam', epicgameslauncher: 'Epic Games',
  teams: 'Teams', 'ms-teams': 'Teams', onedrive: 'OneDrive', photoshop: 'Photoshop', obs64: 'OBS Studio', capcut: 'CapCut',
}

export function kindOf(name: string): Kind {
  const id = key(name)
  return app.has(id) ? 'app' : system.has(id) ? 'system' : Object.hasOwn(closable, id) ? 'close' : 'other'
}

export function friendlyName(name: string): string {
  const id = key(name)
  if (id === 'vodka') return 'LOQ Runtime (motor)'
  if (id === 'loq-runtime') return 'LOQ Runtime'
  return Object.hasOwn(closable, id) ? closable[id] : name.replace(/\.exe$/i, '')
}
