# CV33 — Kiểm thử chéo tài khoản và điều hướng

## Bản đã thử

- Người kiểm tra: Cao Tuấn Kiệt, ngày 26/11/2026, UTC+7.
- Nhánh `test/kiet/cv33`, base develop `30b385c`, đã có CV12 và CV32 (PR #50).
- Chỉ kiểm tra sai mật khẩu, refresh `/chat`, hết phiên và logout có nháp.
- Không thay đổi code ứng dụng, không phát hiện lỗi editor cần sửa trong các ca này.

## Kết quả trên giao diện với máy chủ giả cục bộ

Chạy toàn bộ App, router, Redux, auth và editor của dự án. Cấu hình Vite tạm bên ngoài repo chỉ đổi địa chỉ socket của authApi khi phục vụ trang thử. File ứng dụng trong repo giữ nguyên.

App chạy tại `127.0.0.1:5175`, WebSocket thử tại `127.0.0.1:5187`, dùng tài khoản giả cục bộ. Nhãn “API thật” trong dropdown chỉ cho biết ứng dụng dùng adapter, không chứng minh đang kết nối máy chủ production.

| Ca | Thao tác | Kết quả quan sát |
| --- | --- | --- |
| Sai mật khẩu | Nhập sai, sau đó nhập đúng tài khoản thử | Sai: giữ `/login`, báo Đăng nhập không thành công. Đúng: vào `/chat` |
| Refresh `/chat` | Tải lại trang sau khi đăng nhập | Có RE_LOGIN success, vẫn vào chat với đúng tài khoản thử |
| Hết phiên | Cho phiên giả hết hạn, sau đó reload `/chat` | RE_LOGIN error, về `/login`, báo Phiên đã hết hạn, vui lòng đăng nhập lại; không còn editor |
| Logout có nháp | Gõ nháp, mở Đăng xuất, Hủy rồi mở lại và Tiếp tục | Có cảnh báo mất nháp; Hủy giữ nguyên nội dung; xác nhận về login. Đăng nhập lại và mở cùng hội thoại thấy nháp rỗng |

Các lượt thành công chạy khoảng 18:23–18:36 UTC+7. Log máy chủ thử chỉ ghi thời điểm, event và status; không ghi mật khẩu hoặc mã phiên.

## Lượt thử API production và ghi nhận cho Mẫn

Một lần thử đăng nhập sai mật khẩu bằng tài khoản đã được cấp trên giao diện nối API production trả **Không thể kết nối để đăng nhập**. Chưa nhận được phản hồi nghiệp vụ để xác nhận ca sai mật khẩu thật.

Đề nghị Mẫn đối chiếu kết nối khi kiểm tra nền tảng. Chưa đủ dữ liệu xác định lỗi nằm ở mạng thử hay máy chủ; không gán nguyên nhân và không sửa auth/socket trong CV33.

Các kết quả cục bộ ở trên không được tính là PASS trên API production. Không tiếp tục điều tra API hoặc thêm ca ngoài bốn tiêu chí CV33.

## Kiểm tra tự động

Chạy trong `frontend`:

```powershell
npx vitest run scripts/cv12-auth-errors.test.ts -t 'sai mật khẩu'
npx vitest run scripts/cv08-restore.test.ts scripts/cv11-logout-dialog.test.ts scripts/cv11-end-session.test.ts
npm run build
npm run lint
```

- Ca sai mật khẩu: 1 PASS, 1 SKIP do lọc bỏ ca đăng ký ngoài phạm vi.
- Ba file restore/logout: 10 PASS.
- Build (gồm TypeScript) và lint đạt.

Đây là test giả lập sẵn có, không phải kết quả gọi API production. Không bổ sung script test vào repo.

## Bằng chứng

Ảnh giữ ngoài repo để người phụ trách đính kèm trực tiếp vào mô tả PR, giống cách bàn giao CV14. Chưa có PR CV33 hoặc ảnh được tải lên PR tại thời điểm ghi báo cáo.

- `01-wrong-password.png`: lỗi sai mật khẩu trên máy chủ giả cục bộ.
- `02-refresh-chat.png`: trở lại chat sau refresh và RE_LOGIN success.
- `03-logout-dialog.png`: cảnh báo mất nháp. Kết quả Hủy giữ nháp và đăng nhập lại nháp rỗng dựa trên textContent đã quan sát, không suy riêng từ ảnh hộp thoại.
- `04-expired-session.png`: thông báo hết phiên sau RE_LOGIN bị từ chối.

## Kết luận bàn giao kiểm thử

Đã kiểm tra bốn ca CV33 trên ứng dụng đầy đủ với máy chủ giả cục bộ, có review độc lập fixture/log và ảnh. Chưa thấy lỗi editor cần sửa; không thay đổi file của Mẫn hoặc Khôi.

Ca hết phiên chỉ xác nhận reload rồi RE_LOGIN bị từ chối, chưa chứng minh tự phát hiện hết hạn khi đang mở `/chat`. Máy chủ giả không kiểm tra quyền đọc GET_USER_LIST/history nên không dùng lượt này kết luận về bảo mật backend.

API production chưa được kiểm chứng đầy đủ vì lượt kết nối không thành công. Ghi rõ giới hạn để người review quyết định nghiệm thu; không tự đổi trạng thái phân công hoặc kết quả kiểm thử của thành viên khác.
