# App Chat

App Chat là ứng dụng chat frontend viết bằng React và TypeScript. Ứng dụng kết nối máy chủ của môn học qua WebSocket để xử lý tài khoản, hội thoại, phòng và tin nhắn. Ảnh được tải lên Cloudinary; ứng dụng gửi thông tin ảnh cùng tin nhắn qua WebSocket.

Repo này không chứa backend, máy chủ WebSocket hoặc cơ sở dữ liệu. Vì vậy, các luồng cần máy chủ chỉ hoạt động khi API của môn học truy cập được và phản hồi đúng hợp đồng trong `docs/HOP_DONG.md`.

## Tính năng hiện có

### Tài khoản và phiên

- Đăng ký, đăng nhập và đăng xuất.
- Lưu thông tin cần thiết để khôi phục phiên khi tải lại trang; không lưu mật khẩu trong session storage.
- Xác thực lại sau khi kết nối lại WebSocket và phân biệt lỗi phiên với timeout/chưa xác định.
- Chặn trang `/chat` khi chưa xác thực hoặc khi ứng dụng còn đang kiểm tra phiên.

### Hội thoại và phòng

- Xem hội thoại gần đây và lọc gợi ý theo người dùng hoặc phòng.
- Tra cứu chính xác username để mở chat riêng; trạng thái Online/Offline là kết quả tại thời điểm kiểm tra, không phải trạng thái thời gian thực.
- Tạo phòng, tham gia, rời phòng, tham gia lại phòng đã rời và xem thông tin thành viên theo dữ liệu/quyền server xác nhận.
- Giữ hội thoại đang chọn và dữ liệu cũ khi một số thao tác tải mới gặp lỗi; hiển thị trạng thái để người dùng biết cần thử lại hoặc kiểm tra quyền.

### Tin nhắn

- Chat riêng và chat phòng; tải lịch sử theo trang và nhận tin đến.
- Soạn văn bản, emoji, chữ đậm/nghiêng và chỉnh cỡ chữ.
- Enter gửi tin, Shift+Enter xuống dòng; giữ nháp riêng theo hội thoại trong phiên hiện tại.
- Hiển thị trạng thái gửi, lỗi hoặc chưa xác nhận. Ứng dụng không tự gửi lại tin chưa xác nhận để tránh tạo tin trùng.

### Ảnh

- Chọn và xem trước một ảnh JPEG, PNG hoặc WebP; giới hạn phía frontend là 5 MiB.
- Upload qua preset Cloudinary unsigned, sau đó gửi URL cùng metadata ảnh trong tin nhắn.
- Giữ ảnh nháp khi upload/gửi gặp lỗi phù hợp để người dùng có thể xem lại hoặc thử lại theo thao tác chủ động.
- Video và các loại tệp đính kèm khác hiện chưa được hỗ trợ.

## Hướng dẫn sử dụng

### Đăng ký và đăng nhập

1. Mở `/login` và chọn tab **Đăng ký** hoặc **Đăng nhập**.
2. Username chỉ dùng chữ cái Latin không dấu, số và dấu gạch dưới (`_`). Khi đăng ký, nhập lại mật khẩu ở ô xác nhận.
3. Sau khi đăng ký thành công, đăng nhập bằng tài khoản vừa tạo. Lỗi từ server sẽ hiển thị cạnh trường nhập hoặc trên form.
4. Khi đăng nhập thành công, ứng dụng mở `/chat`. Nếu tải lại trang, ứng dụng kiểm tra phiên đã lưu trước khi quyết định mở chat hay quay về đăng nhập.
5. Chọn **Đăng xuất**. Nếu còn nháp, xác nhận đăng xuất sẽ kết thúc phiên; hủy xác nhận sẽ giữ nháp.

### Mở chat riêng

1. Chọn một hội thoại trong mục **Tất cả hội thoại** để mở lịch sử.
2. Để tìm người không có trong gợi ý gần đây, nhập đúng username trong ô tra cứu và bấm **Kiểm tra**.
3. Khi server xác nhận tài khoản tồn tại, ứng dụng mở chat riêng. Nếu server không xác nhận được do lỗi hoặc mất kết nối, kết quả được báo riêng, không coi lỗi mạng là username không tồn tại.
4. Thanh Online/Offline chỉ phản ánh lần kiểm tra gần nhất. Bấm **Làm mới** để yêu cầu kiểm tra lại.

### Tạo, tham gia hoặc rời phòng

1. Chọn **Tạo phòng** hoặc **Tham gia phòng**, nhập tên và xác nhận thao tác.
2. Chỉ khi server trả kết quả phù hợp thì ứng dụng mới cập nhật trạng thái phòng và quyền thành viên.
3. Mở thông tin phòng để xem thành viên nếu dữ liệu đã được tải.
4. Thành viên có thể rời phòng theo quyền server. Phòng đã rời được thu gọn ở cuối sidebar; mở mục đó rồi chọn phòng để tham gia lại.
5. Nếu thao tác timeout, kết quả có thể chưa xác định. Ứng dụng không tự lặp lệnh tạo/tham gia/rời phòng; hãy kiểm tra lại trạng thái trước khi thao tác tiếp.

### Soạn và gửi tin

1. Mở hội thoại rồi nhập nội dung trong ô soạn.
2. Nhấn **Enter** để gửi hoặc **Shift+Enter** để xuống dòng. Trong lúc bộ gõ tiếng Việt đang composition, Enter không được dùng để gửi.
3. Dùng các nút **B**, **I**, chọn cỡ chữ hoặc **Emoji** để định dạng nội dung.
4. Nếu mất kết nối hoặc server chưa xác nhận, nháp được giữ theo hội thoại. Tin chưa xác nhận không được gửi tự động lần nữa.

### Gửi ảnh

1. Mở chat riêng hoặc phòng, bấm nút **+** ở thanh soạn và chọn ảnh JPEG, PNG hoặc WebP nhỏ hơn hoặc bằng 5 MiB.
2. Ứng dụng kiểm tra file trước khi upload, gửi ảnh lên Cloudinary và hiển thị ảnh nháp trong composer.
3. Kiểm tra ảnh xem trước rồi chủ động bấm **Gửi**. Upload thành công chưa đồng nghĩa tin nhắn đã được gửi.
4. Nếu upload thất bại hoặc mất kết nối, xem lại trạng thái ảnh nháp. Ứng dụng không tự gửi lặp tin ảnh khi chưa rõ kết quả.

Giới hạn 5 MiB được kiểm tra ở frontend, không phải giới hạn bắt buộc do backend áp dụng. Chi tiết định dạng, hợp đồng tin ảnh, xử lý timeout và các giới hạn chưa được API xác nhận nằm trong [docs/MEDIA_DECISION.md](docs/MEDIA_DECISION.md).

## Luồng dữ liệu chính

### Xác thực

```text
AuthForm
  → authApi
  → socketClient
  → WebSocket API
  → cập nhật Redux và sessionStorage khi thành công
  → ProtectedRoute cho phép mở /chat
```

### Tin nhắn văn bản

```text
Composer
  → kiểm tra kết nối, phiên, nội dung và quyền gửi
  → chatApi/socketClient gửi event theo hợp đồng
  → nhận phản hồi hoặc đối chiếu lịch sử
  → cập nhật trạng thái tin và bản nháp
```

Khi kết quả gửi chưa rõ, tin được giữ ở trạng thái chưa xác nhận và không tự gửi lại. Việc này tránh tạo bản sao nếu server đã nhận tin nhưng phản hồi bị mất.

### Tin nhắn ảnh

```text
AttachmentPicker
  → kiểm tra định dạng và dung lượng
  → uploadApi gửi file tới Cloudinary
  → nhận URL và metadata đã kiểm tra
  → composer tạo nội dung tin ảnh
  → chatApi/socketClient gửi tin theo hợp đồng WebSocket
```

Upload Cloudinary và gửi tin nhắn là hai bước riêng. Một ảnh đã upload có thể tồn tại trên Cloudinary dù bước gửi tin thất bại hoặc timeout.

## Công nghệ

- React 19, TypeScript và Vite 8.
- Redux Toolkit, React Redux và React Router.
- WebSocket trình duyệt cho các nghiệp vụ theo API của môn học.
- Fetch API cho request HTTP, gồm upload Cloudinary.
- Vitest và jsdom cho unit/component test; ESLint và TypeScript cho kiểm tra mã nguồn.

Phiên bản chi tiết nằm trong `frontend/package.json` và `frontend/package-lock.json`.

## Cấu trúc repo

```text
frontend/
|-- scripts/          # Vitest, script kiểm tra luồng và trang thử upload
`-- src/
    |-- components/   # ChatLayout, sidebar, danh sách và bubble tin
    |-- features/
    |   |-- auth/
    |   |-- chat/
    |   |-- editor/
    |   |-- rooms/
    |   |-- upload/
    |   `-- users/
    |-- fixtures/     # Dữ liệu/service giả lập cho các luồng chưa nối API
    |-- hooks/
    |-- routes/
    |-- services/     # Auth, chat, room, user, upload và socket client
    |-- store/        # Redux store và slices
    |-- styles/
    |-- types/
    `-- utils/
docs/                  # Hợp đồng, quyết định kỹ thuật và kết quả kiểm thử
```

## Cài đặt và chạy

Cần cài Node.js và npm. Từ thư mục repo:

```bash
cd frontend
npm install
npm run dev
```

Vite sẽ in địa chỉ local trong terminal. Mở địa chỉ đó trên trình duyệt. Để tạo bản build và mở thử bản build:

```bash
npm run build
npm run preview
```

## Cấu hình Cloudinary

Tạo `frontend/.env.local` dựa trên `frontend/.env.example`:

```dotenv
VITE_CLOUDINARY_CLOUD_NAME=
VITE_CLOUDINARY_UPLOAD_PRESET=
```

Điền cloud name và tên upload preset unsigned của nhóm rồi khởi động lại Vite. Chỉ dùng giá trị cấu hình công khai trong biến `VITE_`; tuyệt đối không đặt API secret, mật khẩu hoặc mã phiên ở frontend. Preset unsigned có thể được gọi từ trình duyệt, nên cần giới hạn định dạng, dung lượng và thư mục ở mức phù hợp. Không đưa `.env.local` lên GitHub.

## Kiểm thử và kiểm tra mã nguồn

Chạy trong thư mục `frontend`:

```bash
npm test
npm run lint
npm run build
```

Chạy riêng một test Vitest:

```bash
npm test -- scripts/cv55-upload.test.ts
```

Các script `check-*.mjs` và `*-live.test.ts` là những công cụ riêng cho từng luồng. Một số script chỉ dùng fixture/mock; script live có thể kết nối API thật hoặc tạo dữ liệu trên server. Đọc hướng dẫn trong script và tài liệu tương ứng trước khi chạy, chỉ dùng tài khoản/phòng thử được phép và không đưa thông tin xác thực vào log hoặc commit.

## API và tài liệu

- WebSocket API của môn học: `wss://chat.longapp.io.vn/chat/chat`.
- [Hợp đồng event và dữ liệu](docs/HOP_DONG.md).
- [Quyết định kỹ thuật và kiểm thử ảnh](docs/MEDIA_DECISION.md).
- [Hợp đồng HTTP và Fetch](docs/HTTP_FETCH.md).
- [Luồng giao diện chat](docs/CHAT_UI.md).
- Các tài liệu kiểm thử auth, chat, rich text và phòng trong `docs/TEST_*.md`.

Ứng dụng kết nối trực tiếp dịch vụ bên ngoài; repo không chứa API backend hay database. Các đường dẫn `/login` và `/chat` trên máy chủ tham chiếu là trang giao diện, không phải endpoint REST. Khi API thay đổi, đối chiếu hợp đồng và dữ liệu thực tế trước khi đổi parser.

## Đóng góp

Tạo nhánh từ `develop`, thực hiện thay đổi theo CV, rồi mở pull request vào `develop` để nhóm review. Với thay đổi logic, chạy test liên quan; với thay đổi UI, kèm ảnh trạng thái trước/sau và kiểm tra màn hình nhỏ khi phù hợp. Không commit mật khẩu, mã phiên, log chat riêng hoặc file `.env.local`.
