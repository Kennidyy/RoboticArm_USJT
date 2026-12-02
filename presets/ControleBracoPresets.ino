#include <Arduino.h>
#include <ESP32Servo.h>
#include <Preferences.h>
#include <ctype.h>
#include <stdlib.h>
#include <string.h>

struct MotorConfig {
  const char *command;
  uint8_t pin;
  uint8_t minAngle;
  uint8_t maxAngle;
};

constexpr MotorConfig MOTORS[] = {
  {"B",  13,  0, 180},
  {"A1", 12, 15, 180},
  {"A2", 14,  0, 180},
  {"G",  27, 80, 100},
};
constexpr size_t MOTOR_COUNT = sizeof(MOTORS) / sizeof(MOTORS[0]);
constexpr size_t CLAW_INDEX = 3;
constexpr size_t MAX_POSES = 32;
constexpr int PULSE_MIN_US = 500;
constexpr int PULSE_MAX_US = 2500;
constexpr uint32_t UPDATE_MS = 20;
constexpr uint32_t MOTION_MS_PER_DEGREE = 15;
constexpr uint32_t PAUSE_MS = 150;
constexpr char PRESET_KEY[] = "poses_v1";

struct Pose {
  uint8_t angles[MOTOR_COUNT];
};

constexpr Pose HOME = {{135, 15, 180, 100}};
Servo servos[MOTOR_COUNT];
Pose currentPose = HOME;
Pose targetPose = HOME;
float commandedAngles[MOTOR_COUNT];
Pose draft[MAX_POSES];
Pose preset[MAX_POSES];
size_t draftCount = 0;
size_t presetCount = 0;
Preferences storage;
bool storageReady = false;
bool motorsReady = false;

enum class Playback { Idle, Once, Loop, ColorAuto, ColorTest };
Playback playback = Playback::Idle;
size_t playbackIndex = 0;
const Pose* playbackPoses = preset;
size_t playbackCount = 0;
void showColorStatus();
bool moving = false;
uint32_t lastStepAt = 0;
uint32_t motionFramesLeft = 0;
uint32_t arrivedAt = 0;

bool validAngle(size_t motor, long angle) {
  return angle >= MOTORS[motor].minAngle && angle <= MOTORS[motor].maxAngle;
}

void writeAngle(size_t motor, uint8_t angle) {
  const MotorConfig &config = MOTORS[motor];
  const int limitedAngle = constrain(angle, config.minAngle, config.maxAngle);
  servos[motor].writeMicroseconds(map(limitedAngle, 0, 180, PULSE_MIN_US, PULSE_MAX_US));
}

void writeAngleSmooth(size_t motor, float angle) {
  const MotorConfig &config = MOTORS[motor];
  const float limitedAngle = constrain(angle, float(config.minAngle), float(config.maxAngle));
  const float pulse = PULSE_MIN_US + limitedAngle * (PULSE_MAX_US - PULSE_MIN_US) / 180.0f;
  servos[motor].writeMicroseconds(int(lroundf(pulse)));
}

void loadPreset() {
  if (!storageReady || !storage.isKey(PRESET_KEY)) return;

  const size_t bytes = storage.getBytesLength(PRESET_KEY);
  if (bytes == 0 || bytes > sizeof(preset) || bytes % sizeof(Pose) != 0 ||
      storage.getBytes(PRESET_KEY, preset, bytes) != bytes) {
    Serial.println("Falha ao ler preset da memoria.");
    return;
  }

  const size_t count = bytes / sizeof(Pose);
  bool adjustedClaw = false;
  bool adjustedJoint = false;
  for (size_t pose = 0; pose < count; ++pose) {
    for (size_t motor = 0; motor < MOTOR_COUNT; ++motor) {
      uint8_t &angle = preset[pose].angles[motor];
      if (validAngle(motor, angle)) continue;
      if (motor == 1 && angle < MOTORS[motor].minAngle) {
        angle = MOTORS[motor].minAngle;
        adjustedJoint = true;
        continue;
      }
      if (motor == CLAW_INDEX && angle <= 180) {
        angle = constrain(angle, MOTORS[motor].minAngle, MOTORS[motor].maxAngle);
        adjustedClaw = true;
      } else {
        Serial.println("Preset salvo tem angulo fora dos limites.");
        return;
      }
    }
  }
  presetCount = count;
  if (adjustedJoint || adjustedClaw) storage.putBytes(PRESET_KEY, preset, count * sizeof(Pose));
  if (adjustedJoint) {
    Serial.println("Angulos da articulacao 1 limitados ao minimo de 15 graus.");
  }
  if (adjustedClaw) Serial.println("Garra do preset ajustada para 80 a 100 graus.");
}

void savePreset() {
  if (draftCount == 0) {
    Serial.println("Use ADD para gravar pelo menos uma posicao.");
    return;
  }

  const size_t bytes = draftCount * sizeof(Pose);
  if (!storageReady || storage.putBytes(PRESET_KEY, draft, bytes) != bytes) {
    Serial.println("Falha ao salvar preset na memoria do ESP32.");
    return;
  }

  memcpy(preset, draft, bytes);
  presetCount = draftCount;
  Serial.printf("Preset salvo com %u posicao(oes).\n", unsigned(presetCount));
}

void printPose(const Pose &pose) {
  for (size_t motor = 0; motor < MOTOR_COUNT; ++motor) {
    Serial.printf(" %s=%d", MOTORS[motor].command, pose.angles[motor]);
  }
  Serial.println();
}

void listPreset() {
  if (presetCount == 0) Serial.println("Nenhum preset salvo.");
  for (size_t i = 0; i < presetCount; ++i) {
    Serial.printf("%u.", unsigned(i + 1));
    printPose(preset[i]);
  }
}

void showStatus() {
  showColorStatus();
  Serial.print("Angulos comandados:");
  printPose(currentPose);
  Serial.printf("Movimento: %s | Rascunho: %u | Preset salvo: %u\n",
                moving ? "em andamento" : "parado",
                unsigned(draftCount), unsigned(presetCount));
  if (playback == Playback::Once || playback == Playback::Loop) {
    Serial.printf("%s | Posicao %u de %u\n",
                  playback == Playback::Loop ? "LOOP" : "RUN",
                  unsigned(playbackIndex + 1), unsigned(presetCount));
  }
}

void showHelp() {
  Serial.println("B 90 | A1 90 | A2 120 | G 95 - Move um servo");
  Serial.printf("Garra: G %d abre; G %d fecha.\n",
                MOTORS[CLAW_INDEX].minAngle, MOTORS[CLAW_INDEX].maxAngle);
  Serial.println("NEW - Limpa o rascunho; ADD - Grava a posicao atual");
  Serial.println("ERASE - Apaga o rascunho e o preset salvo da memoria do ESP32");
  Serial.println("SAVE - Salva o rascunho no ESP32, substituindo o preset anterior");
  Serial.println("LIST - Mostra o preset salvo; STATUS - Mostra os angulos comandados");
  Serial.println("RUN - Executa o preset uma vez; LOOP - Repete o preset salvo");
  Serial.println("STOP - Interrompe o movimento; H - Volta a pose base");
  Serial.println("COLOR STATUS - Sensor e automacao; COLOR STOP - Desarma");
  Serial.println("HELP - Mostra os comandos");
}

void stopMotion() {
  moving = false;
  playback = Playback::Idle;
  targetPose = currentPose;
}

void planMotion(const Pose &target, uint32_t now, uint32_t minimumFrames) {
  if (moving && memcmp(target.angles, targetPose.angles, MOTOR_COUNT) == 0) return;
  if (!moving) lastStepAt = now;
  targetPose = target;
  float distance = 0.0f;
  for (size_t motor = 0; motor < MOTOR_COUNT; ++motor) {
    distance = fmaxf(distance, fabsf(target.angles[motor] - commandedAngles[motor]));
  }
  moving = distance > 0.0f;
  motionFramesLeft = moving ? max(minimumFrames, uint32_t(ceilf(distance * MOTION_MS_PER_DEGREE / UPDATE_MS))) : 0;
  arrivedAt = now;
}

void startMotion(const Pose &target, uint32_t now) {
  planMotion(target, now, 1);
}

#include "ColorSensor.h"

void updateMotion(uint32_t now) {
  if (moving && now - lastStepAt >= UPDATE_MS) {
    lastStepAt = now;
    // Emit one bounded step even if a status message delayed this iteration.
    for (size_t motor = 0; motor < MOTOR_COUNT; ++motor) {
      const float target = targetPose.angles[motor];
      float &angle = commandedAngles[motor];
      angle = motionFramesLeft == 1 ? target : angle + (target - angle) / motionFramesLeft;
      writeAngleSmooth(motor, angle);
      currentPose.angles[motor] = uint8_t(lroundf(angle));
    }
    moving = --motionFramesLeft != 0;
    if (!moving) {
      arrivedAt = now;
      if (playback == Playback::Idle) {
        Serial.print("Posicao atingida no comando:");
        printPose(currentPose);
      }
    }
  }

  if (playback == Playback::Idle || moving || now - arrivedAt < playbackPause()) return;

  ++playbackIndex;
  if (playbackIndex == playbackCount) {
    if (playback == Playback::ColorAuto || playback == Playback::ColorTest) {
      const bool automatic = playback == Playback::ColorAuto;
      playback = Playback::Idle;
      finishColorPlayback(automatic);
      return;
    }
    if (playback == Playback::Once) {
      playback = Playback::Idle;
      Serial.println("Execucao concluida.");
      return;
    }
    playbackIndex = 0;
  }
  startMotion(playbackPoses[playbackIndex], now);
}

void handleCommand(char *line) {
  char *command = strtok(line, " \t");
  if (command == nullptr) return;
  char *argument = strtok(nullptr, " \t");
  for (char *c = command; *c != '\0'; ++c) *c = toupper(static_cast<unsigned char>(*c));
  if (strcmp(command, "SORT") == 0) { handleSortCommand(argument); return; }
  if (strcmp(command, "COLOR") == 0) { handleColorCommand(argument); return; }
  if ((colorArmed() || colorMode == ColorMode::Testing) && strcmp(command, "STOP") != 0 &&
      strcmp(command, "STATUS") != 0 && strcmp(command, "LIST") != 0 && strcmp(command, "HELP") != 0) {
    Serial.println("Use STOP antes de alterar a operacao automatica.");
    return;
  }

  for (size_t motor = 0; motor < MOTOR_COUNT; ++motor) {
    if (strcmp(command, MOTORS[motor].command) != 0) continue;
    char *end = nullptr;
    const long angle = argument == nullptr ? -1 : strtol(argument, &end, 10);
    if (argument == nullptr || end == argument || *end != '\0' ||
        strtok(nullptr, " \t") != nullptr || !validAngle(motor, angle)) {
      Serial.printf("Use %s com um angulo inteiro entre %d e %d.\n",
                    command, MOTORS[motor].minAngle, MOTORS[motor].maxAngle);
    } else if (!motorsReady) {
      Serial.println("Servos indisponiveis.");
    } else if (playback != Playback::Idle) {
      Serial.println("Use STOP antes de mover um servo durante a reproducao.");
    } else {
      Pose target = targetPose;
      target.angles[motor] = angle;
      // Spread short joystick/slider increments over the 50 ms input interval.
      planMotion(target, millis(), (50 + UPDATE_MS - 1) / UPDATE_MS);
      Serial.printf("Alvo %s=%ld\n", command, angle);
    }
    return;
  }

  if (argument != nullptr) {
    Serial.println("Comando invalido. Digite HELP.");
  } else if (strcmp(command, "STOP") == 0) {
    cancelColor("", false);
    stopMotion();
    Serial.println("Movimento interrompido. Servos mantem o ultimo angulo comandado.");
  } else if (strcmp(command, "STATUS") == 0) {
    showStatus();
  } else if (strcmp(command, "HELP") == 0) {
    showHelp();
  } else if (strcmp(command, "LIST") == 0) {
    listPreset();
  } else if (strcmp(command, "NEW") == 0) {
    draftCount = 0;
    Serial.println("Rascunho limpo. Use ADD para gravar a primeira posicao.");
  } else if (strcmp(command, "ERASE") == 0) {
    stopMotion();
    draftCount = 0;
    presetCount = 0;
    memset(preset, 0, sizeof(preset));
    if (!storageReady || (storage.isKey(PRESET_KEY) && !storage.remove(PRESET_KEY))) {
      Serial.println("Falha ao apagar preset da memoria do ESP32.");
    } else {
      Serial.println("Preset e rascunho apagados da memoria do ESP32.");
    }
  } else if (strcmp(command, "H") == 0) {
    if (!motorsReady) {
      Serial.println("Servos indisponiveis.");
      return;
    }
    stopMotion();
    startMotion(HOME, millis());
    Serial.println("Retornando a pose base.");
  } else if (strcmp(command, "ADD") == 0) {
    if (!motorsReady) {
      Serial.println("Servos indisponiveis.");
    } else if (moving || playback != Playback::Idle) {
      Serial.println("Aguarde o movimento ou use STOP antes de gravar.");
    } else if (draftCount == MAX_POSES) {
      Serial.println("Rascunho cheio. Use SAVE ou NEW.");
    } else {
      draft[draftCount++] = currentPose;
      Serial.printf("Posicao %u gravada:", unsigned(draftCount));
      printPose(currentPose);
    }
  } else if (strcmp(command, "SAVE") == 0) {
    if (moving || playback != Playback::Idle) {
      Serial.println("Aguarde o movimento ou use STOP antes de salvar.");
    } else {
      savePreset();
    }
  } else if (strcmp(command, "RUN") == 0 || strcmp(command, "LOOP") == 0) {
    if (!motorsReady) {
      Serial.println("Servos indisponiveis.");
    } else if (moving || playback != Playback::Idle) {
      Serial.println("Aguarde o movimento ou use STOP antes de iniciar.");
    } else if (presetCount == 0) {
      Serial.println("Nenhum preset salvo. Grave com ADD e salve com SAVE.");
    } else {
      playback = strcmp(command, "LOOP") == 0 ? Playback::Loop : Playback::Once;
      playbackIndex = 0;
      playbackPoses = preset;
      playbackCount = presetCount;
      startMotion(playbackPoses[0], millis());
      Serial.printf("%s iniciado. Use STOP para interromper.\n", command);
    }
  } else {
    Serial.println("Comando invalido. Digite HELP.");
  }
}

void readSerial() {
  static char line[80];
  static size_t length = 0;
  static bool invalid = false;

  // Limita a leitura por passagem para atualizar o movimento mesmo com entrada continua.
  for (size_t i = 0; i < sizeof(line) && Serial.available(); ++i) {
    const int c = Serial.read();
    if (c == '\n' || c == '\r') {
      if (invalid) {
        Serial.println("Comando invalido ou longo demais.");
      } else if (length > 0) {
        line[length] = '\0';
        handleCommand(line);
      }
      length = 0;
      invalid = false;
    } else if (!invalid) {
      if (length == sizeof(line) - 1 || c == '\0') invalid = true;
      else line[length++] = static_cast<char>(c);
    }
  }
}

void setup() {
  Serial.setTxBufferSize(2048);
  Serial.begin(115200);
  storageReady = storage.begin("braco", false);
  if (!storageReady) Serial.println("Memoria de presets indisponivel.");
  loadPreset();

  motorsReady = true;
  for (size_t motor = 0; motor < MOTOR_COUNT; ++motor) {
    servos[motor].setPeriodHertz(50);
    servos[motor].attach(MOTORS[motor].pin, PULSE_MIN_US, PULSE_MAX_US);
    if (!servos[motor].attached()) {
      Serial.printf("Falha ao configurar %s no GPIO %d.\n", MOTORS[motor].command, MOTORS[motor].pin);
      motorsReady = false;
      break;
    }
  }
  for (size_t motor = 0; motor < MOTOR_COUNT; ++motor) {
    commandedAngles[motor] = currentPose.angles[motor];
    if (motorsReady) writeAngle(motor, currentPose.angles[motor]);
    else if (servos[motor].attached()) servos[motor].detach();
  }

  // Allocate LED PWM after the four fixed-frequency servo channels.
  setupColor();
  Serial.println("Controle do braco. Digite HELP para ver os comandos.");
}

void loop() {
  readSerial();
  updateMotion(millis());
  updateColor();
}
