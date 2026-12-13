# Gửi ảnh — CV55

## Phương án nhóm dùng

Dùng Cloudinary để lưu ảnh, dùng WebSocket của thầy để gửi URL ảnh cho người hoặc phòng

Luồng: chọn ảnh → xem trước → xác nhận gửi → Fetch upload → lấy URL → đóng gói vào `mes` → SEND_CHAT → đối chiếu tin nhận/lịch sử

API hiện có nhận `mes` dạng chuỗi, chưa có endpoint gửi file ảnh trong tài liệu nhóm nhận được. Định dạng bên dưới là quy ước của frontend, không phải event mới của máy chủ

Phần 1 chốt hợp đồng và dữ liệu mẫu. Chưa gọi upload thật, chưa nối composer hay xác nhận máy chủ giữ nguyên chuỗi tin ảnh khi gửi và đọc lịch sử

## Chuẩn bị Cloudinary

1. Tạo tài khoản của nhóm và mở phần Upload presets trong Console
2. Tạo preset Unsigned, chỉ cho phép `jpg`, `jpeg`, `png`, `webp`, bật `disallow_public_id` và giữ chế độ sinh tên duy nhất để tránh ghi đè
3. Đặt thư mục lưu ảnh thử trong preset theo chế độ folder của tài khoản, không lấy thư mục từ người gửi
4. Sao chép `frontend/.env.example` thành `frontend/.env.local`, điền cloud name và preset name rồi khởi động lại dev server

```dotenv
VITE_CLOUDINARY_CLOUD_NAME=ten_cloud_cua_nhom
VITE_CLOUDINARY_UPLOAD_PRESET=ten_preset_cua_nhom
```

Đây là hai giá trị công khai, mọi biến `VITE_` đều có thể xuất hiện trong bản frontend. Không thêm API secret, mật khẩu hoặc chữ ký bí mật vào frontend hay Git

Preset unsigned cho phép upload không cần đăng nhập AppChat. Dùng cho bản demo, theo dõi dung lượng và tắt preset sau khi kết thúc thử nghiệm. URL ảnh là công khai, ai có URL có thể xem; không dùng ảnh riêng tư

Theo tài liệu Cloudinary, preset không có giới hạn dung lượng riêng cho từng preset. Mức 5 MiB bên dưới do frontend kiểm tra, không phải rào chắn phía máy chủ. Nếu cần xác thực tài khoản và áp dụng giới hạn bắt buộc phía máy chủ thì phải bổ sung backend ký upload

Nguồn cấu hình: [Upload presets](https://cloudinary.com/documentation/upload_presets), [Client-side uploading](https://cloudinary.com/documentation/client_side_uploading)

## File được chọn

- Mỗi tin một ảnh, có thể kèm nội dung chữ; chưa hỗ trợ nhiều ảnh hoặc video
- JPEG, PNG hoặc WebP, dung lượng lớn hơn 0 và tối đa 5 MiB (5 × 1024 × 1024 byte)
- Frontend kiểm tra MIME và dung lượng trước upload; Cloudinary kiểm tra định dạng thực tế theo preset, không chỉ dựa vào đuôi tên file
- Không đổi định dạng hoặc resize trong preset ở giai đoạn này để tránh nhầm metadata ảnh gốc và ảnh lưu
- Preview dùng object URL cục bộ và phải được thu hồi khi bỏ ảnh/tháo component. Không gửi `blob:`, `data:`, đường dẫn máy hay base64 vào chat
- Người dùng vẫn phải có phiên hợp lệ, đúng hội thoại và quyền gửi trước upload, kiểm tra lại trước SEND_CHAT

## Giao diện gửi ảnh

Một nút đính kèm trên toolbar mở bộ chọn ảnh; ảnh được chọn hiển thị cùng hàng trong composer. Nút **Gửi** chính gửi ảnh kèm nội dung chữ nếu có. Upload vẫn dùng `image/upload` và event `SEND_CHAT`; khi có chữ, `APPCHAT_IMAGE_V1` thêm mảng `runs` tùy chọn. Tin ảnh cũ không có `runs` vẫn đọc được. Chưa hỗ trợ gửi tệp thường.

## Hợp đồng upload cho CV56

Service triển khai trong `services/uploadApi.ts` với chữ ký

```ts
uploadImage(file: File, signal?: AbortSignal): Promise<UploadResult>
```

Kiểu dùng chung nằm ở `src/types/media.ts`, mẫu nằm ở `src/fixtures/imageMessages.ts`

Request: `POST https://api.cloudinary.com/v1_1/{cloudName}/image/upload`, body là FormData gồm `file` và `upload_preset`. Dùng `fetchJson` của CV10, không tự đặt Content-Type cho FormData, không gửi thông tin đăng nhập AppChat sang Cloudinary

Các trường cần đọc trong response Cloudinary

```json
{
  "secure_url": "https://res.cloudinary.com/<cloud-name>/image/upload/v123/appchat/anh-thu.jpg",
  "public_id": "appchat/anh-thu",
  "resource_type": "image",
  "format": "jpg",
  "bytes": 125000,
  "width": 800,
  "height": 600
}
```

Đây là mẫu cấu trúc, không phải log API thật. Adapter đổi `secure_url` thành `url`, `public_id` thành `publicId`, map `jpg`/`jpeg` sang `image/jpeg`, `png` sang `image/png`, `webp` sang `image/webp`

Chỉ trả success khi URL HTTPS thuộc cloud của nhóm, resource_type là image, định dạng được phép, public_id không rỗng, bytes là số dương trong giới hạn và width/height là số dương. Kiểm tra response ở runtime, không chỉ ép kiểu TypeScript

Kết quả frontend

```ts
{ status: 'success', data: UploadedImage }
{ status: 'error', error: { kind, message, statusCode? } }
```

`kind` gồm config, validation, http, network, parse và aborted. Config thiếu thì không gọi Fetch. Lỗi mạng chưa chứng minh ảnh chưa được lưu, không tự upload lại. Bỏ ảnh hoặc logout không đồng nghĩa đã xóa ảnh trên Cloudinary; việc xóa do người quản lý tài khoản xử lý, không đưa khóa xóa lên frontend

## Dạng tin ảnh qua WebSocket

Giữ nguyên SEND_CHAT với `type: people/room`, `to` và chuỗi `mes`. Ví dụ đích chat riêng

```json
{
  "action": "onchat",
  "data": {
    "event": "SEND_CHAT",
    "data": {
      "type": "people",
      "to": "ban_thu",
      "mes": "APPCHAT_IMAGE_V1{\"version\":1,\"type\":\"image\",\"clientMessageId\":\"55aabbcc00112233445566778899aabbcc\",\"image\":{\"url\":\"https://images.example.com/appchat/anh-thu.jpg\",\"publicId\":\"appchat/anh-thu\",\"mimeType\":\"image/jpeg\",\"bytes\":125000,\"width\":800,\"height\":600}}"
    }
  }
}
```

URL `images.example.com` trong mẫu chỉ để đối chiếu cấu trúc, không dùng làm ảnh tải thật hoặc nới kiểm tra URL production. Muốn dựng preview, Kiệt dùng ảnh thử cục bộ và tách rõ khỏi kết quả upload

- `APPCHAT_IMAGE_V1` + JSON của `ImageMessageContent`, không có dấu phân cách khác giữa prefix và JSON
- Chat phòng dùng `type: room` và đúng tên phòng, không lấy tên hội thoại đang mở sau khi upload xong để thay đích đã chụp lúc gửi
- Tạo clientMessageId một lần cho tác vụ gửi, giữ lại khi đối chiếu hoặc người dùng thử lại cùng tin; giữ nguyên phân biệt người/phòng trong khóa hội thoại
- 1.900 byte UTF-8 là mức giới hạn frontend chọn cho tin ảnh để thống nhất với tin chữ hiện có, chưa phải giới hạn máy chủ đã xác minh. Tính cả prefix và JSON bằng TextEncoder, báo lỗi nếu vượt, không cắt URL
- Trước upload, kiểm tra gói tin với biên metadata tối đa: URL 512 byte JSON, publicId 128 byte JSON, bytes 5 MiB và kích thước ảnh ở giá trị số hữu hạn lớn nhất. URL/publicId Cloudinary vượt biên này không được nhận; caption chỉ gồm khoảng trắng được bỏ như không có caption
- Giữ `APPCHAT_RICH_V1` cho tin chữ, không đổi RichMessageContent hoặc gửi ảnh vào trường runs
- Parser ảnh kiểm tra version, type, id và metadata như hợp đồng upload; đọc dữ liệu lịch sử cũng dùng cùng parser. Kiểm tra URL bằng isCloudinaryImageUrl trong utils/imageUrl.ts, không dùng startsWith trên chuỗi thô
- Chuỗi có prefix ảnh nhưng sai dữ liệu thì báo tin ảnh không hợp lệ, không render HTML hoặc tự tải URL chưa được kiểm tra
- Upload success chỉ nghĩa đã có ảnh trên storage. Tin chỉ Đã lưu khi đối chiếu được đúng clientMessageId, tác giả và hội thoại từ SEND_CHAT/lịch sử; không tự thêm nhãn Đã đọc hoặc Đã giao
- Trước khi bật gửi ảnh cho nhóm, phải thử URL thật qua SEND_CHAT ở chat riêng và phòng rồi đọc lại lịch sử, xác nhận payload không bị đổi hoặc cắt

## Chia phần ghép code

| CV | Người làm | Bàn giao |
| --- | --- | --- |
| CV55 | Mẫn | Quy ước này, types/mẫu, uploadImage và kiểm tra upload thật |
| CV56 | Kiệt | Chọn/xem trước/bỏ ảnh, parser/serializer, nhận URL từ uploadImage rồi gửi đúng đích |
| CV58 | Mẫn | Nối hủy upload và cleanup theo phiên, chặn kết quả phiên cũ |
| CV60 | Kiệt | Hiển thị ảnh nhận/lịch sử, ảnh lỗi và hành vi xem ảnh |
| CV51 | Khôi | Đối chiếu hợp đồng, bộ ảnh thử và ca quyền phòng, không chặn CV55 bắt đầu |

CV56 có thể dựng UI bằng mẫu trong lúc chờ uploadImage. Trước khi CV58 hoàn tất không coi luồng bỏ ảnh/đổi tài khoản/logout lúc upload đang chờ là đã nghiệm thu

## Cách kiểm tra phần 1

Trong Terminal WebStorm, mở `frontend`

```powershell
npm run build
npm run lint
```

Build kiểm tra types và dữ liệu mẫu khớp nhau, lint kiểm tra các file TypeScript mới. Phần 1 chưa có nút chọn ảnh trên web, chưa có test upload hoặc log upload thật; các phần đó làm ở bước sau


## Phần 2 — service upload

Đã có `uploadImage(file, signal?)` dùng Fetch của CV10. Service đọc hai biến VITE_CLOUDINARY trong env, kiểm tra file, gửi FormData và đổi phản hồi Cloudinary thành UploadedImage

- Thiếu cấu hình, file rỗng, quá 5 MiB hoặc MIME ngoài danh sách thì trả lỗi trước khi gọi Fetch
- FormData chỉ có file và upload_preset, không có mật khẩu hoặc mã phiên AppChat, không tự đặt Content-Type và không gửi cookie
- Chỉ trả success khi URL và metadata khớp hợp đồng ở trên
- Lỗi HTTP, mạng, JSON hoặc metadata sai đều trả lỗi, không tự upload lại
- Chuyển AbortSignal cho Fetch để hủy request hoặc việc đọc phản hồi, dùng cách phân loại lỗi của CV10. Phần tự hủy khi bỏ ảnh/logout/đổi tài khoản và bỏ kết quả tác vụ cũ vẫn thuộc CV58

### Chạy bằng phản hồi giả

Trong Terminal WebStorm, mở frontend

```powershell
npm test -- scripts/cv55-upload.test.ts
npm run build
npm run lint
```

Kỳ vọng 18 test đạt. Đây là Fetch giả, không tạo ảnh trên Cloudinary và không xác nhận tài khoản/preset thật đã hoạt động

### Thử Cloudinary thật

Điền cloud name và preset Unsigned của nhóm vào frontend/.env.local theo phần cấu hình phía trên. Nếu đang chạy dev server thì khởi động lại để đọc env mới

Chọn một ảnh JPEG/PNG/WebP thử nghiệm, không dùng ảnh riêng tư. Trong Terminal WebStorm tại frontend

```powershell
$env:APPCHAT_UPLOAD_FILE = 'C:\duong-dan\anh-thu.png'
try {
    npm test -- scripts/cv55-upload-live.test.ts
} finally {
    Remove-Item Env:APPCHAT_UPLOAD_FILE
}
```

Thay đường dẫn bằng ảnh thật trên máy. Test upload qua uploadImage rồi tải lại URL để kiểm tra HTTP thành công, Content-Type là ảnh và body có dữ liệu. Kỳ vọng 1 test đạt, có thể chụp terminal để đính kèm PR

Nếu không đặt APPCHAT_UPLOAD_FILE thì test tự bỏ qua; bỏ qua không tính là đã thử Cloudinary thật. Nếu thiếu cấu hình hoặc preset sai thì test báo lỗi, không chuyển sang dữ liệu mẫu

Mỗi lần chạy thật có thể lưu thêm một ảnh trong tài khoản. Test không tự xóa ảnh, nhóm có thể xem và xóa ảnh thử trong Cloudinary Media Library. Request được giới hạn thời gian, nhưng timeout hoặc hủy chưa chứng minh máy chủ chưa lưu ảnh

### Thử từ trình duyệt

Phần 2 chưa thêm nút chọn ảnh vào /chat. Khi CV56 nối composer, dùng cùng uploadImage và theo dõi Network: request POST tới Cloudinary có file/preset, success trả URL thì mới đóng gói tin qua WebSocket. Không coi test upload đơn lẻ là đã hoàn tất gửi/nhận ảnh trong chat

Đã thử Cloudinary thật ngày 24/11/2026: upload một ảnh PNG mẫu 32 × 32 qua uploadImage bằng preset của nhóm, nhận URL đúng cloud và tải lại được nội dung ảnh từ URL. Test thật đạt 1/1

Lượt phần 2 chạy bằng Vitest trong Node, chưa kiểm tra CORS trong trình duyệt, chưa gửi ảnh qua WebSocket hoặc hiển thị ảnh trong chat. Kết quả thử trình duyệt và ba định dạng thật nằm ở phần 3 bên dưới

Cấu hình nhóm đã điền ở frontend/.env.local, file này được Git bỏ qua. Máy khác cần tự điền cloud name/preset theo hướng dẫn, không lấy kết quả test skip làm bằng chứng upload thành công

Kết quả phần 2: 37/37 test giả, 1/1 test upload thật; toàn bộ bộ test khi không chọn ảnh có 134 ca đạt và 1 ca thật tự bỏ qua; build và lint đạt. Phần kiểm thử gửi–nhận ảnh và ảnh bằng chứng giao diện tiếp tục ở bước tích hợp


## Phần 3 — thử trên trình duyệt và bàn giao

Đã thử ngày 24/11/2026 bằng Chrome từ dev server Vite. Trang thử dùng đúng uploadImage, không thay Fetch hoặc phản hồi Cloudinary

| Trường hợp | Kết quả |
| --- | --- |
| Ảnh JPEG 80 × 60 | Một POST, upload thành công, trình duyệt đọc được response và tải được ảnh từ URL |
| Ảnh PNG 80 × 60 | Một POST, upload thành công, trình duyệt đọc được response và tải được ảnh từ URL |
| Ảnh WebP 80 × 60 | Một POST, upload thành công, trình duyệt đọc được response và tải được ảnh từ URL |
| File text | Trả lỗi validation, không có POST tới Cloudinary |
| Ảnh lớn hơn 5 MiB | Trả lỗi validation, không có POST tới Cloudinary |

CORS đã hoạt động cho lượt thử từ `http://127.0.0.1:5188`. Đây chưa phải kết quả cho domain triển khai sau này. Trang đăng nhập vẫn mở được, không có form upload thử trong giao diện sản phẩm

### Cách thử lại trên web

1. Điền hai cấu hình Cloudinary trong frontend/.env.local trên máy đang thử
2. Trong Terminal WebStorm tại frontend, chạy npm run dev
3. Mở `http://localhost:5173/scripts/check-upload.html`, nếu Vite báo cổng khác thì thay cổng tương ứng
4. Chọn ảnh JPEG/PNG/WebP nhỏ hơn 5 MiB, bấm Upload ảnh một lần
5. Chờ dòng Upload thành công, đã tải được ảnh từ URL, bên dưới có kết quả và ảnh thật tải từ Cloudinary
6. Mở DevTools Network, lọc upload: có một POST tới api.cloudinary.com cho lượt vừa bấm. Lúc đang upload nút và ô chọn file bị khóa
7. Thử một ảnh lớn hơn 5 MiB: hiện lỗi dung lượng và không có POST mới. Muốn đối chiếu các lỗi khác, chạy bộ Vitest giả ở phần 2

Đây là trang thử trong scripts, chỉ phục vụ kiểm tra service qua dev server. Không nằm trong menu hoặc route chat, không phải màn hình gửi ảnh của sản phẩm và không được đưa vào entry build chính. Trang không yêu cầu đăng nhập AppChat vì preset unsigned của Cloudinary hoạt động độc lập

Mỗi lần thử thành công có thể lưu thêm một ảnh. Ảnh xem trước trên trang này lấy từ URL Cloudinary trả về, không phải object URL cục bộ. Chưa có nút Gửi tin nhắn và không gọi SEND_CHAT

Bằng chứng để đính kèm PR: `CV55-upload-jpg.png`, `CV55-upload-png.png`, `CV55-upload-webp.png` và `CV55-chan-anh-qua-lon.png`

### Kiệt và Khôi tiếp tục từ đâu

- Kiệt dùng types/media.ts và uploadImage của CV55 cho CV56, giữ file/đích hội thoại tại lúc bắt đầu gửi. Chỉ serialize tin ảnh sau upload success, không coi upload success là tin đã lưu
- Khôi đối chiếu phương án trong CV51, thử quyền phòng khi nối đầy đủ, không dùng trang upload riêng này làm bằng chứng quyền gửi hoặc thành viên
- CV58 nối việc hủy và bỏ kết quả tác vụ cũ theo phiên. Caller phải chặn kết quả không còn thuộc file/tài khoản/hội thoại đang gửi
- Vòng SEND_CHAT → nhận tin → đọc lịch sử cho chat riêng/phòng vẫn phải kiểm tra sau khi CV56/CV60 được tích hợp

CV55 đã có hợp đồng, service upload và kết quả upload thật từ Node/trình duyệt. Chưa nghiệm thu toàn bộ tính năng gửi ảnh trong chat ở giai đoạn này


Bộ test upload đã gom 37 ca hiển thị thành 17 test theo hành vi, giữ các đầu vào và ca biên cũ. Lượt chạy sau khi viết lại: 17/17 upload giả, toàn bộ Vitest 114 đạt và 1 test thật bỏ qua khi không chọn ảnh. File test live giữ nguyên


### Cập nhật sau review CV55

URL upload và URL trong tin nhận/lịch sử phải dùng chung `isCloudinaryImageUrl(value, cloudName)` ở `utils/imageUrl.ts`. Hàm phân tích bằng new URL trước khi so khớp, vì trình duyệt có thể chuẩn hóa dấu .., %2e%2e hoặc gạch chéo ngược thành đường dẫn khác

- protocol là https, hostname đúng res.cloudinary.com
- Không có username/password hoặc cổng riêng; cổng HTTPS mặc định 443 được URL chuẩn hóa thành cổng trống
- pathname sau chuẩn hóa bắt đầu bằng /<cloudName>/image/upload/
- URL không phân tích được hoặc trỏ sang cloud khác thì từ chối, không đưa vào src ảnh

Giới hạn tin chữ/ảnh lấy từ `maxMessageBytes` trong types/message.ts. `maxImageMessageBytes` trong types/media.ts chỉ là tên export lại để giữ hợp đồng CV55, không khai báo thêm giá trị 1900. Giới hạn này vẫn là mức frontend chọn, chưa phải giới hạn máy chủ đã xác minh

Test sau review bổ sung URL đi qua .., %2e%2e, gạch chéo ngược, cổng riêng và cổng HTTPS mặc định. Bộ upload hiện có 18 test; các tình huống URL sai vẫn được gom theo hành vi


## CV58 phần 1 — quản lý lượt upload

Bộ quản lý nằm ở features/upload/uploadTask.ts, dùng lại uploadImage của CV55. Mỗi bộ giữ một lượt đang chạy, không lưu vào Redux hoặc storage

```ts
const upload = createUploadTask()
const res = await upload.start(file, conversation, sessionGeneration)
```

- Giữ lại file, loại/tên hội thoại và sessionGeneration lúc bắt đầu. Đổi đối tượng hội thoại bên ngoài không đổi đích đã chụp
- start tự hủy lượt trước của cùng bộ quản lý. Hai bộ quản lý riêng không hủy lẫn nhau
- cancel hủy lượt hiện tại, gọi lại khi không có lượt đang chạy thì không làm gì. Promise của start trả null khi lời gọi upload kết thúc, không phải ngay khi cancel được gọi. Hủy không bảo đảm ảnh chưa được Cloudinary lưu
- Lượt bị hủy hoặc bị thay thế trả null, kể cả khi service vẫn trả thành công hoặc ném lỗi đến muộn. Caller bỏ qua null, không dùng nó làm lỗi của ảnh mới
- Lượt hiện tại trả kết quả upload kèm conversation và sessionGeneration. Lỗi upload thông thường giữ nguyên kind/message và không tự thử lại
- Lỗi ngoài dự kiến được ném lại cho caller, controller vẫn được dọn. Lượt cũ kết thúc không dọn controller của lượt mới

Giữ một bộ quản lý trong vòng đời composer, không tạo lại mỗi lần gõ hoặc mỗi lần chọn ảnh. Khi cần dừng, gọi upload.cancel()

Ở phần 1, sessionGeneration chỉ là thông tin đi kèm, bộ quản lý chưa tự đọc phiên hiện tại hoặc quyền gửi. Phần 2 bên dưới bổ sung lớp quản lý theo phiên và nối vào đăng xuất. Hook ghép composer nằm ở phần 3, thao tác trên chat sẽ kiểm tra sau khi CV56 nối giao diện

### Chạy kiểm tra trong WebStorm

Mở Terminal tại frontend

```powershell
npm test -- scripts/cv58-upload-task.test.ts
```

Kỳ vọng 9 test đạt. Bộ test dùng uploadImage giả để điều khiển thứ tự trả lời, không gửi ảnh lên Cloudinary. Các ca gồm giữ đích/phiên, lỗi mạng, hủy, đổi lượt, phản hồi muộn, cleanup và hai bộ quản lý độc lập

Phần này chưa thêm thao tác trên giao diện chat. Trang scripts/check-upload.html vẫn chỉ thử service CV55; bằng chứng bỏ ảnh/logout khi đang upload cần kiểm tra sau khi ghép composer CV56


## CV58 phần 2 — hủy upload theo phiên

Dùng createSessionUploadTask ở features/upload/sessionUploadTask.ts khi nối giao diện chọn ảnh. Bộ này bọc createUploadTask của phần 1 và đọc phiên từ Redux

- Giữ phiên tại lúc tạo bộ quản lý, chụp đích khi gọi start(file, conversation). Trả kết quả như phần 1 hoặc null nếu đã hủy/đổi phiên
- cancel() dùng khi bỏ ảnh, đổi file hoặc đổi hội thoại, sau đó vẫn dùng bộ quản lý đó để upload ảnh khác
- dispose() dùng khi rời composer, bỏ đăng ký theo dõi Redux và đóng hẳn bộ quản lý. Gọi nhiều lần không gây lỗi
- Tạo bộ quản lý trong effect của composer theo sessionGeneration và dispose trong cleanup. Không tạo lại khi gõ chữ hoặc tạo subscription trong lúc render
- Đổi tài khoản, đăng nhập lại cùng username hoặc xóa/kiểm tra phiên đều hủy lượt đang chờ. Kết quả hoặc lỗi cũ đến muộn trả null
- endSession gọi cancelSessionUploads trước khi chờ LOGOUT. Cả bộ quản lý đã có và bộ mới tạo trong lúc chờ đều không được upload bằng phiên đang đăng xuất
- Chỉ đổi trạng thái socket hoặc nối lại cùng phiên không tự hủy request HTTP tới Cloudinary. Khi cần gửi tin sau đó vẫn phải chờ quyền gửi hợp lệ
- Hủy request không bảo đảm Cloudinary chưa lưu ảnh. Không tự upload lại, xóa ảnh trên cloud hoặc phát SEND_CHAT

### Phần chờ ghép CV56

Develop hiện chưa có giao diện chọn ảnh CV56, nên phần này chưa nối nút bỏ ảnh trên chat. Khi ghép, CV56 gọi cancel lúc bỏ/đổi ảnh hoặc chuyển hội thoại, bỏ qua kết quả null và dọn bằng dispose khi rời composer

Trước khi sử dụng URL hoặc gửi SEND_CHAT, caller phải kiểm tra file đang chọn, sessionGeneration, loại/tên hội thoại và quyền gửi hiện tại. Không đổi đích sang hội thoại vừa chọn, không gửi khi đã logout hoặc không còn quyền gửi phòng. Đây vẫn là bước ghép cần kiểm tra trên giao diện khi CV56 có code

### Kiểm tra trong WebStorm

Mở Terminal ở frontend rồi chạy

```powershell
npm test -- scripts/cv58-upload-task.test.ts scripts/cv58-session-upload.test.ts
npm run build
npm run lint
```

Kỳ vọng 21 test CV58 đạt, gồm 9 test quản lý lượt và 12 test theo phiên. Upload và LOGOUT trong bộ này được giả lập, không dùng tài khoản hoặc tải ảnh thật lên Cloudinary

Các ca mới kiểm tra đăng xuất khi LOGOUT còn chờ, chặn bộ quản lý tạo lại trong phiên cũ, đổi tài khoản, đăng nhập lại cùng username, lỗi trả muộn, hủy nhiều lượt, cleanup và nối lại socket cùng phiên

Chưa có cách thử bỏ ảnh trên giao diện chat ở phần này vì còn chờ CV56. Trang scripts/check-upload.html chỉ kiểm tra service CV55, không dùng làm bằng chứng cho vòng đời upload theo phiên


## CV58 phần 3 — hook để CV56 ghép composer

Hook useImageUpload nằm ở features/upload/useImageUpload.ts. Chưa thêm nút chọn ảnh vào chat hoặc đổi luồng tin chữ

CV56 giữ selectedFile, preview và object URL. Hook chỉ nhận file đã chọn, đích và hàm kiểm tra quyền để quản lý upload. Khi bỏ ảnh, CV56 gọi cancel và đặt selectedFile về null; khi đổi ảnh thì truyền File mới. Preview vẫn do CV56 tạo và gọi URL.revokeObjectURL khi bỏ/đổi ảnh hoặc unmount

### Cách gọi

Component dùng hook phải nằm trong Redux Provider của ứng dụng

```tsx
const imageUpload = useImageUpload({
    file: selectedFile,
    conversation,
    canSendNow,
})

async function confirmImage() {
    await imageUpload.upload((image, target) => {
        // CV56 đóng gói tin ảnh, tạo pending và gọi SEND_CHAT theo đích target
        sendUploadedImage(image, target)
    })
}

function removeImage() {
    imageUpload.cancel()
    setSelectedFile(null)
}
```

selectedFile, canSendNow và sendUploadedImage trong ví dụ là phần CV56 cung cấp, không phải các hàm mới của service upload

canSendNow nhận ConversationRef và trả boolean đồng bộ. Hàm phải đọc quyền hiện tại ở lúc được gọi, ví dụ lấy auth/rooms từ store.getState và yêu cầu rời phòng hiện tại. Không truyền hàm chỉ trả lại một biến canSend đã chụp trước lúc upload

Giữ điều kiện như ChatLayout: phiên hợp lệ, socket đã xác thực, không đang logout; chat phòng cần member/owner, không leaveRejected, không có OUT pending/unknown/success. So sánh cả kind và name, không chỉ tên hiển thị

Hook tự kiểm tra lại phiên, file, đích và kết nối trước khi bàn giao, còn điều kiện gửi phòng do canSendNow xác nhận. Khi đổi tài khoản phải xóa selectedFile và preview của tài khoản cũ trong phần state CV56, hook sẽ hủy lượt cũ và không tự upload ảnh sang phiên mới

### Kết quả trả về

| Trường | Ý nghĩa |
| --- | --- |
| status = idle | Chưa có lượt upload hoặc đã hủy |
| status = uploading | Request upload đang chờ |
| status = ready | Đã có URL nhưng chưa được gửi, chờ xác nhận lại |
| status = success | Đã chuyển ảnh cho callback CV56, chưa có nghĩa tin đã được máy chủ lưu |
| status = error | Không được bắt đầu hoặc upload lỗi, đọc error để hiển thị |
| status = send-error | Callback bước gửi gặp lỗi, không bàn giao lại cùng ảnh để tránh gửi trùng |
| error | Thông báo của lượt hiện tại, ảnh cũ không ghi đè lỗi của ảnh mới |
| upload(callback) | Chỉ chạy khi người dùng xác nhận, mỗi lượt chỉ bàn giao một lần |
| cancel() | Hủy lượt hiện tại, bỏ URL đã giữ và cho phép bắt đầu lượt mới |

Chọn ảnh, render lại, đổi trạng thái socket hoặc nhận lại quyền không tự gọi upload hay SEND_CHAT. Nút xác nhận nên khóa khi uploading, success hoặc send-error

- Đổi file, đổi loại/tên hội thoại, đổi phiên hoặc unmount đều dọn bộ quản lý cũ
- Bấm liên tiếp trong lúc upload không tạo thêm request
- Reconnect cùng phiên không hủy HTTP đang chạy. Nếu ảnh xong khi chưa được gửi thì giữ URL ở ready, nối lại không tự bàn giao; người dùng xác nhận lần nữa mới dùng URL đã có
- Callback nhận đúng đích đã chụp và được gọi đồng bộ, không chèn await giữa lúc nhận ảnh và tạo pending/gửi. Nếu CV56 cần chờ thêm việc khác thì phải kiểm tra lại phiên/đích/quyền ngay trước SEND_CHAT
- Nếu callback ném lỗi, hook báo send-error và không tự thử callback lần nữa vì tin có thể đã được gửi. CV56 xử lý bằng pending/clientMessageId và đối chiếu lịch sử, không gọi cancel để gửi lại ngay bằng mã mới
- Lỗi upload vẫn giữ thông báo gốc và không tự thử lại. Chỉ người dùng xác nhận mới gọi lại service
- Hook không tự tạo object URL, xóa ảnh trên Cloudinary, serialize tin ảnh hoặc gắn nhãn Đã lưu

### Test trong WebStorm

Sau khi lấy nhánh về, chạy npm ci trong frontend để có jsdom. Package này chỉ dùng cho test, không thêm vào mã chạy trên web

```powershell
npm test -- scripts/cv58-upload-task.test.ts scripts/cv58-session-upload.test.ts scripts/cv58-image-upload.test.tsx
npm run build
npm run lint
```

Kỳ vọng 41 test CV58 đạt: 9 quản lý lượt, 12 theo phiên, 20 hook composer. Bộ hook chạy React thật với createRoot/act trong jsdom, chỉ giả lập uploadImage và phản hồi LOGOUT. Không mock useState/useEffect, không upload ảnh thật lên Cloudinary

Các ca mới gồm chọn/bỏ/đổi file, người/phòng trùng tên, unmount, StrictMode, đổi tài khoản, logout trả chậm, logout chen trước callback, đổi quyền, ngắt socket, giữ URL để xác nhận lại, lỗi upload và lỗi ở bước gửi

Khung xử lý đã có để CV56 dùng trước. Chưa coi toàn bộ CV58 đã nghiệm thu trên /chat: sau khi ghép CV56 còn phải thử preview, nút bỏ/đổi ảnh, logout lúc upload, quyền phòng và SEND_CHAT/lịch sử bằng API thật


## CV59 phần 1 — nối upload với bản chat đã ghép ảnh

Nền develop 35aeabb đã có CV56, CV60 và CV62. Luồng trên ChatLayout dùng useImageDrafts để giữ ảnh riêng từng hội thoại, ImagePicker để chọn/xem trước/bỏ ảnh và uploadApi để gọi Cloudinary

useImageDrafts trước đây tự tạo AbortController, không đăng ký vào bộ hủy phiên của CV58. Phần này chuyển từng lượt gửi sang createSessionUploadTask. Không thay cả hook nháp bằng useImageUpload vì cần giữ nhiều nháp riêng theo người/phòng

- Bỏ/đổi ảnh, unmount và cancelUploads dọn bộ quản lý của đúng lượt
- endSession hủy HTTP đang chạy ngay khi bắt đầu logout, kể cả khi caller không gọi cancelUploads ở ChatLayout
- Phiên đang chờ LOGOUT không được mở lượt mới hoặc dùng URL đã giữ để gửi
- Lỗi HTTP/JSON/URL trả về được chuyển qua uploadApi và hiện trên ảnh nháp, không tự gửi hoặc upload lại
- Mất socket thoáng qua vẫn giữ HTTP theo CV62. Nếu upload xong lúc offline thì giữ URL và clientMessageId, lần xác nhận tiếp theo không Fetch lại
- Giữ nguyên kiểm tra quyền phòng CV62 và phân biệt người/phòng cùng tên
- finally dọn bộ quản lý và subscription sau khi lượt kết thúc

uploadApi và fetchJson hiện đã trả đúng dữ liệu/lỗi cho các ca phần 1, chưa cần sửa hai service này. Bộ test mới đi qua service thật để kiểm tra phần ghép, chỉ giả lập Fetch, LOGOUT và bước sendText

Script check-cv62.mjs có cập nhật dependency để đọc thêm uploadTask/sessionUploadTask thật. Giữ nguyên các ca kiểm tra quyền phòng đang có

### Chạy trong WebStorm

Mở Terminal tại frontend, chạy npm ci nếu chưa cài dependencies

```powershell
npm test -- scripts/cv59-upload-integration.test.tsx
npm test -- scripts/cv56-images.test.ts scripts/cv58-image-upload.test.tsx scripts/cv58-session-upload.test.ts scripts/cv58-upload-task.test.ts
node scripts/check-cv62.mjs
npm run build
npm run lint
```

Bộ CV59 phần 1 có 9 test: xác nhận mới Fetch, FormData/URL/ID đúng hợp đồng, HTTP 503, JSON hỏng, URL khác cloud, bỏ ảnh, logout lúc HTTP đang chờ, nối lại dùng URL cũ, chặn URL đã giữ khi logout và unmount. Một số test kiểm tra nhiều bước của cùng hành vi

Bộ này dùng React thật trong jsdom, uploadApi/fetchJson/serializer và Redux thật. Không upload lên Cloudinary hay phát tin tới máy chủ, kết quả chưa phải bằng chứng API thật

### Thử trên giao diện

1. Chạy npm run dev, đăng nhập tài khoản thử, mở chat riêng và chọn JPEG/PNG/WebP nhỏ hơn 5 MiB
2. Trước khi bấm Gửi ảnh phải có preview nhưng chưa có request image/upload. Bấm xác nhận một lần, kiểm tra FormData chỉ gồm file/upload_preset, không tự đặt Content-Type hoặc gửi thông tin đăng nhập AppChat
3. Khi upload thành công, tin gửi tới đúng người/phòng đã chọn, preview được dọn. Nhãn đã gửi yêu cầu không có nghĩa tin đã lưu, cần đọc lại lịch sử để đối chiếu
4. Dùng DevTools Request blocking chặn request tới api.cloudinary.com, chọn ảnh rồi gửi. Kỳ vọng báo Không có phản hồi từ máy chủ, ảnh nháp còn, không phát SEND_CHAT. Bỏ chặn rồi chủ động gửi lại
5. Giới hạn ca lỗi mạng kéo dài, phiên hết hạn, tải URL ảnh và bằng chứng API thật tiếp tục ở phần 2. Chưa đánh dấu hoàn tất toàn bộ CV59 từ các test giả lập phần 1


## CV59 phần 2 — mạng gián đoạn, phiên hết hạn và URL ảnh

Upload có thời hạn 30 giây tại uploadApi, tính cả lúc chờ header và đọc JSON. Đây là mức chờ của frontend cho bản demo, không phải thời hạn do Cloudinary công bố

- Quá thời gian thì adapter hủy Fetch, trả kind timeout và thông báo Upload quá 30 giây, ảnh nháp vẫn được giữ. Kiểm tra mạng rồi thử lại
- Bỏ ảnh/logout vẫn là hủy chủ động, không đổi thành timeout. Timer và listener hủy được dọn khi request kết thúc
- Timeout không chứng minh Cloudinary chưa lưu ảnh. Không tự upload lại; người dùng xác nhận thử lại mới tạo request khác, ảnh thử có thể còn trong cloud
- Mạng lỗi giữ ảnh nháp, không phát SEND_CHAT. Mạng trở lại không tự gửi, URL đã upload và clientMessageId được dùng lại khi phù hợp như phần 1
- Phiên hết hạn khi upload đang chờ hủy HTTP, bỏ kết quả muộn; callback giữ URL của phiên cũ cũng không gửi được
- MessageImage của CV60 đã có thông báo lỗi tải URL và Thử tải lại ảnh. Phần này kiểm tra lại bằng React/DOM, không sửa component hoặc gửi lại tin khi chỉ tải lại ảnh

### Chạy kiểm tra

Mở Terminal WebStorm tại frontend

```powershell
npm test -- scripts/cv59-upload-integration.test.tsx scripts/cv55-upload.test.ts
npm run build
npm run lint
```

CV59 hiện có 16 test tích hợp, cùng 18 test upload CV55 là 34 test. Các ca HTTP/body treo được kiểm tra bằng timer giả và Fetch giả, không cần chờ 30 giây trong CLI. CV55 đổi một kiểm tra để xác nhận signal gửi tới Fetch thật sự đã abort, không yêu cầu nó là cùng object signal do caller truyền vì adapter nay kết hợp thêm timeout

### Kết quả và bằng chứng

- Test API thật: scripts/cv55-upload-live.test.ts chạy đạt 1/1 với ảnh PNG mẫu, upload lên Cloudinary và tải lại URL trả về được. Không gửi tin ảnh cho tài khoản khác trong lượt này
- Giao diện /chat: giữ request Cloudinary ở trạng thái chờ có điều khiển. Sau 30 giây có thông báo timeout, preview/file nháp vẫn còn và nút Gửi ảnh được mở lại
- Giao diện phiên hết hạn: chủ động phát sessionCleared với thông báo hết phiên, ứng dụng về /login. Đây là giả lập trạng thái auth, không phải bằng chứng server tự từ chối RE_LOGIN trong lượt này
- Bằng chứng cục bộ: CV59-upload-timeout.jpg và CV59-phien-het-han.jpg, đính kèm trực tiếp khi tạo PR

Thử lại trên web: chọn ảnh → DevTools Network chuyển Offline trước khi bấm Gửi ảnh để thử lỗi mạng. Với request quá chậm, dùng Slow 3G và ảnh gần giới hạn 5 MiB để thử thời hạn 30 giây, kết quả phụ thuộc tốc độ mạng. Khi timeout, preview phải còn, không tự SEND_CHAT; có thể Bỏ ảnh hoặc chủ động xác nhận lại sau khi mạng ổn định

Thử URL ảnh: mở hội thoại có tin ảnh hợp lệ → chặn URL đó bằng DevTools Request blocking → tải lại để thấy Không tải được ảnh → bỏ chặn → bấm Thử tải lại ảnh. Chỉ tạo yêu cầu tải ảnh, không upload hoặc gửi lại tin

Lượt này không xác nhận lại đầy đủ gửi/nhận và đọc lịch sử ảnh giữa hai tài khoản ở chat riêng/phòng trên API thật, cũng chưa thử lỗi DNS hoặc mất mạng hệ điều hành kéo dài. Các trường hợp đó cần đối chiếu cùng bằng chứng CV56/CV60/CV62 trước khi nhóm chốt toàn luồng, không lấy test giả lập thay kết quả API thật


### Đối chiếu hai tài khoản bằng API thật — 03/12/2026

Tạo hai tài khoản thử riêng, dùng ảnh PNG mẫu 80 × 60, không gửi tới tài khoản của thành viên khác

Chat riêng: gửi qua ImagePicker tới tài khoản B, upload Cloudinary thành công. B mở được ảnh thật; sau reload, RE_LOGIN và đọc lại lịch sử có đúng một bản lưu ID 17033, clientMessageId ca8eaa9382959ee631587c64dbbdc99d, tác giả/đích khớp A/B. Ảnh tải được từ URL sau reload

Khi vừa mở chat phía nhận trước reload, quan sát hai bubble cùng URL; lịch sử sau reload chỉ có một bản lưu. Chưa kết luận server gửi/lưu trùng. Cần Kiệt đối chiếu ghép realtime và lịch sử ở CV25/CV26/CV30/CV60, không dùng lượt này để ghi toàn bộ UI gửi/nhận đã đạt

Chat phòng bị chặn: phòng thử cv59_room_1796313997472 tạo thành công, own đúng tài khoản A. Tài khoản B gọi JOIN_ROOM trả success nhưng userList trong phản hồi GET_ROOM_CHAT_MES gốc là [{ id: 765, name: Danh }], không có B. Adapter của B trả membership unknown và giao diện khóa Chọn ảnh với thông báo Chưa xác định quyền gửi ảnh trong phòng

Đây là dữ liệu đã đối chiếu trực tiếp bằng socket, chưa xác định nguyên nhân phía máy chủ/phiên. Không đổi membership để vượt qua kiểm tra, không gửi ảnh phòng hoặc thử OUT bằng phiên chưa được xác nhận danh tính. Cần người phụ trách API phối hợp Kiệt (adapter phòng) và Mẫn (auth/socket) xác minh trước khi thử lại

Bằng chứng cục bộ: CV59-chat-rieng-nhan-anh.jpg, CV59-chat-rieng-sau-reload.jpg, CV59-phong-quyen-chua-khop.jpg và CV59-live-result.json. Log chỉ giữ mã tin, URL và phản hồi phòng đã bỏ thông tin đăng nhập/mã phiên

Kết luận lượt API thật: chat riêng đã xác minh bản lưu và URL sau reload; UI lúc ghép realtime/history còn hiện tượng cần theo dõi. Chat phòng BLOCKED bởi thành viên không khớp tài khoản thử. Chưa nghiệm thu toàn bộ CV59, không ghi gửi ảnh phòng đã đạt
