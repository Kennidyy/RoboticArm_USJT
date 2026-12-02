# A3_ROBOTICARM

Painel local do braço robótico. Use a navegação do A3 para alternar entre operação, controle USB, treinamento e monitoramento.

| Área | Recursos |
|---|---|
| Operação | Resumo do ciclo, posições comandadas e controle manual em uma aba própria |
| Monitoramento | Telemetria, calibração, e diagnóstico |
| Controle USB | Joystick, ajuste dos atuadores, presets nomeados e editáveis por setor |
| Sensor de cor | IR, TCS3200, cores cadastráveis, setores e prateleira virtual com alocação automática |
| Treinamento | Câmera do tablet, análise ao vivo, rotulagem de peças, treinamento de cor e importação e exportação JSON |

## Como rodar

No Windows, Linux ou macOS, use Node.js 22 atualizado ou superior com npm. Na raiz do projeto, execute:

```sh
npm start
```

O comando instala as dependências pelo lockfile, compila o painel e inicia o servidor. A primeira execução precisa de acesso ao registro npm; as próximas reutilizam as dependências e a compilação quando válidas. Abra o endereço mostrado no terminal. A porta preferida é 8080. Se estiver ocupada, o servidor escolhe outra porta local. Pressione Ctrl+C para encerrar.

## Modos e dados

Para preparar uma placa ESP32 clássica de 4 MB, abra **Controle USB → Instalar firmware** no Chrome ou Edge. Desligue a alimentação dos servos, confirme a substituição do programa, selecione o CH9102 e aguarde a gravação, verificação e conexão. O firmware acompanha o projeto; não é necessário instalar Arduino IDE. A instalação usa os quatro atuadores do perfil USB e não solicita apagamento integral da flash.

- A central inicia sem dispositivo configurado. Defina `DEVICE_MODE=ESP32` e `ESP32_WS_ENDPOINT` em `control-center/.env` para usar o perfil físico de dois servos.
- A simulação de poses, o ciclo simulado e o gêmeo digital estão desativados. O código da simulação fica disponível para teste explícito com `ENABLE_SIMULATION=1` e `DEVICE_MODE=SIMULATION`.
- O perfil físico da central usa dois servos e WebSocket. O perfil da bancada usa o firmware de quatro atuadores e Web Serial em um navegador compatível. Os [perfis de hardware](docs/hardware/README.md) e as [instruções da central](control-center/docs/ESP32-INTEGRATION.md) descrevem a bancada e a conexão.
- Quando a central está sem dispositivo WebSocket configurado ou a conexão USB está ativa, **Monitoramento** utiliza o mesmo estado da sessão USB. Telemetria apresenta os quatro ângulos comandados, movimento e presets; Calibração mostra os limites fixos do firmware; Diagnóstico apresenta o estado da conexão. O histórico USB permanece na aba atual, com até 3.600 amostras e exportação CSV/JSON. O firmware USB atualizado também fornece telemetria do IR e TCS3200; métricas Wi-Fi não são expostas.
- Em **Treinamento**, use **Importar exemplos (JSON)** com o arquivo em [dados-teste](presets/dados-teste/). Há quatro exemplos marcados. Para treinar o modelo, acrescente um exemplo de prateleira vazia. As capturas originais também estão nessa pasta.
- O navegador guarda os exemplos e o modelo por endereço. Se usar outra porta ou migrar do painel antigo, exporte e importe os exemplos e treine o modelo no endereço novo.
- A central cria seu banco em `control-center/data/`. O arquivo `control-center/.env.example` lista as opções locais, incluindo `DATA_PATH`. Para trazer um banco anterior, aponte para uma cópia consistente do SQLite.

## Separação automática por cor

Após atualizar o firmware, calibre os sensores, treine a câmera da prateleira, cadastre cores e ensine os presets de cada setor no Controle USB. Configure os setores e suas referências vazias em Sensor de cor e arme o automático. O IR inicia a leitura RGB; a visão confirma o espaço livre antes da movimentação e verifica a peça após a alocação. O sistema bloqueia a execução quando não há espaço confirmado. Configuração e ocupação são persistidas em `data/sorting.sqlite`. Consulte o guia de hardware para a sequência completa e os limites de validação física.

## Documentação

- [Arquitetura e portabilidade](docs/architecture/README.md)
- [Comparação dos dois projetos antigos](docs/legacy/README.md)
- [Perfis de hardware](docs/hardware/README.md)
- [Sensor de cor, visão da prateleira e classificação automática integrada](docs/hardware/color-sensor.md)
- [Decisões de arquitetura](docs/decisions/README.md)
- [Contribuição e commits](CONTRIBUTING.md)
- [Índice das nove skills do projeto](AGENTS.md)
