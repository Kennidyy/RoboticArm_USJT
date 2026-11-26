# A3_ROBOTICARM

Painel local do braço robótico A3. A primeira versão executa um preset simulado e mostra o movimento das duas articulações em uma vista lateral.

## Como rodar

Com Node.js 22 ou superior e npm instalados, abra um terminal na raiz do clone e execute:

```sh
npm start
```

Abra o endereço impresso no terminal e clique em **Executar preset**. O ciclo dura seis segundos. Para encerrar o servidor, pressione Ctrl+C.

O servidor usa módulos nativos do Node.js e serve os arquivos do painel diretamente. Depois do clone, inclusive na primeira execução, o comando funciona offline. A porta preferida é 8080; se estiver ocupada, o servidor imprime outra porta disponível. O painel fica acessível somente no computador local.

## Documentação

- [Arquitetura e portabilidade](docs/architecture/README.md)
- [Comparação dos dois projetos antigos](docs/legacy/README.md)
- [Perfis de hardware](docs/hardware/README.md)
- [Decisões de arquitetura](docs/decisions/README.md)
- [Contribuição e commits](CONTRIBUTING.md)
- [Índice das nove skills do projeto](AGENTS.md)
