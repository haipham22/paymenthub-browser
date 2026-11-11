import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(root, "public");
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || "0.0.0.0";
const baseUrl = process.env.ONEPAY_BASE_URL || "https://mtf.onepay.vn/";
const bidvId = process.env.BIDV_ID;
const serviceId = process.env.BIDV_SERVICE_ID;
const secret = process.env.BIDV_SECRET_CODE;
const timezone = process.env.TIMEZONE || "Asia/Ho_Chi_Minh";

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".ico": "image/x-icon",
};

const md5 = (value) =>
  crypto.createHash("md5").update(value, "utf8").digest("hex");

const sendJson = (res, status, data) => {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(data));
};

const readJsonBody = async (req) => {
  const size = Number(req.headers["content-length"] || 0);
  if (size > 10_000) throw new Error("Request body too large");

  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
};

const callOnePay = async (endpoint, payload) => {
  const response = await fetch(new URL(endpoint, baseUrl), {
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

const getBill = async (customerId) => {
  const payload = {
    customer_id: customerId,
    service_id: serviceId,
    checksum: md5(`${secret}|${serviceId}|${customerId}`),
  };

  return callOnePay("paycollect/api/v1/banks/BIDVVNVX/getbill", payload);
};

const formatTransDate = () => {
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

const payBill = async ({ customerId, billId, amount, remark }) => {
  const transId = Date.now().toString();
  const transDate = formatTransDate();
  const payload = {
    trans_id: transId,
    bidv_id: bidvId,
    trans_date: transDate,
    customer_id: customerId,
    service_id: serviceId,
    bill_id: billId,
    amount,
    remark,
    sender_bank: process.env.BIDV_SENDER_BANK,
    sender_name: process.env.BIDV_SENDER_NAME,
    sender_account: process.env.BIDV_SENDER_ACCOUNT,
    checksum: md5(`${secret}|${transId}|${billId}|${amount}`),
  };

  const result = await callOnePay("paycollect/api/v1/banks/BIDVVNVX/paybill", payload);
  return { ...result, transId };
};

const handleApi = async (req, res, pathname) => {
  if (!bidvId || !serviceId || !secret) {
    return sendJson(res, 500, {
      ok: false,
      error: "Server payment config is missing. Fill .env first.",
    });
  }

  try {
    const body = await readJsonBody(req);

    if (pathname === "/api/get-bill") {
      const customerId = String(body.customerId || "").trim();
      if (!/^\d{10}$/.test(customerId)) {
        return sendJson(res, 400, { ok: false, error: "Invalid customer ID" });
      }

      const result = await getBill(customerId);
      return sendJson(res, result.status, result);
    }

    if (pathname === "/api/pay-bill") {
      const customerId = String(body.customerId || "").trim();
      const billId = String(body.billId || "").trim();
      const amount = String(body.amount || "").trim();
      const remark = String(body.remark || "").trim();

      if (!/^\d{10}$/.test(customerId) || !billId || !/^\d*[1-9]\d*$/.test(amount)) {
        return sendJson(res, 400, {
          ok: false,
          error: "Invalid customer ID, bill ID or amount",
        });
      }

      const result = await payBill({ customerId, billId, amount, remark });
      return sendJson(res, result.status, result);
    }

    return sendJson(res, 404, { ok: false, error: "Not found" });
  } catch (error) {
    return sendJson(res, 502, {
      ok: false,
      error: error?.message || "Upstream request failed",
    });
  }
};

const serveStatic = async (res, pathname) => {
  const relative = pathname === "/" ? "index.html" : pathname.slice(1);
  const filePath = path.resolve(publicDir, relative);

  if (!filePath.startsWith(publicDir + path.sep) && filePath !== publicDir) {
    res.writeHead(403).end("Forbidden");
    return;
  }

  try {
    const content = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const isVolatileAsset = [
      "/index.html",
      "/app.js",
      "/sw.js",
      "/manifest.webmanifest",
    ].includes(pathname);

    res.writeHead(200, {
      "content-type": mimeTypes[ext] || "application/octet-stream",
      "cache-control": isVolatileAsset ? "no-store" : "public, max-age=86400",
    });
    res.end(content);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
};

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, `http://${req.headers.host || "localhost"}`);

  if (pathname.startsWith("/api/")) {
    return handleApi(req, res, pathname);
  }
  return serveStatic(res, pathname);
});

server.listen(port, host, () => {
  console.log(`OnePay VietQR PWA: http://localhost:${port}`);
});
