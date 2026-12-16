import { test } from "node:test";
import assert from "node:assert/strict";
import {
  extractWeixinPayload,
  extractImageCandidate,
  extractInlineDataUrl,
  extractGatewayQr,
} from "../src/gateway-qr.mjs";

const BASE = "http://127.0.0.1:9999";
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const stubImageFetcher = () => async () => ({
  status: 200,
  headers: { get: () => "image/png" },
  buffer: Buffer.from(PNG, "base64"),
  truncated: false,
});

test("extracts a plain weixin payload", () => {
  const html = `<div>weixin://wxpay/bizpayurl?pr=ABC123</div>`;
  assert.equal(extractWeixinPayload(html), "weixin://wxpay/bizpayurl?pr=ABC123");
});

test("extracts an escaped weixin payload (\\/ and \\u0026)", () => {
  const html = `<script>var u = "weixin:\\/\\/wxpay\\/bizpayurl?pr=XY7&u0026x=1"</script>`.replace(
    "u0026",
    "\\u0026"
  );
  const payload = extractWeixinPayload(html);
  assert.ok(payload.startsWith("weixin://wxpay/bizpayurl?pr=XY7"));
});

test("picks an inline base64 image", () => {
  const html = `<img src="data:image/png;base64,${PNG}">`;
  assert.equal(extractInlineDataUrl(html), `data:image/png;base64,${PNG}`);
});

test("picks a same-origin img and downloads it", async () => {
  const html = `<img src="/qr.png">`;
  const result = await extractGatewayQr(html, BASE, { fetchImage: stubImageFetcher() });
  assert.equal(result.kind, "image");
  assert.match(result.image, /^data:image\/png;base64,/);
});

test("ignores a cross-origin img", () => {
  const html = `<img src="https://evil.example/qr.png">`;
  assert.equal(extractImageCandidate(html, BASE), null);
});

test("returns null for a JS-rendered H5 page", async () => {
  const html = "<html><script>mounted.then(renderQr)</script></html>";
  const result = await extractGatewayQr(html, BASE, { fetchImage: stubImageFetcher() });
  assert.equal(result.kind, null);
  assert.equal(result.payload, null);
  assert.equal(result.image, null);
});
