---
name: a3-code-quality
description: Use em revisões de tipagem, erros, formatação, análise estática e integração contínua no A3_ROBOTICARM.
---

# Revisão de qualidade

Comece pelo diff e pelo fluxo alterado. Confira unidades, nomes, validação nas fronteiras, propriedade do estado e tratamento de respostas inválidas. Para timeout durante movimento, preserve a incerteza do resultado até consultar o equipamento.

Use os formatadores, verificadores de tipos e comandos do projeto. Ao propor CI, associe cada etapa a um erro que ela detecta e use o mesmo comando disponível localmente.

Relate cada achado com arquivo, condição que o reproduz, efeito e correção mínima. Indique verificações que passaram, falharam ou ficaram pendentes. Revise a documentação afetada e siga o fluxo de commit do repositório.
