# Fluxo de contribuição

Confirme a raiz com `git rev-parse --show-toplevel`. Trabalhe dentro do A3. Consulte os projetos antigos por leitura quando a tarefa envolver reaproveitamento.

Conclua uma mudança coerente por vez. Revise o diff, adicione pelo caminho apenas os arquivos dessa mudança, confira `git diff --cached` e `git diff --cached --check` e faça o commit imediatamente. Use Conventional Commits com escopo e descrição curta, por exemplo `docs(architecture): document device boundary`. Agentes devem fazer esse commit como parte da tarefa. Se o Git recusar a operação, preserve os arquivos e informe a pendência.

Para mudanças de comportamento, registre como reproduzir o resultado e quais verificações foram executadas. Identifique sistema, modo e hardware envolvidos quando relevantes.
