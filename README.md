# A3_ROBOTICARM

Painel local do braço robótico. Use a navegação do A3 para alternar entre operação, controle USB, treinamento e monitoramento.

| Área | Recursos |
|---|---|
| Operação | Resumo do ciclo, posições comandadas e controle manual em uma aba própria |
| Monitoramento | Telemetria, calibração, e diagnóstico |
| Controle USB | Joystick, ajuste dos atuadores, gravação e execução de presets |
| Treinamento | Câmera do tablet, análise ao vivo, rotulagem de peças, treinamento de cor e importação e exportação JSON |

## Como rodar

Use Node.js 22 atualizado ou superior. Na raiz, instale as dependências da central na primeira execução e inicie o painel.

```sh
npm ci --prefix control-center
npm start
```

Abra o endereço mostrado no terminal. A porta preferida é 8080. Se estiver ocupada, o servidor escolhe outra porta local. Pressione Ctrl+C para encerrar.

## Modos e dados

- A central inicia sem dispositivo configurado. Defina `DEVICE_MODE=ESP32` e `ESP32_WS_ENDPOINT` em `control-center/.env` para usar o perfil físico de dois servos.
- A simulação de poses, o ciclo simulado e o gêmeo digital estão desativados. O código da simulação fica disponível para teste explícito com `ENABLE_SIMULATION=1` e `DEVICE_MODE=SIMULATION`.
- O perfil físico da central usa dois servos e WebSocket. O perfil da bancada usa o firmware de quatro atuadores e Web Serial em um navegador compatível. Os [perfis de hardware](docs/hardware/README.md) e as [instruções da central](control-center/docs/ESP32-INTEGRATION.md) descrevem a bancada e a conexão.
- Em **Treinamento**, use **Importar exemplos (JSON)** com o arquivo em [dados-teste](presets/dados-teste/). Há quatro exemplos marcados. Para treinar o modelo, acrescente um exemplo de prateleira vazia. As capturas originais também estão nessa pasta.
- O navegador guarda os exemplos e o modelo por endereço. Se usar outra porta ou migrar do painel antigo, exporte e importe os exemplos e treine o modelo no endereço novo.
- A central cria seu banco em `control-center/data/`. O arquivo `control-center/.env.example` lista as opções locais, incluindo `DATA_PATH`. Para trazer um banco anterior, aponte para uma cópia consistente do SQLite.

## Documentação

- [Arquitetura e portabilidade](docs/architecture/README.md)
- [Comparação dos dois projetos antigos](docs/legacy/README.md)
- [Perfis de hardware](docs/hardware/README.md)
- [Decisões de arquitetura](docs/decisions/README.md)
- [Contribuição e commits](CONTRIBUTING.md)
- [Índice das nove skills do projeto](AGENTS.md)
