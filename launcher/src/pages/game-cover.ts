import { icons } from '../controls'
import { setNotice } from '../feedback'
import { t } from '../i18n'
import { l } from '../loq/text'
import { state } from '../state'
import { esc } from '../ui'
import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import './game-cover.css'

type Art = { path: string; width: number; height: number }

// The player's choice, per game folder. Without one, the best image found.
const key = 'loq.gameCover'
let choice: Record<string, string> = {}
try { choice = JSON.parse(localStorage.getItem(key) ?? '{}') ?? {} } catch { /* session only */ }

let folder: string | undefined
let found: Art[] = []
let image = ''
let wide = true
let searched = false
let drawn = ''

function remember(path: string | null): void {
  if (path) choice[folder!] = path
  else delete choice[folder!]
  try { localStorage.setItem(key, JSON.stringify(choice)) } catch { /* session only */ }
}

async function show(path: string, dir = folder): Promise<void> {
  const url = await invoke<string>('read_game_art', { path })
  const probe = new Image()
  probe.src = url
  await probe.decode()
  if (dir !== folder) return
  image = url
  wide = probe.naturalWidth >= probe.naturalHeight * 1.4
  draw()
}

async function load(dir: string): Promise<void> {
  folder = dir
  found = []
  image = ''
  searched = false
  draw()
  if (!dir) return
  const art = await invoke<Art[]>('find_game_art', { gameDir: dir }).catch(() => [])
  if (dir !== folder) return
  found = art
  // A chosen file may have been moved. Fall back to what is there now.
  for (const path of [choice[dir], ...art.map(item => item.path)]) {
    if (!path) continue
    try {
      await show(path, dir)
      break
    } catch { /* try the next image */ }
  }
  if (dir !== folder) return
  searched = true
  draw()
}

function html(): string {
  if (!folder || (!image && !searched)) return ''
  if (!image) {
    return `<div class="cover-empty"><span>${esc(l('No cover image was found in the game folder.', 'Nenhuma imagem de capa foi encontrada na pasta do jogo.'))}</span>
      <button type="button" class="btn sm" data-cover="pick">${icons.folder}<span>${esc(l('Choose image', 'Escolher imagem'))}</span></button></div>`
  }
  const alt = esc(l('Game cover', 'Capa do jogo'))
  return `<div class="cover ${wide ? 'is-wide' : 'is-tall'}">
    ${wide ? '' : `<img class="cover-backdrop" src="${image}" alt="" aria-hidden="true">`}
    <img class="cover-image" src="${image}" alt="${alt}">
    <button type="button" class="btn sm cover-change" data-cover="change">${esc(l('Change cover', 'Trocar capa'))}</button>
  </div>`
}

function draw(): void {
  const host = document.getElementById('game-cover')
  if (!host) return
  const next = html()
  if (host.firstElementChild && drawn === next) return
  host.hidden = !next
  host.innerHTML = next
  drawn = next
  host.onclick = event => {
    const action = (event.target as Element).closest<HTMLElement>('[data-cover]')?.dataset.cover
    if (action === 'pick') void pick()
    else if (action === 'change') void choose()
  }
}

async function pick(): Promise<boolean> {
  const dir = folder
  const path = await open({
    title: l('Choose image', 'Escolher imagem'), multiple: false, defaultPath: dir,
    filters: [{ name: 'PNG, JPG', extensions: ['png', 'jpg', 'jpeg'] }],
  })
  if (typeof path !== 'string' || dir !== folder) return false
  return use(path)
}

async function use(path: string): Promise<boolean> {
  try {
    await show(path)
    remember(path === found[0]?.path ? null : path)
    return true
  } catch {
    setNotice(l('This image could not be opened. Choose a PNG or JPG up to 24 MB.', 'Não foi possível abrir essa imagem. Escolha um PNG ou JPG de até 24 MB.'), true)
    return false
  }
}

/** Every image found in the game folder, plus any other file. */
async function choose(): Promise<void> {
  if (document.querySelector('dialog.cover-picker')) return
  const dialog = document.createElement('dialog')
  dialog.className = 'version-picker cover-picker'
  dialog.setAttribute('aria-labelledby', 'cover-title')
  dialog.innerHTML = `<h2 id="cover-title">${esc(l('Game cover', 'Capa do jogo'))}</h2>
    <p>${esc(found.length ? l('Images found in your game folder.', 'Imagens encontradas na pasta do seu jogo.')
      : l('No image was found in your game folder.', 'Nenhuma imagem foi encontrada na pasta do seu jogo.'))}</p>
    <div class="cover-grid">${found.map((art, index) => `<button type="button" data-index="${index}" title="${esc(art.path)}"><span>${esc(`${art.width}×${art.height}`)}</span></button>`).join('')}</div>
    <div class="version-actions">
      <button class="btn" type="button" data-cover="close">${esc(t('Cancel'))}</button>
      <button class="btn" type="button" data-cover="other">${icons.folder}<span>${esc(l('Other image…', 'Outra imagem…'))}</span></button>
    </div>`
  dialog.onclose = () => dialog.remove()
  dialog.onclick = async event => {
    const button = (event.target as Element).closest<HTMLElement>('button')
    if (!button) return
    const art = found[Number(button.dataset.index ?? -1)]
    if (button.dataset.cover === 'close' || (art ? await use(art.path) : button.dataset.cover === 'other' && await pick())) dialog.close()
  }
  document.querySelector('#app')!.append(dialog)
  dialog.showModal()
  for (const [index, art] of found.entries()) {
    const url = await invoke<string>('read_game_art', { path: art.path }).catch(() => '')
    const button = dialog.querySelector<HTMLElement>(`[data-index="${index}"]`)
    if (!dialog.isConnected || !button) return
    if (!url) { button.remove(); continue }
    const thumb = new Image()
    thumb.alt = ''
    thumb.src = url
    button.prepend(thumb)
  }
}

/** Called whenever Play is drawn. Searches again only for another folder. */
export function updateGameCover(): void {
  const dir = state.pathStates.gameDir.state === 'ok' ? state.config.paths.gameDir : ''
  if (dir !== folder) void load(dir)
  else draw()
}
