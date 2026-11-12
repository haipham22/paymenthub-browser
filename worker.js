// Cloudflare Worker entry: Basic-auth gate + OnePay proxy, static assets via ASSETS binding.
const encoder = new TextEncoder();

const sendJson = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });

// SHA-256 both sides before comparing; Workers has no timingSafeEqual.
const basicAuthOk = async (request, env) => {
  // Leave both auth vars empty to run the PWA without authentication.
  const authEnabled = Boolean(env.BASIC_AUTH_USER && env.BASIC_AUTH_PASSWORD);
  if (!authEnabled) return true;

  const header = request.headers.get("authorization");
  if (!header?.startsWith("Basic ")) return false;

  let decoded;
  try {
    decoded = atob(header.slice(6));
  } catch {
    return false;
  }
  const colon = decoded.indexOf(":");
  if (colon < 0) return false;

  const [expected, actual] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(`${env.BASIC_AUTH_USER}:${env.BASIC_AUTH_PASSWORD}`)),
    crypto.subtle.digest("SHA-256", encoder.encode(decoded)),
  ]);
  const a = new Uint8Array(expected);
  const b = new Uint8Array(actual);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
};

const unauthorized = () =>
  new Response("Unauthorized", {
    status: 401,
    headers: { "www-authenticate": 'Basic realm="OnePay", charset="UTF-8"' },
  });

const md5Hex = async (value) => {
  // "MD5" digest is a Cloudflare Workers extension to WebCrypto.
  const digest = await crypto.subtle.digest("MD5", encoder.encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
};

const readJsonBody = async (request) => {
  const size = Number(request.headers.get("content-length") || 0);
  if (size > 10_000) throw new Error("Request body too large");

  const text = await request.text();
  if (!text) return {};
  return JSON.parse(text);
};

const callOnePay = async (env, endpoint, payload) => {
  const response = await fetch(new URL(endpoint, env.ONEPAY_BASE_URL), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify(payload),
  });

  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text };
  }

  return { ok: response.ok, status: response.status, body };
};

const getBill = async (env, customerId) => {
  const payload = {
    customer_id: customerId,
    service_id: env.BIDV_SERVICE_ID,
    checksum: await md5Hex(`${env.BIDV_SECRET_CODE}|${env.BIDV_SERVICE_ID}|${customerId}`),
  };

  return callOnePay(env, "paycollect/api/v1/banks/BIDVVNVX/getbill", payload);
};

const formatTransDate = (timezone) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  })
    .format(new Date())
    .match(/(\d{4})-(\d{2})-(\d{2}), (\d{2}):(\d{2}):(\d{2})/);

  if (!parts) return new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  return `${parts[1]}${parts[2]}${parts[3]}${parts[4]}${parts[5]}${parts[6]}`;
};

const payBill = async (env, { customerId, billId, amount, remark }) => {
  const transId = Date.now().toString();
  const transDate = formatTransDate(env.TIMEZONE);
  const payload = {
    trans_id: transId,
    bidv_id: env.BIDV_ID,
    trans_date: transDate,
    customer_id: customerId,
    service_id: env.BIDV_SERVICE_ID,
    bill_id: billId,
    amount,
    remark,
    sender_bank: env.BIDV_SENDER_BANK,
    sender_name: env.BIDV_SENDER_NAME,
    sender_account: env.BIDV_SENDER_ACCOUNT,
    checksum: await md5Hex(`${env.BIDV_SECRET_CODE}|${transId}|${billId}|${amount}`),
  };

  const result = await callOnePay(env, "paycollect/api/v1/banks/BIDVVNVX/paybill", payload);
  return { ...result, transId };
};

const handleApi = async (request, env, pathname) => {
  if (!env.BIDV_ID || !env.BIDV_SERVICE_ID || !env.BIDV_SECRET_CODE) {
    return sendJson({ ok: false, error: "Server payment config is missing." }, 500);
  }

  try {
    const body = await readJsonBody(request);

    if (pathname === "/api/get-bill") {
      const customerId = String(body.customerId || "").trim();
      if (!/^\d{10}$/.test(customerId)) {
        return sendJson({ ok: false, error: "Invalid customer ID" }, 400);
      }

      const result = await getBill(env, customerId);
      return sendJson(result, result.status);
    }

    if (pathname === "/api/pay-bill") {
      const customerId = String(body.customerId || "").trim();
      const billId = String(body.billId || "").trim();
      const amount = String(body.amount || "").trim();
      const remark = String(body.remark || "").trim();

      if (!/^\d{10}$/.test(customerId) || !billId || !/^\d*[1-9]\d*$/.test(amount)) {
        return sendJson({ ok: false, error: "Invalid customer ID, bill ID or amount" }, 400);
      }

      const result = await payBill(env, { customerId, billId, amount, remark });
      return sendJson(result, result.status);
    }

    return sendJson({ ok: false, error: "Not found" }, 404);
  } catch (error) {
    return sendJson({ ok: false, error: error?.message || "Upstream request failed" }, 502);
  }
};

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);

    if (!(await basicAuthOk(request, env))) return unauthorized();

    if (pathname.startsWith("/api/")) return handleApi(request, env, pathname);
    return env.ASSETS.fetch(request);
  },
};
