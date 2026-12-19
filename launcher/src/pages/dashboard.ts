import { icons } from '../controls'
import { applyPreset } from '../graphics-presets'
import { saveConfig } from '../persistence'
import { setNotice } from '../feedback'
import { getLanguage, t } from '../i18n'
import { confirmAction } from '../confirm'
import { drawHeavyHint, forgetSwitches, onFix, pressSwitch, switches } from '../loq/faster'
import { FINER, FULL_TREES, parseUndo, profileChanges, profileFor, SHARP, undoFor, withPicture, type Change, type Level } from '../loq/profile'
import {
  History, WINDOW_SECONDS, percentages, runs,
  type Machine, type Metric, type Reading, type Sample, type Status,
} from '../loq/sensors'
import { storedLevel, storeLevel } from '../loq/level'
import { causes, limitedBy, perMinute, reportText, testDone, verdict, type Cause, type Session, type Trial } from '../loq/session'
import { friendlyName, kindOf, type Program } from '../loq/programs'
import { l } from '../loq/text'
import { updateGameCover } from './game-cover'
import { compactGpuName, el, formatChoiceLabel, selectedRuntimes, settingValue } from '../render'
import { state } from '../state'
import { installRuntimeIds, runSetupAction } from './system'
import { esc } from '../ui'
import { type Page, views } from '../views'
import { invoke } from '@tauri-apps/api/core'
import './dashboard.css'

const INTERVAL = 1000
const W = 300
const H = 46
const metrics: Metric[] = ['gpu', 'vram', 'cpu', 'ram']
const history: Record<Metric, History> = { gpu: new History(), vram: new History(), cpu: new History(), ram: new History() }
let machine: Machine | undefined
let sample: Sample | undefined
let failure = ''
let running = false
let hover: { metric: Metric; x: number } | undefined

const num = (value: number, digits = 0) =>
  value.toLocaleString(getLanguage(), { maximumFractionDigits: digits, minimumFractionDigits: digits })

function reason(status: Status): string {
  switch (status) {
    case 'pending': return l('Measuring…', 'Medindo…')
    case 'unsupported': return l('Not offered by this device', 'Não oferecido por este dispositivo')
    case 'permission': return l('Access denied', 'Acesso negado')
    case 'needsDriver': return l('Needs an extra driver', 'Exige um driver extra')
    default: return l('Read failed', 'Falha na leitura')
  }
}

function show(reading: Reading | undefined, format: (value: number) => string): string {
  if (!reading) return `<span class="no-reading">${esc(failure ? reason('error') : reason('pending'))}</span>`
  if (reading.value == null) return `<span class="no-reading">${esc(reason(reading.status))}</span>`
  return `<bdi title="${esc(l('Source', 'Fonte') + ': ' + reading.source)}">${esc(format(reading.value))}</bdi>`
}

const ghz = (mhz: number) => num(mhz / 1000, 2) + ' GHz'
const gib = (value: number) => num(value / 2 ** 30, 1) + ' GB'
const pair = (used?: Reading, total?: Reading) =>
  used?.value != null && total?.value != null
    ? show({ ...used, value: used.value }, value => `${gib(value).replace(' GB', '')} / ${gib(total.value!)}`)
    : show(used, gib)

function rows(metric: Metric): [string, string][] {
  const s = sample
  switch (metric) {
    case 'gpu': return [
      [l('Temperature', 'Temperatura'), show(s?.gpuTemperature, v => num(v) + ' °C')],
      [l('Core clock', 'Clock do núcleo'), show(s?.gpuMhz, v => num(v) + ' MHz')],
      [l('Power draw', 'Consumo'), s?.gpuWatts.value != null && s.gpuWattsLimit.value != null
        ? show(s.gpuWatts, v => `${num(v)} / ${num(s.gpuWattsLimit.value!)} W`) : show(s?.gpuWatts, v => num(v, 1) + ' W')],
    ]
    case 'vram': return [
      [l('In use', 'Em uso'), pair(s?.vramUsed, s?.vramTotal)],
      [l('Memory clock', 'Clock da memória'), show(s?.gpuMemoryMhz, v => num(v) + ' MHz')],
    ]
    case 'cpu': return [
      [l('Average frequency', 'Frequência média'), show(s?.cpuMhz, ghz)],
      [l('Temperature', 'Temperatura'), show(s?.cpuTemperature, v => num(v) + ' °C')],
    ]
    case 'ram': return [
      [l('In use', 'Em uso'), pair(s?.ramUsed, s?.ramTotal)],
      [l('Committed (with pagefile)', 'Confirmada (com paginação)'), pair(s?.commitUsed, s?.commitLimit)],
    ]
  }
}

const titles = (): Record<Metric, string> => ({
  gpu: l('GPU', 'Placa de vídeo'),
  vram: l('Video memory', 'Memória de vídeo'),
  cpu: l('CPU', 'Processador'),
  ram: l('RAM', 'Memória RAM'),
})

function chart(metric: Metric): string {
  const points = history[metric].points
  const now = points.at(-1)?.at ?? 0
  const lines = runs(points, now, W, H)
  const path = (run: [number, number][]) => run.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('')
  let mark = ''
  let tip = ''
  if (hover?.metric === metric) {
    const at = now - (1 - hover.x) * WINDOW_SECONDS * 1000
    const near = points.filter(p => p.value != null && Math.abs(p.at - at) < 2000)
      .sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at))[0]
    if (near) {
      const x = W * (1 - (now - near.at) / (WINDOW_SECONDS * 1000))
      const ago = Math.round((now - near.at) / 1000)
      mark = `<path class="cross" d="M${x.toFixed(1)} 0V${H}"/>`
      tip = `<span class="chart-tip" style="left:${Math.min(84, Math.max(16, 100 * x / W)).toFixed(1)}%">${num(near.value!)}% · ${
        ago ? esc(l(`${ago} s ago`, `há ${ago} s`)) : esc(l('now', 'agora'))}</span>`
    }
  }
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
      <path class="grid" d="M0 ${H / 2}H${W}M0 ${H - 0.5}H${W}"/>
      ${lines.filter(run => run.length > 1).map(run => `<path class="area" d="${path(run)}L${run.at(-1)![0].toFixed(1)} ${H}L${run[0][0].toFixed(1)} ${H}Z"/><path class="line" d="${path(run)}"/>`).join('')}
      ${mark}</svg>${tip}`
}

function headline(metric: Metric): string {
  const value = sample ? percentages(sample)[metric] : null
  return value == null ? '<span class="no-value">—</span>' : `${num(value)}<small>%</small>`
}

function tile(metric: Metric): string {
  return `<section class="meter" aria-labelledby="meter-${metric}">
    <div class="meter-head"><h2 id="meter-${metric}">${esc(titles()[metric])}</h2>
      <strong id="value-${metric}">${headline(metric)}</strong></div>
    <div class="meter-chart" data-chart="${metric}" id="chart-${metric}">${chart(metric)}</div>
    <div class="meter-axis" aria-hidden="true"><span>60 s</span><span>${esc(l('now', 'agora'))}</span></div>
    <dl id="rows-${metric}">${renderRows(metric)}</dl>
  </section>`
}

function renderRows(metric: Metric): string {
  return rows(metric).map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${value}</dd></div>`).join('')
}

function coreText(): string {
  const fast = machine?.performanceCores
  const slow = machine?.efficiencyCores
  if (!fast) return ''
  return slow ? l(`${fast} performance + ${slow} efficiency cores`, `${fast} núcleos de desempenho + ${slow} de eficiência`)
    : l(`${fast} cores`, `${fast} núcleos`)
}

function facts(): string {
  const hw = state.hardware
  const unknown = state.hardwarePending ? t('Detecting…') : t('Not reported')
  const driver = state.setupChecks.find(check => check.id === 'driver')?.detail.match(/^Version (\d+(?:\.\d+)*)\.(?: |$)/)?.[1]
  const cpu = machine?.cpu?.replace(/\((R|TM)\)/g, '').replace(/^\d+th Gen /, '')
  const power = sample?.onBattery
  const items: [string, string, string][] = [
    [l('Computer', 'Computador'), machine?.model ?? (machine ? t('Not reported') : t('Detecting…')), hw?.os ?? ''],
    [l('CPU', 'Processador'), cpu ?? (machine ? t('Not reported') : t('Detecting…')), coreText()],
    [l('GPU', 'Placa de vídeo'), hw?.gpu ? compactGpuName(hw.gpu) : unknown, driver ? 'Driver ' + driver : ''],
    [l('Power', 'Energia'), power == null ? t('Not reported') : power ? l('On battery', 'Na bateria') : l('Plugged in', 'Na tomada'),
      power ? l('Games run slower on battery', 'Jogos rendem menos na bateria') : ''],
  ]
  return items.map(([label, value, note]) => `<div><dt>${esc(label)}</dt><dd><bdi>${esc(value)}</bdi>${
    note ? `<small>${esc(note)}</small>` : ''}</dd></div>`).join('')
}

// ------------------------------------------------------------ LOQ profile

// Kept per computer. Losing it only removes the shortcut back.
const undoKey = 'loq.profileUndo'
let undoText: string | null | undefined
function storedUndo(): string | null {
  if (undoText === undefined) {
    try { undoText = localStorage.getItem(undoKey) } catch { undoText = null }
  }
  return undoText
}
function storeUndo(text: string | null): void {
  undoText = text
  try {
    if (text) localStorage.setItem(undoKey, text)
    else localStorage.removeItem(undoKey)
  } catch { /* session only */ }
}

function changeLabel({ key }: Change): string {
  if (key === 'console') return t('Console profile')
  if (key === 'dlssInt8') return 'DLSS INT8'
  if (key === 'autopilot') return l('Autopilot', 'Piloto automático')
  if (key === 'sixFrames') return l('6 frames per frame', '6 quadros por quadro')
  if (key === 'officialEngine') return l('Official engine (turbo)', 'Motor oficial (turbo)')
  if (key === 'dlssPreset') return l('DLSS model', 'Modelo do DLSS')
  if (key === 'streamBudget') return l('Streaming limit', 'Limite de streaming de texturas')
  return t(state.definitions.get(key)?.label ?? key)
}
function choice(value: Change['to']): string {
  if (value === null) return 'Auto'
  if (typeof value === 'boolean') return value ? l('On', 'Ligado') : l('Off', 'Desligado')
  if (typeof value === 'number') return num(value) + ' MB'
  return value === 'series-s' ? 'Series S' : value === 'series-x' ? 'Series X' : formatChoiceLabel(value)
}

/** Windows decides which card runs vodka.exe. Only offered when it is undecided. */
function wrongGpu(): boolean {
  return state.setupChecks.some(check => check.id === 'gpupref' && check.status === 'warn' && !!check.fix)
}

function profileCard(): string {
  const gpu = compactGpuName(state.hardware?.gpu)
  const vram = state.hardware?.vramBytes ? ` · ${Math.round(state.hardware.vramBytes / 2 ** 30)} GB` : ''
  const title = l('Automatic profile', 'Perfil automático')
  const wrap = (body: string, actions = '') => `<div class="profile-head"><div><h2 id="profile-title">${esc(title)}</h2>
    ${state.hardware?.gpu ? `<p class="profile-gpu"><bdi>${esc(gpu + vram)}</bdi></p>` : ''}</div><div class="profile-actions">${actions}</div></div>${body}`
  const note = (text: string) => `<p class="profile-note">${esc(text)}</p>`
  if (state.hardwarePending || !state.settingsLoaded) {
    return wrap(note(state.hardwarePending ? t('Detecting…')
      : l('Waiting for the game settings file.', 'Aguardando o arquivo de ajustes do jogo.')))
  }
  const profile = withPicture(profileFor(state.hardware, storedLevel()), settingValue)
  if (!profile) {
    return wrap(note(l('This card does not need a lighter profile, or its video memory could not be read.',
      'Esta placa não precisa de um perfil mais leve, ou não foi possível ler a memória de vídeo dela.')))
  }
  const option = (id: Level, label: string) =>
    `<button type="button" class="seg-btn" role="radio" id="level-${id}" data-loq-level="${id}" aria-checked="${storedLevel() === id}">${esc(label)}</button>`
  const levels = `<div class="segmented profile-levels" role="radiogroup" aria-label="${esc(l('Profile level', 'Nível do perfil'))}">
    ${option('seriesx', 'Series X')}${option('beauty', l('Better picture', 'Bonito'))}${option('photo', l('Photo', 'Fotos'))}${option('balanced', l('Light', 'Leve'))}${option('lightest', l('Lightest', 'Mais leve'))}${option('city', l('City', 'Cidade'))}${option('smooth', l('Smooth', 'Fluido'))}</div>`
  const about = storedLevel() === 'balanced'
    ? l('Start here. Full HD output, 30 FPS limit and less load on the card and the CPU.',
      'Comece por este. Imagem em Full HD, limite de 30 FPS e menos carga na placa e no processador.')
    : storedLevel() === 'smooth'
    ? l('Aims for more FPS on screen. 720p output, up to 40 real FPS and one generated frame between each pair. Controls respond a little later and it uses about 0.45 GB more video memory. Use it only if Lightest already holds 30 FPS.',
      'Busca mais FPS na tela. Imagem em 720p, até 40 FPS reais e um quadro gerado entre cada dois. O controle responde um pouco mais devagar e usa cerca de 0,45 GB a mais de memória de vídeo. Use só se o Mais leve já segurar 30 FPS.')
    : storedLevel() === 'beauty'
    ? l('Recommended for this card. Full HD with DLSS in Quality, objects detailed to the full distance, finer textures, 65% of the people and cars and 4 frames shown for each one drawn, for smooth movement. It uses this app’s engine, with the fix for blinking textures.',
      'O recomendado para esta placa. Full HD com DLSS em Qualidade, objetos detalhados na distância completa, texturas mais finas, 65% das pessoas e dos carros e 4 quadros na tela para cada um desenhado, para o movimento ficar liso. Usa o motor deste aplicativo, com a correção das piscadas.')
    : storedLevel() === 'seriesx'
    ? l('The Series X picture, the main mode. Full HD with DLSS in Quality and Ray Reconstruction, NVIDIA’s AI that cleans the noise from shadows, objects to the full distance, finer textures, 65% of the people and cars and 4 frames shown for each one drawn. It uses this app’s engine. Series X carries more detail than Series S, so it gives fewer FPS and fills more memory: send the report after playing.',
      'A imagem do Series X, o modo principal. Full HD com DLSS em Qualidade e Ray Reconstruction, a IA da NVIDIA que limpa o ruído das sombras, objetos na distância completa, texturas mais finas, 65% das pessoas e dos carros e 4 quadros na tela para cada um desenhado. Usa o motor deste aplicativo. O Series X carrega mais detalhe que o Series S, então dá menos FPS e enche mais a memória: mande o relatório depois de jogar.')
    : storedLevel() === 'photo'
    ? l('The picture you approved on the morning of 17/12, with 6 frames shown for each one drawn, as in that game. The best picture, for photos and slow walks: no enlarging, full textures, objects past the normal distance and full streets, on Series X in Full HD. On a 6 GB card it stayed at 8 to 14 FPS, filled the memory and heated the laptop.',
      'A imagem que você aprovou na manhã de 17/12, com 6 quadros na tela para cada um desenhado, como naquela partida. A melhor imagem, para tirar fotos e passear: sem ampliar, texturas completas, objetos além da distância normal e ruas cheias, no Series X em Full HD. Em placa de 6 GB ficou entre 8 e 14 FPS, encheu a memória e esquentou o notebook.')
    : storedLevel() === 'city'
    ? l('For drops in busy streets. Same picture and textures as Lightest, with fewer people and cars and shorter draw distance to free the CPU. Some of these settings are experimental: go back to Lightest if something looks wrong.',
      'Para quedas nas ruas cheias. Mesma imagem e textura do Mais leve, com menos pessoas e carros e menor distância de visão, para aliviar o processador. Parte destes ajustes é experimental: volte para o Mais leve se algo ficar estranho.')
    : l('Use it if Light still drops. 720p output and low shadows, light and water. Some of these settings are experimental: go back to Light if the picture looks wrong.',
      'Use se o Leve ainda cair. Imagem em 720p e sombras, luz e água no mínimo. Parte destes ajustes é experimental: volte para o Leve se a imagem ficar estranha.')
  const pilotOn = state.config.launch.autopilot
  // The test takes over these options while it is on, and nothing on this card said so.
  const testing = state.config.launch.autolab ? `<div class="pilot-row"><div><b id="testing-title">${esc(l('The automatic test is on', 'O Teste automático está ligado'))}</b>
    <p class="profile-note">${esc(l('In the next game it ignores frame generation 2x or 3x, the autopilot and the recording priority. Turn it off to play with your own settings.',
      'Na próxima partida ele ignora a geração de quadros 2x ou 3x, o piloto automático e a prioridade de gravação. Desligue para jogar com os seus ajustes.'))}</p></div>
    <button type="button" class="btn sm primary" id="loq-test-off" data-loq="test-off" aria-describedby="testing-title">${esc(l('Turn off', 'Desligar'))}</button></div>` : ''
  const pilot = `${testing}<div class="pilot-row"><div><b id="pilot-title">${esc(l('Autopilot (experimental)', 'Piloto automático (experimental)'))}</b>
    <p class="profile-note">${esc(l('Changes draw distance, people and traffic by itself while you play: lighter when the FPS drops, fuller when there is room. Takes effect the next time you play.',
      'Muda sozinho a distância de visão, as pessoas e o trânsito enquanto você joga: alivia quando o FPS cai e devolve quando sobra. Vale a partir da próxima partida.'))}</p></div>
    <button type="button" class="btn sm${pilotOn ? ' primary' : ''}" id="loq-pilot" data-loq="pilot" aria-pressed="${pilotOn}" aria-describedby="pilot-title">${esc(pilotOn ? l('On', 'Ligado') : l('Off', 'Desligado'))}</button></div>`
  const changes = profileChanges(state.config, settingValue, profile)
  const fixGpu = wrongGpu()
  const undo = parseUndo(storedUndo())
  const undoButton = undo ? `<button type="button" class="btn sm" data-loq="undo">${icons.revert}<span>${esc(t('Undo'))}</span></button>` : ''
  if (!changes.length && !fixGpu) {
    return wrap(levels + note(l('Active. All settings match this level.', 'Ativo. Todos os ajustes estão iguais aos deste nível.')) + pilot, undoButton)
  }
  const gpuRow = fixGpu ? `<tr><th scope="row">${esc(l('Card that runs the game', 'Placa que roda o jogo'))}</th><td>${
    esc(l('Windows decides', 'O Windows decide'))}</td><td>${esc(l('High performance', 'Alto desempenho'))}</td></tr>` : ''
  return wrap(`${levels}${note(about)}
    <table class="profile-table"><thead><tr><th scope="col">${esc(l('Setting', 'Ajuste'))}</th><th scope="col">${esc(l('Now', 'Agora'))}</th><th scope="col">${esc(l('Profile', 'Perfil'))}</th></tr></thead>
    <tbody>${gpuRow}${changes.map(change => `<tr><th scope="row">${esc(changeLabel(change))}</th><td>${esc(choice(change.from))}</td><td>${esc(choice(change.to))}</td></tr>`).join('')}</tbody></table>${pilot}`,
  `${undoButton}<button type="button" class="btn sm primary" data-loq="apply"${state.setupBusy ? ' disabled' : ''}>${esc(l('Apply profile', 'Aplicar perfil'))}</button>`)
}

export async function applyProfile(ask = true): Promise<void> {
  const profile = withPicture(profileFor(state.hardware, storedLevel()), settingValue)
  if (!profile || state.setupBusy || state.updateInstalling) return
  const changes = profileChanges(state.config, settingValue, profile)
  const fixGpu = wrongGpu()
  if (!changes.length && !fixGpu) return
  const confirmed = !ask || await confirmAction(
    l('Apply the profile?', 'Aplicar o perfil?'),
    `${changes.length ? `<p>${esc(l(`${changes.length} game settings will change the next time you play. Your current values are kept so you can undo.`,
      `${changes.length} ajustes do jogo vão mudar na próxima vez que você jogar. Os valores atuais ficam guardados para você desfazer.`))}</p>` : ''}
    ${fixGpu ? `<p>${esc(l('Windows will also be set to run the game on the high performance card. Undo does not change this back: use Windows graphics settings.',
      'O Windows também passará a rodar o jogo na placa de alto desempenho. O botão Desfazer não volta esta parte: isso fica nas configurações de elementos gráficos do Windows.'))}</p>` : ''}`,
    l('Apply profile', 'Aplicar perfil'))
  if (!confirmed) return
  // The dialog waits. Compare again with what is saved now.
  const current = profileChanges(state.config, settingValue, profile)
  if (current.length) {
    // Applying twice keeps the oldest values: those are the player's own.
    const next = undoFor(current)
    const earlier = parseUndo(storedUndo())
    storeUndo(JSON.stringify({
      launch: { ...next.launch, ...earlier?.launch }, settings: { ...next.settings, ...earlier?.settings },
    }))
    forgetSwitches()
    applyPreset(profile, l('Profile', 'Perfil'))
    drawHeavyHint()
  }
  if (fixGpu) {
    const button = document.createElement('button')
    button.dataset.fix = 'gpupref'
    await runSetupAction('setup-fix', button)
  }
  if (fixGpu && wrongGpu()) return // the setup action already reported why
  setNotice(l('Profile applied.', 'Perfil aplicado.'))
  // Frame generation needs files from NVIDIA or AMD that a new installation lacks.
  if ((storedLevel() === 'smooth' || storedLevel() === 'beauty' || storedLevel() === 'photo' || storedLevel() === 'seriesx') && state.runtimesChecked) void installRuntimeIds(selectedRuntimes().pending.map(pkg => pkg.id))
  if (state.tab === 'Settings') views.refreshSettingsViewPreservingFocus()
  drawProfile()
}

onFix(() => {
  storeLevel('seriesx')
  void applyProfile(false).then(() => { if (state.tab === 'Dashboard') draw('loq-lab', labCard()) })
})

function undoProfile(): void {
  const undo = parseUndo(storedUndo())
  if (!undo) return
  storeUndo(null)
  forgetSwitches()
  applyPreset(undo, l('Previous settings', 'Ajustes anteriores'))
  setNotice(l('Previous settings restored.', 'Ajustes anteriores restaurados.'))
  drawProfile()
}

// ----------------------------------------------------------- last session

let session: Session | null = null
let past: Session[] = []
let sessionFor: boolean | undefined
interface Sharing { on: boolean; sent: number; failed: boolean }
let sharing: Sharing | null = null
let sharingBusy = false

async function toggleSharing(): Promise<void> {
  if (!sharing || sharingBusy) return
  sharingBusy = true
  draw('loq-lab', labCard())
  try {
    sharing = await invoke<Sharing>('set_report_sharing', { on: !sharing.on })
  } catch {
    setNotice(l('Could not change the report setting.', 'Não foi possível mudar o envio de relatórios.'), true)
  }
  sharingBusy = false
  draw('loq-lab', labCard())
  el('loq-share')?.focus()
}

function sharingRow(): string {
  if (!sharing) return ''
  const when = sharing.sent ? new Date(sharing.sent * 1000).toLocaleString(getLanguage(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''
  const state = sharingBusy ? l('Sending…', 'Enviando…') : !sharing.on ? ''
    : sharing.failed ? l('The last report was not sent. It goes by itself the next time LOQ Runtime opens.', 'O último relatório não foi enviado. Ele vai sozinho na próxima vez que o LOQ Runtime abrir.')
    : when ? l(`Last report sent: ${when}.`, `Último relatório enviado: ${when}.`) : l('Nothing sent yet.', 'Nada enviado ainda.')
  return `<div class="pilot-row lab-first"><div><b>${esc(l('Send reports by itself', 'Enviar relatórios sozinho'))}</b>
    <p class="profile-note">${esc(l('After each game, sends the report to the creator of LOQ Runtime, to find what holds the FPS on each computer. It goes with FPS, memory, freezes, the settings used and the model of the computer, under a random number. Names, folders, saves and other programs do not go. Reports are deleted after about 90 days. Turning it on also sends the last game.',
      'Depois de cada partida, manda o relatório para o criador do LOQ Runtime, para descobrir o que segura o FPS em cada computador. Vão FPS, memória, travadas, ajustes usados e modelo do computador, com um número aleatório. Não vão nomes, pastas, saves nem outros programas. Os relatórios são apagados depois de cerca de 90 dias. Ao ligar, a última partida também é enviada.'))}</p>
    ${state ? `<p class="profile-note" role="status">${esc(state)}</p>` : ''}</div>
    <button type="button" class="btn sm${sharing.on ? ' primary' : ''}" id="loq-share" data-loq="share" aria-pressed="${sharing.on}"${sharingBusy ? ' disabled' : ''}>${esc(sharing.on ? l('On', 'Ligado') : l('Off', 'Desligado'))}</button></div>`
}

/** Read when the page opens and each time a game ends. */
async function refreshSession(): Promise<void> {
  const active = !!state.process?.active
  if (sessionFor === active) return
  sessionFor = active
  try { session = await invoke<Session | null>('last_session') } catch { session = null }
  try { past = await invoke<Session[]>('session_history') } catch { past = [] }
  try { sharing = await invoke<Sharing>('report_sharing') } catch { sharing = null }
  if (!active) endTest()
}

const testKey = 'loq-test-seen'
let testSeen: number | undefined

/** One game is enough. Left on, the test kept the player's own options out of the next ones. */
function endTest(): void {
  if (testSeen === undefined) {
    try { testSeen = Number(localStorage.getItem(testKey)) } catch { testSeen = 0 }
  }
  if (!testDone(session, state.config.launch.autolab, testSeen)) return
  testSeen = session!.ended
  try { localStorage.setItem(testKey, String(testSeen)) } catch { /* session only */ }
  state.config.launch.autolab = false
  void saveConfig().catch(() => undefined) // saveConfig reports the error.
  setNotice(l('The automatic test has its result and was turned off.', 'O Teste automático já tem o resultado e foi desligado.'))
  if (document.getElementById('loq-profile')) {
    drawProfile()
    draw('loq-lab', labCard())
  }
}

function advice(cause: Cause, s: Session): string {
  switch (cause) {
    case 'battery': return l('The game ran on battery. The laptop cuts the power of the card and the CPU. Play with the charger plugged in.', 'O jogo rodou na bateria. Assim o notebook corta a força da placa e do processador. Jogue com o carregador na tomada.')
    case 'heat': {
      const watts = s.playWatts ?? s.gpuWatts
      const power = watts != null && s.wattsLimit != null ? ` ${num(watts)} / ${num(s.wattsLimit)} W.` : ''
      return l(`The card got too hot (${num(s.gpuTemperature ?? 0)} °C) and slowed down to protect itself.${power} Raise the back of the laptop, clear the air vents and use the performance mode (Fn + Q on the LOQ).`,
        `A placa esquentou demais (${num(s.gpuTemperature ?? 0)} °C) e ficou mais lenta para se proteger.${power} Levante a parte de trás do notebook, libere as saídas de ar e use o modo desempenho (no LOQ, Fn + Q).`)
    }
    case 'power': return l(`The card hit its power limit${s.wattsLimit == null ? '' : ` (${num(s.wattsLimit)} W)`} in ${num(s.heldPower ?? 0)}% of the game. The laptop's performance mode usually raises it: Fn + Q on the LOQ, until the light is red, with the charger plugged in.`,
      `A placa bateu no limite de energia${s.wattsLimit == null ? '' : ` (${num(s.wattsLimit)} W)`} em ${num(s.heldPower ?? 0)}% da partida. O modo desempenho do notebook costuma aumentar esse limite: no LOQ, Fn + Q até a luz ficar vermelha, com o carregador na tomada.`)
    case 'heavy': return l('This game ran with the heaviest choices: full-size drawing or objects past 100%. They fill the memory and heat the card. Apply the Series X profile on the Dashboard.', 'Esta partida rodou com os ajustes mais pesados: imagem no tamanho total ou objetos acima de 100%. Eles enchem a memória e esquentam a placa. No Painel, aplique o perfil Series X.')
    case 'file': return l(`The game file ${s.damagedFile} has a damaged part. The game can close when it reaches it. Copy this file again from your original.`, `O arquivo do jogo ${s.damagedFile} tem uma parte danificada. O jogo pode fechar ao chegar nela. Copie esse arquivo de novo a partir do seu original.`)
    case 'commit': return l('Windows almost ran out of total memory (RAM plus pagefile), which can close the game. Close other programs before playing.', 'O Windows quase ficou sem memória total (RAM e arquivo de paginação), o que pode fechar o jogo. Feche outros programas antes de jogar.')
    case 'vram': return l('Video memory filled up. Use Lightest or City, and close programs that use the card.', 'A memória de vídeo encheu. Use o Mais leve ou o Cidade e feche programas que usam a placa.')
    case 'others': {
      const names = s.others.slice(0, 3).map(program => friendlyName(program.name)).join(', ')
      return l(`Other programs used the CPU during the game: ${names}.`, `Outros programas usaram o processador durante o jogo: ${names}.`)
    }
    case 'clock': return l('The CPU ran slowly. Turn on the laptop performance mode (Fn + Q on the LOQ).', 'O processador rodou devagar. Ligue o modo desempenho do notebook (no LOQ, Fn + Q).')
    case 'ram': return l('The computer almost ran out of RAM. Close other programs before playing.', 'A memória RAM quase acabou. Feche outros programas antes de jogar.')
    case 'gpu': return l('The graphics card was at its limit. A lighter level helps.', 'A placa de vídeo ficou no limite. Um nível mais leve ajuda.')
    case 'cpu': return l('The busiest moments dropped a lot, mostly from CPU work. Try the City level.', 'Os momentos mais cheios caíram bastante, provavelmente por carga no processador. Tente o nível Cidade.')
  }
}

function sessionCard(): string {
  const head = (action = '') => `<div class="profile-head"><h2 id="session-title">${esc(l('Last game', 'Última partida'))}</h2>${action}</div>`
  if (!session) return head() + `<p class="profile-note">${esc(l('Play for a few minutes. The report appears here when you close the game.', 'Jogue alguns minutos. O relatório aparece aqui quando você fechar o jogo.'))}</p>`
  const s = session
  const value = (n: number | null, unit = '', digits = 0) => n == null ? '—' : num(n, digits) + unit
  const cells: [string, string, string][] = [
    [l('Average FPS', 'FPS médio'), value(s.fps), l(`${num(Math.max(1, Math.round((s.playSeconds || s.seconds) / 60)))} min of play`, `${num(Math.max(1, Math.round((s.playSeconds || s.seconds) / 60)))} min de jogo`)],
    [l('Worst stretch', 'Pior trecho'), value(s.worstFps, ' FPS'), ''],
    [l('Peak video memory', 'Pico da memória de vídeo'), s.vramPeakMb == null || s.vramBudgetMb == null ? '—' : `${num(s.vramPeakMb / 1024, 1)} / ${num(s.vramBudgetMb / 1024, 1)} GB`,
      s.vramFull == null ? '' : l(`Full ${num(s.vramFull)}% of the time`, `Cheia em ${num(s.vramFull)}% do tempo`)],
    [l('CPU', 'Processador'), value(s.cpuMhz == null ? null : s.cpuMhz / 1000, ' GHz', 2), s.engineCpu == null ? '' : l(`Game used ${num(s.engineCpu)}%`, `O jogo usou ${num(s.engineCpu)}%`)],
  ]
  const found = causes(s)
  return `${head(`<button type="button" class="btn sm" data-loq="copy-session">${icons.copy}<span>${esc(l('Copy report', 'Copiar relatório'))}</span></button>`)}
    <dl class="session-facts">${cells.map(([label, text, note]) => `<div><dt>${esc(label)}</dt><dd><bdi>${esc(text)}</bdi>${note ? `<small>${esc(note)}</small>` : ''}</dd></div>`).join('')}</dl>
    ${found.length ? `<ul class="session-causes">${found.map(cause => `<li>${esc(advice(cause, s))}</li>`).join('')}</ul>`
      : `<p class="profile-note">${esc(l('Nothing stood out in this game.', 'Nada fora do normal nesta partida.'))}</p>`}`
}

function trialRow(t: Trial): string {
  const names: Record<string, string> = { cores: l('More cores', 'Mais núcleos'), priority: l('Recording priority', 'Prioridade de gravação'), shadows: l('No far shadows', 'Sem sombras distantes'), trees: l('Full trees', 'Árvores completas'), frames: l('Frame generation 2x', 'Geração de quadros 2x') }
  const gain = num((t.fps / t.baseFps - 1) * 100, 0)
  // Frame generation shows two frames for each of the game's.
  const shown = t.arm === 'frames' ? l(` (${num(t.fps * 2, 0)} on screen)`, ` (${num(t.fps * 2, 0)} na tela)`) : ''
  const says = { few: l('Too few turns yet', 'Poucas voltas ainda'), better: l('Faster', 'Mais rápido'), worse: l('Slower', 'Mais lento'),
    same: l('No difference', 'Sem diferença'), mixed: l('Unclear', 'Sem resposta clara') }[verdict(t)]
  const smoother = t.arm === 'frames' && t.turns >= 3 && t.fps * 2 > t.baseFps * 1.2
  const mb = Math.round(t.cardMb - t.baseCardMb)
  return `<tr><th scope="row">${esc(names[t.arm] ?? t.arm)}<small>${esc(l(`${t.turns} turns`, `${t.turns} voltas`))}</small></th><td>${num(t.baseFps, 1)}</td><td>${esc(num(t.fps, 1) + shown)}</td><td>${t.fps > t.baseFps ? '+' : ''}${gain}%</td><td>${mb > 0 ? '+' : ''}${num(mb)} MB</td><td>${esc(smoother ? l('Smoother on screen', 'Mais fluido na tela') : says)}</td></tr>`
}

function trialsTable(): string {
  if (!session?.trials?.length) return ''
  return `<table class="profile-table lab"><thead><tr>${[l('Automatic test', 'Teste automático'), l('Without', 'FPS sem'), l('With', 'FPS com'), l('Difference', 'Diferença'), l('Video memory', 'Memória de vídeo'), l('Result', 'Resultado')].map(text => `<th scope="col">${esc(text)}</th>`).join('')}</tr></thead><tbody>${session.trials.map(trialRow).join('')}</tbody></table>`
}

const ENGINE_TRIALS: Record<string, [string, string]> = {
  base: ['Engine test: baseline', 'Teste do motor: base'],
  texture_cache: ['Engine test: texture lookups', 'Teste do motor: busca de texturas'],
  scoped_barriers: ['Engine test: scoped barriers', 'Teste do motor: barreiras'],
  striped_sweep: ['Engine test: split cleanup', 'Teste do motor: limpeza dividida'],
  upload_tails: ['Engine test: upload space', 'Teste do motor: espaço de envio'],
}
const trialOf = (s: Session) => s.settings.find(entry => entry.startsWith('engine_trial='))?.slice(13)

function labCard(): string {
  const auto = state.config.launch.autolab
  const on = state.config.launch.textureTidying
  const tidied = (s: Session) => !s.settings.includes('texture_tidying=off')
  const value = (n: number | null, unit = '', digits = 0) => n == null ? '—' : num(n, digits) + unit
  const limit = (s: Session) => ({ cap: l('FPS limit', 'Limite de FPS'), gpu: l('Card', 'Placa'), cpu: l('CPU', 'Processador') })[limitedBy(s)!] ?? '—'
  const { faster, goal, seriesX, sharp } = switches()
  // These profiles set the console, the picture and the engine together. The switches that fight them stay
  // hidden, so a game cannot run half one, half the other. Light, Lightest, City and Smooth keep them.
  // Only once the profile is in force: picked and not applied, the old settings still ran, with their switches hidden.
  // 2.18.1 to 2.19.0 hid the switches under these profiles. The player wants every option in reach,
  // so they stay; the warning beside Play says when a mix loses FPS or picture.
  const owned = false
  const offerFaster = state.hardware?.vendorId === 0x10de && !owned
  const finer = settingValue('texture_detail') === FINER
  const spread = state.config.launch.moreTranslators
  const turbo = state.config.launch.officialEngine && !state.config.launch.autopilot && !auto
  const trees = Object.entries(FULL_TREES).every(([key, value]) => settingValue(key) === value)
  const treed = (s: Session) => Object.entries(FULL_TREES).every(([key, value]) => s.settings.includes(`${key}=${value}`))
  const sharpened = (s: Session) => s.settings.includes('upscaler_mode=' + SHARP)
  const rows = past.slice(0, 6).map(s => `<tr><th scope="row">${esc(new Date(s.ended * 1000).toLocaleString(getLanguage(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }))}<small>${
    esc(tidied(s) ? l('Tidying on', 'Arrumação ligada') : l('Tidying paused', 'Arrumação pausada'))}${s.settings.includes('autolab=on') ? esc(l(' · Automatic test', ' · Teste automático')) : ''}${sharpened(s) ? esc(l(' · Sharper picture', ' · Imagem nítida')) : ''}${s.settings.includes('texture_detail=' + FINER) ? esc(l(' · Better textures', ' · Texturas melhores')) : ''}${s.settings.includes('more_translators=on') ? esc(l(' · More cores', ' · Mais núcleos')) : ''}${s.settings.includes('fast_engine=on') ? esc(l(' · Turbo engine', ' · Motor turbo')) : ''}${treed(s) ? esc(l(' · Full trees', ' · Árvores completas')) : ''}${trialOf(s) && ENGINE_TRIALS[trialOf(s)!] ? esc(' · ' + l(...ENGINE_TRIALS[trialOf(s)!])) : ''}${s.settings.some(entry => /^frame_generation=\dx$/.test(entry)) ? esc(l(' · Frame generation', ' · Geração de quadros')) : ''} · ${num(Math.round((s.playSeconds || s.seconds) / 60))} min</small></th>
    <td>${value(s.fps, '', 1)}</td><td>${value(s.worstFps, '', 1)}</td><td>${value(perMinute(s.longHitches, s), '', 1)}</td><td>${value(s.vramPeakMb == null ? null : s.vramPeakMb / 1024, ' GB', 1)}</td><td>${esc(limit(s))}</td></tr>`).join('')
  return `<div class="profile-head"><h2 id="lab-title">${esc(l('Lab', 'Laboratório'))}</h2></div>
    ${sharingRow()}
    ${owned ? `<p class="profile-note">${esc(l('The profile above already sets the console, the picture and the engine. More FPS, the 30 FPS goal, the turbo engine, full trees and the sharper picture come back when you pick Light, Lightest, City or Smooth.',
      'O perfil acima já cuida do console, da imagem e do motor. Mais FPS, Meta 30 FPS, motor turbo, árvores completas e imagem mais nítida voltam quando você escolhe Leve, Mais leve, Cidade ou Fluido.'))}</p>` : ''}
    ${offerFaster ? `<div class="pilot-row${sharing ? '' : ' lab-first'}"><div><b>${esc(l('More FPS', 'Mais FPS'))}</b>
    <p class="profile-note">${esc(l('Lowers only the heaviest choices: Series S instead of Series X, objects at 100% instead of 125%, DLSS Quality and frame generation at 2x. Textures, trees, light and people are not touched. The picture changes a little. Press again to go back. Takes effect the next time you play.',
      'Baixa só o que mais pesa: Series S em vez de Series X, objetos em 100% em vez de 125%, DLSS em Qualidade e geração de quadros em 2x. Não mexe nos ajustes de texturas, árvores, luz e pessoas. A imagem muda um pouco. Clique de novo para voltar. Vale a partir da próxima partida.'))}</p></div>
    <button type="button" class="btn sm${faster ? ' primary' : ''}" id="loq-faster" data-loq="faster" aria-pressed="${faster}">${esc(faster ? l('On', 'Ligado') : l('Off', 'Desligado'))}</button></div>${faster ? `
    <div class="pilot-row"${offerFaster ? '' : ' hidden'}><div><b>${esc(l('More FPS on Series X', 'Mais FPS no Series X'))}</b>
    <p class="profile-note">${esc(l('Keeps the light choices above and plays as Series X, which asks for more video memory and can lower the FPS. Off, it plays as Series S.',
      'Mantém as escolhas leves do Mais FPS e joga como Series X, que pede mais memória de vídeo e pode baixar o FPS. Desligado, joga como Series S.'))}</p></div>
    <button type="button" class="btn sm${seriesX ? ' primary' : ''}" id="loq-faster-x" data-loq="faster-x" aria-pressed="${seriesX}">${esc(seriesX ? l('On', 'Ligado') : l('Off', 'Desligado'))}</button></div>` : ''}` : ''}
    ${offerFaster ? `<div class="pilot-row"><div><b>${esc(l('30 FPS goal', 'Meta 30 FPS'))}</b>
    <p class="profile-note">${esc(l('Works with or without More FPS: DLSS Balanced, objects at 70%, people and cars at 50%. Textures, trees and light are not touched. The picture gets softer and the streets emptier. It aims at 30 FPS but does not promise it. Press again to go back. Takes effect the next time you play.',
      'Funciona junto com o Mais FPS ou sozinha: DLSS em Equilibrado, objetos em 70%, pessoas e carros em 50%. Não mexe em texturas, árvores e luz. A imagem fica mais suave e as ruas mais vazias. Busca os 30 FPS, mas não garante. Clique de novo para voltar. Vale a partir da próxima partida.'))}</p></div>
    <button type="button" class="btn sm${goal ? ' primary' : ''}" id="loq-goal" data-loq="goal" aria-pressed="${goal}">${esc(goal ? l('On', 'Ligado') : l('Off', 'Desligado'))}</button></div>` : ''}
    <div class="pilot-row"><div><b>${esc(l('Engine test (FPS)', 'Teste do motor (FPS)'))}</b>
    <p class="profile-note">${esc(l('For more FPS without touching the picture. Each game turns on one engine setting that is off by default, in turns: none (the baseline), texture lookups, scoped barriers, split cleanup and upload space. Play 5 games of about 10 minutes on the same route, then compare them in the table below. Only with this app’s engine.',
      'Para buscar FPS sem mexer na imagem. Cada partida liga um ajuste do motor que vem desligado, em turnos: nenhum (a base), busca de texturas, barreiras, limpeza dividida e espaço de envio. Jogue 5 partidas de uns 10 minutos no mesmo trajeto e compare na tabela abaixo. Só com o motor deste aplicativo.'))}</p></div>
    <button type="button" class="btn sm${state.config.launch.engineTest ? ' primary' : ''}" id="loq-engine" data-loq="engine" aria-pressed="${state.config.launch.engineTest}">${esc(state.config.launch.engineTest ? l('On', 'Ligado') : l('Off', 'Desligado'))}</button></div>
    <div class="pilot-row${sharing || offerFaster ? '' : ' lab-first'}"><div><b>${esc(l('Automatic test', 'Teste automático'))}</b>
    <p class="profile-note">${esc(l('Play one game of about 20 minutes. Every 30 seconds the engine switches one option by itself and compares the FPS: more cores, far shadows, full trees and frame generation. The picture and the FPS will change during the game. Saved settings do not change, and the autopilot waits. It turns itself off after the game.',
      'Jogue uma partida só, de uns 20 minutos. A cada 30 segundos o motor troca uma opção sozinho e compara o FPS: mais núcleos, sombras distantes, árvores completas e geração de quadros. A imagem e o FPS vão mudar durante o jogo. Seus ajustes salvos não mudam, e o piloto automático espera. Ele se desliga sozinho depois da partida.'))}</p></div>
    <button type="button" class="btn sm${auto ? ' primary' : ''}" id="loq-auto" data-loq="auto" aria-pressed="${auto}">${esc(auto ? l('On', 'Ligado') : l('Off', 'Desligado'))}</button></div>
    ${trialsTable()}
    <div class="pilot-row"${owned ? ' hidden' : ''}><div><b>${esc(l('Official engine (turbo)', 'Motor oficial (turbo)'))}</b>
    <p class="profile-note">${esc(l('The official VODKA build, compiled in a way that should ask less of the CPU. It does not have this app’s fix for blinking cars, clothes and people, nor the one that saves video memory. It works without the autopilot and the automatic test, so turning it on turns those off. Takes effect the next time you play.',
      'O motor oficial do VODKA, compilado de um jeito que deve exigir menos do processador. Não tem a correção deste aplicativo para carros, roupas e pessoas piscando, nem a que economiza memória de vídeo. Funciona sem o piloto automático e sem o teste automático: ao ligar, os dois são desligados. Vale a partir da próxima partida.'))}</p></div>
    <button type="button" class="btn sm${turbo ? ' primary' : ''}" id="loq-turbo" data-loq="turbo" aria-pressed="${turbo}">${esc(turbo ? l('On', 'Ligado') : l('Off', 'Desligado'))}</button></div>
    <div class="pilot-row"><div><b>${esc(l('More cores', 'Mais núcleos'))}</b>
    <p class="profile-note">${esc(l('Uses 10 threads instead of 6 to translate the game for the card, so the efficiency cores help too. May raise the FPS in busy streets, or cause drops if the CPU is already full. Takes effect the next time you play.',
      'Usa 10 threads em vez de 6 para traduzir o jogo para a placa, e assim os núcleos econômicos também ajudam. Pode subir o FPS nas ruas cheias, ou causar quedas se o processador já estiver lotado. Vale a partir da próxima partida.'))}</p></div>
    <button type="button" class="btn sm${spread ? ' primary' : ''}" id="loq-spread" data-loq="spread" aria-pressed="${spread}">${esc(spread ? l('On', 'Ligado') : l('Off', 'Desligado'))}</button></div>
    <div class="pilot-row"${owned ? ' hidden' : ''}><div><b>${esc(l('Full trees', 'Árvores completas'))}</b>
    <p class="profile-note">${esc(l('Keeps the leaves and the detail of objects further away. Should clean the dotted trees. It gives the CPU and the card more to draw, so the FPS may drop. Takes effect the next time you play.',
      'Mantém as folhas e o detalhe dos objetos até mais longe. Deve limpar as árvores com pontinhos. Dá mais trabalho ao processador e à placa, então o FPS pode cair. Vale a partir da próxima partida.'))}</p></div>
    <button type="button" class="btn sm${trees ? ' primary' : ''}" id="loq-trees" data-loq="trees" aria-pressed="${trees}">${esc(trees ? l('On', 'Ligadas') : l('Off', 'Desligadas'))}</button></div>
    <div class="pilot-row"><div><b>${esc(l('Better textures', 'Texturas melhores'))}</b>
    <p class="profile-note">${esc(l('Streamed textures one level finer. It costs video memory, not much CPU. If the memory fills, the engine lowers distant textures by itself. Takes effect the next time you play.',
      'Texturas do cenário um nível acima. Custa memória de vídeo, e pouco do processador. Se a memória encher, o motor baixa sozinho as texturas distantes. Vale a partir da próxima partida.'))}</p></div>
    <button type="button" class="btn sm${finer ? ' primary' : ''}" id="loq-finer" data-loq="finer" aria-pressed="${finer}">${esc(finer ? l('On', 'Ligadas') : l('Off', 'Desligadas'))}</button></div>
    <div class="pilot-row"${owned ? ' hidden' : ''}><div><b>${esc(l('Sharper picture', 'Imagem mais nítida'))}</b>
    <p class="profile-note">${esc(l('Renders every pixel of the output instead of enlarging a smaller picture. Trees, wires and edges should look cleaner. It needs more of the card and of its memory, so try it outside the city first. It can stay on with More FPS and the 30 FPS goal, but it takes back much of what they gain. Takes effect the next time you play.',
      'Desenha todos os pontos da imagem em vez de ampliar uma imagem menor. Árvores, fios e bordas devem ficar mais limpos. Exige mais da placa e da memória dela, então teste primeiro fora da cidade. Pode ficar junto com o Mais FPS e a Meta 30 FPS, mas tira boa parte do ganho deles. Vale a partir da próxima partida.'))}</p></div>
    <button type="button" class="btn sm${sharp ? ' primary' : ''}" id="loq-sharp" data-loq="sharp" aria-pressed="${sharp}">${esc(sharp ? l('On', 'Ligada') : l('Off', 'Desligada'))}</button></div>
    <div class="pilot-row"><div><b>${esc(l('Texture tidying', 'Arrumação de texturas'))}</b>
    <p class="profile-note">${esc(l('The engine moves textures around in the video memory to free space. Pausing may reduce freezes, or fill the memory sooner. Play the same route once each way and compare below. Takes effect the next time you play.',
      'O motor muda texturas de lugar na memória de vídeo para abrir espaço. Pausar pode diminuir as travadas ou encher a memória mais cedo. Faça o mesmo trajeto uma vez de cada jeito e compare abaixo. Vale a partir da próxima partida.'))}</p></div>
    <button type="button" class="btn sm${on ? ' primary' : ''}" id="loq-tidy" data-loq="tidy" aria-pressed="${on}">${esc(on ? l('On', 'Ligada') : l('Paused', 'Pausada'))}</button></div>
    ${rows ? `<table class="profile-table lab"><thead><tr>${[l('Game', 'Partida'), l('Average FPS', 'FPS médio'), l('Worst', 'Pior trecho'), l('Freezes per min', 'Travadas longas por min'), l('Peak video memory', 'Pico de vídeo'), l('Held back by', 'Gargalo')].map(text => `<th scope="col">${esc(text)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`
      : `<p class="profile-note">${esc(l('Games of 3 minutes or more appear here for comparison.', 'Partidas de 3 minutos ou mais aparecem aqui para comparar.'))}</p>`}`
}

async function copySession(): Promise<void> {
  if (!session) return
  try {
    await navigator.clipboard.writeText(reportText(session, state.boot?.appVersion ?? '', compactGpuName(state.hardware?.gpu)))
    setNotice(l('Report copied.', 'Relatório copiado.'))
  } catch {
    setNotice(l('Could not copy the report.', 'Não foi possível copiar o relatório.'), true)
  }
}

// --------------------------------------------------------------- programs

let programs: Program[] | undefined
let programsFailed = false
let programsAt = 0

function programsCard(): string {
  const free = sample?.ramTotal.value != null && sample.ramUsed.value != null
    ? sample.ramTotal.value - sample.ramUsed.value : null
  const head = `<div class="profile-head"><h2 id="programs-title">${esc(l('What is using the memory', 'O que está usando a memória'))}</h2>
    ${free == null ? '' : `<span class="programs-free">${esc(l('Free now: ', 'Livre agora: '))}<bdi>${esc(gib(free))}</bdi></span>`}</div>`
  if (programsFailed) return head + `<p class="profile-note">${esc(l('Windows did not share the list.', 'O Windows não liberou a lista.'))}</p>`
  if (!programs) return head + `<p class="profile-note">${esc(reason('pending'))}</p>`
  const advice = { close: l('You can close it before playing', 'Pode fechar antes de jogar'), system: l('Part of Windows, leave it', 'É do Windows, não mexa'),
    app: l('Used by the game', 'Usado pelo jogo'), other: '' }
  return `${head}<table class="profile-table programs"><thead><tr><th scope="col">${esc(l('Program', 'Programa'))}</th><th scope="col">${esc(l('Memory', 'Memória'))}</th><th scope="col">${esc(titles().cpu)}</th></tr></thead>
    <tbody>${programs.slice(0, 6).map(program => {
      const note = advice[kindOf(program.name)]
      return `<tr><th scope="row"><bdi title="${esc(program.name)}">${esc(friendlyName(program.name))}</bdi>${note ? `<small>${esc(note)}</small>` : ''}</th>
        <td>${esc(gib(program.memory))}</td><td>${program.cpu == null ? '—' : num(program.cpu) + '%'}</td></tr>`
    }).join('')}</tbody></table>`
}

/** Every few seconds is enough, and reading all processes is not free. */
async function refreshPrograms(): Promise<void> {
  if (Date.now() - programsAt < 3000) return
  programsAt = Date.now()
  try {
    programs = await invoke<Program[]>('top_programs')
    programsFailed = !programs.length
  } catch {
    programs = undefined
    programsFailed = true
  }
}

// ---------------------------------------------------------------- drawing

const drawn = new Map<string, string>()
function draw(id: string, html: string): void {
  const node = el(id)
  if (!node || drawn.get(id) === html) return
  node.innerHTML = html
  drawn.set(id, html)
}

function drawProfile(): void { draw('loq-profile', profileCard()) }

function drawLive(): void {
  draw('machine-facts', facts())
  for (const metric of metrics) {
    draw('value-' + metric, headline(metric))
    draw('chart-' + metric, chart(metric))
    draw('rows-' + metric, renderRows(metric))
  }
  draw('loq-session', sessionCard())
  draw('loq-lab', labCard())
  draw('loq-programs', programsCard())
  const error = el('sensor-error')
  if (error) {
    error.hidden = !failure
    error.textContent = failure
  }
}

const visible = () => state.tab === 'Dashboard' && !document.hidden

async function poll(): Promise<void> {
  if (running) return
  running = true
  try {
    machine ??= await invoke<Machine>('machine_info')
    while (visible()) {
      const started = performance.now()
      sample = await invoke<Sample>('hardware_sample')
      failure = ''
      const now = Date.now()
      const values = percentages(sample)
      for (const metric of metrics) history[metric].push(now, values[metric])
      await Promise.all([refreshPrograms(), refreshSession()])
      if (visible()) drawLive()
      await new Promise(resolve => window.setTimeout(resolve, Math.max(100, INTERVAL - (performance.now() - started))))
    }
  } catch (error) {
    // Never keep the last numbers on screen as if they were current.
    sample = undefined
    failure = l('Hardware monitoring stopped: ', 'O monitoramento parou: ') + String(error)
    drawLive()
  } finally {
    running = false
  }
}

document.addEventListener('visibilitychange', () => { if (visible()) void poll() })

export const dashboardPage: Page = {
  render: () => `<div class="dashboard">
    <section id="game-cover" hidden></section>
    <dl class="machine" id="machine-facts">${facts()}</dl>
    <p class="sensor-error" id="sensor-error" role="alert"${failure ? '' : ' hidden'}>${esc(failure)}</p>
    <div class="meters">${metrics.map(tile).join('')}</div>
    <section class="profile" id="loq-profile" aria-labelledby="profile-title">${profileCard()}</section>
    <section class="profile" id="loq-session" aria-labelledby="session-title">${sessionCard()}</section>
    <section class="profile" id="loq-lab" aria-labelledby="lab-title">${labCard()}</section>
    <section class="profile" id="loq-programs" aria-labelledby="programs-title">${programsCard()}</section>
  </div>`,
  mounted() {
    updateGameCover()
    drawn.clear()
    for (const node of document.querySelectorAll<HTMLElement>('[data-chart]')) {
      const metric = node.dataset.chart as Metric
      node.onpointermove = event => {
        const box = node.getBoundingClientRect()
        hover = { metric, x: (event.clientX - box.left) / box.width }
        draw(node.id, chart(metric))
      }
      node.onpointerleave = () => {
        hover = undefined
        draw(node.id, chart(metric))
      }
    }
    el('loq-session')!.onclick = event => {
      if ((event.target as Element).closest('[data-loq="copy-session"]')) void copySession()
    }
    el('loq-lab')!.onclick = event => {
      const action = (event.target as Element).closest<HTMLElement>('[data-loq]')?.dataset.loq
      if (action === 'engine') {
        state.config.launch.engineTest = !state.config.launch.engineTest
        void saveConfig().catch(() => undefined) // saveConfig reports the error.
        draw('loq-lab', labCard())
        el('loq-engine')?.focus()
      }
      if (action === 'auto') {
        state.config.launch.autolab = !state.config.launch.autolab
        void saveConfig().catch(() => undefined) // saveConfig reports the error.
        draw('loq-lab', labCard())
        drawProfile() // It warns while the test is on.
        el('loq-auto')?.focus()
      }
      if (action === 'spread') {
        state.config.launch.moreTranslators = !state.config.launch.moreTranslators
        void saveConfig().catch(() => undefined) // saveConfig reports the error.
        draw('loq-lab', labCard())
        el('loq-spread')?.focus()
      }
      if (action === 'share') void toggleSharing()
      if (action === 'turbo') {
        const launch = state.config.launch
        const on = launch.officialEngine && !launch.autopilot && !launch.autolab
        Object.assign(launch, on ? { officialEngine: false } : { officialEngine: true, autopilot: false, autolab: false })
        void saveConfig().catch(() => undefined) // saveConfig reports the error.
        drawProfile()
        draw('loq-lab', labCard())
        el('loq-turbo')?.focus()
      }
      if (action === 'trees') {
        const on = Object.entries(FULL_TREES).every(([key, value]) => settingValue(key) === value)
        applyPreset({ launch: {}, settings: on ? Object.fromEntries(Object.keys(FULL_TREES).map(key => [key, 'default'])) : { ...FULL_TREES } }, l('Full trees', 'Árvores completas'))
        draw('loq-lab', labCard())
        el('loq-trees')?.focus()
      }
      if (action === 'finer') {
        applyPreset({ launch: {}, settings: { texture_detail: settingValue('texture_detail') === FINER ? '2 levels down' : FINER } }, l('Better textures', 'Texturas melhores'))
        draw('loq-lab', labCard())
        el('loq-finer')?.focus()
      }
      if (action === 'faster') {
        pressSwitch('faster')
        draw('loq-lab', labCard())
        el('loq-faster')?.focus()
      }
      if (action === 'goal') {
        pressSwitch('goal')
        draw('loq-lab', labCard())
        el('loq-goal')?.focus()
      }
      if (action === 'faster-x') {
        pressSwitch('seriesX')
        draw('loq-lab', labCard())
        el('loq-faster-x')?.focus()
      }
      if (action === 'sharp') {
        pressSwitch('sharp')
        draw('loq-lab', labCard())
        el('loq-sharp')?.focus()
      }
      if (action !== 'tidy') return
      state.config.launch.textureTidying = !state.config.launch.textureTidying
      void saveConfig().catch(() => undefined) // saveConfig reports the error.
      draw('loq-lab', labCard())
      el('loq-tidy')?.focus()
    }
    el('loq-profile')!.onclick = event => {
      const action = (event.target as Element).closest<HTMLElement>('[data-loq]')?.dataset.loq
      if (action === 'apply') void applyProfile()
      else if (action === 'undo') undoProfile()
      else if (action === 'pilot') {
        state.config.launch.autopilot = !state.config.launch.autopilot
        void saveConfig().catch(() => undefined) // saveConfig reports the error.
        drawProfile()
        el('loq-pilot')?.focus()
      } else if (action === 'test-off') {
        state.config.launch.autolab = false
        void saveConfig().catch(() => undefined) // saveConfig reports the error.
        drawProfile()
        draw('loq-lab', labCard())
        el('loq-pilot')?.focus()
      }
      const picked = (event.target as Element).closest<HTMLElement>('[data-loq-level]')?.dataset.loqLevel
      if (picked === 'balanced' || picked === 'lightest' || picked === 'smooth' || picked === 'city' || picked === 'beauty' || picked === 'photo' || picked === 'seriesx') {
        storeLevel(picked)
        drawProfile()
        // A level shown and not applied looked applied: one game ran Photo's settings under Series X.
        void applyProfile(false).then(() => {
          draw('loq-lab', labCard())
          el('level-' + picked)?.focus()
        })
      }
    }
    void poll()
  },
  update() {
    updateGameCover()
    drawProfile()
    draw('machine-facts', facts())
  },
}

export function dashboardSubtitle(): string {
  return l('Live readings from this computer. Nothing here changes your hardware.',
    'Leituras ao vivo deste computador. Nada aqui altera o seu hardware.')
}

