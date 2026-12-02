# Sensores IR e TCS3200 — separação automática

## Ligações (ESP32 clássico)

| Componente | Sinal | ESP32 |
|---|---|---|
| TCS3200 | VCC / GND / OE | 3,3 V / GND / GND |
| TCS3200 | S0 / S1 | GPIO25 / GPIO26 |
| TCS3200 | S2 / S3 | GPIO21 / GPIO22 |
| TCS3200 | OUT | GPIO32 |
| TCS3200 com entrada LED ativa em nível alto | LED | GPIO23 (PWM) |
| TCRT5000 | VCC / GND | 3,3 V / GND |
| TCRT5000 | D0 / A0 | GPIO35 / GPIO34 |
| Servos | B / A1 / A2 / G | GPIO13 / GPIO12 / GPIO14 / GPIO27 |

Confira a identificação dos módulos. Os sinais de entrada do ESP32 devem respeitar 3,3 V; nunca aplique 5 V diretamente. Alimente os servos por fonte externa adequada, com GND comum. O IR usa D0 ativo em nível baixo, com debounce de 100 ms; A0 é diagnóstico. Ajuste o trimpot do módulo até distinguir presença e ausência. Fixe o TCS3200 e mantenha iluminação e distância constantes.

Em módulos com entrada lógica `LED` ativa em nível alto, como o Waveshare Color Sensor, ligue essa entrada ao GPIO23. O VCC do sensor continua no 3,3 V. Em **Sensor de cor → Brilho dos LEDs**, ajuste de 0 a 100% e clique em **Aplicar brilho**. A placa confirma o valor e o conserva após reiniciar. O padrão inicial é 100%. O comando serial equivalente é `COLOR LED 50` para 50%. O ajuste fica bloqueado durante movimento, teste e operação automática. Ao mudar o brilho, retorne ao valor usado na calibração ou capture novas referências preta e branca e novas amostras antes de classificar peças.

## Configuração e operação

1. Execute `npm start` na raiz (Node.js 22 atualizado ou superior) e abra Chrome/Edge. No Linux, configure a permissão da porta serial conforme a distribuição.
2. Com a alimentação dos servos desligada, use **Controle USB → Instalar firmware**. Conecte o ESP32 clássico de 4 MB e confira IR e RGB em **Sensor de cor**.
3. Capture as referências preta e branca; a referência vazia é opcional. Recalibrar exige recapturar as amostras cadastradas. Apresente uma peça e capture RGB estável para cada cor que cadastrar. Informe nome, cor visual, formato e nome exato da classe treinada. Use várias amostras representativas (até 32 por cor, até 64 cores).
4. Em **Treinamento**, conecte a câmera do tablet, enquadre toda a prateleira e treine com exemplos de peças e fundo vazio. Mantenha o enquadramento fixo.
5. Em **Controle USB → Presets de alocação**, crie um preset para cada destino. Ensine a origem comum, coleta, transporte, abertura da garra e retorno à origem. Edite ângulos, espera (150 a 10.000 ms) e ordem de até 32 poses por preset. Teste as rotas individualmente com supervisão e meios de cortar a alimentação.
6. Em **Sensor de cor → Setores e rotas**, demarque os setores, selecione a **Cor associada** e o **Preset**, salve e capture o fundo de cada setor fisicamente vazio. Os setores não podem se sobrepor. Habilite os setores configurados. Setores antigos sem associação de cor permanecem desabilitados até a configuração explícita.
7. Com o braço na origem e a região de entrada vazia, confirme a área livre e clique em **Armar automático**. Apresente uma peça por vez. O IR libera a detecção RGB; o sistema identifica a cor cadastrada e seleciona o primeiro setor associado a essa cor cuja disponibilidade é confirmada por duas imagens recentes. A reserva é persistida antes da execução do preset específico. Cor desconhecida/ambígua ou ausência de setor correspondente livre impede a movimentação. Retire a peça rejeitada para rearmar a detecção.
8. Após o movimento, duas imagens novas devem confirmar a classe no destino. A prateleira virtual exibe posição, cor e formato cadastrados. Uma operação sem confirmação deixa o setor em estado Verificar. Após retirar fisicamente uma peça do destino, desarme e clique em **Liberar setor**.
9. Use **Solicitar parada** para desarmar. Perda da visão, da comunicação USB ou expiração de uma etapa interrompe a automação. Os controles manuais ficam bloqueados enquanto o automático ou teste está ativo. A parada mantém a última posição comandada, não corta energia nem substitui uma parada de emergência física.

## Dados e protocolo

A calibração óptica fica no ESP32. Cores, presets, setores e alocações ficam em `data/sorting.sqlite` (configurável por `SORTING_DATA_PATH`). Reservas interrompidas por reinício do servidor passam para Verificar. O modelo visual e os exemplos ficam no navegador, por endereço; exporte-os antes de migrar. A prateleira utiliza classificação visual e comparação de fundo, uma estimativa de ocupação que não garante ausência de obstáculos. O formato é cadastrado; os ângulos são comandados, sem sensor independente de posição.

Serial a 115200 baud. `STATUS` inclui `COLOR {json}` com IR, RGB, modo, `sortProtocol: 1`, ticket e amostra vinculada ao ticket. O navegador usa `SORT ARM`, `SORT BEGIN`, `SORT STEP`, `SORT RUN`, `SORT DENY`, `SORT CONFIRM`, `SORT TESTBEGIN` e `STOP`. O firmware valida a sequência, os limites e a origem da rota, os tickets e os prazos. O prazo de leitura é 5 s, o de transferência 8 s e a renovação da comunicação USB deve ocorrer em até 3 s. Não há acionamento independente de esteira neste perfil.

## Validação

Testes automatizados cobrem classificação, seleção, persistência, reservas, recuperação, estados do firmware e interação com câmera/USB simulados. A compilação do ESP32 não confirma a montagem real. Antes de operar, valide iluminação, detecção IR, classificação das peças, enquadramento, trajetórias, limites mecânicos, parada e alocação física em bancada.
