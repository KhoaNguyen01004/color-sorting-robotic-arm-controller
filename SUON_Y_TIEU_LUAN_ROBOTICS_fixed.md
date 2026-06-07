# THIẾT KẾ, CHẾ TẠO VÀ VẬN HÀNH HỆ THỐNG CÁNH TAY ROBOT 6 TRỤC ĐIỀU KHIỂN QUA GIAO DIỆN WEB

**Môn học:** Robotics và Ứng dụng  
**Giảng viên hướng dẫn:** [Tên Giảng viên]  
**Sinh viên thực hiện:** [Tên Sinh viên]  
**Mã số sinh viên:** [MSSV]  
**Lớp:** [Mã lớp]  

---

## MỤC LỤC
1. [LỜI MỞ ĐẦU](#loi-mo-dau)
2. [CHƯƠNG 1: TỔNG QUAN VỀ HỆ THỐNG ROBOTICS](#chuong-1)
3. [CHƯƠNG 2: CƠ SỞ LÝ THUYẾT VÀ ĐỘNG HỌC ROBOT](#chuong-2)
4. [CHƯƠNG 3: THIẾT KẾ VÀ KIẾN TRÚC HỆ THỐNG ĐIỀU KHIỂN](#chuong-3)
5. [CHƯƠNG 4: THỰC NGHIỆM, VẬN HÀNH VÀ KẾT QUẢ](#chuong-4)
6. [KẾT LUẬN VÀ HƯỚNG PHÁT TRIỂN](#ket-luan)
7. [TÀI LIỆU THAM KHẢO](#tai-lieu-tham-khao)

---

## LỜI MỞ ĐẦU

### Tính cấp thiết của đề tài
Trong kỷ nguyên Công nghiệp 4.0, tự động hóa và robotics đóng vai trò cốt lõi trong việc nâng cao năng suất, độ chính xác và an toàn lao động. Các hệ thống robot cánh tay nhiều trục (Articulated Robots) ngày càng được ứng dụng rộng rãi trong các dây chuyền sản xuất từ lắp ráp, hàn, sơn đến phân loại sản phẩm. Việc nghiên cứu, thiết kế và làm chủ công nghệ điều khiển robot, đặc biệt là tích hợp giao diện điều khiển trực quan qua Web (Web-based control interface), giúp tối ưu hóa khả năng giám sát từ xa và nâng cao tính linh hoạt trong vận hành.

### Mục tiêu nghiên cứu
* Thiết kế và cấu hình hệ thống phần cứng điều khiển cánh tay robot 6 trục sử dụng vi điều khiển nhúng.
* Xây dựng hệ thống phần mềm toàn diện bao gồm: Firmware nhúng xử lý tín hiệu, Backend dịch vụ trung gian và Frontend giao diện người dùng trực quan.
* Ứng dụng ma trận hiệu chuẩn và kiểm nghiệm quy trình vận hành, phân loại sản phẩm an toàn.

### Đối tượng và phạm vi nghiên cứu
* **Đối tượng:** Cánh tay robot 6 trục gồm các khớp: Base (S0), Shoulder (S1), Elbow (S2), Wrist Pitch (S3), Wrist Roll (S4) và Gripper (S5).
* **Phạm vi:** Điều khiển góc logic qua giao diện Web cục bộ (Localhost) kết nối Serial qua giao thức có dây với vi điều khiển Arduino Uno R3 và vi mạch mở rộng Sensor Shield V5.

---

## CHƯƠNG 1: TỔNG QUAN VỀ HỆ THỐNG ROBOTICS

### 1.1 Lịch sử phát triển và xu hướng của Robotics
Ngành khoa học robot đã dịch chuyển mạnh mẽ từ các cơ cấu chấp hành cơ khí thuần túy sang các hệ thống cyber-physical thông minh. Xu hướng hiện nay tập trung vào Robot cộng tác (Cobots), kết nối vạn vật (IoT), và khả năng tương tác thời gian thực thông qua các giao thức mạng phổ thông như HTTP, WebSockets nhằm thay thế cho các bộ dạy học (Teach Pendant) truyền thống đắt đỏ.

### 1.2 Phân loại Robot công nghiệp
Robot công nghiệp được phân loại chủ yếu dựa trên cấu trúc hình học của không gian làm việc:
* Robot tọa độ vuông góc (Cartesian).
* Robot tọa độ trụ (Cylindrical).
* Robot tọa độ cầu (Spherical).
* Robot SCARA.
* Robot khớp bản lề (Articulated Robot) - cấu trúc của mô hình 6 trục trong nghiên cứu này, mang lại sự linh hoạt tối đa trong không gian 3D.

### 1.3 Cấu trúc cơ bản của Robot cánh tay 6 trục
Hệ thống gồm 6 khớp xoay độc lập tương ứng với 6 bậc tự do (6 DoF), cho phép khâu tác động cuối (End-effector) tiếp cận vật thể từ bất kỳ hướng nào:
* **Khớp S0 (Base):** Xoay định vị hướng toàn bộ cánh tay.
* **Khớp S1 (Shoulder) & S2 (Elbow):** Xác định cao độ và tầm vươn xa (Side-profile pitch).
* **Khớp S3 (Wrist Pitch) & S4 (Wrist Roll):** Định hướng góc tiếp cận của cổ tay và cơ cấu kẹp.
* **Khớp S5 (Gripper):** Cơ cấu chấp hành kẹp/mở sản phẩm.

---

## CHƯƠNG 2: CƠ SỞ LÝ THUYẾT VÀ ĐỘNG HỌC ROBOT

### 2.1 Phép biến đổi tọa độ và ma trận thuần nhất
Để mô tả vị trí và hướng của một khâu trong không gian, ta thiết lập hệ tọa độ cục bộ gắn liền với khâu đó. Ma trận biến đổi thuần nhất $T \in \mathbb{R}^{4\times4}$ biểu diễn mối quan hệ giữa hai hệ tọa độ kế tiếp bao gồm ma trận xoay $R$ và vector tịnh tiến $P$:

$$T_i^{i-1} = \begin{bmatrix} R_{3\times3} & P_{3\times1} \\ 0_{1\times3} & 1 \end{bmatrix}$$

### 2.2 Thiết lập hệ tọa độ theo phương pháp Denavit - Hartenberg (D-H)
Phương pháp D-H sử dụng 4 tham số đặc trưng để xác định vị trí tương đối giữa hai khâu kế tiếp:
* $a_i$: Khoảng cách giữa các trục khớp $z_{i-1}$ và $z_i$ dọc theo trục $x_i$.
* $\alpha_i$: Góc xoay từ trục $z_{i-1}$ đến trục $z_i$ quanh trục $x_i$.
* $d_i$: Khoảng cách từ hệ tọa độ gốc cũ đến giao điểm của trục $z_{i-1}$ với trục $x_i$ dọc theo trục $z_{i-1}$.
* $\theta_i$: Góc xoay từ trục $x_{i-1}$ đến trục $x_i$ quanh trục $z_{i-1}$.

Ma trận chuyển đổi tổng quát D-H:

$$A_i = \begin{bmatrix}
\cos\theta_i & -\sin\theta_i\cos\alpha_i & \sin\theta_i\sin\alpha_i & a_i\cos\theta_i \\
\sin\theta_i & \cos\theta_i\cos\alpha_i & -\cos\theta_i\sin\alpha_i & a_i\sin\theta_i \\
0 & \sin\alpha_i & \cos\alpha_i & d_i \\
0 & 0 & 0 & 1
\end{bmatrix}$$

### 2.3 Bài toán động học thuận (Forward Kinematics)
Phương trình động học thuận xác định vị trí và hướng của End-effector dựa vào tập hợp các góc khớp $(\theta_0, \theta_1, \theta_2, \theta_3, \theta_4, \theta_5)$:

$$T_6^0 = A_1(\theta_0) \cdot A_2(\theta_1) \cdot A_3(\theta_2) \cdot A_4(\theta_3) \cdot A_5(\theta_4) \cdot A_6(\theta_5)$$

### 2.4 Bài toán động học ngược (Inverse Kinematics)
Bài toán động học ngược tính toán các giá trị góc khớp từ ma trận vị trí mong muốn $T_6^0$. Do hệ thống có 6 trục tự do phi tuyến tính, thuật toán hình học tách biệt tâm cổ tay kết hợp giải tích ma trận được áp dụng nhằm loại bỏ các nghiệm ảo cấu hình cơ khí.

---

## CHƯƠNG 3: THIẾT KẾ VÀ KIẾN TRÚC HỆ THỐNG ĐIỀU KHIỂN

### 3.1 Kiến trúc hệ thống tổng thể
Hệ thống được thiết kế theo mô hình phân tầng ba lớp (Three-Tier Architecture):
1.  **Presentation Layer (Frontend):** React/Vite SPA đơn trang, chịu trách nhiệm kết xuất giao diện trực quan và thu thập tương tác người dùng.
2.  **Application Layer (Backend):** Python FastAPI, xử lý logic ma trận hiệu chuẩn, điều phối hàng đợi lệnh và giao tiếp Serial.
3.  **Hardware Control Layer (Firmware):** Vi điều khiển Arduino Uno R3 nhận gói tin nhị phân và phát xung điều rộng PWM trực tiếp đến các bộ biến đổi cơ năng.

### 3.2 Thiết kế phần cứng (Hardware Design)
* **Bộ điều khiển:** Arduino Uno R3 tích hợp vi xử lý ATmega328P.
* **Mạch mở rộng:** Sensor Shield V5 giúp cách ly đường tín hiệu và phân bổ chân cắm Servo.
* **Cơ cấu chấp hành:** 6 động cơ Servo phân bổ trên các chân số (Digital Pins):

| Kênh | Khớp | Pin |
| --- | --- | --- |
| S0 | Base | D3 |
| S1 | Shoulder | D5 |
| S2 | Elbow | D6 |
| S3 | Wrist Pitch | D9 |
| S4 | Wrist Roll | D10 |
| S5 | Gripper | D11 |
* **Kích thước liên kết (ước lượng):**

| Từ | Đến | Chiều dài (khoảng) |
| --- | --- | ---: |
| S0 -> S1 | Base -> Shoulder | ~5 cm |
| S1 -> S2 | Shoulder -> Elbow | ~11.5 cm |
| S2 -> S3 | Elbow -> Wrist Pitch | ~10 cm |
| S3 -> S4 | Wrist Pitch -> Wrist Roll | 2 cm |
| S4 -> S5 (grabber open) | Wrist Roll -> Gripper (open) | 5 cm |
| S4 -> S5 (grabber closed) | Wrist Roll -> Gripper (closed) | 9 cm |

* **Hệ thống nguồn cấp:** Sử dụng nguồn DC ngoại vi từ 5V đến 6V, dung lượng dòng tải tối thiểu $\ge$ 5A để đảm bảo momen xoắn cho toàn tải 6 trục đồng thời, nối chung cực âm (Common Ground) với Arduino nhằm triệt tiêu nhiễu xung nhịp.

### 3.3 Thiết kế phần mềm và giao thức truyền thông (Software Design)
* **Giao thức Serial (UART):** Thiết lập cấu hình Baudrate tốc độ cao 115200 bps. Hệ thống sử dụng cơ chế bắt tay phần mềm (Handshake) thông qua kiểm tra chuỗi phản hồi hệ thống định danh như `SYSTEM_READY` nhằm loại bỏ lỗi nhận nhầm cổng ảo (Bluetooth COM Ports).
* **Cấu trúc dữ liệu Payload:** Giao thức Move API chuyển dịch dữ liệu dưới dạng cấu trúc nhị phân gói tin cố định 12-byte (chứa 6 từ mã góc `uint16_t` cho mỗi kênh Servo) nhằm tối ưu băng thông và giảm thiểu độ trễ xử lý ngắt của vi điều khiển.
* **Xử lý Logic tại Backend:** Tích hợp ma trận hiệu chuẩn kênh (Channel Calibration Matrix) thực hiện: bản đồ hóa kênh (channel mapping), đảo chiều quay vật lý (inversion), bù điểm trung hòa (neutral offsets), giới hạn logic (logical limits) và phong tỏa phong bì độ rộng xung microsecond ($\mu s$).

---

## CHƯƠNG 4: THỰC NGHIỆM, VẬN HÀNH VÀ KẾT QUẢ

### 4.1 Quy trình triển khai phần mềm và khởi động chuẩn
Hệ thống tuân thủ nghiêm ngặt chu trình khởi động tuần tự để phòng ngừa xung đột phần cứng:
1.  **Bước 1:** Kết nối phần cứng cáp USB Data Arduino vào máy chủ điều phối.
2.  **Bước 2:** Biên dịch và nạp chương trình `arduino_firmware.ino` qua Arduino IDE.
3.  **Bước 3:** Kích hoạt môi trường ảo Python và khởi chạy Backend máy chủ: `python main.py`.
4.  **Bước 4:** Khởi chạy Frontend: `npm run dev` tại cổng kết xuất local `http://localhost:3000/`.
5.  **Bước 5:** Đóng điện hệ thống nguồn động lực Servo ngoại vi và ra lệnh đưa hệ thống về vị trí gốc (`HOME`).

### 4.2 Ma trận giới hạn và cấu hình góc kiểm thử an toàn
Để bảo vệ hệ thống cơ khí khỏi hiện tượng kẹt dòng hoặc quá nhiệt động cơ, các giới hạn góc logic và cấu hình xuất phát được thiết lập an toàn:

| Ký hiệu | Tên khớp | Khớp vật lý | Chức năng hình học | Giới hạn góc logic | Cấu hình HOME an toàn |
| :---: | :--- | :---: | :--- | :---: | :---: |
| **S0** | Base | D3 | Xoay trái / phải | $0^\circ \dots 360^\circ$ | Góc canonic hệ thống |
| **S1** | Shoulder | D5 | Nâng hạ cánh tay | $0^\circ \dots 180^\circ$ | Góc canonic hệ thống |
| **S2** | Elbow | D6 | Khớp khuỷu tay | $0^\circ \dots 270^\circ$ | Góc canonic hệ thống |
| **S3** | Wrist Pitch | D9 | Gập cổ tay lên / xuống | $0^\circ \dots 150^\circ$ | Góc canonic hệ thống |
| **S4** | Wrist Roll | D10 | Xoay cổ tay (Cơ cấu kẹp)| $0^\circ \dots 180^\circ$ | Cô lập độc lập tọa độ |
| **S5** | Gripper | D11 | Cơ cấu kẹp / mở sản phẩm | $25^\circ \dots 70^\circ$ | $25^\circ$ (Mở an toàn) |

*Ghi chú an toàn cơ khí:* Giới hạn dưới khớp S5 cố định tại $25^\circ$ thay vì $0^\circ$ để loại trừ hoàn toàn điểm chặn chết cơ học gây phá hủy bánh răng Servo.

### 4.3 Kịch bản tương tác và Phím tắt vận hành điều khiển
Hệ thống tích hợp khóa bàn phím đơn lệnh (Single key lock) tại một thời điểm nhằm triệt tiêu xung đột hành trình, ánh xạ đối xứng các phím ký tự thay thế hoàn toàn cho phím mũi tên tránh hiện tượng trượt cuộn trang hiển thị Web:

* **Điều khiển khớp S0 (Base):** Phím `J` (Xoay trái) / Phím `L` (Xoay phải).
* **Điều khiển khớp S1 (Shoulder):** Phím `I` (Nâng lên) / Phím `K` (Hạ xuống).
* **Điều khiển khớp S2 (Elbow):** Phím `W` (Nâng lên) / Phím `S` (Hạ xuống).
* **Điều khiển khớp S3 (Wrist Pitch):** Phím `A` (Gập lên) / Phím `D` (Gập xuống).
* **Điều khiển khớp S4 (Wrist Roll):** Phím `Q` (Xoay trái) / Phím `E` (Xoay phải).
* **Điều khiển khớp S5 (Gripper):** Phím `Z` (Mở kẹp) / Phím `X` (Đóng kẹp).

### 4.4 Cơ chế xử lý sự cố khẩn cấp (Emergency Stop & Reset Latch)
Khi kích hoạt chế độ `EMERGENCY STOP` trên giao diện, Backend lập tức phát tín hiệu ngắt cưỡng bức, ra lệnh cho chương trình điều khiển nhúng thực hiện hàm `detach()` toàn bộ các kênh Servo. Trạng thái này cô lập hoàn toàn lực giữ của động cơ, bảo vệ an toàn cơ cấu khi xảy ra va chạm ngoại vật. Quá trình phục hồi yêu cầu trình tự: Bấm kích hoạt `Reset Latch` để xóa cờ trạng thái lỗi dịch vụ → Bấm lệnh `Reset Arm` để tái lập cấu hình hình học cánh tay về trạng thái `HOME`.

---

## KẾT LUẬN VÀ HƯỚNG PHÁT TRIỂN

### Kết luận
Nghiên cứu đã hoàn thiện trọn vẹn việc thiết kế, chế tạo và vận hành mô hình hệ thống cánh tay robot 6 trục dựa trên kiến trúc phân tầng mã nguồn mở. Việc chuyển đổi từ bo mạch mở rộng PCA9685 sang giao thức điều khiển trực tiếp trên Sensor Shield V5 giúp tối ưu hóa chu kỳ điều rộng xung vật lý, nâng cao tính đáp ứng thời gian thực của hệ thống. Giao diện điều khiển Web thân thiện, hoạt động ổn định và có khả năng chống nhiễu cổng truyền thông tốt nhờ thuật toán lọc handshake thông minh.

### Hướng phát triển
* Tích hợp hệ thống camera thu nhận ảnh để ứng dụng các thuật toán học máy (Computer Vision), tự động nhận diện tọa độ và phân loại sản phẩm theo màu sắc/hình dáng hoàn toàn tự động (Closed-loop control).
* Nâng cấp thuật toán nội suy quỹ đạo di chuyển (Trajectory Planning) dạng S-curve nhằm giảm hiện tượng gia tốc đột ngột, tăng tuổi thọ cơ khí cho hệ thống khớp robot.

---

## TÀI LIỆU THAM KHẢO

### Sách và Giáo trình kỹ thuật
[1] Nguyễn Tìm, *Giáo trình Robotics và Ứng dụng*, Nhà xuất bản Khoa học và Kỹ thuật, 2021.  
[2] J. J. Craig, *Introduction to Robotics: Mechanics and Control*, 4th ed., Pearson, 2018.  

### Tài liệu Đặc tả và Hệ thống phần mềm
[3] Đội ngũ Phát triển Robot, *Hướng Dẫn Kết Nối, Chạy Và Vận Hành Robotic Arm*, Tài liệu kỹ thuật dự án nội bộ, 2026.  
[4] Đội ngũ Phát triển Robot, *Changelog & Kiến trúc cập nhật mã nguồn hệ thống Servo 6 Trục*, Nhật ký phát triển mã nguồn mở, 2026.  
[5] FastAPI Development Team, *FastAPI Framework Reference Manual for High Performance ASGI Applications*, 2025.  
