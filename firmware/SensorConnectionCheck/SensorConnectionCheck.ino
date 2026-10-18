#include <Wire.h>

// Heltec WiFi LoRa 32 V3 + one I2C distance sensor.
// This checks whether anything answers on GPIO4/GPIO5, in either order.
// It does not change the sensor or its calibration.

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
