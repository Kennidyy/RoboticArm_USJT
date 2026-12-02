# Perfis de hardware

Antes da primeira integração, identifique a placa e a montagem realmente usadas. Para cada atuador ou sensor, registre função, pino, unidade, faixa configurada, origem do valor e evidência de bancada. Os dois projetos antigos descrevem montagens diferentes. Uma faixa existente no firmware é referência histórica e requer confirmação na montagem escolhida.

Registre separadamente valores comandados e leituras disponíveis. Documente a reação observada a desconexão, reinício e interrupção durante movimento.

## Monitoramento do perfil USB

O firmware `presets/ControleBracoPresets.ino` responde a `STATUS` com ângulos comandados (B/GPIO13, A1/GPIO12, A2/GPIO14, G/GPIO27), estado de movimento e contadores de posições. O painel reutiliza a sessão Web Serial de 115200 baud e registra amostras somente após uma consulta confirmada. O diagnóstico distingue conexão ativa de dados históricos após desconexão. O firmware atualizado também informa presença e leitura analógica do IR e RGB do TCS3200. O protocolo não fornece posição medida, RSSI, uptime ou heap. Os limites exibidos são os do firmware, pendentes de validação mecânica.

A jornada de conexão, navegação pelo monitoramento e desconexão é exercitada em `tests/startup.py` com respostas seriais simuladas. A visualização com hardware real ainda exige teste de bancada.

## Sensores IR e TCS3200 (perfil USB)

Consulte o [guia de ligação, calibração e operação automática](color-sensor.md). Os sensores são integrados ao mesmo firmware de quatro atuadores e à mesma conexão USB.
