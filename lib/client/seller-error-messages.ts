const SELLER_ERROR_MAP: Record<string, string> = {
  CANONICAL_PRODUCT_REQUIRED:
    "Sản phẩm vật lý cần được liên kết với Thư viện sản phẩm gốc trước khi phát hành Offer. Vui lòng chọn từ Thư viện hoặc để mặc định 'Tạo sản phẩm mới'.",
  PRODUCT_NAME_DUPLICATE:
    "Tên sản phẩm này đã tồn tại trong Thư viện của cửa hàng. Vui lòng chọn từ Thư viện hoặc đặt tên khác.",
  OFFER_NAME_DUPLICATE:
    "Tên Offer này đã tồn tại trong cửa hàng. Vui lòng đặt tên khác.",
  OFFER_SLUG_CONFLICT:
    "Đường dẫn (slug) của Offer này đã tồn tại trong cửa hàng. Vui lòng thử lại.",
  UNKNOWN_STOCK_MAPPING:
    "Cấu hình liên kết sản phẩm gốc hoặc phiên bản (variant) chưa khớp với Thư viện. Vui lòng chọn lại đúng sản phẩm từ Thư viện hoặc kiểm tra lại phiên bản.",
  SERVICE_STOCK_MAPPING_INVALID:
    "Dịch vụ hoặc sản phẩm số không thể gắn liên kết tồn kho của sản phẩm vật lý.",
  OFFER_MAPPING_IMMUTABLE:
    "Không thể thay đổi liên kết sản phẩm gốc hoặc phiên bản của Offer đã phát hành. Vui lòng tạo Offer mới nếu bạn cần đổi cấu trúc sản phẩm.",
  PRODUCT_VARIANT_STRUCTURE_IMMUTABLE:
    "Không thể thêm hoặc xóa phiên bản gốc khi đang sửa sản phẩm đã tồn tại trong Thư viện.",
  UNKNOWN_PRODUCT_VARIANT:
    "Phiên bản sản phẩm đã chọn không thuộc sản phẩm gốc này trong Thư viện.",
  PRODUCT_NOT_FOUND: "Không tìm thấy sản phẩm trong Thư viện sản phẩm.",
  PRODUCT_FORBIDDEN: "Bạn không có quyền thao tác với sản phẩm của cửa hàng khác.",
  OFFER_NOT_FOUND: "Không tìm thấy Offer hoặc Offer đã bị xóa.",
  OFFER_FORBIDDEN: "Bạn không có quyền chỉnh sửa Offer của cửa hàng khác.",
  STORE_FORBIDDEN: "Cửa hàng này không thuộc quyền quản lý của tài khoản hiện tại.",
  INVALID_COMBO_DISCOUNT:
    "Giá Combo sau giảm bắt buộc phải nhỏ hơn tổng số tiền gốc của các sản phẩm.",
  INVALID_COMBO_ITEMS: "Combo (Offer nhiều SP) phải có ít nhất 2 sản phẩm hoặc dịch vụ.",
  INVALID_COMBO_QUANTITY:
    "Số lượng mỗi sản phẩm trong Combo phải là số nguyên lớn hơn hoặc bằng 1.",
  INVALID_PAYLOAD:
    "Dữ liệu nhập vào chưa hợp lệ. Vui lòng kiểm tra lại tên, giá và các thông tin bắt buộc.",
  AUTH_SESSION_REQUIRED: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.",
  LOCAL_SELLER_SESSION_REQUIRED:
    "Phiên làm việc người bán chưa được kích hoạt hoặc đã hết hạn. Vui lòng đăng nhập lại.",
  SELLER_ROLE_REQUIRED: "Tài khoản hiện tại chưa có quyền người bán cho thao tác này.",
  STORAGE_OR_SERVER_ERROR:
    "Máy chủ đang bận hoặc gặp sự cố lưu trữ tạm thời. Vui lòng thử lại sau vài giây.",
  ERR_IDEMPOTENCY_PAYLOAD_MISMATCH:
    "Thao tác trước đó đang được xử lý với nội dung khác. Vui lòng tải lại trang rồi thử lại.",
  IN_PROGRESS: "Yêu cầu trước đó vẫn đang được xử lý. Vui lòng chờ giây lát.",
  PLAN_QUOTA_EXCEEDED:
    "Gói dịch vụ hiện tại đã đạt giới hạn. Vui lòng nâng cấp gói hoặc mua thêm Add-on.",
  PLAN_FEATURE_LOCKED: "Tính năng này chưa khả dụng ở gói dịch vụ hiện tại.",
  SERVER_COMMAND_RESULT_UNKNOWN:
    "Chưa nhận được xác nhận từ máy chủ. Vui lòng kiểm tra lại danh sách hoặc thử lại.",
  PREVIOUS_OPERATION_RESULT_UNKNOWN:
    "Chưa xác nhận được kết quả thao tác trước đó. Vui lòng kiểm tra lại dữ liệu trước khi thử lại.",
};

const UPPER_CODE_RE = /^[A-Z][A-Z0-9_]{2,}$/;

export function formatSellerErrorMessage(
  error: unknown,
  fallback = "Đã xảy ra lỗi khi xử lý yêu cầu. Vui lòng thử lại."
): string {
  const code =
    typeof error === "object" && error !== null && "code" in error && typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code.trim()
      : "";
  const rawMessage =
    error instanceof Error
      ? error.message.trim()
      : typeof error === "string"
        ? error.trim()
        : "";

  if (code && SELLER_ERROR_MAP[code]) {
    return SELLER_ERROR_MAP[code];
  }
  if (rawMessage && SELLER_ERROR_MAP[rawMessage]) {
    return SELLER_ERROR_MAP[rawMessage];
  }
  if (rawMessage) {
    if (UPPER_CODE_RE.test(rawMessage)) {
      return `Thao tác chưa hoàn tất (${rawMessage}). Vui lòng kiểm tra lại dữ liệu và thử lại.`;
    }
    return rawMessage;
  }
  return fallback;
}
