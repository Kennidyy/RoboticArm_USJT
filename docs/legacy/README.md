# Comparação dos projetos antigos

Caminhos abaixo relativos a cada projeto em `RoboticArm/`. Levantamento por leitura do código e da documentação.

| Aspecto | ControleBracoPresets | RoboticArm_A3 | Proposta para o A3 |
|---|---|---|---|
| Conexão | `painel/painel.js` solicita a porta via Web Serial e interpreta respostas de texto. | `apps/server/src/app.ts` expõe HTTP/WebSocket. O adaptador de dispositivo está em `apps/server/src/infrastructure/esp32.ts`. | Definir capacidades e eventos comuns. Escolher o transporte físico após identificar a montagem e os navegadores alvo. |
| Controle | `ControleBracoPresets.ino` mantém rascunho, grava poses e reproduz o preset. O painel distingue rascunho e preset salvo. | `firmware/src/main.cpp` implementa controle manual e ciclo automático. | Preservar a distinção entre editar, salvar e executar. Mapear juntas e limites antes de importar poses. |
| Operação sem placa | A execução do preset consulta o estado da sessão serial. | `apps/server/src/infrastructure/simulator.ts` e seu teste exercitam o dispositivo simulado. | Aproveitar a separação por adaptador para demonstração em qualquer sistema suportado. |
| Treinamento e dados | `painel/painel.js` usa IndexedDB para exemplos de imagem e armazenamento local para o modelo de cor. O README documenta exportação JSON e câmera do tablet. | `apps/server/src/infrastructure/sqlite-repository.ts` cuida de persistência operacional. | Preservar captura, rotulagem e exportação como fluxo próprio. Definir migração somente após comparar formatos e dados reais. |
| Feedback | O sketch informa os ângulos comandados e o passo do preset. | `docs/KNOWN-LIMITATIONS.md` documenta a ausência de realimentação de posição e as limitações do gêmeo digital. | Identificar valores comandados na interface e apresentar confirmação física apenas quando houver medição. |

O README de ControleBracoPresets registra teste físico pendente para o ajuste da garra. O outro projeto registra validação de bancada pendente para o adaptador ESP32. Esses resultados continuam em aberto na consolidação.
