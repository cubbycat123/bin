#include <Wire.h>
#include <VL53L1X.h>
#include <Preferences.h>

// Install "VL53L1X by Pololu" in Arduino IDE's Library Manager.
// Sensor VIN -> Heltec 3V3, GND -> GND, SDA -> pin 4, SCL -> pin 5.
// Leave XSHUT and GPIO1 unconnected for this one-sensor sketch.
// This uses USB Serial Monitor; it does not transmit by LoRa.

VL53L1X sensor;
Preferences settings;
bool sensorReady = false;
bool settingsReady = false;
float emptyCm = 0;
float fullCm = 0;

bool readDistance(float &cm) {
  const uint16_t mm = sensor.read();
  if (sensor.timeoutOccurred() ||
      sensor.ranging_data.range_status != VL53L1X::RangeValid) {
    return false;
  }
  cm = mm / 10.0f;
  return true;
}

bool averageDistance(float &cm) {
  float sum = 0;
  int validCount = 0;
  for (int i = 0; i < 8; ++i) {
    float reading;
    if (readDistance(reading)) {
      sum += reading;
      ++validCount;
    }
    delay(125);
  }
  if (validCount < 5) return false;
  cm = sum / validCount;
  return true;
}

void handleCommand(char command) {
  if (command != 'E' && command != 'e' &&
      command != 'F' && command != 'f' &&
      command != 'R' && command != 'r') return;

  if (command == 'R' || command == 'r') {
    emptyCm = 0;
    fullCm = 0;
    if (settingsReady) {
      settings.remove("empty");
      settings.remove("full");
    }
    Serial.println("Calibration cleared. Start with an empty bin and send E.");
    return;
  }

  if ((command == 'F' || command == 'f') && emptyCm <= 0) {
    Serial.println("Set the empty point first: empty the bin and send E.");
    return;
  }

  Serial.println("Hold the target still while I average 8 readings...");
  float measuredCm;
  if (!averageDistance(measuredCm)) {
    Serial.println("Could not calibrate: not enough valid distance readings.");
    return;
  }

  if (command == 'E' || command == 'e') {
    emptyCm = measuredCm;
    fullCm = 0; // A new empty point needs a new full point too.
    if (settingsReady) {
      settings.putFloat("empty", emptyCm);
      settings.remove("full");
    }
    Serial.print("EMPTY saved at ");
    Serial.print(emptyCm, 1);
    Serial.println(" cm. Put a flat object at your full line and send F.");
    return;
  }

  if (measuredCm >= emptyCm - 2.0f) {
    Serial.println("Full point must be at least 2 cm closer than the empty point.");
    return;
  }
  fullCm = measuredCm;
  if (settingsReady) settings.putFloat("full", fullCm);
  Serial.print("FULL saved at ");
  Serial.print(fullCm, 1);
  Serial.println(" cm. Fill percentage is now calibrated.");
}

void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("BINSENSE ONE-SENSOR CALIBRATION v2");
  Serial.println("If you see the old BinSense output, this sketch was not uploaded.");

  settingsReady = settings.begin("binsense", false);
  if (settingsReady) {
    emptyCm = settings.getFloat("empty", 0);
    fullCm = settings.getFloat("full", 0);
  } else {
    Serial.println("Warning: calibration will not survive a restart.");
  }

  Wire.begin(4, 5); // SDA, SCL
  Wire.setClock(100000);
  sensor.setTimeout(500);
  if (!sensor.init()) {
    Serial.println("Sensor not found. Unplug USB before checking the four wires.");
    return;
  }

  sensor.setDistanceMode(VL53L1X::Long);
  sensor.setMeasurementTimingBudget(100000);
  sensor.startContinuous(120);
  sensorReady = true;

  Serial.println("Empty bin: point sensor at the bottom, type E, click Send.");
  Serial.println("Full line: put a flat object there, type F, click Send.");
  Serial.println("Type R and click Send to erase calibration.");
  if (emptyCm > fullCm && fullCm > 0) {
    Serial.println("Saved calibration loaded.");
  }
}

void loop() {
  if (!sensorReady) {
    delay(1000);
    return;
  }

  while (Serial.available()) handleCommand((char)Serial.read());

  float cm;
  if (!readDistance(cm)) {
    Serial.print("No valid distance (status ");
    Serial.print((int)sensor.ranging_data.range_status);
    Serial.println(")");
  } else {
    Serial.print("Distance: ");
    Serial.print(cm, 1);
    Serial.print(" cm");
    if (emptyCm > fullCm && fullCm > 0) {
      float fill = 100.0f * (emptyCm - cm) / (emptyCm - fullCm);
      fill = constrain(fill, 0.0f, 100.0f);
      Serial.print(" | Fill: ");
      Serial.print(fill, 0);
      Serial.print("%");
    }
    Serial.println();
  }
  delay(250);
}

