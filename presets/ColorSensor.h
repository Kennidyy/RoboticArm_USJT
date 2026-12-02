#pragma once
#include <driver/pulse_cnt.h>

// Motion primitives and the manual preset remain owned by the sketch.
constexpr int COLOR_S0 = 25, COLOR_S1 = 26, COLOR_S2 = 21, COLOR_S3 = 22, COLOR_OUT = 32;
constexpr int COLOR_LED = 23;
constexpr uint32_t COLOR_LED_HZ = 5000;
bool colorLedReady = false;
constexpr size_t COLOR_SLOTS = 6;
constexpr uint32_t COLOR_SCHEMA = 0x41334301;
constexpr uint32_t COLOR_LEASE_MS = 3000;
constexpr uint32_t COLOR_SETTLE_US = 2000, COLOR_WINDOW_US = 80000;
constexpr uint32_t COLOR_MAX_WINDOW_US = 150000;
constexpr char COLOR_KEY[] = "color_v1";
struct ColorSlot {
  Pose poses[MAX_POSES];
  uint8_t count, samples, center[3];
};
struct ColorConfig {
  uint32_t schema;
  uint32_t black[4], white[4], empty[4];
  bool hasBlack, hasWhite, hasEmpty;
  uint8_t threshold;
  ColorSlot slots[COLOR_SLOTS];
  // Append aligned fields so older profiles can be loaded without losing routes.
  uint32_t ledPercent = 100;
  uint32_t calibrationLedPercent = 100;
};
ColorConfig colors{};
pcnt_unit_handle_t colorCounter = nullptr;
pcnt_channel_handle_t colorChannel = nullptr;
bool colorHardware = false, colorMeasuring = false;
bool colorValid = false, colorStable = false, colorPresent = false;
uint32_t colorRaw[4]{}, colorPrevious[4]{}, colorOlder[4]{}, colorFiltered[4]{};
uint8_t colorRgb[3]{};
uint8_t colorFilter = 0, colorStableCount = 0;
uint32_t colorPhaseAt = 0, colorSequence = 0, colorReadAt = 0, colorLeaseAt = 0;
uint32_t colorCompleted[COLOR_SLOTS]{}, colorRejected = 0, colorAborted = 0;
int colorClass = -1, colorActiveSlot = -1;
enum class ColorMode { Manual, Waiting, Detecting, Running, WaitClear, AwaitVision, Fault, Testing };
ColorMode colorMode = ColorMode::Manual;
const char* colorFault = "";
bool colorVision = false;
bool sorting = false, sortVerified = false, sortTesting = false;
uint8_t sortRgb[3]{};
uint32_t sortRaw[4]{};
bool irRaw = false, irPresent = false;
uint32_t irChangedAt = 0, irDetectedAt = 0;
int irAnalog = 0;
Pose sortPoses[MAX_POSES];
uint32_t sortDwells[MAX_POSES];
size_t sortCount = 0, sortReceived = 0;
constexpr int IR_DIGITAL = 35, IR_ANALOG = 34;
constexpr uint32_t IR_DEBOUNCE_MS = 100, SORT_DETECT_MS = 5000, SORT_TRANSFER_MS = 8000;
uint8_t colorCandidateCount = 0, colorEmptyCount = 0;
void updateIr() {
  const uint32_t now = millis();
  const bool raw = digitalRead(IR_DIGITAL) == LOW;
  if (raw != irRaw) { irRaw = raw; irChangedAt = now; }
  if (irPresent != irRaw && now - irChangedAt >= IR_DEBOUNCE_MS) {
    irPresent = irRaw;
    if (irPresent) {
      irDetectedAt = now;
      if (sorting && colorMode == ColorMode::Waiting) {
        colorStableCount = 0; colorStable = false; colorValid = false;
        colorCandidateCount = 0; colorMode = ColorMode::Detecting;
      }
    }
  }
  irAnalog = analogRead(IR_ANALOG);
}
uint32_t playbackPause() {
  return sorting && (playback == Playback::ColorAuto || playback == Playback::ColorTest) && playbackIndex < sortCount ? sortDwells[playbackIndex] : 150;
}
uint32_t colorTicket = 0, colorTicketAt = 0;
constexpr uint32_t COLOR_VISION_MS = 4000;

int colorCandidate = -1;

bool colorArmed() {
  return colorMode == ColorMode::Waiting || colorMode == ColorMode::Detecting ||
         colorMode == ColorMode::Running || colorMode == ColorMode::WaitClear || colorMode == ColorMode::AwaitVision;
}
const char* colorModeName() {
  switch (colorMode) {
    case ColorMode::Waiting: return "WAITING";
    case ColorMode::Detecting: return "DETECTING";
    case ColorMode::AwaitVision: return "AWAIT_VISION";
    case ColorMode::Running: return "RUNNING";
    case ColorMode::WaitClear: return "WAIT_CLEAR";
    case ColorMode::Fault: return "FAULT";
    case ColorMode::Testing: return "TESTING";
    default: return "MANUAL";
  }
}
bool colorCalibrated(const ColorConfig& config) {
  if (config.ledPercent != config.calibrationLedPercent || !config.hasBlack || !config.hasWhite) return false;
  for (size_t i = 0; i < 4; ++i)
    if (config.white[i] <= config.black[i] || config.white[i] - config.black[i] < 50) return false;
  return true;
}
bool samePose(const Pose& a, const Pose& b) {
  return memcmp(a.angles, b.angles, MOTOR_COUNT) == 0;
}
bool colorConfigValid(const ColorConfig& config) {
  if (config.ledPercent > 100 || config.calibrationLedPercent > 100) return false;
  if (config.schema != COLOR_SCHEMA || config.threshold < 10 || config.threshold > 80) return false;
  for (const auto& slot : config.slots) {
    if (slot.count > MAX_POSES || slot.samples > 32) return false;
    for (size_t p = 0; p < slot.count; ++p)
      for (size_t m = 0; m < MOTOR_COUNT; ++m)
        if (!validAngle(m, slot.poses[p].angles[m])) return false;
  }
  return true;
}
void loadColorConfig() {
  colors.schema = COLOR_SCHEMA;
  colors.threshold = 20;
  if (!storageReady || !storage.isKey(COLOR_KEY)) return;
  ColorConfig saved{};
  const size_t bytes = storage.getBytesLength(COLOR_KEY);
  if ((bytes == offsetof(ColorConfig, ledPercent) || bytes == sizeof(saved)) &&
      storage.getBytes(COLOR_KEY, &saved, bytes) == bytes) {
    for (auto& slot : saved.slots) {
      if (slot.count > MAX_POSES) return;
      for (size_t p = 0; p < slot.count; ++p) {
        uint8_t& claw = slot.poses[p].angles[3];
        if (claw >= 75 && claw < 80) claw = 80;
      }
    }
    if (colorConfigValid(saved)) colors = saved;
  }
}
bool saveColorConfig(const ColorConfig& next) {
  if (!storageReady || !colorConfigValid(next) ||
      storage.putBytes(COLOR_KEY, &next, sizeof(next)) != sizeof(next)) return false;
  colors = next;
  return true;
}
void colorAck(bool ok, const char* code) {
  Serial.printf("COLOR_ACK %s %s\n", ok ? "OK" : "ERROR", code);
}
void selectColorFilter() {
  static const uint8_t s2[] = {LOW, HIGH, LOW, HIGH};
  static const uint8_t s3[] = {LOW, HIGH, HIGH, LOW};
  digitalWrite(COLOR_S2, s2[colorFilter]);
  digitalWrite(COLOR_S3, s3[colorFilter]);
  colorPhaseAt = micros();
  colorMeasuring = false;
}
bool writeColorLed(uint32_t percent) {
  return ledcWrite(COLOR_LED, (percent * 255 + 50) / 100);
}
void setupColor() {
  pinMode(COLOR_S0, OUTPUT); pinMode(COLOR_S1, OUTPUT);
  pinMode(COLOR_S2, OUTPUT); pinMode(COLOR_S3, OUTPUT);
  // 20% output frequency, 80 ms measurement window.
  digitalWrite(COLOR_S0, HIGH); digitalWrite(COLOR_S1, LOW);
  pinMode(COLOR_OUT, INPUT);
  pinMode(IR_DIGITAL, INPUT); pinMode(IR_ANALOG, INPUT);
  pcnt_unit_config_t unit{};
  unit.low_limit = -1; unit.high_limit = 32767;
  pcnt_chan_config_t channel{};
  channel.edge_gpio_num = COLOR_OUT; channel.level_gpio_num = -1;
  pcnt_glitch_filter_config_t filter{};
  filter.max_glitch_ns = 1000;
  colorHardware = pcnt_new_unit(&unit, &colorCounter) == ESP_OK &&
    pcnt_new_channel(colorCounter, &channel, &colorChannel) == ESP_OK &&
    pcnt_channel_set_edge_action(colorChannel, PCNT_CHANNEL_EDGE_ACTION_INCREASE, PCNT_CHANNEL_EDGE_ACTION_HOLD) == ESP_OK &&
    pcnt_unit_set_glitch_filter(colorCounter, &filter) == ESP_OK &&
    pcnt_unit_enable(colorCounter) == ESP_OK;
  loadColorConfig();
  colorLedReady = ledcAttach(COLOR_LED, COLOR_LED_HZ, 8) && writeColorLed(colors.ledPercent);
  selectColorFilter();
}
uint32_t colorDifference(uint32_t a, uint32_t b) { return a > b ? a - b : b - a; }
bool colorReferenceAvailable() {
  return colorHardware && colorValid && colorStable && millis() - colorReadAt < 700;
}
void calculateColor() {
  colorClass = -1;
  if (!colorCalibrated(colors) || !colorValid) {
    memset(colorRgb, 0, sizeof(colorRgb));
    colorPresent = false;
    return;
  }
  uint32_t presence = 0;
  for (size_t i = 0; i < 4; ++i) {
    const uint32_t span = colors.white[i] - colors.black[i];
    const uint32_t distance = colorDifference(colorFiltered[i], colors.empty[i]);
    const uint32_t percentage = uint32_t(min(uint64_t(100), uint64_t(distance) * 100 / span));
    presence = max(presence, percentage);
    if (i < 3) {
      const int64_t intensity = int64_t(colorFiltered[i]) - colors.black[i];
      colorRgb[i] = uint8_t(constrain(int(intensity * 255 / span), 0, 255));
    }
  }
  colorPresent = colors.hasEmpty && presence >= uint32_t(colors.threshold - (colorPresent ? 5 : 0));
  if (!colorPresent) return;
  int best = 3 * 256 * 256, second = best, bestSlot = -1;
  for (size_t i = 0; i < COLOR_SLOTS; ++i) {
    const auto& slot = colors.slots[i];
    if (!slot.samples) continue;
    int distance = 0;
    for (size_t c = 0; c < 3; ++c) {
      const int delta = int(colorRgb[c]) - slot.center[c];
      distance += delta * delta;
    }
    if (distance < best) { second = best; best = distance; bestSlot = int(i); }
    else if (distance < second) second = distance;
  }
  if (best <= 3 * 45 * 45 && second - best >= 900) colorClass = bestSlot;
}
void cancelColor(const char* reason, bool fault) {
  if (colorMode == ColorMode::Running || colorMode == ColorMode::Testing) {
    ++colorAborted;
    stopMotion();
    if (sorting) Serial.printf("SORT_EVENT ABORTED %lu\n", (unsigned long)colorTicket);
    else Serial.printf("COLOR_EVENT ABORTED %d\n", colorActiveSlot + 1);
  }
  colorMode = fault ? ColorMode::Fault : ColorMode::Manual;
  colorFault = reason;
  colorVision = false;
  sorting = false; sortTesting = false; sortCount = sortReceived = 0; sortVerified = false;
  colorActiveSlot = -1;
  colorCandidateCount = colorEmptyCount = 0;
  colorCandidate = -1;
}
void beginColorPlayback(size_t slot, bool automatic) {
  colorActiveSlot = int(slot);
  colorMode = automatic ? ColorMode::Running : ColorMode::Testing;
  playback = automatic ? Playback::ColorAuto : Playback::ColorTest;
  playbackPoses = colors.slots[slot].poses;
  playbackCount = colors.slots[slot].count;
  playbackIndex = 0;
  startMotion(playbackPoses[0], millis());
}
void finishColorPlayback(bool automatic) {
  if (sorting) {
    Serial.printf("SORT_EVENT %s %lu\n", automatic ? "DONE" : "TESTED", (unsigned long)colorTicket);
    if (automatic) { colorMode = ColorMode::WaitClear; sortVerified = false; }
    else { sorting = false; sortTesting = false; colorVision = false; colorMode = ColorMode::Manual; }
    return;
  }
  if (automatic && colorActiveSlot >= 0) ++colorCompleted[colorActiveSlot];
  Serial.printf("COLOR_EVENT %s %d\n", automatic ? "COMPLETED" : "TESTED", colorActiveSlot + 1);
  colorActiveSlot = -1;
  colorMode = automatic ? ColorMode::WaitClear : ColorMode::Manual;
  colorEmptyCount = colorCandidateCount = 0;
  colorCandidate = -1;
}
void rejectColorVision(const char* reason) {
  ++colorRejected;
  Serial.printf("COLOR_EVENT REJECTED %d\n", colorActiveSlot + 1);
  colorActiveSlot = -1;
  colorFault = reason;
  colorMode = ColorMode::WaitClear;
  colorEmptyCount = colorCandidateCount = 0;
}
void advanceSorting() {
  if (!sorting || !colorArmed()) return;
  if (colorMode == ColorMode::Running) return;
  if (colorMode == ColorMode::WaitClear) {
    if (sortVerified && !irPresent && !irRaw) { colorMode = ColorMode::Waiting; colorFault = ""; }
    return;
  }
  if (colorMode == ColorMode::Waiting) return;
  if (colorMode == ColorMode::AwaitVision) {
    if (!irPresent || millis() - colorTicketAt >= SORT_TRANSFER_MS) {
      colorMode = ColorMode::WaitClear; sortVerified = true; colorFault = "VISION_TIMEOUT";
    }
    return;
  }
  if (!irPresent) { colorMode = ColorMode::Waiting; return; }
  if (millis() - irDetectedAt >= SORT_DETECT_MS) {
    colorMode = ColorMode::WaitClear; sortVerified = true; colorFault = "SAMPLE_TIMEOUT"; return;
  }
  if (!colorValid || !colorStable) { colorCandidateCount = 0; return; }
  if (++colorCandidateCount < 3) return;
  if (++colorTicket == 0) ++colorTicket;
  colorTicketAt = millis(); colorMode = ColorMode::AwaitVision;
  memcpy(sortRgb, colorRgb, sizeof(sortRgb));
  memcpy(sortRaw, colorFiltered, sizeof(sortRaw));
  sortCount = sortReceived = 0;
}
void advanceColorAutomation() {
  if (sorting) { advanceSorting(); return; }
  if (!colorArmed()) return;
  if (!colorValid) { cancelColor("NO_SIGNAL", true); return; }
  if (colorMode == ColorMode::Running) return;
  if (colorMode == ColorMode::AwaitVision) {
    if (!colorPresent || !colorStable || colorClass != colorActiveSlot)
      rejectColorVision("VISION_CHANGED");
    else if (millis() - colorTicketAt >= COLOR_VISION_MS)
      rejectColorVision("VISION_TIMEOUT");
    return;
  }
  if (colorMode == ColorMode::WaitClear) {
    colorEmptyCount = !colorPresent && colorStable ? colorEmptyCount + 1 : 0;
    if (colorEmptyCount >= 3) { colorMode = ColorMode::Waiting; colorEmptyCount = 0; colorFault = ""; }
    return;
  }
  if (!colorPresent) {
    colorMode = ColorMode::Waiting;
    colorCandidate = -1; colorCandidateCount = 0;
    return;
  }
  colorMode = ColorMode::Detecting;
  if (!colorStable) { colorCandidateCount = 0; return; }
  if (colorCandidate != colorClass) { colorCandidate = colorClass; colorCandidateCount = 0; }
  if (++colorCandidateCount < 3) return;
  if (colorClass < 0 || !colors.slots[colorClass].count) {
    ++colorRejected;
    Serial.println("COLOR_EVENT REJECTED 0");
    colorMode = ColorMode::WaitClear;
    colorEmptyCount = 0;
    return;
  }
  if (!samePose(currentPose, colors.slots[colorClass].poses[0])) { cancelColor("ORIGIN", true); return; }
  if (colorVision) {
    colorMode = ColorMode::AwaitVision;
    colorActiveSlot = colorClass;
    if (++colorTicket == 0) ++colorTicket;
    colorTicketAt = millis();
    colorFault = "";
    return;
  }
  beginColorPlayback(size_t(colorClass), true);
}
void finishColorScan() {
  const bool previouslyValid = colorValid;
  colorValid = colorRaw[3] > 0;
  bool consistent = colorSequence != 0 && colorValid && previouslyValid;
  for (size_t i = 0; i < 4; ++i) {
    const uint32_t tolerance = max(uint32_t(50), colorRaw[i] / 12);
    if (colorDifference(colorRaw[i], colorPrevious[i]) > tolerance) consistent = false;
  }
  colorStableCount = consistent ? min(3, int(colorStableCount) + 1) : 0;
  colorStable = colorStableCount >= 2;
  for (size_t i = 0; i < 4; ++i) {
    const uint32_t a = colorOlder[i], b = colorPrevious[i], c = colorRaw[i];
    // The median uses only three consecutive consistent scans.
    colorFiltered[i] = colorStable ? max(min(a, b), min(max(a, b), c)) : c;
    colorOlder[i] = b;
    colorPrevious[i] = c;
  }
  ++colorSequence;
  colorReadAt = millis();
  calculateColor();
  advanceColorAutomation();
}
void updateColor() {
  updateIr();
  if ((colorArmed() || colorMode == ColorMode::Testing) && millis() - colorLeaseAt > COLOR_LEASE_MS)
    cancelColor("USB_TIMEOUT", true);
  if (!sorting && colorMode == ColorMode::AwaitVision && millis() - colorTicketAt >= COLOR_VISION_MS)
    rejectColorVision("VISION_TIMEOUT");
  if (sortTesting && playback == Playback::Idle && millis()-colorTicketAt >= SORT_TRANSFER_MS) cancelColor("VISION_TIMEOUT",true);
  if (sorting && (colorMode == ColorMode::AwaitVision || colorMode == ColorMode::WaitClear ||
      (colorMode == ColorMode::Detecting && (!irPresent || millis()-irDetectedAt >= SORT_DETECT_MS)))) advanceSorting();
  if (!colorHardware) return;
  if (sorting && colorMode != ColorMode::Detecting && colorMode != ColorMode::AwaitVision) {
    if (colorMeasuring) { pcnt_unit_stop(colorCounter); colorMeasuring = false; }
    colorFilter = 0; colorStableCount = 0; colorStable = false; colorValid = false;
    selectColorFilter(); return;
  }
  const uint32_t elapsed = micros() - colorPhaseAt;
  if (!colorMeasuring) {
    if (elapsed < COLOR_SETTLE_US) return;
    if (pcnt_unit_clear_count(colorCounter) != ESP_OK || pcnt_unit_start(colorCounter) != ESP_OK) {
      colorHardware = false; colorValid = false;
      cancelColor("COUNTER", true); return;
    }
    colorMeasuring = true; colorPhaseAt = micros();
    return;
  }
  if (elapsed < COLOR_WINDOW_US) return;
  int pulses = 0;
  if (pcnt_unit_stop(colorCounter) != ESP_OK || pcnt_unit_get_count(colorCounter, &pulses) != ESP_OK ||
      pulses < 0 || elapsed > COLOR_MAX_WINDOW_US) {
    colorValid = false; colorStable = false; colorStableCount = 0; colorFilter = 0;
    if (colorArmed()) cancelColor("SAMPLE_TIMEOUT", true);
    selectColorFilter(); return;
  }
  colorRaw[colorFilter] = uint32_t(uint64_t(pulses) * 1000000 / elapsed);
  if (++colorFilter == 4) { colorFilter = 0; finishColorScan(); }
  selectColorFilter();
}
void showColorStatus() {
  colorLeaseAt = millis();
  const bool fresh = colorValid && millis() - colorReadAt < 700;
  const bool matchingLight = colors.ledPercent == colors.calibrationLedPercent;
  Serial.printf("COLOR {\"seq\":%lu,\"valid\":%s,\"stable\":%s,\"hardware\":%s,\"raw\":[%lu,%lu,%lu,%lu],\"rgb\":[%u,%u,%u],\"black\":%s,\"white\":%s,\"calibrated\":%s,\"empty\":%s,\"present\":%s,\"class\":%d,\"mode\":\"%s\",\"fault\":\"%s\",\"slot\":%d,\"step\":%u,\"threshold\":%u,\"rejected\":%lu,\"aborted\":%lu,\"draft\":%u,\"slots\":[",
    (unsigned long)colorSequence, fresh ? "true" : "false", fresh && colorStable ? "true" : "false",
    colorHardware ? "true" : "false", (unsigned long)colorFiltered[0], (unsigned long)colorFiltered[1],
    (unsigned long)colorFiltered[2], (unsigned long)colorFiltered[3], colorRgb[0], colorRgb[1], colorRgb[2],
    matchingLight && colors.hasBlack ? "true" : "false", matchingLight && colors.hasWhite ? "true" : "false",
    colorCalibrated(colors) ? "true" : "false", matchingLight && colors.hasEmpty ? "true" : "false",
    colorPresent ? "true" : "false", colorClass + 1, colorModeName(), colorFault, colorActiveSlot + 1,
    unsigned(colorActiveSlot >= 0 ? playbackIndex + 1 : 0), colors.threshold,
    (unsigned long)colorRejected, (unsigned long)colorAborted, unsigned(draftCount));
  for (size_t i = 0; i < COLOR_SLOTS; ++i) {
    const auto& slot = colors.slots[i];
    Serial.printf("%s[%u,%u,%lu]", i ? "," : "", slot.count, slot.samples, (unsigned long)colorCompleted[i]);
  }
  Serial.printf("],\"ledPercent\":%d,\"vision\":%s,\"visionProtocol\":%d,\"ticket\":%lu,\"ir\":%s,\"irRaw\":%s,\"irAnalog\":%d,\"sorting\":%s,\"sortProtocol\":1,\"sortTesting\":%s,\"ticketRgb\":[%u,%u,%u],\"ticketRaw\":[%lu,%lu,%lu,%lu]}\n",
    colorLedReady ? int(colors.ledPercent) : -1, colorVision ? "true" : "false", sorting ? 2 : 1,
    (unsigned long)((sorting || colorMode == ColorMode::AwaitVision) ? colorTicket : 0),
    irPresent ? "true" : "false", irRaw ? "true" : "false", irAnalog, sorting ? "true" : "false", sortTesting ? "true" : "false",
    unsigned(sortRgb[0]), unsigned(sortRgb[1]), unsigned(sortRgb[2]),
    (unsigned long)sortRaw[0], (unsigned long)sortRaw[1], (unsigned long)sortRaw[2], (unsigned long)sortRaw[3]);
}
bool parseColorReferences(const char* text, ColorConfig& config) {
  if (!text) return false;
  for (size_t i = 0; i < 8; ++i) {
    if (*text < '0' || *text > '9') return false;
    char* end = nullptr;
    const unsigned long value = strtoul(text, &end, 10);
    if (value > 1000000 || *end != (i == 7 ? '\0' : ',')) return false;
    if (i < 4) config.black[i] = uint32_t(value);
    else config.white[i - 4] = uint32_t(value);
    text = end + 1;
  }
  config.hasBlack = config.hasWhite = true;
  config.calibrationLedPercent = config.ledPercent;
  return colorCalibrated(config);
}
int colorSlotNumber(const char* text) {
  if (!text || text[0] < '1' || text[0] > '6' || text[1]) return -1;
  return text[0] - '1';
}
void handleColorCommand(const char* operation) {
  char* argument = strtok(nullptr, " \t");
  if (!operation) { colorAck(false, "COMMAND"); return; }
  char* extra = strtok(nullptr, " \t");
  if (sorting && strcmp(operation, "STATUS") && strcmp(operation, "READ") && strcmp(operation, "STOP")) { colorAck(false, "BUSY"); return; }
  if (!strcmp(operation, "GRANT") || !strcmp(operation, "DENY")) {
    char* end = nullptr;
    unsigned long ticket = argument ? strtoul(argument, &end, 10) : 0;
    if (!argument || !*argument || !end || *end || !extra || strtok(nullptr, " \t") ||
        !colorVision || colorMode != ColorMode::AwaitVision || ticket != colorTicket ||
        colorSlotNumber(extra) != colorActiveSlot) {
      colorAck(false, "VISION_TICKET"); return;
    }
    if (!strcmp(operation, "DENY")) {
      rejectColorVision("VISION_DENIED"); colorAck(true, "DENIED"); return;
    }
    if (millis() - colorTicketAt >= COLOR_VISION_MS || millis() - colorLeaseAt > COLOR_LEASE_MS ||
        !colorReferenceAvailable() || !colorPresent || colorClass != colorActiveSlot ||
        !motorsReady || moving || playback != Playback::Idle ||
        !samePose(currentPose, colors.slots[colorActiveSlot].poses[0])) {
      rejectColorVision("VISION_CHANGED"); colorAck(false, "VISION_CHANGED"); return;
    }
    beginColorPlayback(size_t(colorActiveSlot), true); colorAck(true, "GRANTED"); return;
  }
  if (extra) { colorAck(false, "COMMAND"); return; }
  if ((!strcmp(operation, "STATUS") || !strcmp(operation, "READ")) && !argument) { showColorStatus(); return; }
  if (!strcmp(operation, "STOP") && !argument) {
    cancelColor("", false); colorAck(true, "STOPPED"); return;
  }
  if (colorArmed() || colorMode == ColorMode::Testing || moving || playback != Playback::Idle) {
    colorAck(false, "BUSY"); return;
  }
  if ((!strcmp(operation, "START") || !strcmp(operation, "STARTVISION")) && !argument) {
    if (!motorsReady || !storageReady || !colorReferenceAvailable() || !colorCalibrated(colors) ||
        !colors.hasEmpty || colorPresent) { colorAck(false, "NOT_READY"); return; }
    bool mapped = false;
    for (const auto& slot : colors.slots) {
      if (!slot.samples || !slot.count) continue;
      if (!samePose(slot.poses[0], currentPose) || !samePose(slot.poses[slot.count - 1], currentPose)) {
        colorAck(false, "ORIGIN"); return;
      }
      mapped = true;
    }
    if (!mapped) { colorAck(false, "NO_MAPPING"); return; }
    colorVision = !strcmp(operation, "STARTVISION");
    colorMode = ColorMode::Waiting; colorFault = ""; colorLeaseAt = millis();
    colorCandidateCount = colorEmptyCount = 0; colorCandidate = -1;
    colorAck(true, "ARMED"); return;
  }
  const int slot = colorSlotNumber(argument);
  if (!strcmp(operation, "LIST") && slot >= 0) {
    const auto& value = colors.slots[slot];
    Serial.printf("COLOR_ROUTE %d %u\n", slot + 1, value.count);
    for (size_t i = 0; i < value.count; ++i) {
      const auto& a = value.poses[i].angles;
      Serial.printf("COLOR_POSE %d %u %u %u %u %u\n", slot + 1, unsigned(i + 1), a[0], a[1], a[2], a[3]);
    }
    colorAck(true, "LISTED"); return;
  }
  if (!strcmp(operation, "TEST") && slot >= 0) {
    const auto& value = colors.slots[slot];
    if (!motorsReady || !value.count || !samePose(currentPose, value.poses[0]) ||
        !samePose(value.poses[0], value.poses[value.count - 1])) { colorAck(false, "ORIGIN"); return; }
    colorFault = ""; colorLeaseAt = millis();
    beginColorPlayback(slot, false); colorAck(true, "TESTING"); return;
  }
  ColorConfig next = colors;
  if (!strcmp(operation, "LED")) {
    char* end = nullptr;
    const long percent = argument ? strtol(argument, &end, 10) : -1;
    if (!argument || end == argument || *end || percent < 0 || percent > 100) { colorAck(false, "COMMAND"); return; }
    if (!colorLedReady) { colorAck(false, "LED_PWM"); return; }
    if (uint32_t(percent) == colors.ledPercent) { colorAck(true, "LED"); return; }
    if (!writeColorLed(percent)) { colorAck(false, "LED_PWM"); return; }
    next.ledPercent = percent;
    const bool saved = saveColorConfig(next);
    if (!saved) colorLedReady = writeColorLed(colors.ledPercent);
    if (colorMeasuring) pcnt_unit_stop(colorCounter);
    colorFilter = 0; colorStableCount = 0; colorStable = false; colorValid = false;
    selectColorFilter();
    calculateColor();
    colorAck(saved, saved ? "LED" : "STORAGE"); return;
  }
  if ((!strcmp(operation, "BLACK") || !strcmp(operation, "WHITE")) &&
      next.ledPercent != next.calibrationLedPercent) {
    next.hasBlack = next.hasWhite = next.hasEmpty = false;
    next.calibrationLedPercent = next.ledPercent;
  }
  if (!strcmp(operation, "CALREF") && argument) {
    if (!parseColorReferences(argument, next)) { colorAck(false, "CALIBRATION"); return; }
    next.hasEmpty = false;
    for (auto& entry : next.slots) entry.samples = 0;
  } else if (!strcmp(operation, "CALRESET") && !argument) {
    next.hasBlack = next.hasWhite = next.hasEmpty = false;
    for (auto& entry : next.slots) entry.samples = 0;
  } else if ((!strcmp(operation, "BLACK") || !strcmp(operation, "WHITE") || !strcmp(operation, "EMPTY")) && !argument) {
    if (!colorReferenceAvailable()) { colorAck(false, "UNSTABLE"); return; }
    if (!strcmp(operation, "EMPTY")) {
      if (!colorCalibrated(next)) { colorAck(false, "CALIBRATION"); return; }
      memcpy(next.empty, colorFiltered, sizeof(next.empty)); next.hasEmpty = true;
    } else {
      const bool white = !strcmp(operation, "WHITE");
      memcpy(white ? next.white : next.black, colorFiltered, sizeof(next.white));
      if (white) next.hasWhite = true; else next.hasBlack = true;
      if (next.hasBlack && next.hasWhite && !colorCalibrated(next)) { colorAck(false, "CALIBRATION"); return; }
      next.hasEmpty = false;
      for (auto& entry : next.slots) entry.samples = 0;
    }
  } else if (!strcmp(operation, "TRAIN") && slot >= 0) {
    auto& entry = next.slots[slot];
    if (!colorReferenceAvailable() || !colorCalibrated(next) || !next.hasEmpty || !colorPresent) {
      colorAck(false, "UNSTABLE"); return;
    }
    if (entry.samples >= 32) { colorAck(false, "SAMPLE_LIMIT"); return; }
    for (size_t c = 0; c < 3; ++c)
      entry.center[c] = uint8_t((unsigned(entry.center[c]) * entry.samples + colorRgb[c] + (entry.samples + 1) / 2) / (entry.samples + 1));
    ++entry.samples;
  } else if (!strcmp(operation, "RESET") && slot >= 0) {
    next.slots[slot].samples = 0;
  } else if (!strcmp(operation, "SAVE") && slot >= 0) {
    if (draftCount < 2 || !samePose(draft[0], draft[draftCount - 1])) { colorAck(false, "ORIGIN"); return; }
    auto& entry = next.slots[slot];
    memcpy(entry.poses, draft, draftCount * sizeof(Pose)); entry.count = uint8_t(draftCount);
  } else if (!strcmp(operation, "CLEAR") && slot >= 0) {
    next.slots[slot].count = 0;
  } else if (!strcmp(operation, "THRESH") && argument) {
    char* end = nullptr;
    const long value = strtol(argument, &end, 10);
    if (end == argument || *end || value < 10 || value > 80) { colorAck(false, "COMMAND"); return; }
    next.threshold = uint8_t(value);
  } else {
    colorAck(false, "COMMAND"); return;
  }
  if (!saveColorConfig(next)) { colorAck(false, "STORAGE"); return; }
  calculateColor(); colorMode = ColorMode::Manual; colorFault = "";
  colorAck(true, "SAVED");
}

// Host-owned presets are transferred into volatile memory, one validated step at a time.
bool sortNumber(const char* text, long minimum, long maximum, long& value) {
  if (!text || !*text) return false;
  char* end = nullptr;
  value = strtol(text, &end, 10);
  return end != text && !*end && value >= minimum && value <= maximum;
}
void sortAck(bool ok, const char* code) {
  Serial.printf("SORT_ACK %s %s\n", ok ? "OK" : "ERROR", code);
}
void handleSortCommand(const char* op) {
  if (!op) { sortAck(false, "COMMAND"); return; }
  const char* token = strtok(nullptr, " \t");
  if (!strcmp(op,"ARM")) {
    if (token || colorArmed() || colorMode == ColorMode::Testing || moving || playback != Playback::Idle || !motorsReady ||
        !colorHardware || !colorCalibrated(colors) || irPresent || irRaw) {
      sortAck(false,"NOT_READY"); return;
    }
    sorting = true; sortTesting = false; colorVision = true; sortVerified = false; colorMode = ColorMode::Waiting;
    colorFault = ""; colorLeaseAt = millis(); sortCount = sortReceived = 0;
    colorCandidateCount = 0; sortAck(true,"ARMED"); return;
  }
  if (!strcmp(op,"TESTBEGIN")) {
    long count;
    if (!sortNumber(token,2,MAX_POSES,count) || strtok(nullptr," \t") || colorArmed() ||
        colorMode == ColorMode::Testing || moving || playback != Playback::Idle || !motorsReady) {
      sortAck(false,"NOT_READY"); return;
    }
    sorting = true; sortTesting = true; colorVision = false; colorMode = ColorMode::Testing;
    colorFault = ""; colorLeaseAt = colorTicketAt = millis();
    if (++colorTicket == 0) ++colorTicket;
    sortCount = count; sortReceived = 0;
    sortAck(true,"TESTBEGIN"); return;
  }
  char* end = nullptr;
  const unsigned long ticket = token ? strtoul(token,&end,10) : 0;
  if (!sorting || !token || !end || *end || !ticket || ticket != colorTicket) {
    sortAck(false,"TICKET"); return;
  }
  if (!strcmp(op,"CONFIRM") && colorMode == ColorMode::WaitClear && !strtok(nullptr," \t")) {
    sortVerified = true; sortAck(true,"CONFIRMED"); return;
  }
  if ((!sortTesting && (colorMode != ColorMode::AwaitVision || !irPresent || !irRaw)) ||
      (sortTesting && (colorMode != ColorMode::Testing || playback != Playback::Idle)) || millis()-colorTicketAt >= SORT_TRANSFER_MS ||
      millis()-colorLeaseAt > COLOR_LEASE_MS) { sortAck(false,"STALE"); return; }
  if (!sortTesting && !strcmp(op,"DENY") && !strtok(nullptr," \t")) {
    colorMode = ColorMode::WaitClear; sortVerified = true; ++colorRejected;
    sortAck(true,"DENIED"); return;
  }
  if (!sortTesting && !strcmp(op,"BEGIN")) {
    long count;
    if (!sortNumber(strtok(nullptr," \t"),2,MAX_POSES,count) || strtok(nullptr," \t")) { sortAck(false,"COUNT"); return; }
    sortCount = count; sortReceived = 0; sortAck(true,"BEGIN"); return;
  }
  if (!strcmp(op,"STEP")) {
    long index, angle, dwell;
    Pose pose{};
    if (!sortCount || !sortNumber(strtok(nullptr," \t"),0,MAX_POSES-1,index) ||
        size_t(index) != sortReceived || sortReceived >= sortCount) { sortAck(false,"INDEX"); return; }
    for (size_t m=0; m<MOTOR_COUNT; ++m) {
      if (!sortNumber(strtok(nullptr," \t"),0,180,angle) || !validAngle(m,angle)) { sortAck(false,"ANGLE"); return; }
      pose.angles[m] = angle;
    }
    if (!sortNumber(strtok(nullptr," \t"),150,10000,dwell) || strtok(nullptr," \t")) { sortAck(false,"DWELL"); return; }
    sortPoses[sortReceived] = pose; sortDwells[sortReceived++] = dwell;
    sortAck(true,"STEP"); return;
  }
  if (!strcmp(op,"RUN") && !strtok(nullptr," \t")) {
    if (sortCount < 2 || sortReceived != sortCount || !samePose(currentPose,sortPoses[0]) ||
        !samePose(sortPoses[0],sortPoses[sortCount-1]) || !motorsReady || moving ||
        playback != Playback::Idle || (!sortTesting && !colorReferenceAvailable())) { sortAck(false,"ORIGIN"); return; }
    bool hasMovement = false;
    for (size_t i=1; i<sortCount; ++i) if (!samePose(sortPoses[i],sortPoses[0])) hasMovement = true;
    if (!hasMovement) { sortAck(false,"EMPTY_ROUTE"); return; }
    if (!sortTesting) {
      for (size_t c=0;c<3;++c) if (abs(int(colorRgb[c])-int(sortRgb[c]))>25) { sortAck(false,"COLOR_CHANGED"); return; }
      float relativeError = 0;
      for (size_t c=0;c<4;++c) {
        const float denominator = float(max(uint32_t(50), max(colorFiltered[c], sortRaw[c])));
        const float delta = float(colorDifference(colorFiltered[c], sortRaw[c])) / denominator;
        relativeError += delta * delta;
      }
      if (relativeError > 4 * 0.08f * 0.08f) { sortAck(false,"COLOR_CHANGED"); return; }
    }
    colorMode = sortTesting ? ColorMode::Testing : ColorMode::Running;
    playback = sortTesting ? Playback::ColorTest : Playback::ColorAuto;
    playbackPoses = sortPoses; playbackCount = sortCount; playbackIndex = 0;
    startMotion(sortPoses[0],millis()); sortAck(true,"RUNNING"); return;
  }
  sortAck(false,"COMMAND");
}
