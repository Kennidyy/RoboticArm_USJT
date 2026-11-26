---
name: a3-robot-control-safety
description: Use ao definir ou revisar limites, interrupções de movimento e recuperação de falhas do A3_ROBOTICARM.
---

# Controle de movimento

Identifique perfil físico, juntas, unidades e limites com origem documentada. Trate valores sem calibração como pendentes. Valide comandos manuais e cada passo de um preset antes da execução e aplique os limites também no firmware.

Mapeie estado inicial, comando, guarda, transição e resposta para operação normal, limite excedido, perda de comunicação e reinício. Especifique o que a placa consegue interromper localmente e como o operador retoma o controle. Reconcilie o estado após reconexão antes de aceitar nova execução.

Diferencie solicitação de parada, parada confirmada e parada de emergência física. Registre o mecanismo e sua evidência. Avalie falhas em simulação e identifique separadamente o que exige bancada.
