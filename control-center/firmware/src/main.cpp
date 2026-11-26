#include <Arduino.h>
#include <ArduinoJson.h>
#include <ESP32Servo.h>
#include <WebSocketsServer.h>
#include <WiFi.h>
#include "secrets.h"

// Historical hardware mapping. Do not change without a reviewed wiring change.
constexpr int BASE_PIN = 13;
constexpr int ARM_PIN = 12;
constexpr int IR_ANALOG_PIN = 34;
constexpr int IR_DIGITAL_PIN = 35;

// Physical behavior supplied by the project owner. ARM_DOWN=190 is sent to
// ESP32Servo exactly as in the reference sketch; the library may clamp it.
constexpr int BASE_START = 0;
constexpr int BASE_END = 180;
constexpr int ARM_UP = 20;
constexpr int ARM_DOWN = 190;
constexpr uint32_t MOVE_DURATION_MS = 500;
constexpr uint32_t UPDATE_INTERVAL_MS = 20;
constexpr uint32_t TELEMETRY_INTERVAL_MS = 100;
constexpr int DETECTED_STATE = LOW;
constexpr uint32_t DETECTION_TIME_MS = 30;
constexpr uint32_t RELEASE_TIME_MS = 200;
constexpr uint32_t STARTUP_DELAY_MS = 2000;

enum class RobotState { BOOTING, IDLE, RUNNING, WAITING_FOR_SENSOR_CLEAR, FAULT };
enum class Mode { AUTOMATIC, MANUAL };
enum class ServoId { BASE, ARM };

struct ServoLimits {
  int minAngle;
  int maxAngle;
  int safeAngle;
  int minPulseUs;
  int maxPulseUs;
};

struct Motion {
  bool active = false;
  ServoId servo = ServoId::BASE;
  float from = 0;
  float to = 0;
  uint32_t startedAt = 0;
  uint32_t durationMs = MOVE_DURATION_MS;
  String commandId;
};

struct CycleStep {
  bool movement;
  ServoId servo;
  int target;
  uint32_t durationMs;
};

// This table preserves the supplied 12-stage movement order and timings.
const CycleStep CYCLE[] = {
  {true, ServoId::BASE, BASE_END, 500}, {false, ServoId::BASE, 0, 200},
  {true, ServoId::ARM, ARM_DOWN, 500}, {false, ServoId::ARM, 0, 200},
  {true, ServoId::ARM, ARM_UP, 500}, {false, ServoId::ARM, 0, 200},
  {true, ServoId::BASE, BASE_START, 500}, {false, ServoId::BASE, 0, 200},
  {true, ServoId::ARM, ARM_DOWN, 500}, {false, ServoId::ARM, 0, 200},
  {true, ServoId::ARM, ARM_UP, 500}, {false, ServoId::ARM, 0, 500},
};

Servo baseServo;
Servo armServo;
WebSocketsServer ws(81);
ServoLimits baseLimits{0, 180, 0, 1000, 2000};
ServoLimits armLimits{20, 180, 20, 1000, 2000}; // Manual safety range; automatic code still requests 190.
Motion motion;
RobotState robotState = RobotState::BOOTING;
Mode operatingMode = Mode::AUTOMATIC;
float baseCommanded = BASE_START;
float armCommanded = ARM_UP + 100;
uint32_t sequenceNumber = 0;
uint32_t eventSequence = 0;
uint32_t cycleCount = 0;
uint32_t lastCycleDurationMs = 0;
uint32_t cycleStartedAt = 0;
uint32_t stepStartedAt = 0;
uint32_t lastTickAt = 0;
uint32_t lastTelemetryAt = 0;
uint32_t lastMotionCommandAt = 0;
size_t cycleStep = 0;
bool rawDetected = false;
bool filteredDetected = false;
bool lastRawDetected = false;
bool readyForDetection = false;
uint32_t sensorStateChangedAt = 0;
int analogRaw = 0;
uint32_t bootStartedAt = 0;
bool wifiConnectedAnnounced = false;

const char* stateName() {
  switch (robotState) {
    case RobotState::BOOTING: return "BOOTING";
    case RobotState::IDLE: return "IDLE";
    case RobotState::RUNNING: return "RUNNING";
    case RobotState::WAITING_FOR_SENSOR_CLEAR: return "WAITING_FOR_SENSOR_CLEAR";
    case RobotState::FAULT: return "FAULT";
  }
  return "FAULT";
}

void broadcastDocument(JsonDocument& document) {
  String output;
  serializeJson(document, output);
  ws.broadcastTXT(output);
}

void sendEvent(const char* severity, const char* category, const char* code, const char* message) {
  JsonDocument doc;
  doc["type"] = "EVENT";
  doc["schemaVersion"] = "1.0";
  doc["sequence"] = ++eventSequence;
  doc["uptimeMs"] = millis();
  JsonObject data = doc["data"].to<JsonObject>();
  data["severity"] = severity;
  data["category"] = category;
  data["code"] = code;
  data["message"] = message;
  broadcastDocument(doc);
}

void sendCommandResult(uint8_t client, const String& id, const char* status, const char* reason = nullptr) {
  JsonDocument doc;
  doc["type"] = "COMMAND_RESULT";
  doc["schemaVersion"] = "1.0";
  doc["sequence"] = ++sequenceNumber;
  JsonObject data = doc["data"].to<JsonObject>();
  data["commandId"] = id;
  data["status"] = status;
  data["uptimeMs"] = millis();
  if (reason) data["reason"] = reason;
  String output;
  serializeJson(doc, output);
  ws.sendTXT(client, output);
}

int clampToCalibration(ServoId id, int requested) {
  const ServoLimits& limits = id == ServoId::BASE ? baseLimits : armLimits;
  return constrain(requested, limits.minAngle, limits.maxAngle);
}

float smootherstep(float t) {
  t = constrain(t, 0.0f, 1.0f);
  return t * t * t * (t * (t * 6.0f - 15.0f) + 10.0f);
}

void startMotion(ServoId id, int requested, uint32_t durationMs, const String& commandId = "", bool enforceCalibration = true) {
  // Interactive commands are bounded by the manual calibration. Automatic
  // cycle targets preserve the exact historical sketch, including ARM_DOWN=190.
  const int target = enforceCalibration ? clampToCalibration(id, requested) : requested;
  // Assign each field explicitly. The ESP32 Arduino toolchain builds as
  // GNU++11, where this struct (it has default member initializers and a
  // String) cannot be assigned from a braced initializer list.
  motion.active = true;
  motion.servo = id;
  motion.from = id == ServoId::BASE ? baseCommanded : armCommanded;
  motion.to = static_cast<float>(target);
  motion.startedAt = millis();
  motion.durationMs = durationMs;
  motion.commandId = commandId;
}

void updateMotion(uint32_t now) {
  if (!motion.active) return;
  const float elapsed = static_cast<float>(now - motion.startedAt) / motion.durationMs;
  const float position = motion.from + (motion.to - motion.from) * smootherstep(elapsed);
  if (motion.servo == ServoId::BASE) {
    baseCommanded = position;
    baseServo.write(static_cast<int>(round(position)));
  } else {
    armCommanded = position;
    armServo.write(static_cast<int>(round(position)));
  }
  if (elapsed >= 1.0f) {
    motion.active = false;
    // Completion means the firmware finished issuing the PWM trajectory. With
    // no feedback sensor it does not prove the mechanism reached the position.
    if (!motion.commandId.isEmpty()) {
      JsonDocument doc;
      doc["type"] = "COMMAND_RESULT";
      doc["schemaVersion"] = "1.0";
      doc["sequence"] = ++sequenceNumber;
      JsonObject data = doc["data"].to<JsonObject>();
      data["commandId"] = motion.commandId;
      data["status"] = "COMPLETED";
      data["uptimeMs"] = now;
      broadcastDocument(doc);
    }
  }
}

void beginCycleStep(uint32_t now) {
  stepStartedAt = now;
  const CycleStep& step = CYCLE[cycleStep];
  if (step.movement) startMotion(step.servo, step.target, step.durationMs, "", false);
}

void startCycle(uint32_t now) {
  robotState = RobotState::RUNNING;
  cycleStep = 0;
  cycleStartedAt = now;
  beginCycleStep(now);
  sendEvent("INFO", "MOTION", "CYCLE_STARTED", "Automatic cycle started");
}

void updateCycle(uint32_t now) {
  if (robotState != RobotState::RUNNING) return;
  const CycleStep& step = CYCLE[cycleStep];
  const bool complete = step.movement ? !motion.active : now - stepStartedAt >= step.durationMs;
  if (!complete) return;
  cycleStep++;
  if (cycleStep >= sizeof(CYCLE) / sizeof(CYCLE[0])) {
    lastCycleDurationMs = now - cycleStartedAt;
    cycleCount++;
    // The blocking reference sketch samples the digital input again only after
    // the complete cycle. Re-seeding the filter here preserves that behavior.
    analogRaw = analogRead(IR_ANALOG_PIN);
    rawDetected = digitalRead(IR_DIGITAL_PIN) == DETECTED_STATE;
    lastRawDetected = rawDetected;
    filteredDetected = rawDetected;
    sensorStateChangedAt = now;
    readyForDetection = false;
    robotState = RobotState::WAITING_FOR_SENSOR_CLEAR;
    sendEvent("INFO", "MOTION", "CYCLE_COMPLETED", "Automatic cycle completed; waiting for sensor clear");
    return;
  }
  beginCycleStep(now);
}

void updateSensor(uint32_t now) {
  analogRaw = analogRead(IR_ANALOG_PIN);
  rawDetected = digitalRead(IR_DIGITAL_PIN) == DETECTED_STATE;

  // The reference implementation does not sample/filter during its blocking
  // movement. We still expose the live raw value, but defer filter state
  // changes until the cycle has completed.
  if (robotState == RobotState::RUNNING || robotState == RobotState::BOOTING) return;

  if (rawDetected != lastRawDetected) {
    lastRawDetected = rawDetected;
    sensorStateChangedAt = now;
  }

  const uint32_t requiredTime = rawDetected ? DETECTION_TIME_MS : RELEASE_TIME_MS;
  if (rawDetected != filteredDetected && now - sensorStateChangedAt >= requiredTime) {
    filteredDetected = rawDetected;
    sendEvent("INFO", "SENSOR", filteredDetected ? "OBJECT_DETECTED" : "SENSOR_CLEAR",
              filteredDetected ? "Infrared detection confirmed" : "Infrared sensor clear confirmed");
  }

  if (!filteredDetected && now - sensorStateChangedAt >= RELEASE_TIME_MS) {
    readyForDetection = true;
    if (robotState == RobotState::WAITING_FOR_SENSOR_CLEAR) robotState = RobotState::IDLE;
  }

  if (filteredDetected && readyForDetection && robotState == RobotState::IDLE && operatingMode == Mode::AUTOMATIC) {
    readyForDetection = false;
    startCycle(now);
  }
}

void updateWifiStatus() {
  const bool connected = WiFi.status() == WL_CONNECTED;
  if (connected && !wifiConnectedAnnounced) {
    wifiConnectedAnnounced = true;
    const String ip = WiFi.localIP().toString();
    Serial.printf("Wi-Fi connected. ESP32 IP: %s, WebSocket: ws://%s:81\n", ip.c_str(), ip.c_str());
    sendEvent("INFO", "CONNECTION", "WIFI_CONNECTED", "ESP32 connected to Wi-Fi");
  } else if (!connected && wifiConnectedAnnounced) {
    wifiConnectedAnnounced = false;
    Serial.println("Wi-Fi disconnected; autonomous sensor and motion logic remains active.");
  }
}

void sendTelemetry() {
  JsonDocument doc;
  doc["type"] = "TELEMETRY";
  doc["schemaVersion"] = "1.0";
  doc["sequence"] = ++sequenceNumber;
  JsonObject data = doc["data"].to<JsonObject>();
  data["deviceId"] = DEVICE_ID;
  data["firmwareVersion"] = "rcc-hardware-1.1.0";
  data["robotState"] = stateName();
  data["operatingMode"] = operatingMode == Mode::AUTOMATIC ? "AUTOMATIC" : "MANUAL";
  data["uptimeMs"] = millis();
  data["heapFreeBytes"] = ESP.getFreeHeap();
  data["wifiRssiDbm"] = WiFi.RSSI();
  JsonObject sensor = data["sensor"].to<JsonObject>();
  sensor["analogRaw"] = analogRaw;
  sensor["digitalDetected"] = rawDetected;
  sensor["filteredDetected"] = filteredDetected;
  JsonObject servos = data["servos"].to<JsonObject>();
  servos["base"]["gpio"] = BASE_PIN;
  servos["base"]["targetAngle"] = motion.active && motion.servo == ServoId::BASE ? motion.to : baseCommanded;
  servos["base"]["commandedAngle"] = baseCommanded;
  servos["base"]["calibratedMin"] = baseLimits.minAngle;
  servos["base"]["calibratedMax"] = baseLimits.maxAngle;
  servos["base"]["pulseMinUs"] = baseLimits.minPulseUs;
  servos["base"]["pulseMaxUs"] = baseLimits.maxPulseUs;
  servos["base"]["movementDurationMs"] = motion.active && motion.servo == ServoId::BASE ? motion.durationMs : 0;
  servos["base"]["moving"] = motion.active && motion.servo == ServoId::BASE;
  servos["arm"]["gpio"] = ARM_PIN;
  servos["arm"]["targetAngle"] = motion.active && motion.servo == ServoId::ARM ? motion.to : armCommanded;
  servos["arm"]["commandedAngle"] = armCommanded;
  servos["arm"]["calibratedMin"] = armLimits.minAngle;
  servos["arm"]["calibratedMax"] = armLimits.maxAngle;
  servos["arm"]["pulseMinUs"] = armLimits.minPulseUs;
  servos["arm"]["pulseMaxUs"] = armLimits.maxPulseUs;
  servos["arm"]["movementDurationMs"] = motion.active && motion.servo == ServoId::ARM ? motion.durationMs : 0;
  servos["arm"]["moving"] = motion.active && motion.servo == ServoId::ARM;
  JsonObject cycle = data["cycle"].to<JsonObject>();
  cycle["activeStep"] = robotState == RobotState::RUNNING ? static_cast<int>(cycleStep + 1) : -1;
  cycle["totalCount"] = cycleCount;
  cycle["lastDurationMs"] = lastCycleDurationMs;
  broadcastDocument(doc);
}

void handleCommand(uint8_t client, uint8_t* payload, size_t length) {
  JsonDocument doc;
  if (deserializeJson(doc, payload, length)) return sendCommandResult(client, "unknown", "REJECTED", "Invalid JSON");
  const String id = doc["commandId"] | "unknown";
  // ArduinoJson 7 proxies are deliberately non-copyable. Convert the value
  // before comparing it instead of invoking an operator on the proxy.
  const bool dangerousMotionConfirmed = doc["confirmDangerousMotion"].as<bool>();
  if (!dangerousMotionConfirmed) return sendCommandResult(client, id, "REJECTED", "Explicit motion confirmation required");
  const String type = doc["type"] | "";
  if (robotState == RobotState::FAULT) return sendCommandResult(client, id, "REJECTED", "Device is in FAULT");
  if (type == "SET_MODE") {
    if (robotState == RobotState::RUNNING) return sendCommandResult(client, id, "REJECTED", "Cycle is running");
    operatingMode = String(doc["mode"] | "") == "MANUAL" ? Mode::MANUAL : Mode::AUTOMATIC;
    return sendCommandResult(client, id, "COMPLETED");
  }
  if (type != "MOVE_SERVO") return sendCommandResult(client, id, "REJECTED", "Unsupported command");
  if (operatingMode != Mode::MANUAL || robotState != RobotState::IDLE || motion.active) return sendCommandResult(client, id, "REJECTED", "Manual motion is interlocked");
  if (millis() - lastMotionCommandAt < 250) return sendCommandResult(client, id, "REJECTED", "Motion rate limit exceeded");
  const String servoName = doc["servo"] | "";
  const ServoId servoId = servoName == "base" ? ServoId::BASE : ServoId::ARM;
  const int requested = doc["targetAngle"] | -1;
  const ServoLimits& limits = servoId == ServoId::BASE ? baseLimits : armLimits;
  if (requested < limits.minAngle || requested > limits.maxAngle) return sendCommandResult(client, id, "REJECTED", "Target outside calibrated limits");
  const uint32_t duration = constrain(static_cast<uint32_t>(doc["durationMs"] | 500), 100UL, 10000UL);
  lastMotionCommandAt = millis();
  sendCommandResult(client, id, "ACCEPTED");
  sendCommandResult(client, id, "EXECUTING");
  startMotion(servoId, requested, duration, id);
}

void websocketEvent(uint8_t client, WStype_t type, uint8_t* payload, size_t length) {
  if (type == WStype_TEXT) handleCommand(client, payload, length);
  if (type == WStype_CONNECTED) sendEvent("INFO", "CONNECTION", "BACKEND_CONNECTED", "A WebSocket client connected");
  if (type == WStype_DISCONNECTED) sendEvent("WARNING", "CONNECTION", "BACKEND_DISCONNECTED", "A WebSocket client disconnected; autonomous logic remains active");
}

void setup() {
  Serial.begin(115200);
  pinMode(IR_ANALOG_PIN, INPUT);
  pinMode(IR_DIGITAL_PIN, INPUT);
  baseServo.setPeriodHertz(50);
  armServo.setPeriodHertz(50);
  baseServo.attach(BASE_PIN, baseLimits.minPulseUs, baseLimits.maxPulseUs);
  armServo.attach(ARM_PIN, armLimits.minPulseUs, armLimits.maxPulseUs);
  baseServo.write(BASE_START);
  armServo.write(ARM_UP + 100);
  WiFi.mode(WIFI_STA);

#if USE_STATIC_IP
  IPAddress staticIp;
  IPAddress gateway;
  IPAddress subnet;
  IPAddress primaryDns;
  IPAddress secondaryDns;
  const bool networkConfigurationValid =
      staticIp.fromString(STATIC_IP) &&
      gateway.fromString(GATEWAY_IP) &&
      subnet.fromString(SUBNET_MASK) &&
      primaryDns.fromString(PRIMARY_DNS) &&
      secondaryDns.fromString(SECONDARY_DNS);
  if (!networkConfigurationValid) {
    Serial.println("Invalid static IPv4 configuration; Wi-Fi startup aborted.");
    robotState = RobotState::FAULT;
    return;
  }
  if (!WiFi.config(staticIp, gateway, subnet, primaryDns, secondaryDns)) {
    Serial.println("Failed to apply the static IPv4 configuration.");
    robotState = RobotState::FAULT;
    return;
  }
  Serial.printf("Static IPv4 configured: %s/24, gateway %s\n", STATIC_IP, GATEWAY_IP);
#endif

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.printf("Connecting to Wi-Fi SSID '%s'\n", WIFI_SSID);
  ws.begin();
  ws.onEvent(websocketEvent);
  bootStartedAt = millis();
}

void loop() {
  ws.loop();
  const uint32_t now = millis();
  updateWifiStatus();
  if (robotState == RobotState::BOOTING && now - bootStartedAt >= STARTUP_DELAY_MS) {
    analogRaw = analogRead(IR_ANALOG_PIN);
    rawDetected = digitalRead(IR_DIGITAL_PIN) == DETECTED_STATE;
    lastRawDetected = rawDetected;
    filteredDetected = rawDetected;
    sensorStateChangedAt = now;
    readyForDetection = false;
    robotState = RobotState::WAITING_FOR_SENSOR_CLEAR;
    Serial.println("Robot ready. Waiting for object...");
    sendEvent("INFO", "DEVICE", "ROBOT_READY", "Robot ready and waiting for a clear sensor before detection");
  }
  if (now - lastTickAt >= UPDATE_INTERVAL_MS) {
    lastTickAt = now;
    updateSensor(now);
    updateMotion(now);
    updateCycle(now);
  }
  if (now - lastTelemetryAt >= TELEMETRY_INTERVAL_MS) {
    lastTelemetryAt = now;
    sendTelemetry();
  }
}
