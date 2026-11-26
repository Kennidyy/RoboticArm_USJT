# ADR 0001 — Controle modular no computador da bancada

**Estado:** proposta para a primeira versão.

## Contexto

O ControleBracoPresets combina edição de poses, serial pelo navegador e treinamento por câmera. O RoboticArm_A3 já demonstra uma separação entre painel, servidor e simulador. A consolidação precisa oferecer uma experiência coerente tanto no PC quanto no tablet e manter uma única sessão de controle para a montagem.

## Escolha recomendada

Servir o painel e coordenar a operação em um único servidor local. Organizar o servidor por responsabilidade e isolar o acesso ao dispositivo por uma porta da aplicação. Usar a mesma porta em simulação e operação real. Manter no ESP32 os limites locais e a execução temporal dos movimentos.

## Alternativas e consequências

| Opção | Benefício | Custo neste projeto |
|---|---|---|
| Painel ligado diretamente ao ESP32 | Menos componentes para instalar no PC. | A compatibilidade do transporte passa a depender do navegador e sessões concorrentes exigem arbitragem no dispositivo. |
| Servidor local modular | PC e tablet compartilham estado, regras e adaptador. A simulação exercita o mesmo caminho de comando. | O PC da bancada precisa executar o servidor. A perda desse processo interrompe a supervisão. |
| Serviços separados para presets, controle e telemetria | Ciclos de implantação independentes. | Mais processos para iniciar e mais falhas de comunicação possíveis, sem necessidade de implantação independente identificada. |

Reavaliar se a operação sem PC da bancada se tornar requisito. A decisão de transporte depende da montagem, da confiabilidade observada e do procedimento de instalação nos sistemas alvo. Ver [comparação dos legados](../legacy/README.md).
