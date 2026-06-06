# Hướng Dẫn Kết Nối, Chạy Và Vận Hành Robotic Arm

Tài liệu này hướng dẫn từ đầu cách kết nối Arduino Uno R3 + Sensor Shield V5, upload firmware, chạy backend/frontend, và điều khiển cánh tay robot 6 trục.

## 1. Cấu Trúc Hệ Thống

Hệ thống gồm 3 phần chính:

- Arduino Uno R3 + Sensor Shield V5: điều khiển trực tiếp 6 servo.
- Backend Python FastAPI: nhận lệnh từ frontend và gửi packet serial xuống Arduino.
- Frontend React/Vite: giao diện điều khiển tại `http://localhost:3000/`.

Thứ tự joint hiện tại:

| Joint | Chức năng | Góc logic |
|---|---|---|
| S0 | Base xoay trái/phải | `0..360` |
| S1 | Shoulder lên/xuống | `0..180` |
| S2 | Elbow lên/xuống | `0..270` |
| S3 | Wrist pitch lên/xuống | `0..150` |
| S4 | Wrist roll xoay cổ tay | `0..180` |
| S5 | Gripper kẹp/mở | `25..70` |

## 2. Kết Nối Phần Cứng

Kết nối servo vào Sensor Shield V5 như sau:

| Joint | Servo | Pin Sensor Shield |
|---|---|---|
| S0 | Base | `D3` |
| S1 | Shoulder | `D5` |
| S2 | Elbow | `D6` |
| S3 | Wrist pitch | `D9` |
| S4 | Wrist roll | `D10` |
| S5 | Gripper | `D11` |

Dây servo thường có màu:

| Dây servo | Kết nối |
|---|---|
| Nâu/Đen | `GND` |
| Đỏ | `VCC` |
| Cam/Vàng/Trắng | Signal `S` |

Lưu ý nguồn:

- Không cấp nguồn cho 6 servo từ USB Arduino.
- Dùng nguồn ngoài `5V..6V` đủ dòng cho servo, nên từ `5A` trở lên tùy loại servo.
- Ground của nguồn servo phải nối chung với Ground Arduino.
- Khi upload firmware, nên tắt nguồn servo hoặc tháo shield nếu upload bị lỗi.

## 3. Upload Firmware Arduino

Firmware đúng nằm tại:

```text
arduino_firmware/arduino_firmware.ino
```

Các bước upload:

1. Cắm Arduino Uno vào laptop bằng cáp USB data.
2. Mở Arduino IDE.
3. Mở file `arduino_firmware/arduino_firmware.ino`.
4. Chọn `Tools > Board > Arduino Uno`.
5. Chọn `Tools > Port`.
6. Chọn port thật của Arduino, ví dụ:
   - `Arduino Uno (COM11)`
   - `USB Serial Device (COMx)`
   - `USB-SERIAL CH340 (COMx)`
7. Không chọn port Bluetooth như `Standard Serial over Bluetooth`.
8. Bấm Upload.
9. Sau khi upload xong, mở Serial Monitor ở baud `115200`.
10. Nếu firmware chạy đúng, Serial Monitor sẽ hiện:

```text
SYSTEM_READY
```

Sau đó đóng Serial Monitor trước khi chạy backend Python.

## 4. Chạy Backend Python

Mở PowerShell tại thư mục project:

```powershell
cd D:\SIU\2025_2026\HK2_2025_2026\Robotic\color-sorting-robotic-arm-controller
```

Kích hoạt virtual environment:

```powershell
.\venv\Scripts\activate
```

Nếu chưa cài dependency:

```powershell
pip install -r requirements.txt
```

Chạy backend:

```powershell
python main.py
```

Backend chạy đúng sẽ có log tương tự:

```text
Uvicorn running on http://0.0.0.0:8000
[SERIAL] Successfully connected to robotic-arm firmware on COM11!
```

Nếu backend thấy Bluetooth port, nó sẽ bỏ qua:

```text
[SERIAL] Skipping COM6: Bluetooth serial port is not the wired Arduino controller.
```

Nếu cần ép backend dùng đúng port Arduino:

```powershell
$env:ROBOT_SERIAL_PORTS="COM11"
python main.py
```

Thay `COM11` bằng port thật của Arduino trên máy bạn.

## 5. Chạy Frontend

Mở PowerShell thứ hai tại cùng thư mục project:

```powershell
cd D:\SIU\2025_2026\HK2_2025_2026\Robotic\color-sorting-robotic-arm-controller
npm run dev
```

Mở trình duyệt:

```text
http://localhost:3000/
```

Frontend sẽ proxy API tới backend tại:

```text
http://localhost:8000
```

Vì vậy cần giữ cả 2 terminal đang chạy:

- Terminal 1: `python main.py`
- Terminal 2: `npm run dev`

## 6. Vận Hành Bằng Giao Diện

Trên web có các phần chính:

- `EMERGENCY STOP`: dừng khẩn cấp và detach servo.
- `Reset Latch`: thoát trạng thái E-STOP.
- `Reset Arm`: đưa cánh tay về HOME.
- `Start Auto-Sort`: chạy sequence tự động.
- Joint control deck: điều khiển từng joint.
- Sliders: chỉnh trực tiếp góc từng joint.

HOME hiện tại:

```text
[180, 90, 135, 75, 90, 25]
```

Trong đó gripper `S5 = 25` là góc mở an toàn, tránh ép servo về `0` gây ồn hoặc kẹt cơ khí.

## 7. Phím Điều Khiển

Chỉ nên bấm một phím tại một thời điểm.

| Phím | Joint | Hành động |
|---|---|---|
| `J / L` | S0 Base | Xoay trái/phải |
| `I / K` | S1 Shoulder | Lên/xuống |
| `W / S` | S2 Elbow | Lên/xuống |
| `A / D` | S3 Wrist pitch | Lên/xuống |
| `Q / E` | S4 Wrist roll | Xoay cổ tay |
| `Z / X` | S5 Gripper | Mở/kẹp |

Nên bắt đầu với step nhỏ `1°` hoặc `5°` khi test servo thật.

## 8. Quy Trình Test An Toàn Lần Đầu

1. Tắt nguồn servo.
2. Upload firmware lên Arduino.
3. Chạy backend và xác nhận connected.
4. Chạy frontend.
5. Cắm nguồn servo.
6. Chỉ cắm 1 servo trước, nên test gripper `S5` ở pin `D11`.
7. Test `Z/X` hoặc nút `Open Claws` / `Clamp Claws`.
8. Nếu servo không kêu bất thường, cắm thêm từng servo một.
9. Test theo thứ tự:
   - S5 gripper
   - S4 wrist roll
   - S3 wrist pitch
   - S2 elbow
   - S1 shoulder
   - S0 base

Nếu servo kêu to, rung mạnh, hoặc nóng nhanh:

1. Tắt nguồn servo ngay.
2. Không giữ servo ở vị trí đó.
3. Giảm range trong config.
4. Kiểm tra cơ khí có bị chặn không.

## 9. Reset Arm

Khi muốn đưa cánh tay về trạng thái ban đầu:

1. Nếu đang E-STOP, bấm `Reset Latch` trước.
2. Bấm `Reset Arm`.
3. Arm sẽ quay về:

```text
S0 = 180
S1 = 90
S2 = 135
S3 = 75
S4 = 90
S5 = 25
```

Reset Arm cũng dừng trạng thái sorting trong UI và gửi lệnh HOME xuống Arduino ngay lập tức.

## 10. Emergency Stop

Khi cần dừng khẩn cấp:

1. Bấm `EMERGENCY STOP`.
2. Firmware sẽ detach các servo, servo mất lực giữ.
3. Khi muốn chạy lại, bấm `Reset Latch`.
4. Sau đó bấm `Reset Arm` để đưa cánh tay về HOME.

Lưu ý: khi servo bị detach, các khớp có thể rơi nếu arm đang chịu tải. Giữ an toàn cơ khí trước khi bấm E-STOP.

## 11. Lỗi Thường Gặp

### Backend không thấy Arduino

Kiểm tra Arduino IDE `Tools > Port`.

Nếu chỉ thấy:

```text
Standard Serial over Bluetooth
```

thì Windows chưa nhận Arduino qua USB.

Cách xử lý:

- Đổi cáp USB data.
- Đổi cổng USB.
- Nếu dùng Uno clone, cài driver CH340.
- Đóng Arduino Serial Monitor.
- Đóng Arduino IDE nếu nó đang giữ port.

### Upload firmware báo `not in sync`

Nguyên nhân thường là Arduino IDE không mở được port hoặc sai board/port.

Cách xử lý:

1. Chọn đúng `Board > Arduino Uno`.
2. Chọn đúng port Arduino thật.
3. Tắt backend `python main.py`.
4. Đóng Serial Monitor.
5. Rút nguồn servo hoặc tháo shield khi upload.
6. Thử bấm nút RESET trên Uno khi IDE bắt đầu upload.

### Frontend báo `/api/move ECONNREFUSED`

Backend chưa chạy.

Chạy:

```powershell
python main.py
```

Sau đó refresh `http://localhost:3000/`.

### Servo gripper kêu to

Gripper có thể đang bị ép vào điểm chặn cơ khí.

Hiện tại code đã giới hạn S5:

```text
Open = 25
Close = 70
```

Nếu vẫn kêu khi mở, tăng open lên `30` hoặc `35`.
Nếu vẫn kêu khi kẹp, giảm close xuống `60` hoặc `65`.

Các giá trị này nằm trong:

- `main.py`
- `src/App.tsx`
- `arduino_firmware/arduino_firmware.ino`

## 12. Thứ Tự Chạy Chuẩn Mỗi Lần

1. Cắm Arduino USB.
2. Cắm nguồn servo ngoài.
3. Chạy backend:

```powershell
.\venv\Scripts\activate
python main.py
```

4. Chạy frontend ở terminal khác:

```powershell
npm run dev
```

5. Mở:

```text
http://localhost:3000/
```

6. Bấm `Reset Arm`.
7. Test từng joint bằng step nhỏ.
8. Khi xong, tắt nguồn servo trước rồi tắt backend/frontend.

