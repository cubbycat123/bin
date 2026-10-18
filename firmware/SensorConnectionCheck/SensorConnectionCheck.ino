#include <Wire.h>

// Heltec WiFi LoRa 32 V3 + one I2C distance sensor.
// This checks whether anything answers on GPIO4/GPIO5, in either order.
// It does not change the sensor or its calibration.

bool readModelByte(uint8_t reg, uint8_t &value) {
  Wire.beginTransmission(0x29);
  Wire.write(reg);
  if (Wire.endTransmission() != 0) return false;
  if (Wire.requestFrom((uint8_t)0x29, (uint8_t)1) != 1) return false;
  value = Wire.read();
  return true;
}

bool readModelWord(uint16_t reg, uint16_t &value) {
  Wire.beginTransmission(0x29);
  Wire.write((uint8_t)(reg >> 8));
  Wire.write((uint8_t)reg);
  if (Wire.endTransmission() != 0) return false;
  if (Wire.requestFrom((uint8_t)0x29, (uint8_t)2) != 2) return false;
  value = (uint16_t)Wire.read() << 8;
  value |= Wire.read();
  return true;
}

void identifySensor() {
  uint8_t l0xModel;
  if (readModelByte(0xC0, l0xModel) && l0xModel == 0xEE) {
    Serial.println("MODEL: VL53L0X (the calibration sketch needs a different library)");
    return;
  }

  uint16_t l1xModel;
  if (readModelWord(0x010F, l1xModel) && l1xModel == 0xEACC) {
    Serial.println("MODEL: VL53L1X (matches the calibration sketch)");
    return;
  }
  Serial.println("MODEL: unknown (device answers at 0x29, but its ID is unexpected)");
}

void checkPins(int sda, int scl) {
  Wire.end();
  delay(50);
  Wire.begin(sda, scl);
  Wire.setClock(100000);

  Serial.print("SDA ");
  Serial.print(sda);
  Serial.print(" / SCL ");
  Serial.print(scl);
  Serial.print(": ");

  bool found = false;
  for (uint8_t address = 0x08; address <= 0x77; ++address) {
    Wire.beginTransmission(address);
    if (Wire.endTransmission() == 0) {
      if (found) Serial.print(", ");
      Serial.print("0x");
      if (address < 0x10) Serial.print('0');
      Serial.print(address, HEX);
      found = true;
    }
  }
  if (!found) Serial.print("nothing detected");
  Serial.println();
  if (found && sda == 4 && scl == 5) identifySensor();
}

void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("BINSENSE SENSOR CONNECTION CHECK");
}

void loop() {
  checkPins(4, 5);
  checkPins(5, 4);
  Serial.println("---");
  delay(3000);
}

