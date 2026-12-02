# Firmware distribuído pelo painel

Imagens compiladas de `../ControleBracoPresets.ino` para `esp32:esp32:esp32`, Arduino ESP32 core 3.3.12, ESP32Servo 3.2.1, flash de 4 MB e partições padrão. O painel entrega as quatro imagens e verifica o MD5 de cada região após a gravação. O NVS não é apagado integralmente.

Para regenerar os arquivos, coloque uma cópia do sketch e de `ColorSensor.h` em uma pasta `ControleBracoPresets` e execute `arduino-cli compile --fqbn esp32:esp32:esp32 --output-dir build ControleBracoPresets`. Copie as imagens `.ino.bin`, `.ino.bootloader.bin` e `.ino.partitions.bin` para esta pasta, além de `tools/partitions/boot_app0.bin` do core ESP32 instalado. Atualize as imagens sempre que o sketch ou o core mudar.
