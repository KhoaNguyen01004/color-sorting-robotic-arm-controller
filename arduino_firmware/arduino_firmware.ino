/**
 * Arduino Firmware for 6-axis Color-Sorting Robotic Arm
 *
 * Hardware:
 * - Arduino Uno R3 + Arduino Sensor Shield V5 direct servo headers.
 * - Servo signal pins:
 *   S0 Base yaw       -> D3
 *   S1 Shoulder pitch -> D5
 *   S2 Elbow pitch    -> D6
 *   S3 Wrist pitch    -> D9
 *   S4 Wrist roll     -> D10
 *   S5 Gripper        -> D11
 *
 * Servo power:
 * - Use an external 5V-6V high-current supply for the Sensor Shield servo rail.
 * - Share ground between the external supply and Arduino.
 * - Do not power six servos from USB or the Uno 5V regulator.
 */

#include <Servo.h>

const int NUM_SERVOS = 6;
const int PACKET_BYTES = NUM_SERVOS * 2;
const uint8_t CMD_ESTOP = 255;
const uint8_t CMD_RESUME = 254;

Servo servos[NUM_SERVOS];

const uint8_t SERVO_PINS[NUM_SERVOS] = {3, 5, 6, 9, 10, 11};
const float SERVO_MIN_DEG[NUM_SERVOS] = {0.0, 0.0, 0.0, 0.0, 0.0, 25.0};
const float SERVO_MAX_DEG[NUM_SERVOS] = {360.0, 180.0, 270.0, 150.0, 180.0, 70.0};

// Conservative pulse envelopes. Calibrate each joint before widening them.
const uint16_t SERVO_MIN_US[NUM_SERVOS] = {500, 500, 500, 500, 500, 500};
const uint16_t SERVO_MAX_US[NUM_SERVOS] = {2500, 2500, 2500, 2500, 2500, 2500};

float currentAngles[NUM_SERVOS] = {180.0, 90.0, 135.0, 75.0, 90.0, 25.0};
float targetAngles[NUM_SERVOS] = {180.0, 90.0, 135.0, 75.0, 90.0, 25.0};

const float STEP_LIMIT = 1.2;
const int LOOP_DELAY_MS = 15;

bool estopActive = false;
int activeServo = -1;

void setup() {
  Serial.begin(115200);

  for (int i = 0; i < NUM_SERVOS; i++) {
    servos[i].attach(SERVO_PINS[i], SERVO_MIN_US[i], SERVO_MAX_US[i]);
    writeServoAngle(i, currentAngles[i]);
  }

  delay(300);
  Serial.println("SYSTEM_READY");
}

void loop() {
  readSerialCommands();

  if (!estopActive) {
    bool hasMoved = false;

    if (activeServo < 0) {
      for (int i = 0; i < NUM_SERVOS; i++) {
        if (abs(targetAngles[i] - currentAngles[i]) > 0.05) {
          activeServo = i;
          break;
        }
      }
    }

    if (activeServo >= 0) {
      float diff = targetAngles[activeServo] - currentAngles[activeServo];
      if (abs(diff) > 0.05) {
        currentAngles[activeServo] += diff > 0 ? min(diff, STEP_LIMIT) : max(diff, -STEP_LIMIT);
        writeServoAngle(activeServo, currentAngles[activeServo]);
        hasMoved = true;
      } else {
        currentAngles[activeServo] = targetAngles[activeServo];
        activeServo = -1;
      }
    }

    if (hasMoved) {
      reportCurrentPosition();
    }
  }

  delay(LOOP_DELAY_MS);
}

void readSerialCommands() {
  while (Serial.available() > 0) {
    int nextByte = Serial.peek();

    if (nextByte == CMD_ESTOP || nextByte == 'E') {
      Serial.read();
      drainLineEnding();
      triggerEStop();
      continue;
    }

    if (nextByte == CMD_RESUME || nextByte == 'R') {
      Serial.read();
      drainLineEnding();
      resumeFromEStop();
      continue;
    }

    if (Serial.available() >= PACKET_BYTES) {
      uint8_t packet[PACKET_BYTES];
      for (int i = 0; i < PACKET_BYTES; i++) {
        packet[i] = Serial.read();
      }
      handleMovePacket(packet);
      continue;
    }

    return;
  }
}

void drainLineEnding() {
  while (Serial.available() > 0) {
    int c = Serial.peek();
    if (c == '\n' || c == '\r') {
      Serial.read();
    } else {
      break;
    }
  }
}

void handleMovePacket(uint8_t packet[PACKET_BYTES]) {
  if (estopActive) {
    Serial.println("ERR:ESTOP_ACTIVE_RESUME_FIRST");
    return;
  }

  for (int i = 0; i < NUM_SERVOS; i++) {
    uint16_t rawAngle = (uint16_t)packet[i * 2] | ((uint16_t)packet[i * 2 + 1] << 8);
    targetAngles[i] = constrain((float)rawAngle, SERVO_MIN_DEG[i], SERVO_MAX_DEG[i]);
  }
  activeServo = -1;

  Serial.println("ACK:MOVE_ACCEPTED");
}

void writeServoAngle(int servoNum, float angle) {
  float boundedAngle = constrain(angle, SERVO_MIN_DEG[servoNum], SERVO_MAX_DEG[servoNum]);
  float ratio = (boundedAngle - SERVO_MIN_DEG[servoNum]) / (SERVO_MAX_DEG[servoNum] - SERVO_MIN_DEG[servoNum]);
  uint16_t pulseUs = SERVO_MIN_US[servoNum] + (uint16_t)((SERVO_MAX_US[servoNum] - SERVO_MIN_US[servoNum]) * ratio);
  servos[servoNum].writeMicroseconds(pulseUs);
}

void reportCurrentPosition() {
  Serial.print("CUR:");
  for (int i = 0; i < NUM_SERVOS; i++) {
    Serial.print(currentAngles[i], 1);
    if (i < NUM_SERVOS - 1) {
      Serial.print(",");
    }
  }
  Serial.println();
}

void triggerEStop() {
  estopActive = true;
  activeServo = -1;
  for (int i = 0; i < NUM_SERVOS; i++) {
    servos[i].detach();
  }
  Serial.println("STATUS:ESTOP_TRIGGERED");
}

void resumeFromEStop() {
  estopActive = false;
  activeServo = -1;
  for (int i = 0; i < NUM_SERVOS; i++) {
    if (!servos[i].attached()) {
      servos[i].attach(SERVO_PINS[i], SERVO_MIN_US[i], SERVO_MAX_US[i]);
    }
    targetAngles[i] = currentAngles[i];
    writeServoAngle(i, currentAngles[i]);
  }
  Serial.println("STATUS:ESTOP_RELEASED");
}
