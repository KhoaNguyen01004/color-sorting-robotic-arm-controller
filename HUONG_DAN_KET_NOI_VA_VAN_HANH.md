# Huong Dan Ket Noi Va Van Hanh Robotic Arm

Tai lieu nay huong dan cach ket noi Arduino Uno R3 + Sensor Shield V5, upload firmware, chay backend/frontend, test simulation, va dieu khien canh tay robot 6 truc.

## 1. Kien Truc He Thong

He thong gom 3 phan:

- Arduino firmware: dieu khien 6 servo truc tiep qua Sensor Shield V5.
- Backend FastAPI (`main.py`): quan ly joint config, serial packet, simulation/hardware mode, CV state, va sorting state machine.
- Frontend React/Vite (`src/App.tsx`): UI dieu khien tay, simulation, start sort, va hien thi trang thai.

Thu tu joint bat buoc:

```text
[S0, S1, S2, S3, S4, S5]
```

| Joint | Chuc nang | Range logic | Pin Arduino |
| --- | --- | --- | --- |
| S0 | Base yaw | 0..360 deg | D3 |
| S1 | Shoulder pitch | 0..180 deg | D5 |
| S2 | Elbow pitch | 0..270 deg | D6 |
| S3 | Wrist pitch | 0..150 deg | D9 |
| S4 | Wrist roll | 0..180 deg | D10 |
| S5 | Gripper | 25..70 deg | D11 |

HOME hien tai:

```text
[90, 45, 45, 75, 90, 25]
```

## 2. Ket Noi Servo

Ket noi servo vao Sensor Shield V5:

| Joint | Servo | Pin |
| --- | --- | --- |
| S0 | Base yaw | D3 |
| S1 | Shoulder pitch | D5 |
| S2 | Elbow pitch | D6 |
| S3 | Wrist pitch | D9 |
| S4 | Wrist roll | D10 |
| S5 | Gripper | D11 |

Day servo thuong gap:

| Day | Noi vao |
| --- | --- |
| Nau/Den | GND |
| Do | VCC servo |
| Cam/Vang/Trang | Signal |

Luu y nguon:

- Khong cap nguon cho 6 servo tu USB Arduino.
- Nen dung nguon ngoai 5V..6V du dong.
- GND cua nguon servo phai noi chung voi GND Arduino.
- Khi upload firmware, nen tat nguon servo neu upload loi.

## 3. Upload Firmware

Firmware nam tai:

```text
arduino_firmware/arduino_firmware.ino
```

Cac buoc:

1. Cam Arduino Uno vao laptop bang cap USB data.
2. Mo Arduino IDE.
3. Mo file `arduino_firmware/arduino_firmware.ino`.
4. Chon `Tools > Board > Arduino Uno`.
5. Chon dung `Tools > Port`.
6. Khong chon port Bluetooth.
7. Bam Upload.
8. Mo Serial Monitor baud `115200`.
9. Neu firmware dung se thay:

```text
SYSTEM_READY
```

Dong Serial Monitor truoc khi chay backend Python.

## 4. Chay Backend

Mo PowerShell tai thu muc project:

```powershell
cd color-sorting-robotic-arm-controller
.\venv\Scripts\activate
```

Neu chua cai dependency:

```powershell
pip install -r requirements.txt
```

Chay simulation mode:

```powershell
$env:ROBOT_SIMULATION="1"
python main.py
```

Chay hardware mode:

```powershell
$env:ROBOT_SIMULATION="0"
python main.py
```

Backend chay tai:

```text
http://localhost:8000
```

Neu port 8000 bi chiem:

```powershell
netstat -ano | Select-String ':8000'
Stop-Process -Id <PID> -Force
```

## 5. Chay Frontend

Mo terminal thu hai:

```powershell
cd color-sorting-robotic-arm-controller
npm install
npm run dev
```

Mo trinh duyet:

```text
http://localhost:3000/
```

Can giu 2 terminal:

- Terminal 1: `python main.py`
- Terminal 2: `npm run dev`

## 6. Test Simulation Truoc Khi Dung Robot That

Khuyen nghi luon test simulation truoc:

```powershell
$env:ROBOT_SIMULATION="1"
python main.py
```

Trong UI:

1. Bam `Reset Home`.
2. Kiem tra arm ve `[90,45,45,75,90,25]`.
3. Test tung joint bang slider hoac phim.
4. Bam `Red Block`, sau do `Start Sort`.
5. Lap lai voi `Blue Block`.

Neu simulation dung moi chuyen sang hardware:

```powershell
$env:ROBOT_SIMULATION="0"
python main.py
```

Trong UI bam `Use Hardware`.

## 7. Dieu Khien Bang Phim

| Phim | Joint | Hanh dong |
| --- | --- | --- |
| J / L | S0 | Base trai/phai |
| I / K | S1 | Shoulder len/xuong |
| W / S | S2 | Elbow len/xuong |
| A / D | S3 | Wrist pitch len/xuong |
| Q / E | S4 | Wrist roll trai/phai |
| Z / X | S5 | Gripper mo/kep |

He thong da chan keyboard auto-repeat, nen moi lan nhan phim chi gui mot lenh.

## 8. Thuat Toan Sort Hien Tai

HOME:

```text
[90, 45, 45, 75, 90, 25]
```

Grab phase:

```text
S2 -> 135
S1 -> 60
S3 -> 100
S5 -> 70
```

Lift phase:

```text
S1 -> 30
```

Move phase:

```text
RED  -> S0 = 45
BLUE -> S0 = 135
```

Drop phase:

```text
S1 -> 60
S5 -> 25
Return HOME
```

## 9. CV State

Backend quan ly cac bien CV:

```text
cv_target_detected
cv_target_color
cv_target_angle_offset
cv_grip_secured
```

Trong simulation, UI goi `/api/cv/simulate` khi bam `Red Block` hoac `Blue Block`.

Trong hardware mode, backend se thu mo camera va cap nhat CV state bang color blob detection co ban.

## 10. Quy Trinh Test Hardware An Toan

1. Upload firmware.
2. Tat nguon servo.
3. Chay backend va frontend.
4. Bam `Reset Home` trong simulation.
5. Test UI truoc.
6. Bat nguon servo.
7. Ket noi tung servo mot neu co the.
8. Test theo thu tu:
   - S5 gripper
   - S4 wrist roll
   - S3 wrist pitch
   - S2 elbow
   - S1 shoulder
   - S0 base
9. Neu servo keu to, rung manh, nong nhanh, hoac bi ket: tat nguon servo ngay.

## 11. Reset Va E-Stop

Reset:

- Bam `Reset Home`.
- Backend goi `/api/reset`.
- He thong clear CV/sort state va dua arm ve HOME.

E-Stop:

- Bam `E-Stop` neu joint di sai hoac bi ket.
- Firmware detach servo.
- Khi muon chay lai, bam `Resume`, sau do `Reset Home`.

Luu y: khi servo detach, arm co the roi neu dang chiu tai. Hay giu an toan co khi.

## 12. Loi Thuong Gap

### Backend bao port 8000 da bi chiem

```powershell
netstat -ano | Select-String ':8000'
Stop-Process -Id <PID> -Force
```

### Frontend bao backend offline

Chay backend:

```powershell
.\venv\Scripts\activate
python main.py
```

### Backend khong thay Arduino

Kiem tra:

- Cap USB co phai cap data khong.
- Arduino IDE co dang giu Serial Monitor khong.
- Chon dung COM port.
- Khong dung Bluetooth COM port.
- Firmware da upload va co `SYSTEM_READY`.

### Gripper keu to

S5 dang gioi han:

```text
Open = 25
Close = 70
```

Neu van bi ket:

- Tang open len 30 hoac 35.
- Giam close xuong 60 hoac 65.
- Kiem tra co khi cua gripper.

## 13. Thu Tu Chay Hang Ngay

1. Cam Arduino USB.
2. Bat nguon servo ngoai.
3. Chay backend.
4. Chay frontend.
5. Mo `http://localhost:3000/`.
6. Bam `Reset Home`.
7. Test manual control.
8. Chay sort neu moi thu dung.
9. Khi xong, tat nguon servo truoc.
