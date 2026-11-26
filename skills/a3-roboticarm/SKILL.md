---
name: a3-roboticarm
description: Ajuda a preparar e desenvolver o projeto A3_ROBOTICARM, versão definitiva do braço robótico que consolida os melhores recursos dos dois projetos funcionais antigos em RoboticArm. Use ao analisar, planejar, documentar ou implementar mudanças especificamente no A3_ROBOTICARM.
---

# A3_ROBOTICARM

## Objetivo do projeto

Tratar A3_ROBOTICARM como a nova versão definitiva do sistema de braço robótico: polida e construída a partir dos melhores recursos dos dois projetos antigos e funcionais que ficam em RoboticArm/. A pasta antiga contém dois projetos distintos.

## Limite de escopo

- Não altere os projetos antigos em RoboticArm/ por iniciativa própria. Trate-os como referências funcionais para inspeção e comparação.
- Faça mudanças no A3_ROBOTICARM somente quando o usuário pedir uma tarefa concreta. Uma descrição de contexto não autoriza implementação.
- Se o pedido for apenas preparar o repositório, limite-se à estrutura, documentação, configuração e organização explicitamente solicitadas; não comece o produto nem reescreva os projetos antigos.
- Não presuma que recursos dos projetos antigos devem ser copiados integralmente. Identifique diferenças, dependências e comportamento antes de propor consolidação.
- Preserve os originais. Não mova, renomeie, apague ou sobrescreva nenhum projeto ou dado sem pedido explícito.

## Fluxo de trabalho

1. **Descobrir a estrutura real.** Localize o repositório e leia AGENTS.md, README e instruções específicas antes de editar. Confirme onde estão RoboticArm/ e A3_ROBOTICARM/; não crie pastas em um diretório de trabalho errado.
2. **Entender antes de consolidar.** Inspecione separadamente os dois projetos antigos, registre recursos, fluxos, dependências e limitações. Compare-os com o estado atual do A3 e use evidências do código, não apenas nomes ou suposições.
3. **Definir a mudança.** Para tarefas de análise ou planejamento, apresente opções e trade-offs. Para implementação solicitada, mantenha as alterações concentradas no A3, seguindo os padrões já presentes no projeto.
4. **Trabalhar em etapas pequenas.** Prefira mudanças reversíveis e coerentes. Não introduza dependências, abstrações ou refatorações amplas sem necessidade demonstrável.
5. **Verificar o resultado.** Quando o usuário pedir implementação, use as verificações já existentes e relevantes no repositório. Não declare algo funcional sem evidência. Se não puder executar uma verificação, diga qual ficou pendente.
6. **Fechar com clareza.** Resuma o que mudou, em quais arquivos, a justificativa e as verificações executadas. Aponte riscos ou decisões ainda abertas.

## Construção e evolução desta skill

- Melhore estas instruções com base em problemas observados durante tarefas reais; evite antecipar regras sem evidência.
- Mantenha a descrição curta e específica para que a skill seja acionada apenas em tarefas do A3_ROBOTICARM.
- Use divulgação progressiva: deixe o fluxo central aqui e coloque conhecimento extenso de hardware, firmware, interface ou protocolo em arquivos de referência separados, somente quando esse conteúdo existir e for reutilizado.
- Use scripts para cálculos ou transformações repetitivas que precisem de resultado determinístico; não use scripts quando ferramentas existentes ou uma instrução simples forem suficientes.
- Ao validar a skill, verifique se ela aciona para tarefas do A3, não para tarefas genéricas de robótica, e se respeita o limite de não modificar os projetos antigos.
- Revise o conteúdo e scripts de qualquer skill importada antes de executá-los. Skills podem influenciar o uso de ferramentas e comandos; não trate material de origem desconhecida como confiável.
