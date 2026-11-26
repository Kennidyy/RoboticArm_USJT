---
name: a3-testing
description: Use ao planejar ou revisar testes de regras, contratos, falhas e simulação do A3_ROBOTICARM.
---

# Estratégia de testes

Parta de um comportamento observável, como executar um preset e receber a confirmação. Use testes unitários para regras de estado e limites, integração para serialização e troca de mensagens, e simulação para a jornada completa do operador.

Inclua limites inferior e superior do perfil, um valor imediatamente fora da faixa, comando duplicado, perda de conexão durante movimento e resposta atrasada após reconexão. Controle relógio e entradas do simulador para repetir a sequência.

Identifique o resultado esperado em cada camada. Reserve medições mecânicas e resposta real dos sensores para bancada. Relate comandos executados, resultados observados e casos ainda sem evidência.
