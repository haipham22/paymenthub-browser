const qrPattern = /888888(\d{10})0208QRIBFTTA/;
let detector;
let stream;
let scanning = false;
let scanTimeout;
let currentCustomerId;
let currentBillId;
const fallbackCanvas = document.createElement("canvas");
const fallbackContext = fallbackCanvas.getContext("2d", { willReadFrequently: true });

const hasNativeDetector = "BarcodeDetector" in window;
const hasJsQrDecoder = typeof window.jsQR === "function";
const canScan = hasNativeDetector || hasJsQrDecoder;

const els = {
  camera: document.getElementById("camera"),
  cameraStatus: document.getElementById("camera-status"),
  scanButton: document.getElementById("scan-button"),
  resetButton: document.getElementById("reset-button"),
  manualForm: document.getElementById("manual-form"),
  manualInput: document.getElementById("manual-input"),
  paymentForm: document.getElementById("payment-form"),
  accountNumber: document.getElementById("account-number"),
  customerName: document.getElementById("customer-name"),
  billId: document.getElementById("bill-id"),
  amount: document.getElementById("amount"),
  remark: document.getElementById("remark"),
  resultCard: document.getElementById("result-card"),
  resultIcon: document.getElementById("result-icon"),
  resultTitle: document.getElementById("result-title"),
  resultDetail: document.getElementById("result-detail"),
  resultButton: document.getElementById("result-button"),
  resultClose: document.getElementById("result-close"),
  resultDismiss: document.getElementById("result-dismiss"),
};

const setCameraStatus = (text) => {
  els.cameraStatus.textContent = text;
};

const stopScan = () => {
  scanning = false;
  clearTimeout(scanTimeout);
  stream?.getTracks().forEach((track) => track.stop());
  stream = undefined;
  els.camera.srcObject = null;
  els.scanButton.textContent = "Bật quét QR";
  els.scanButton.disabled = !canScan;
};

const extractCustomerId = (value) => {
  const match = String(value || "").match(qrPattern);
  return match?.[1] || "";
};

const showResult = (success, title, detail) => {
  els.resultCard.classList.toggle("error", !success);
  els.resultIcon.textContent = success ? "✓" : "!";
  els.resultTitle.textContent = title;
  els.resultDetail.textContent = detail;
  els.resultCard.hidden = false;
  els.resultClose.focus();
};

const closeResult = () => {
  els.resultCard.hidden = true;
};

const request = async (url, payload) => {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({
    ok: false,
    error: "Invalid server response",
  }));
  return { response, data };
};

const lookupBill = async (customerId, sourceCustomerId) => {
  els.scanButton.disabled = true;
  setCameraStatus("Đang tra cứu bill...");

  try {
    const { response, data } = await request("/api/get-bill", { customerId });
    if (!response.ok || !data.ok) {
      throw new Error(data.body?.message || data.error || `HTTP ${response.status}`);
    }

    const bill = data.body?.data?.[0];
    currentCustomerId = sourceCustomerId || customerId;
    currentBillId = String(bill?.bill_id || data.body?.bill_id || customerId);

    els.accountNumber.textContent = `888888${currentCustomerId}`;
    els.customerName.textContent = String(data.body?.customer_name || "—");
    els.billId.textContent = currentBillId;
    els.amount.value = String(bill?.amount || "");
    els.amount.disabled = Boolean(Number(bill?.type || 0));
    els.paymentForm.hidden = false;
    els.resetButton.hidden = false;
    setCameraStatus(`Đã nhận bill: ${currentBillId}`);
  } catch (error) {
    setCameraStatus("Không tra cứu được bill");
    alert(error.message || "Không tra cứu được bill");
  } finally {
    els.scanButton.disabled = false;
  }
};

const resetApp = () => {
  stopScan();
  els.manualForm.reset();
  els.paymentForm.reset();
  els.paymentForm.hidden = true;
  els.resetButton.hidden = true;
  els.resultCard.hidden = true;
  els.accountNumber.textContent = "—";
  els.customerName.textContent = "—";
  els.billId.textContent = "—";
  setCameraStatus("Camera chưa bật");
};

const decodeCurrentFrame = async () => {
  if (detector) {
    const codes = await detector.detect(els.camera);
    return codes.length ? extractCustomerId(codes[0].rawValue) : "";
  }

  if (!hasJsQrDecoder || !els.camera.videoWidth || !els.camera.videoHeight) return "";

  const maxDimension = 720;
  const scale = Math.min(
    1,
    maxDimension / Math.max(els.camera.videoWidth, els.camera.videoHeight)
  );
  fallbackCanvas.width = Math.round(els.camera.videoWidth * scale);
  fallbackCanvas.height = Math.round(els.camera.videoHeight * scale);
  fallbackContext.drawImage(els.camera, 0, 0, fallbackCanvas.width, fallbackCanvas.height);

  const image = fallbackContext.getImageData(
    0,
    0,
    fallbackCanvas.width,
    fallbackCanvas.height
  );
  const code = window.jsQR(image.data, image.width, image.height, {
    inversionAttempts: "attemptBoth",
  });
  return code?.data ? extractCustomerId(code.data) : "";
};

const startScan = async () => {
  if (!canScan) {
    els.manualInput.focus();
    return;
  }

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "environment", width: { ideal: 1280 } },
      audio: false,
    });
    els.camera.srcObject = stream;
    await els.camera.play();
    scanning = true;
    els.scanButton.textContent = "Đang quét...";
    setCameraStatus(
      hasNativeDetector
        ? "Đưa mã VietQR vào khung"
        : "Đưa mã VietQR vào khung (fallback jsQR)"
    );

    const tick = async () => {
      if (!scanning) return;
      try {
        const customerId = await decodeCurrentFrame();
        if (customerId) {
          stopScan();
          await lookupBill(customerId);
          return;
        }
      } catch {
        // A transient frame decode error should not stop scanning.
      }
      scanTimeout = setTimeout(tick, 220);
    };
    tick();
  } catch (error) {
    setCameraStatus(error.name === "NotAllowedError" ? "Camera bị chặn" : "Không bật được camera");
  }
};

els.scanButton.addEventListener("click", () => {
  if (scanning) stopScan();
  else startScan();
});

els.resetButton.addEventListener("click", resetApp);
els.resultButton.addEventListener("click", resetApp);
els.resultClose.addEventListener("click", closeResult);
els.resultDismiss.addEventListener("click", closeResult);

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !els.resultCard.hidden) closeResult();
});

els.manualForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const raw = els.manualInput.value.trim();
  const customerId = /^\d{10}$/.test(raw) ? raw : extractCustomerId(raw);
  if (!customerId) {
    alert("Mã QR không đúng định dạng OnePay VietQR");
    return;
  }
  lookupBill(customerId);
});

els.paymentForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.target.querySelector("button[type=submit]");
  const amount = els.amount.value.replace(/[^\d]/g, "");

  if (!amount || Number(amount) === 0) {
    alert("Số tiền không được bằng 0");
    return;
  }

  button.disabled = true;
  button.textContent = "Đang xử lý...";
  try {
    const { response, data } = await request("/api/pay-bill", {
      customerId: currentCustomerId,
      billId: currentBillId,
      amount,
      remark: els.remark.value.trim(),
    });

    if (!response.ok || !data.ok) {
      throw new Error(data.body?.message || data.error || `HTTP ${response.status}`);
    }
    showResult(true, "Successfull!", `Giao dịch ${data.transId || ""} đã được xác nhận.`);
  } catch (error) {
    showResult(false, "Failed!", error.message || "Thanh toán không thành công.");
  } finally {
    button.disabled = false;
    button.textContent = "Thanh toán";
  }
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js?v=9ad2c0f-auth");
}

if ("BarcodeDetector" in window) {
  try {
    detector = new BarcodeDetector({ formats: ["qr_code"] });
  } catch {
    detector = undefined;
  }
}

if (!detector) {
  if (!hasJsQrDecoder) {
    els.scanButton.textContent = "Nhập mã bằng tay";
    setCameraStatus("Trình duyệt không có BarcodeDetector hoặc jsQR");
  } else {
    setCameraStatus("Sẵn sàng quét bằng fallback jsQR");
  }
}
