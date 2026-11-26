---
name: a3-architecture
description: Use ao decidir fronteiras, contratos e dependências entre painel, controle, configuração e dispositivo no A3_ROBOTICARM.
---

# Fronteiras e contratos

Trace um caso concreto desde a ação do operador até a resposta do dispositivo. Identifique quem valida, quem executa, quem mantém o estado e quem consome os eventos. Preserve a lógica de controle independente de navegador, transporte e placa.

Compare opções quanto a instalação, latência, tratamento de falhas e custo de manutenção. Introduza um serviço ou pacote quando houver responsabilidade e consumidor concretos. Exercite o contrato com o simulador e com as capacidades documentadas do equipamento.

Registre a decisão, a alternativa considerada e as consequências em docs/decisions/. Marque hipóteses de transporte ou montagem como pendentes.
