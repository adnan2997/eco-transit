/*
 * Smart Public Transport Tracker - BUS UNIT (ESP32 + NEO-6M GPS + 3 crowding buttons)
 *
 * Every SEND_INTERVAL_MS it posts: bus id, latitude, longitude, speed (km/h), crowding level
 * to the server over Wi-Fi (HTTP + JSON). The conductor presses one of three buttons to set
 * how full the bus is: 0 = seats available, 1 = standing room, 2 = full.
 *
 * Libraries (Arduino IDE > Library Manager): "TinyGPSPlus" by Mikal Hart.
 * Board: "ESP32 Dev Module" (install "esp32 by Espressif Systems" in Boards Manager).
 *
 * Wiring (see docs/HARDWARE.md):
 *   NEO-6M VCC -> 5V (or 3V3, check your breakout)   NEO-6M GND -> GND
 *   NEO-6M TX  -> ESP32 GPIO16 (RX2)                 NEO-6M RX  -> ESP32 GPIO17 (TX2)
 *   Button "seats"    : GPIO25 <-> GND
 *   Button "standing" : GPIO26 <-> GND
 *   Button "full"     : GPIO27 <-> GND
 *   Status LED        : on-board LED (GPIO2): blinks while waiting for a GPS fix, on = data sent
 */
#include <WiFi.h>
#include <HTTPClient.h>
#include <TinyGPSPlus.h>

// ---------- EDIT THESE ----------
const char* WIFI_SSID   = "YOUR_PHONE_HOTSPOT";
const char* WIFI_PASS   = "YOUR_PASSWORD";
const char* SERVER_URL  = "http://192.168.43.10:8000/api/location";  // laptop IP running the server
const char* API_KEY     = "demo-key";                                // same as EVT_API_KEY on server
const char* BUS_ID      = "KA-01-DEMO";                              // must exist in data/route.json
// --------------------------------

const unsigned long SEND_INTERVAL_MS = 5000;
const int GPS_RX_PIN = 16, GPS_TX_PIN = 17;
const int BTN_SEATS = 25, BTN_STANDING = 26, BTN_FULL = 27, LED_PIN = 2;

HardwareSerial gpsSerial(2);
TinyGPSPlus gps;
int occupancy = 0;
unsigned long lastSend = 0;

void connectWifi() {
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.print("Connecting to Wi-Fi");
  unsigned long t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 15000) {
    delay(500);
    Serial.print(".");
  }
  Serial.println(WiFi.status() == WL_CONNECTED ? "\nWi-Fi connected" : "\nWi-Fi failed (will retry)");
}

void readButtons() {
  int newLevel = -1;
  if (digitalRead(BTN_SEATS) == LOW) newLevel = 0;
  else if (digitalRead(BTN_STANDING) == LOW) newLevel = 1;
  else if (digitalRead(BTN_FULL) == LOW) newLevel = 2;
  if (newLevel >= 0 && newLevel != occupancy) {
    delay(40);                                   // crude debounce
    occupancy = newLevel;
    Serial.printf("Occupancy set to %d\n", occupancy);
  }
}

void sendLocation() {
  char body[200];
  snprintf(body, sizeof(body),
           "{\"bus_id\":\"%s\",\"lat\":%.6f,\"lon\":%.6f,\"speed_kmph\":%.1f,\"occupancy\":%d}",
           BUS_ID, gps.location.lat(), gps.location.lng(), gps.speed.kmph(), occupancy);
  HTTPClient http;
  http.begin(SERVER_URL);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-API-Key", API_KEY);
  int code = http.POST(body);
  Serial.printf("POST %s -> HTTP %d\n", body, code);
  digitalWrite(LED_PIN, code == 200 ? HIGH : LOW);
  http.end();
}

void setup() {
  Serial.begin(115200);
  gpsSerial.begin(9600, SERIAL_8N1, GPS_RX_PIN, GPS_TX_PIN);
  pinMode(BTN_SEATS, INPUT_PULLUP);
  pinMode(BTN_STANDING, INPUT_PULLUP);
  pinMode(BTN_FULL, INPUT_PULLUP);
  pinMode(LED_PIN, OUTPUT);
  connectWifi();
}

void loop() {
  while (gpsSerial.available()) gps.encode(gpsSerial.read());   // feed NMEA sentences to the parser
  readButtons();

  if (millis() - lastSend >= SEND_INTERVAL_MS) {
    lastSend = millis();
    if (WiFi.status() != WL_CONNECTED) connectWifi();
    if (gps.location.isValid() && gps.location.age() < 3000) {
      if (WiFi.status() == WL_CONNECTED) sendLocation();
    } else {
      Serial.printf("Waiting for GPS fix... satellites=%d\n", gps.satellites.value());
      digitalWrite(LED_PIN, !digitalRead(LED_PIN));                // blink
    }
  }
}
