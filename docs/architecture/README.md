# Arquitetura do A3_ROBOTICARM

Propomos um painel web servido por um monólito modular no computador da bancada, com firmware independente no ESP32. A aplicação de controle usa portas e adaptadores na fronteira com o equipamento. O simulador permite exercitar o mesmo fluxo do operador em um PC sem placa. A justificativa está na [ADR 0001](../decisions/0001-arquitetura-local.md).

## Onde cada parte vive

| Unidade | Responsabilidade | Fronteira |
|---|---|---|
| [Painel web](../../apps/web/README.md) | Controle manual, edição de presets, visualização do estado e interação com câmera e treinamento. | Envia intenções ao servidor e renderiza o resultado. |
| [Servidor local](../../apps/server/README.md) | Mantém a sessão com o braço, coordena comandos e arbitra pedidos de diferentes telas. | Depende de uma porta de dispositivo definida pela aplicação. Simulador e adaptador físico implementam essa porta. |
| [Firmware](../../firmware/README.md) | Valida o comando na montagem real, aciona o hardware e informa o resultado disponível. | Encapsula pinos, temporização e particularidades dos atuadores e sensores. |

O navegador do PC acessa o servidor local. Para operar por tablet, o tablet acessa o mesmo servidor pela rede local. A escolha entre USB e rede para o trecho **servidor → ESP32** é independente dessa decisão.

## Exemplo de ponta a ponta

1. O operador revisa o preset e solicita sua execução. O painel identifica o modo selecionado e mostra o pedido como pendente.
2. O servidor verifica a sessão, as capacidades e a disponibilidade do dispositivo. Reserva a execução antes de despachar o comando, de modo que um segundo painel receba uma resposta de ocupado.
3. O adaptador envia o pedido ao simulador ou ao controlador. No equipamento real, o firmware verifica os limites do perfil antes de iniciar o movimento.
4. A aplicação distingue aceitação e conclusão. O painel identifica ângulos comandados como tais. Uma posição física medida só pode ser apresentada quando existir um sensor que a confirme.
5. Se a conexão cair após o envio, o servidor marca o resultado como desconhecido. Ao reconectar, consulta o estado atual antes de liberar outra execução. A reconexão por si só nunca repete o movimento anterior.

## Portabilidade e decisões abertas

Em um clone limpo, com Git e Node.js com npm na versão suportada, o critério de aceite é executar `npm start` na raiz e conseguir operar um preset simulado pelo painel em Windows, Linux e macOS. O comando deve resolver dependências pelo lockfile, preparar os arquivos necessários, iniciar o servidor e informar seu endereço quando estiver pronto. A segunda execução com o mesmo código, dependências e build válidos deve reutilizar o preparo local. Uma falha de instalação ou build deve interromper a partida e indicar a causa.

Use caminhos relativos à raiz e valores padrão que permitam iniciar sem configurar variáveis de ambiente ou conectar o ESP32. A operação física exige validação separada por sistema, transporte e perfil da placa.

O [levantamento dos legados](../legacy/README.md) sustenta as fronteiras acima. Transporte físico inicial, persistência dos presets e migração dos exemplos de treinamento continuam abertos. A escolha de cada um será registrada quando houver evidência suficiente.
