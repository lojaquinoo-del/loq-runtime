# LOQ Runtime: o que mudou em relação ao VODKA

Versão modificada do launcher do VODKA 0.7.7 (commit 6a4f304), de skuza,
em 17/12/2026 (antes, 0.7.6). Código original: https://github.com/skuza-oss/vodka
Licença: GPL-3.0-or-later, a mesma do original (arquivo LICENSE).

O motor ganhou o piloto automático, o raio-X (`larp-gpu/src/xray.rs`), blocos menores para os buffers
do quadro em placas de até 7 GB (`heaps.rs`) e mais medidas no log.
A troca "ping-pong" dos shaders vai desligada pelo launcher (`LARP_PINGPONG_EXCHANGE=0`), por causa
dos reflexos duplicados (skuza-oss/vodka #2835).
O resto de `crates/`, `apps/` e `shaders/` não mudou.

| Parte | Arquivos |
|---|---|
| Leitura de sensores | `launcher/src-tauri/src/sensors.rs`, `platform/windows/sensors.rs` |
| Painel | `launcher/src/pages/dashboard.ts`, `dashboard.css`, `launcher/src/loq/` |
| Perfil automático por placa | `launcher/src/loq/profile.ts` |
| Capa do jogo, lida da pasta do usuário | `launcher/src-tauri/src/game_art.rs`, `launcher/src/pages/game-cover.ts` |
| Tema azul, marca e ícone | `theme.css`, `palette.ts`, `shell.ts`, `src-tauri/icons/` |
| Atualizador lê o branch `atualizacoes` deste repositório | `src-tauri/src/updater.rs`, `updater/`, `scripts/publicar-atualizacao.py` |
| Instalação automática do Direct3D 12 Agility SDK ao iniciar | `launcher/src-tauri/src/process/runner.rs`, `runtimes.rs` |
| Lista de programas que mais usam memória | `launcher/src/loq/programs.ts`, `sensors.rs` |
| Preparação de shaders em prioridade baixa e com menos processos em PCs de até 16 GB | `platform/windows/launch.rs` |
| Relatório da última partida | `launcher/src-tauri/src/session.rs`, `launcher/src/loq/session.ts` |
| Modo de energia de máximo desempenho durante o jogo | `platform/windows/power.rs` |
| Geração de quadros volta ao ajuste do app (o menu do MFG-Unlocker não fica por cima) | `launcher/src-tauri/src/process/runtimes.rs` |
| Botão "Mais FPS" | `launcher/src/loq/profile.ts`, `launcher/src/pages/dashboard.ts` |
| Envio de relatórios, só com autorização | `launcher/src-tauri/src/sharing.rs`, `servidor/index.php` |
| Botão do piloto automático | `launcher/src/pages/dashboard.ts`, `src-tauri/src/process/environment.rs` |
| Laboratório: histórico das partidas e teste da arrumação de texturas | `launcher/src-tauri/src/session.rs`, `launcher/src/pages/dashboard.ts` |
| Testes | `launcher/tests/loq-runtime.test.mjs` e os módulos acima |

## Motor turbo (`larp.exe`)

É o `vodka.exe` oficial da versão 0.7.7, sem nenhuma alteração, só com outro nome de arquivo. Autor: skuza.
Código-fonte: https://github.com/skuza-oss/vodka, commit 6a4f304a73eb96a7ba3504a956ec93f4d6527614. Licença GPL-3.0-or-later.

## Regras do projeto

- Toda leitura leva valor, estado e fonte. Sem leitura não há número.
- Os sensores só leem. Nenhum pede administrador.
- A NVML só é consultada com o Painel visível, para a GPU poder dormir.
- `nvml.dll` é carregada somente da pasta System32.
- O aviso de VRAM explica o que a estimativa do VODKA deixa de fora.
- Nenhum perfil muda clock, voltagem ou potência. A escolha da placa no Windows só muda com confirmação.

## Compilar no Windows

Siga "Build from source" no README. Para o launcher: `pnpm install` e
`pnpm tauri build` dentro de `launcher`.

## Trechos adaptados de outros projetos (GPL-3.0-or-later)

- Port Gellhorn (luannzin): troca de `monitorx` e `mwaitx` no lugar, em `crates/larp-loader/src/console_insn.rs`.
- deVIant, a partir de CNF Larp e Darner-nomesh-patch: desenhos das sombras distantes deixados de fora, em `crates/larp-gpu/src/draw.rs`.
- LarpCity (larpcity/larp): `insertq` por código nativo, em `crates/larp-loader/src/console_insn/insertq_thunk.rs`.
- lixonik (skuza-oss/vodka #3327): descarta visões guardadas de uma lista anterior, em `crates/larp-gpu/src/draw.rs`.
- SlickAmogus (skuza-oss/vodka #3758): cópias pequenas em páginas de 4 KiB, em `crates/larp-gpu/src/ownedslab.rs` e `shadow.rs`.
- obojeoboje (skuza-oss/vodka #2749): perfil de materiais NVIDIA, em `crates/larp-gpu/src/pipeline/host.rs` e `nvidia_materials.txt`.
- JD-Espinoza (skuza-oss/vodka #3977): prioridade dos tradutores, em `crates/larp-gpu/src/list/thin.rs` e `crates/larp-hle/src/modules/placement.rs`.

## 2.23.0
- Base do motor e do aplicativo atualizada para o VODKA 0.8.1 (skuza e colaboradores), mantendo as correções do LOQ Runtime: #3327, #3758 (cópias em páginas de 4 KiB, junto com as cópias diretas novas do 0.8.1), #2749 (piscadas de materiais na NVIDIA), prioridade de threads, pressão de memória 3 em placas de até 6 GB, xray, piloto automático e teste automático.
- Interface nova do 0.8.1 (navegação no topo, cartão de VRAM, presets), com a marca e as cores do LOQ Runtime.
