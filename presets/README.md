# Controle do braço e câmera do tablet

Inicie o [painel A3](../README.md) e abra **Controle USB** ou **Treinamento**. Use o QR code da seção **Câmera do tablet** para iniciar a transmissão.

O [sketch](ControleBracoPresets.ino) controla a base, as duas articulações e a garra pelo ESP32. A garra abre a 80° e fecha a 100°. A pose base é B=135°, A1=15°, A2=180°, G=100°. A alteração compilou, mas a gravação na placa e o teste físico ficaram pendentes.

## Retomar após 13/11/2026

- No **Controle**, a câmera exibe os retângulos das peças e a contagem de níveis ocupados da prateleira. A análise usa as regiões do enquadramento de teste e roda a cada 500 ms enquanto recebe quadros.
- Em **Treinamento**, capture um quadro, marque a peça e salve a classe e a descrição. Salve também uma captura como **Imagem sem peças**. Use **Treinar modelo de cor** e **Testar ao vivo**.
- O navegador guarda os exemplos e o modelo de cor. Retome com o mesmo perfil e endereço do painel. **Exportar exemplos (JSON)** salva uma cópia das imagens e marcações.
- O Brave mostrava cinco exemplos salvos, incluindo uma imagem sem peças, e um modelo ativo com as classes `borracha_amarela` e `amarelo`. A pasta [dados-teste](dados-teste) contém nove capturas originais e a última exportação localizada, com quatro exemplos marcados. O quinto exemplo e o modelo ativo foram confirmados apenas no Brave. Há uma captura da prateleira vazia em `prateleira-2026-11-13T20-40-21-662Z.png`.
- O próximo teste é padronizar `amarelo` e `borracha_amarela` como `amarelo`, salvar exemplos marcados como `verde` e treinar novamente. Confira as duas cores juntas e compare o atraso do vídeo ao vivo.
