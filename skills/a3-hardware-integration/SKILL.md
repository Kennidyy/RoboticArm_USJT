---
name: a3-hardware-integration
description: Use ao mapear servos, sensores, placas e protocolos ou projetar adaptadores para o A3_ROBOTICARM.
---

# Integração de dispositivo

Identifique placa, versão de firmware e revisão da montagem. Monte um mapa por dispositivo com função, pino, unidade, direção do sinal e evidência. Distinga servo posicional de rotação contínua antes de interpretar um comando como ângulo.

Para cada operação, documente formato da mensagem, confirmação, timeout, disponibilidade e comportamento após reconexão. Isole diferenças de protocolo no adaptador e exponha capacidades ao controle. Um valor enviado ao servo é uma referência comandada.

Verifique primeiro o formato e o fluxo com dados registrados ou simulação. Registre em docs/hardware/ quais resultados foram observados na montagem real e quais ainda precisam de bancada.
