# ADR 0002 — Integração dos painéis

O servidor entrega uma interface A3 com cabeçalho, navegação e componentes visuais compartilhados. As vistas de controle USB e treinamento usam o módulo de bancada. O módulo de operação é carregado quando o operador abre operação, calibração, telemetria ou diagnóstico. A central fornece os endpoints de telemetria, comandos e WebSocket. O painel de bancada abre sua própria sessão Web Serial quando o operador escolhe a porta.

Os dois perfis físicos usam protocolos e conjuntos de atuadores diferentes. Unificar seus comandos exigiria traduzir estados, capacidades e limites dos dois firmwares. A interface apresenta os perfis separadamente e mantém o transporte e os comandos específicos de cada firmware.

O simulador de poses mantém seu estado virtual. Na central, o simulador de ciclo automático fornece a telemetria da própria sessão. A porta preferida é 8080 porque o navegador associa o armazenamento de treinamento ao endereço completo.
