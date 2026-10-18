#include <Wire.h>
#include <VL53L1X.h>

// Arduino IDE: install "VL53L1X by Pololu" in Library Manager, then
// select the Heltec WiFi LoRa 32 V3 board and its COM port before uploading.
// Uploading replaces the program currently on this Heltec.
// One sensor -> USB Serial Monitor. This test does not transmit by LoRa.
// The four connections for this standalone test:
// Sensor VIN -> Heltec 3V3
// Sensor GND -> Heltec GND
// Sensor SDA -> Heltec pin 4
// Sensor SCL -> Heltec pin 5
// Sensor XSHUT and GPIO1 are not connected.
constexpr int SENSOR_SDA_PIN = 4;
constexpr int SENSOR_SCL_PIN = 5;

VL53L1X sensor;
bool sensorReady = false;

void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("BinSense one-sensor test");

  Wire.begin(SENSOR_SDA_PIN, SENSOR_SCL_PIN);
  Wire.setClock(100000);

  // A single VL53L1X normally answers at I2C address 0x29.
  Wire.beginTransmission(0x29);
  if (Wire.endTransmission() != 0) {
    Serial.println("Sensor not found. Check 3V3, GND, SDA, and SCL. Unplug USB before moving wires.");
    return;
  }

  sensor.setTimeout(500);
  if (!sensor.init()) {
    Serial.println("Sensor found, but initialization failed.");
    return;
  }

  sensor.setDistanceMode(VL53L1X::Long);
  sensor.setMeasurementTimingBudget(100000);
  sensor.startContinuous(120);
  sensorReady = true;
  Serial.println("Ready. Hold a flat target in front of the sensor.");
}

void loop() {
  if (!sensorReady) {
    delay(1000);
    return;
  }

  const uint16_t millimeters = sensor.read();
  if (sensor.timeoutOccurred()) {
    Serial.println("No reading (timeout)");
  } else if (sensor.ranging_data.range_status != VL53L1X::RangeValid) {
    Serial.print("No valid distance: ");
    Serial.println(VL53L1X::rangeStatusToString(sensor.ranging_data.range_status));
  } else {
    Serial.print("Distance: ");
    Serial.print(millimeters / 10.0, 1);
    Serial.println(" cm");
  }
  delay(150);
}

