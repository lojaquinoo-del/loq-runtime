# Diário de pesquisa: LOQ Runtime no Lenovo LOQ 15IAX9E

Máquina: i7-12650HX, RTX 4050 Laptop 6 GB, 16 GB de RAM, Windows 11.
Só entram aqui números medidos em partidas reais. Correlação não é prova: cada
hipótese só muda de estado depois de um teste em que uma coisa só foi alterada.

## Linha de base: versão 1.9.0, perfil Cidade, 40 min, 16/12/2026

| Medida | Valor |
|---|---|
| FPS médio / pior trecho | 20,5 / cerca de 8 a 12 |
| Travadas de 150 ms ou mais | 91 (2,3 por min); 69 com mais de 80 ms esperando a montagem das listas no processador |
| Memória de vídeo | pico de 5741 MB, orçamento de 5152 MB, cheia em 83% das medições |
| Memória total livre (mínimo) | 494 MB |
| Texturas mudadas de lugar | 7192 MB |

Os 53 intervalos entre resumos de memória, separados em três grupos iguais:

| Mudança de texturas | MB/s | FPS | Objetos por quadro | Travadas longas/min |
|---|---|---|---|---|
| Pouca | 0,74 | 23,1 | 5312 | 0,3 |
| Média | 2,91 | 20,7 | 6001 | 1,1 |
| Muita | 5,0 | 18,4 | 5578 | 4,8 |

Correlação do FPS: mudança de texturas -0,65; objetos -0,56; memória de vídeo -0,50.

## Partida de 16/12/2026, 04:31 (2.1.0, piloto ligado, arrumação ligada)

29 min no mundo, sem passar pela área dos prédios. O trajeto não é o da linha de
base, então a comparação é feita por faixa de objetos desenhados:

| Objetos por quadro | 1.9.0 (FPS) | 2.1.0 (FPS) |
|---|---|---|
| 2000 a 3500 | 24,9 | 29,1 |
| 3500 a 5000 | 21,5 | 26,1 |
| 5000 a 6500 | 19,9 | 23,5 |
| 6500 a 9000 | 18,5 | 21,0 |

- Memória de vídeo: pico de 5049 MB, dentro do orçamento; antes, 5741 MB.
- Travadas de 150 ms ou mais, depois do primeiro minuto: 2; antes, 88.
- Texturas mudadas de lugar: 940 MB; antes, 7192 MB.
- Leitura: a melhora aparece com a mesma carga na tela. Não dá para separar o
  piloto do trajeto mais leve para a memória. H3 fica a favor, sem prova. H1
  continua aberta: não houve partida com a arrumação pausada.
- O FPS médio da 2.1.0 contava os 12 minutos no menu. Corrigido na 2.2.0.

## Partida de 16/12/2026, 05:29 (2.2.0, imagem nítida, com cidade)

14 min no mundo. FPS médio de 22,9. Memória de vídeo: até 5082 MB antes da cidade,
5707 MB nela. 17 travadas longas.

| Objetos por quadro | 2.1.0 (FPS) | 2.2.0 nítida (FPS) |
|---|---|---|
| 2000 a 3500 | 29,1 | 24,3 |
| 3500 a 5000 | 26,1 | 22,3 |
| 5000 a 6500 | 23,5 | 22,5 |

- H5: de perto, as folhas saem limpas. As árvores distantes continuam com uma grade
  regular de pontos. Resolução não é a causa dela. Custa FPS: fica desligada.
- H2 confirmada: 425 MB vivos em 912 MB de blocos. O teto do motor é o dobro do
  vivo mais 64 MB (914), então ele chegou ao teto, com 487 MB parados. A partir
  daí cada cópia ganha um buffer próprio, uma chamada ao sistema.
- H4: as threads de tradução somam cerca de 180 ms de trabalho por quadro e são o
  maior custo. O próximo motor separa esse tempo por tipo de chamada.
- H6 (nova): a grade é a transição de detalhe das árvores, puxada para perto pela
  distância de visão em 20% ou 30%. Teste: mudar a distância no F10, no mesmo lugar.
- O piloto ficou no nível mais leve quase a partida toda: já não tinha o que aliviar.

## Partida de 16/12/2026, 06:18 (2.3.0, com cidade)

31 min no mundo. FPS médio de 24,2, com 10% do tempo abaixo de 18,3. Pico de
memória de vídeo de 5330 MB.

- H2 corrigida: blocos de cópias em 512 MB, antes 912. O pico caiu 377 MB. As
  cópias avulsas custaram 1790 ms em 31 min, quase nada.
- O FPS em carga parecida não subiu (3500 a 6500 objetos: 21,6 e 22,5). Memória
  não era o limite da média.
- H4: em cena pesada (5592 objetos), 203 ms de tradução por quadro somando 6
  threads. Só `in.bind` (preparar pipeline, tabelas e recursos de cada desenho)
  soma cerca de 146 ms em 7900 chamadas. As threads ficam ocupadas em uns 77% do tempo.
- H7 (em teste, 2.4.0): o motor cria threads por metade das 12 dos núcleos de
  desempenho e deixa os 8 econômicos fora da conta. Teste: 10 threads.
- H6 (em teste, 2.4.0): nas fotos o piloto estava em 20% de distância, o que também
  eleva o corte de objetos pequenos. Teste: `lod_scale` 0,75 e corte em 0.

## Hipóteses

### H1. A arrumação de texturas custa FPS e causa travadas (em teste, 2.1.0)
- Base: `mips.rs` (`compact`) começa com a placa acima de 80% do orçamento
  (`cardmem.rs`, `placement_cap`), o que nesta placa é quase o tempo todo. Com a
  placa acima do alvo basta haver 96 MB livres nos blocos (`texheap.rs`,
  `compaction_wanted`); o espaço livre medido ficou entre 76 e 178 MB.
- Contra: andar rápido pela cidade carrega mais texturas e também derruba o FPS.
  As duas coisas sobem juntas mesmo que a arrumação não tenha culpa.
- Teste: `LARP_COMPACT_TEXTURES=0` contra o normal, no mesmo trajeto.
- Confirma se: travadas longas por minuto caem de forma clara nas duas repetições.
- Derruba se: nada muda, ou a memória passa mais do limite e o FPS cai.

### H2. Cópias de memória guardam espaço morto (falta medir)
- Base: `ownedslab.rs` nunca reutiliza um trecho liberado. Um bloco de 16 MB fica
  inteiro enquanto restar uma cópia nele, e o limite aceita o dobro do que está
  vivo mais 64 MB. O grupo "Copies" foi de 625 para cerca de 1100 MB.
- Falta: separar quanto está vivo e quanto está parado. O próximo motor registra.

### H3. O piloto automático segura as quedas (em teste, 2.0.0)
- Teste: pior trecho e FPS médio da 2.0/2.1 contra a linha de base.

### H4. O preparo do quadro no processador é a raiz da média baixa (falta medir)
- Base: cerca de 22 ms por quadro preparando envios, com o quadro em 45 a 55 ms.
  Correlação de 0,69 entre tempo do quadro e preparo.
- Falta: saber qual etapa custa. O motor passa a registrar `frame x-ray` a cada
  5 s: tempo por quadro em cada etapa do envio (`xray.rs`, sobre os lugares de
  `submitzones.rs`) e o trabalho das threads que traduzem as listas.
- Leitura: os valores somam threads diferentes. São trabalho por quadro, não
  fatias do tempo do quadro.

### H5. Os riscos em árvores e fios vêm da ampliação (em teste, 2.2.0)
- Base: o jogo é desenhado em 848x480 e ampliado para 1280x720. Folhas e fios
  ficam menores que um ponto da imagem pequena.
- Teste: `upscaler_mode=native`, que desenha em 1280x720, contra `quality`.
- Custo: 2,25 vezes mais pontos. Confirma se os riscos diminuem. Só fica se o FPS
  e a memória aguentarem.

## Áreas

| Área | Situação |
|---|---|
| Memória de vídeo | H1 e H2 |
| Carregamento de texturas | O motor já afina as distantes sob pressão, e aqui fica no nível 4 de 4. Depende de liberar memória |
| Shaders | Cache saudável: 3066 de 3068 carregados prontos. Não é o gargalo. 3 das 91 travadas longas esperaram shader |
| Resolução dinâmica | Não é a prioridade: a placa ficou com folga (cerca de 65%). Baixar resolução alivia a placa, não o processador |
| Carregamento do mundo | Ligado a H1 e H2 |
| Ritmo dos quadros | Medido em travadas longas por minuto |
| Gargalo | Mostrado por partida desde a 2.1.0 |
| Otimizador | Piloto automático, desde a 2.0.0 |

## Método: teste automático (2.5.0)

Uma partida só. O motor troca de opção a cada 30 s e descarta os 8 s iniciais de
cada volta. Ordem: base, mais núcleos, base, árvores, base, gerador 2x. Cada opção
é comparada com a média das duas bases vizinhas, porque a rua muda a cada minuto.
O limite de FPS vai a 60 em todas as voltas e a distância, as pessoas e o trânsito
ficam fixos. Só há vencedor com 3 voltas ou mais, diferença de 3% ou mais e pelo
menos 75% das voltas concordando. Código: `crates/larp-hle/src/autolab.rs`.

## Projetos estudados

### Leila Winter Update (tshado, GPL-3.0), lido em 16/12/2026
Motor do larpcity/larp com 41 patches. Só leitura do código; nada foi copiado.

| Ideia | Serve aqui? |
|---|---|
| Modelo do DLSS por modo: K em Qualidade, M em Desempenho, L em Ultra (patch 26) | Usamos K em Qualidade, igual. Mas a nossa entrada é de 848x480, tamanho em que ele usaria M ou L. Candidato para os pontinhos das árvores (H6) |
| Menos memória de cenário com o gerador de quadros ligado (38) | Daria 1288 MB nesta placa. O perfil Cidade já usa 850 |
| Descritores antigos apagados (41) | O nosso motor já faz |
| Tabela de shaders com trava de leitura (10), espera de pipeline dividida (15) | O nosso usa trava única. Ganho pequeno: só 2 das 52 travadas longas da última partida esperaram pipeline |
| 48% da placa para o cenário (34) | Só para 8 GB ou mais |

### Port Gellhorn (luannzin, GPL-3.0), lido em 16/12/2026
RX 7600 com Xeon. Tem diário com medições.

| Ideia | Serve aqui? |
|---|---|
| `monitorx`/`mwaitx` trocados no lugar no primeiro uso | Aplicado. Processador Intel não tem essas instruções, e cada uma virava uma exceção do Windows. Lá: 24 mil por segundo, 41,9 para 40,8 ms por quadro |
| Laços de `clzero` trocados | O nosso já faz |
| Espera girando 50 µs (`LARP_WAIT_SPIN_US`) | Não aplicado. Gasta processador, que aqui já é o limite |
| `LARP_OPT_FAST_BIND`, `FAST_STAND`, `FAST_VIEWS` | Miram o nosso maior custo (`in.bind`). Comparar depois de ver `bind.*` no raio-X |
| Páginas repetidas unidas causaram contornos pontilhados em gente e árvores | Outra suspeita para H6 |

### deVIant (GPL-3.0), lido em 16/12/2026
Para placas GTX 10. Quase tudo contorna a falta de mesh shader, que a RTX 4050 tem.

| Ideia | Serve aqui? |
|---|---|
| Sombras do sol nas faixas distantes sem os desenhos de malha | No teste automático (`shadows`). Lá: 974 a 1338 desenhos a menos por quadro e 3 ms. Custo: objetos distantes sem sombra |
| FSR 3.1 e gerador de quadros próprio | Não. A placa tem DLSS e o gerador da NVIDIA |

### LarpCity 1.3.1, visto em 16/12/2026
Só o programa pronto, sem código. O repositório não abriu daqui. Nada foi copiado nem executado.
O nosso motor vem da mesma base. As trocas de shader dele são 157 arquivos, contra 182 nossos, em
outra versão: não são intercambiáveis. Opções citadas no programa e ausentes no nosso, a estudar se
o código aparecer: `LARP_OPT_SKIP_UNTOUCHED_LISTS`, `LARP_OPT_COPY_BATCH`, `LARP_OPT_LIST_REUSE`, `LARP_COPY_MEMO`.

### OpenScarlett (AGPL-3.0), lido em 16/12/2026
Camada geral para jogos de Xbox Series, em C++. Só leitura; nada foi copiado.
O jogo mais novo testado por eles ainda não passa da tela inicial, numa RTX 5090. Minecraft fica em torno de 60 FPS.
Não tem mapa de desempenho para cidade aberta: grava listas, descritores e shaders de forma mais simples que o nosso.
O nosso já tem o equivalente do que interessava: destile na placa, pipelines de partidas anteriores prontos
antes do uso e `monitorx`/`mwaitx`. Nada a aplicar.

### xbox-emulator, continuação do TomBox (GPL-3.0), visto em 16/12/2026
Emulador geral. O README diz que GTA VI nunca rodou nele, e que faltam mesh shaders e shaders sem
assinatura, que o nosso já trata. Lido o README e a estrutura, não o código inteiro. Nada a aplicar.

### GTA6-PC-Port-Archive (Guernica4u), visto em 16/12/2026
Arquivo com o código de 21 projetos, entre eles VODKA e LarpCity, e as discussões do LarpCity. Sem jogo dentro, segundo o README.

- VODKA arquivado é o 0.7.6, a mesma base deste projeto. Só diferem os arquivos que nós mudamos.
- Corrige a nota do LarpCity acima: agora há código. `LARP_COPY_MEMO`: o nosso já guarda a última busca por faixa
  (`draw::Memo`). `LARP_FAST_HEAP_TABLES`: já temos. `OPT_COPY_BATCH` e `OPT_LIST_REUSE`: a comparar com o 0.7.6, que já junta cópias.
- Aplicado: `insertq` vira chamada a código nativo (`insertq_thunk.rs`, do LarpCity). Port Gellhorn contou de 450 a 2300
  exceções por segundo num Xeon. Ganho aqui: a medir pelo contador `by_kind`.
- No teste automático: prioridade das threads que gravam as listas. No LarpCity, na cidade: 3,6 ms a menos por quadro com
  8 núcleos e 6,1 ms com 6. O nosso motor já tinha (`LARP_RECORD_PRIORITY`), desligado, e numa arquitetura diferente: o
  ganho pode não se repetir.
- Relatos parecidos com o nosso: 5554 e 6071 (processador limita; 6 núcleos fortes cheios, 8 econômicos quase parados).
- Contornos em árvores distantes: 3027 e 3368, em placas AMD. Não é prova para a nossa.
### Nível Bonito (2.5.1), em teste
- Relato do jogador na 2.5.0: imagem ruim (árvores, cores, personagem) e algumas travadas. Sem registro da partida ainda.
- Base: nas cinco partidas com registro, a espera pela placa nos engasgos foi 0 ms (p50 e p90), inclusive desenhando em
  1280x720. O Cidade baixava a imagem sem ganhar FPS com isso.
- Mudança: saída de 1920x1080 com desenho de 960x544, texturas um nível acima, luz média, árvores, cabelo, partículas e
  marcas no padrão do jogo. Pessoas, carros e sombras continuam no mínimo.
- Risco: memória de vídeo. O pico do Cidade já foi 5330 de 5152 MB.

### Prioridade de gravação ligada por padrão (2.5.2), em teste
- O jogador pediu menos testes e mais mudanças ligadas. `LARP_RECORD_PRIORITY=1` já existia no motor, desligado.
- Base: LarpCity, cidade, 3,6 ms a menos por quadro com 8 núcleos e 6,1 ms com 6; outro PC, 29,8 para 28,8 ms. Sem piora
  quando a placa limita. Aqui o teto é +1 e parte do trabalho já saiu dessas threads: o ganho pode ser menor.
- Comparar na linha `record_priority` do relatório. Sai se as travadas por minuto subirem.

## Partida de 16/12/2026, 12:56 (teste automático ligado)

203 janelas de 5 s no mundo: FPS mediano de 21, de 11 a 37. Espera pela placa de 0 ms em quase todas.

- O teste desligou o 3x do jogador e a prioridade de gravação. Só rodou 2x em três voltas. Aviso no Painel na 2.6.0.
- Com objetos parecidos, a segunda parte foi mais lenta: de 4000 a 5000 objetos, 26,1 FPS antes de 13:05 e 19,6
  depois. A placa passou de 4,9 para 5,2 GB (orçamento de 5152 MB) e a RAM livre ficou perto de 1 GB. Causa não provada.
- Diferença para as bases vizinhas: árvores completas -22%, -16% e -6%. Sombras distantes -1%, +6% e 0%. Geração 2x +6%,
  -1% e -15% no FPS do jogo. Mais núcleos -14%, +12% e +15% (a volta das 13:04 tem uma tela de menu e não conta).
- `insertq`: 2.097.152 exceções até 13:15, cerca de 2.800 por segundo entre 13:09 e 13:15. É a única instrução que sobrou.
- `translate_ghz` não é o clock: são ciclos de referência divididos pelo tempo de parede. 2,15 no menu e 1,75 na cidade
  querem dizer que as threads ficam sem núcleo ou paradas em parte do tempo.

### 2.6.0, em teste
- `insertq` por código nativo (`insertq_thunk.rs`). Comparar: `by_kind` quase parado e FPS com objetos parecidos.
- Blocos de 32 MB em vez de 64 para os buffers do quadro em placas com menos de 7 GB (`heaps.rs`). Base: 300 a 530 MB
  livres dentro dos blocos do motor com a placa até 161 MB acima do orçamento. Comparar `free_in_layer_heaps_mb` e
  `at_budget_samples`. Risco: mais criações de bloco. Volta ao anterior com `LARP_CARD_HEAP_MB=64`.

## Partida de 17/12/2026, 00:45 (2.6.0, teste automático ligado de novo)

64 minutos, 576 janelas de 5 s no mundo: FPS mediano de 23. Dois vídeos do jogador mostram árvores borradas.

- `insertq`: nenhuma linha de contagem (menos de 65.536). Na 2.5.2 foram mais de 2 milhões em 19 minutos. Resolvido.
- Custo do quadro nas voltas base: cerca de 32 ms fixos e 1,8 ms a cada 1000 objetos. Cortar objetos rende pouco: o alvo do
  motor passa a ser a parte fixa.
- Contra as bases vizinhas, mediana: árvores completas -10% (5 de 7 pioraram), geração 2x +5% (5 de 6), mais núcleos +4% (sem acordo),
  sombras +4% (sem acordo), prioridade de gravação -1% (nenhum ganho).
- Memória: até 01:36, de 4,8 a 4,9 GB de 5,15. Depois, na cidade cheia, até 5,2 GB. O bloco de 32 MB não acabou com a sobra
  (230 a 530 MB livres nos blocos): efeito não demonstrado.
- Travadas acima de 300 ms: 11, quase todas esperando shader novo.
- Imagem: DLSS desligado (TAAU do jogo, saída 720p), texturas 2 níveis abaixo e distância de 30%. Ontem o DLSS estava ligado.

### 2.7.0, em teste
- Bonito: distância de 40% para 50%, 2x e limite de 40. O teste automático se desliga depois da partida com resultado.
- Comparar com o Cidade: FPS com objetos parecidos, `card_mb`, travadas por minuto e a imagem em movimento.

## Partida de 17/12/2026, 02:15 (2.7.0, Bonito)

50 minutos. FPS mediano de 22,3 no mundo, cerca de 45 na tela: o 2x gerou em 251 de 272 medições. O jogador achou mais bonito e
fluido, mas árvores e cabelo continuam pontilhados (vídeo).

- **Erro nosso:** o limite de 40 fez o piloto automático buscar 35 FPS, que a cidade não alcança. Ele foi para 30% em 02:18:15 e
  ficou em 20% a maior parte do tempo. Os 50% do Bonito não foram testados. Ligado à H6.
- No mar o jogo encostou no limite de 40.
- Memória: até 5,55 GB de 5,15 na cidade, com a pressão no nível 4.
- Travadas: 4,1 s em 02:18 e 1,3 s em 02:32, as duas esperando shader. Entre 02:59 e 03:04, de 0,3 a 0,8 s sem causa no registro.

### 2.8.0, em teste
- Bonito sem piloto, limite de 60, modelo M do DLSS (RTX 40 e 50) e streaming em 850 MB. Sair do Bonito religa o piloto.
- Comparar: pontinhos nas árvores e no cabelo no mesmo lugar, FPS com objetos parecidos e `card_mb`.

### Sessão 2.8.0 (17/12/2026, 04:01 a 04:40, relatório cortado no começo)
Mais núcleos, Árvores completas e Texturas melhores ligadas. FPS mediano de 21,5 (máximo 30,6). Pressão no nível 4 em cerca de
96% do tempo, até 5,67 GB de 5,15. Cena lenta: 5772 objetos e 238 ms de tradução somada; rápida: 3686 e 154 ms. De 04:35 em
diante a espera pela placa passou de 0 para cerca de 22 ms e o FPS caiu de 22 para 15, sem causa no registro. Vídeo de 9 s sem
quadro quebrado, mas em outro lugar. Não se sabe se foi a versão normal ou o Teste 1.

### 2.9.0, em teste
- Motor sobre o VODKA 0.7.7: menos trabalho por objeto (H4), espera da etapa `bind.heaps` adiada, cópias que reaproveitam espaço
  liberado (H2), memória de RT menor. No projeto original, numa RTX 3070 de 8 GB: de 6 a 13% de FPS e 917 MB a menos. Eles
  usam uma compilação guiada por perfil (PGO) que a nossa não tem.
- Troca ping-pong desligada e divisão de iluminação agora opcional, por causa dos reflexos.
- Comparar: FPS com objetos parecidos, `bind.heaps`, `card_mb`, tempo no nível 4 e travadas acima de 100 ms.

### Sessão 2.9.0 (17/12/2026, 06:36 a 06:47): imagem aprovada, 9,5 FPS
Desenho em 1920x1080 sem ampliar e 6 quadros apresentados por quadro real. O motor pedia 2x
(`generated_each=1`); o 6x entrou às 04:35:17 na partida da 2.8.0 e ficou salvo: é a escolha do menu do MFG-Unlocker (Backspace),
em `RTXMFG-Universal.json` (`followGame:false`). Na troca, o intervalo mediano entre quadros foi de 43,8-50 para 62,5 ms. FPS
mediano 9,55 (p10 6,2; máximo 16,6), 4 FPS no pior trecho do vídeo. Placa em 5,5 a 6,7 GB de 5,15, pressão no nível 4 o tempo
todo. Contra a 2.8.0: Textures +240 MB, AliasPool +200, FrameGen +65. Espera pela placa de 16 a 28 ms por quadro, antes 0.
bind.tables 117 ms contra 37: excesso de memória ou regressão da 0.7.7, ainda sem separar. Com 10 mil desenhos acabaram os
131.072 descritores avulsos e desenhos foram descartados: aumentar no próximo motor. A 2.9.1 devolve `followGame:true` ao abrir o jogo e traz o botão "Mesma beleza, mais FPS".

### 2.9.2: atualização recusada uma vez sim, outra não
Da 2.6.0 à 2.9.1 o launcher foi compilado sem `VODKA_BUILD_ID`. O `LOQ-Runtime.exe.old` deixado pela atualização não era
reconhecido nem apagado, e a seguinte parava em "A launcher backup already exists". A 2.9.2 reconhece esses arquivos, limpa antes
de instalar, e o script de publicação recusa pacote sem a etiqueta. Compilar com a mesma etiqueta do vodka.exe.

### Sessão 2.9.2 (08:03 a 08:16) e 2.10.0: motor turbo
FPS mediano 7,35 com 8.194 objetos. bind.tables: 8,4 us por chamada na 2.8.0, 22,8 na 2.9.0, 27,9 agora. translate_ghz 1,79, 1,40 e
1,09 (máximo visto 2,1): cerca de metade do tempo fora do núcleo. Causa não provada. Referência: ramo `referencia/qualidade-2.9.2`.
O motor oficial 0.7.7 é compilado com PGO; o nosso, não. Mesmo digest do tradutor (1700ed7c...), então o cache de shaders serve aos
dois. A 2.10.0 leva o oficial como `larp.exe` ("Motor turbo"). Perde raio-X, piloto automático, teste automático, `insertq` nativo e
blocos de 32 MB em placas de 6 GB. Comparar no Laboratório com a 2.9.2 em cenas com objetos parecidos.

### 2.11.0: relatórios na nuvem
`sharing.rs` manda a última partida (`Session` sem `others` e sem caminhos), o modelo do PC e até 600 linhas de medição do motor.
Desligado de fábrica e fora dos perfis. Servidor: `servidor/index.php` na Hostinger do dono (rustic-olive-goat-96.hostingersite.com),
grava em `domains/<site>/relatorios/AAAA-MM-DD/`, fora do `public_html`. Não há leitura pública: ler pela conta da Hostinger.

### 2.12.0: o notebook se segura
Relatórios recebidos em 17/12. Motor próprio, 44 min: 93 °C, 35,4 W em média com a placa em 93%, processador a 2,26 GHz, 10,1 FPS. Motor
turbo, 11 min na cidade: 89 °C, 27,7 W, 1,68 GHz, 8,7 FPS (médias incluem menus). O 15IAX9E tem a 4050 de 65 W. Menor RAM livre:
0,2 GB; memória confirmável: 361 MB. Ajustes eram os do predefinido "Quality": Series X, draw_scale 125%, texturas full, nativo, FG 4x.
Revisão: o `translate_ghz` baixo, que atribuí a espera, pode ser só o processador lento. E a queda da 2.8.0 para a 2.9.0 coincide com
a troca para esses ajustes: não dá para culpar a 0.7.7. A 2.12.0 mede calor, energia e bateria só durante o jogo (motivos da NVML).
Kelvaroq 0.3.1-test.46 (GPL-3.0): mesma família; nos testes públicos, uma RTX 4050 de notebook fez 25,6 FPS em Series S, DLSS
Performance, pessoas 20%, distância 50%. Não troca de motor: sem vantagem medida para 6 GB.

### Sessão 2.12.0 (10:41 a 11:00) e 2.13.0: o salto
Motor turbo + Mais FPS (Series S, objetos 100%, DLSS Quality, FG 2x): mediana 15,9 FPS (antes 8,3), travadas acima de 100 ms de 328 para
45 por minuto, acima de 300 ms de 31 para 1. Placa: 41,6 W de um limite aplicado de 45,5 W, segurada por energia em 74% e por calor em 24%
das leituras; 89 °C; processador a 1,88 GHz. Com 4 a 6 mil objetos: 20,9 FPS até 10:50 e 15,1 depois (calor e memória subindo juntos).
Textura borrada: a placa passou do orçamento por 35 a 680 MB e a pressão foi ao nível 4, que tira 2 níveis até das texturas próximas.
Geometry subiu de 580 para 964 MB e RayTracing de 203 para 361. Próximo motor: no nível 4 poupar a faixa próxima, PGO próprio.

### Sessões 2.13.0 (11:21 a 13:36) e 2.14.0: piscadas
Mais FPS desligado nas duas: nativo, objetos 125%, texturas full. Series X: média 8,6 FPS, pico 6431 MB. Series S, 2 h: média 14,0,
mediana final 11,0, pico 6777 MB de 5152, cheia em 95% do tempo, 90 °C, segurada por calor em 79% e por energia em 21%.
Vídeo da caminhonete: a pintura some por 1 a 4 quadros seguidos, 12 vezes em 12 s, e volta. A peça fica; troca a textura.
2.14.0, no motor próprio: PR #3327 (lixonik), que descarta guardados de texturas e buffers de uma lista anterior do D3D12; PR #3758
(SlickAmogus), cópias menores que 64 KiB em páginas de 4 KiB (o autor mediu Copies 728 -> 396 MB em uma placa de 8 GB). Nenhum foi
aceito ainda no VODKA nem testado na 4050: são a causa provável e uma economia provável. O #3040 ficou de fora: conflita com a 0.7.7.
Se ainda piscar: LARP_LIGHTING_SPLIT e LARP_P11_SPLIT já vêm desligados na 0.7.7; o próximo teste é LARP_PROMOTE_BINDINGS=0, que
refaz os shaders. O motor oficial não tem as correções, então a escolha dele volta desligada. Volta: `referencia/fps-2.12.0`.
Também na 2.14.0: em placa de menos de 6 GB de orçamento, passar até 768 MB dele para a pressão no nível 3 (tira um nível das texturas
próximas, não dois). E a "Meta 30 FPS": DLSS Equilibrado, objetos 70%, pessoas e carros 50%, Series S. Nada disso foi medido ainda.

### 2.14.1: botões do Laboratório independentes
Mais FPS, Meta 30 FPS e Imagem mais nítida gravam o mesmo `upscaler_mode`, e um desligava o outro. `loq/switches.ts` guarda cada botão e os
ajustes de base e calcula o resultado de todos juntos. Motor igual ao da 2.14.0.

### Sessão 2.14.1 (15:32 a 17:12) e 2.15.0: mistura de ajustes
Perfil Bonito antigo (objetos 50%, pessoas e carros 25%) + Imagem mais nítida (nativo) + motor oficial ligado. Média 14,3 FPS, 4.854 objetos,
pico 6360 MB, cheia em 92%, calor em 97% das leituras, placa a 1.794 MHz (2.409 na 2.12.0), nível 4. Sem as correções da 2.14, que são
do motor próprio. A imagem caiu contra a aprovada por objetos 125 -> 50, pessoas 100 -> 25 e texturas full -> um nível abaixo.
2.15.0: Bonito vira DLSS Qualidade, objetos 100%, pessoas e carros 65%, motor próprio; "Fotos" repete a imagem aprovada no Series S; aviso
ao lado do Jogar aplica o Bonito em um clique. Motor igual ao da 2.14.0, ainda sem partida longa medida.

### Sessão 2.15.0 (17:26 a 17:55) e 2.16.0
Primeira partida no motor próprio (mediana 15,6), segunda no turbo (20,8), pico 4,9 de 5,0 GB, sem memória cheia. O vídeo com piscadas
é da partida no turbo, que não tem as correções. A imagem aprovada de manhã tinha geração de quadros 6x (9,5 FPS reais).
2.16.0, motor próprio: #2749 (obojeoboje), traduções sem promoção para 948 shaders de material em NVIDIA, ligado pelo app
(`LARP_NVIDIA_MATERIAL_FLICKER=1`, muda a chave: refaz o preparo dos shaders uma vez); #3977 (JD-Espinoza), só o commit de prioridade
dos tradutores (8400ef1), sem o de memória para placas de 12 GB. Nenhum dos dois foi aceito no VODKA nem medido na 4050.

### 2.17.0: geração de quadros 4x no Bonito e no Fotos
A imagem aprovada às 06:36 tinha 6 quadros na tela para cada quadro real (MFG-Unlocker), 9,5 FPS reais. O jogo oferece até 4x.
Partida de 21:05 (2.16.0): perfil Cidade (DLSS Desempenho, objetos 80%, texturas 2 níveis abaixo), 91 °C, calor em 90%, RAM livre 522 MB.

### 2.17.1: saída em Full HD em placas abaixo de 7 GB
Partida 23:11 (motor próprio, Series S): mediana 19,0, p10 16,1, 74 travadas > 100 ms em 16 min, 5,1 GB, nível 3.
Partida 23:29 (turbo, Series X, nativo, resolução "padrão"): o título abriu em 3840x2160. 9.424 MB (AliasPool 1.816, Texturas 1.769,
FrameGen 414), nível 4, mediana 2,9 FPS. Agora a resolução "padrão" vira 1920x1080 em placas abaixo de 7 GB.

### 2.18.0: perfil Series X, o foco do jogador
"Series X" = Bonito (DLSS Qualidade, objetos 100%, texturas 1 nível abaixo, pessoas e carros 65%, 4x) no Series X em Full HD, motor
próprio. "Fotos" também passa ao Series X. "Arrumar para mim" aplica o Series X. Ainda sem partida medida no Series X com esses ajustes.

### Partidas 2.18.0 de 00:11 e 01:44, e 2.18.1
00:11: Fotos no Series X (nativo, 125%, full), mediana 10,3, 6,07 GB, placa no limite de potência (45 W, 2.480 MHz), 81 °C sem calor.
01:44: perfil Series X aplicado, mas o Laboratório pôs por cima imagem nítida (nativo), árvores completas (lod 0,75), turbo e 2x.
Fora da cidade liso; na cidade 8 a 10 FPS, 6,5 a 6,9 GB, nível 4, cópias 742 MB (turbo), ~8.500 objetos por quadro.
2.18.1: clicar no perfil já aplica; com Series X, Bonito ou Fotos, o Laboratório esconde Mais FPS, Meta 30, turbo, árvores e nítida,
e o perfil volta as árvores ao padrão.

### 2.18.2
Partida 02:18 (2.18.1): Series X marcado desde a 2.18.0 mas nunca aplicado; a 2.18.1 escondeu as opções do Laboratório só por estar
marcado, e o jogo rodou nativo, 125%, texturas completas, árvores completas e turbo (piscadas, 6,0 GB fora da cidade, 10,5 FPS).
Agora o Laboratório só esconde as opções quando o perfil está de fato aplicado.

### 2.19.0: Teste do motor (FPS)
Correção: LARP_STAGED_MEMO, LARP_TRANSIENT_TABLE_CACHE, LARP_ENTRY_BUSY_DIRECT e LARP_HEAP_PASS_DEFER_WAIT usam opt_flag, que é
ligado quando a variável falta. Já rodam. Os de processador desligados por padrão e fora da chave dos shaders: LARP_TEXTURE_AT_CACHE,
VODKA_SCOPED_BARRIERS, LARP_STRIPED_SWEEP, LARP_UPLOAD_TAILS. (LARP_OBJECT_DIRECT ficou de fora: usa memória da placa.)
O Teste do motor liga um por partida, em turnos, com uma base sem nenhum; o turno fica em engine-trial.txt e o relatório leva
engine_trial=<nome>. Base de comparação: 02:18 da 2.18.1 não serve (ajustes pesados e turbo).

### Partida 15:47 (2.19.0, perfil Series X puro, teste base) e 2.20.0
Series X, DLSS Qualidade, texturas 1 abaixo, 65%, 4x: média 18,6 FPS (antes 10,3 no Fotos/X), pico 5.414 MB, cheia 16%, nível 2 a 3,
sem calor (82 °C), potência no limite 97%, 249 travadas > 100 ms em 38 min, 3.090 objetos por quadro. O jogador achou a imagem pior e
viu objetos carregando tarde. 2.20.0: o Laboratório mostra todas as opções de novo; o perfil Series X liga as árvores completas.

### Partida 16:41 (2.20.0) e 2.21.0
17,5 FPS mediana; 23,5 com menos de 3 mil objetos, 12,9 de 3 a 6 mil, 8,9 acima; pico 6.237 MB, nível 4 o tempo todo, cópias 706 MB.
O jogador viu ruído nas sombras (DLSS a 1280x720) e quer a imagem de 06:36. 2.21.0: perfil Fotos = imagem aprovada, Series X nativo
em Full HD, e 6 quadros por quadro real fixados no RTXMFG-Universal.json (`six_frames`), como naquela partida.

### 2.22.0: Ray Reconstruction no perfil Series X (ideia do jogador, a partir do PS5 Pro)
`ray_reconstruction=on` (LARP_RR, troca ao vivo) em RTX 40/50: DLSS-RR no lugar do DLSS-SR, para o ruído das sombras de ray tracing a
1280x720. Sem nvngx_dlssd.dll o motor volta ao DLSS comum. Custo em memória e FPS ainda não medido na 4050.

## 2.22.1 (19/12, 05:20)
- Partida de 7h30 (Series S, Imagem mais nítida + Árvores completas): 16,5 FPS médio, VRAM pico 6,9 GB (cheia 87% do tempo), RAM livre mínima ~0,5 GB, 574 travadas >150 ms.
- O relatório da noite não tinha subido porque o envio estava desligado. Agora, um relatório que não chegou (envio cortado ao fechar ou internet caída) vai sozinho quando o aplicativo abre de novo.

## 2.23.0 (19/12, 19:45)
- Base atualizada para o VODKA 0.8.1 (motor e aplicativo). Fusão em três vias (0.7.7 → nosso / 0.7.7 → 0.8.1); 19 conflitos no motor resolvidos à mão, mantendo #3327, #3758 (com as cópias diretas novas do 0.8.1), #2749, prioridade de threads, pressão 3 em placas pequenas, xray, piloto e teste automático.
- O que o 0.8.1 promete na RTX 3070 8 GB: VRAM mediana −917 MB, FPS +6 a +13%, travadas ≥50 ms dirigindo de 135 para 10.
- Motor turbo (0.7.7 oficial) desligado nesta versão: os shaders de substituição agora são os do 0.8.1.
- Interface nova (navegação no topo, cartão de VRAM com "Encaixar na VRAM", presets) com a marca e o azul do LOQ; o Painel continua como primeira aba, com a capa do jogo.
