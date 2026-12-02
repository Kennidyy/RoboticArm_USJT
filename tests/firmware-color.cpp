// Host test of the actual color logic; hardware I/O and motor motion are stubs.
#include <algorithm>
#include <cassert>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
using std::min;
using std::max;
constexpr size_t MOTOR_COUNT = 4, MAX_POSES = 32;
constexpr int HIGH = 1, LOW = 0, INPUT = 0, OUTPUT = 1;
uint32_t ledDuty;
bool ledcAttach(int pin, uint32_t hz, int bits) { return pin == 23 && hz == 5000 && bits == 8; }
bool ledcWrite(int pin, uint32_t duty) { assert(pin == 23 && duty <= 255); ledDuty = duty; return true; }
void pinMode(int, int) {}
void digitalWrite(int, int) {}
int irInput = HIGH;
int digitalRead(int) { return irInput; }
int analogRead(int) { return 0; }
int constrain(int value, int lo, int hi) { return std::clamp(value, lo, hi); }
uint32_t clockMs = 0;
uint32_t millis() { return clockMs; }
uint32_t micros() { return clockMs * 1000; }
struct Pose { uint8_t angles[MOTOR_COUNT]; };
Pose currentPose{{90,90,90,90}}, draft[MAX_POSES]{};
size_t draftCount = 0;
enum class Playback { Idle, Once, Loop, ColorAuto, ColorTest };
Playback playback = Playback::Idle;
const Pose* playbackPoses = nullptr;
size_t playbackCount = 0, playbackIndex = 0;
bool moving = false, motorsReady = true, storageReady = true;
bool validAngle(size_t motor, long value) {
  const int low[] = {0,15,0,80}, high[] = {180,180,180,100};
  return value >= low[motor] && value <= high[motor];
}
void stopMotion() { moving = false; playback = Playback::Idle; }
void startMotion(const Pose&, uint32_t) { moving = true; }
struct Storage {
  std::string bytes;
  bool isKey(const char*) { return !bytes.empty(); }
  size_t getBytesLength(const char*) { return bytes.size(); }
  size_t getBytes(const char*, void* dest, size_t n) { memcpy(dest, bytes.data(), n); return n; }
  size_t putBytes(const char*, const void* src, size_t n) { bytes.assign(static_cast<const char*>(src), n); return n; }
} storage;
struct SerialStub {
  template<typename... Args> void printf(const char*, Args...) {}
  void println(const char*) {}
} Serial;
#include "../presets/ColorSensor.h"

void command(const char* text) {
  char buffer[64]; strcpy(buffer, text);
  handleColorCommand(strtok(buffer, " "));
}
void sortCommand(const char* text) {
  char buffer[128]; strcpy(buffer, text);
  handleSortCommand(strtok(buffer, " "));
}
void sortTicket(const char* op, const char* args = "") {
  char buffer[128];
  snprintf(buffer,sizeof(buffer),"%s %lu %s",op,(unsigned long)colorTicket,args);
  sortCommand(buffer);
}
void scan(uint32_t r, uint32_t g, uint32_t b, uint32_t clear, int times = 6) {
  for (int i=0; i<times; ++i) {
    colorRaw[0]=r; colorRaw[1]=g; colorRaw[2]=b; colorRaw[3]=clear;
    clockMs += 4 * (COLOR_WINDOW_US + COLOR_SETTLE_US) / 1000; finishColorScan();
  }
}
int main() {
  setupColor();
  scan(100,100,100,100); command("BLACK"); assert(colors.hasBlack);
  scan(1100,1100,1100,1100); command("WHITE"); assert(colorCalibrated(colors));
  scan(200,200,200,200); command("EMPTY"); assert(colors.hasEmpty && !colorPresent);
  scan(1000,200,200,600); command("TRAIN 1"); assert(colors.slots[0].samples == 1);
  scan(200,1000,200,600); command("TRAIN 2"); assert(colors.slots[1].samples == 1);
  draftCount = 2; draft[0] = currentPose; draft[1] = Pose{{80,90,90,90}};
  command("SAVE 1"); assert(colors.slots[0].count == 0);
  draft[1] = currentPose; command("SAVE 1"); assert(colors.slots[0].count == 2);
  scan(200,200,200,200); command("START"); assert(colorMode == ColorMode::Waiting);
  scan(1000,200,200,600); assert(colorMode == ColorMode::Running && colorActiveSlot == 0);
  stopMotion(); finishColorPlayback(true); assert(colorCompleted[0] == 1);
  scan(1000,200,200,600); assert(colorMode == ColorMode::WaitClear && colorCompleted[0] == 1);
  scan(200,200,200,200); assert(colorMode == ColorMode::Waiting);
  scan(200,1000,200,600); assert(colorRejected == 1 && colorMode == ColorMode::WaitClear);
  scan(200,1000,200,600); assert(colorRejected == 1);
  scan(200,200,200,200); scan(200,200,1000,600); assert(colorRejected == 2);
  scan(200,200,200,200); scan(1000,200,200,600);
  assert(colorMode == ColorMode::Running);
  command("STOP"); assert(colorMode == ColorMode::Manual && !moving && colorAborted == 1);
  scan(200,200,200,200); command("START"); assert(colorArmed());
  clockMs += COLOR_LEASE_MS + 1; updateColor();
  assert(colorMode == ColorMode::Fault && !strcmp(colorFault,"USB_TIMEOUT"));
  scan(200,200,200,200); command("START"); scan(0,0,0,0,1);
  assert(colorMode == ColorMode::Fault && !strcmp(colorFault,"NO_SIGNAL"));
  // Gated mode waits for a new, matching ticket and never starts on denial.
  scan(200,200,200,200); command("STARTVISION");
  scan(1000,200,200,600);
  assert(colorMode == ColorMode::AwaitVision && !moving && colorVision);
  const auto firstTicket = colorTicket;
  char grant[64]; snprintf(grant,sizeof(grant),"GRANT %lu 2",(unsigned long)firstTicket);
  command(grant); assert(colorMode == ColorMode::AwaitVision && !moving);
  snprintf(grant,sizeof(grant),"DENY %lu 1",(unsigned long)firstTicket);
  command(grant); assert(colorMode == ColorMode::WaitClear && !moving);
  scan(200,200,200,200); scan(1000,200,200,600);
  assert(colorMode == ColorMode::AwaitVision && colorTicket != firstTicket);
  snprintf(grant,sizeof(grant),"GRANT %lu 1",(unsigned long)firstTicket);
  command(grant); assert(colorMode == ColorMode::AwaitVision && !moving);
  showColorStatus();
  snprintf(grant,sizeof(grant),"GRANT %lu 1",(unsigned long)colorTicket);
  command(grant); assert(colorMode == ColorMode::Running && moving);
  command(grant); assert(colorMode == ColorMode::Running);
  stopMotion(); finishColorPlayback(true);
  scan(200,200,200,200); scan(1000,200,200,600);
  assert(colorMode == ColorMode::AwaitVision);
  for (int i=0; i<25; ++i) { scan(1000,200,200,600,1); showColorStatus(); }
  assert(colorMode == ColorMode::WaitClear && !moving);
  command("STOP");
  scan(200,200,200,200); command("STARTVISION"); scan(1000,200,200,600);
  assert(colorMode == ColorMode::AwaitVision);
  scan(200,1000,200,600);
  assert(colorMode == ColorMode::WaitClear && !moving);
  command("STOP");
  colors = {}; loadColorConfig(); assert(colors.slots[0].count == 2 && colors.slots[0].samples == 1);
  command("CALRESET"); assert(!colors.hasBlack && !colors.hasWhite && !colors.hasEmpty);
  assert(colors.slots[0].count == 2 && !colors.slots[0].samples);
  // The new mode requires IR presence and an explicitly transferred, closed route.
  scan(100,100,100,100); command("BLACK");
  scan(1100,1100,1100,1100); command("WHITE");
  sortCommand("ARM"); assert(sorting && colorMode == ColorMode::Waiting);
  scan(1000,200,200,600);
  assert(colorMode == ColorMode::Waiting && !moving);
  irInput = LOW; updateIr();
  clockMs += IR_DEBOUNCE_MS - 1; updateIr();
  assert(!irPresent && colorMode == ColorMode::Waiting);
  ++clockMs; updateIr(); assert(irPresent && colorMode == ColorMode::Detecting);
  scan(1000,200,200,600); showColorStatus();
  assert(colorMode == ColorMode::AwaitVision && !moving);
  sortCommand("BEGIN 0 3"); assert(sortCount == 0);
  sortTicket("BEGIN","3"); assert(sortCount == 3);
  sortTicket("STEP","1 90 90 90 90 150"); assert(sortReceived == 0);
  sortTicket("STEP","0 90 90 90 79 150"); assert(sortReceived == 0);
  sortTicket("STEP","0 90 90 90 90 150");
  sortTicket("RUN"); assert(!moving && sortReceived == 1);
  sortTicket("STEP","1 80 90 90 90 300");
  sortTicket("STEP","2 90 90 90 90 150");
  assert(sortReceived == 3);
  sortTicket("RUN"); assert(moving && colorMode == ColorMode::Running && playbackPause() == 150);
  stopMotion(); finishColorPlayback(true); assert(colorMode == ColorMode::WaitClear);
  irInput = HIGH; updateIr(); clockMs += IR_DEBOUNCE_MS; updateIr(); advanceSorting();
  assert(colorMode == ColorMode::WaitClear);
  sortTicket("CONFIRM"); advanceSorting(); assert(colorMode == ColorMode::Waiting);
  irInput = LOW; updateIr(); clockMs += IR_DEBOUNCE_MS; updateIr();
  scan(200,1000,200,600); showColorStatus();
  assert(colorMode == ColorMode::AwaitVision);
  sortTicket("DENY"); assert(colorMode == ColorMode::WaitClear && !moving);
  command("STOP"); assert(!sorting && colorMode == ColorMode::Manual);
  irInput = HIGH; updateIr(); clockMs += IR_DEBOUNCE_MS; updateIr();
  sortCommand("ARM"); assert(colorMode == ColorMode::Waiting);
  clockMs += COLOR_LEASE_MS + 1; updateColor();
  assert(!sorting && colorMode == ColorMode::Fault && !moving);
  // An older profile stores just the prefix, including the trained routes.
  command("STOP");
  storage.bytes.resize(offsetof(ColorConfig, ledPercent));
  colors = {}; loadColorConfig();
  assert(colors.ledPercent == 100 && colorCalibrated(colors) && colors.slots[0].count == 2);
  assert(ledDuty == 255);
  command("LED 0"); assert(ledDuty == 0 && !colorCalibrated(colors) && !colorStable);
  command("LED 50"); assert(ledDuty == 128 && colors.ledPercent == 50);
  command("LED 101"); command("LED -1"); command("LED bad"); command("LED 80 extra");
  assert(ledDuty == 128);
  moving = true; command("LED 0"); moving = false; assert(ledDuty == 128);
  colorMode = ColorMode::Waiting; command("LED 0"); command("STOP"); assert(ledDuty == 128);
  colors = {}; setupColor(); assert(ledDuty == 128 && colors.ledPercent == 50);
  storageReady = false; command("LED 20"); storageReady = true;
  assert(ledDuty == 128 && colors.ledPercent == 50);
  command("LED 100"); assert(colorCalibrated(colors) && ledDuty == 255);
  command("LED 40"); scan(100,100,100,100); command("BLACK");
  assert(colors.hasBlack && !colors.hasWhite && !colorCalibrated(colors));
  scan(1100,1100,1100,1100); command("WHITE"); assert(colorCalibrated(colors));
  // White balance corrects unequal response across the three filters.
  command("CALRESET");
  scan(100,150,250,300); command("BLACK");
  scan(500,750,1450,2100); command("WHITE");
  assert(colorCalibrated(colors));
  assert(colorRgb[0] == 255 && colorRgb[1] == 255 && colorRgb[2] == 255);
  scan(300,450,850,1200);
  assert(colorRgb[0] == 127 && colorRgb[1] == 127 && colorRgb[2] == 127);
  scan(305,455,855,1205,1);
  assert(colorStable && colorFiltered[0] == 300);
  scan(100,150,250,300,1);
  assert(!colorStable && colorFiltered[0] == 100);
  scan(0,0,0,0,1); assert(!colorValid && !colorStable);
  scan(500,750,1450,2100,2); assert(!colorStable);
  scan(500,750,1450,2100,1); assert(colorStable && colorRgb[2] == 255);
  command("CALREF 2611,2835,3875,9348,14720,15768,21586,52690");
  assert(colorCalibrated(colors) && !colors.hasEmpty && colors.calibrationLedPercent == 40);
  scan(2611,2835,3875,9348); assert(colorRgb[0] == 0 && colorRgb[1] == 0 && colorRgb[2] == 0);
  scan(14720,15768,21586,52690); assert(colorRgb[0] == 255 && colorRgb[1] == 255 && colorRgb[2] == 255);
  scan(2811,3611,4098,10245); assert(colorRgb[0] == 4 && colorRgb[1] == 15 && colorRgb[2] == 3);
  command("CALREF 100,100,100,100,1,2,3,4"); assert(colors.black[0] == 2611 && colors.white[0] == 14720);
  command("CALREF 1,2,3,4,500,600,700"); assert(colors.black[0] == 2611);
  command("CALREF 1,2,3,4,500,600,700,800,900"); assert(colors.black[0] == 2611);
  puts("Firmware color state machine, white balance, median and LED brightness: PASS");
}
