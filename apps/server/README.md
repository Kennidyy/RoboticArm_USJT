# Servidor local

O servidor concentra o controle do equipamento em um único processo no PC da bancada. A organização prevista acompanha as responsabilidades:

| Área | Decisões que concentra |
|---|---|
| Controle | Modo ativo, disponibilidade, execução em andamento e reconciliação após falha. A aplicação define a porta para consultar capacidades, enviar comandos e receber estado. |
| Presets | Estrutura e validação das sequências editáveis. Entrega ao controle uma versão definida da sequência escolhida para execução. |
| Adaptadores | A entrada do painel chama a aplicação. As saídas traduzem operações do dispositivo para o simulador ou para o protocolo físico. |

Regras de controle dependem do contrato da porta. Tipos do navegador, bibliotecas seriais, conexões de rede e detalhes de armazenamento ficam nos adaptadores que os utilizam. O simulador deve poder iniciar sem procurar hardware. A troca de modo exige que a sessão anterior esteja resolvida.
