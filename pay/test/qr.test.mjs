import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeQrDataUrl, encodeMatrix } from "../src/qr.mjs";

test("encodes a payload to a valid PNG data URL", () => {
  const { dataUrl, moduleCount, version } = encodeQrDataUrl("weixin://wxpay/bizpayurl?pr=abc");
  assert.match(dataUrl, /^data:image\/png;base64,/);
  const raw = Buffer.from(dataUrl.split(",")[1], "base64");
  assert.deepEqual([...raw.slice(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const width = raw.readUInt32BE(16);
  const height = raw.readUInt32BE(20);
  assert.equal(width, height);
  assert.ok(width > moduleCount); // includes quiet zone
  assert.ok(version >= 1 && version <= 10);
});

test("matrix has no unfilled cells and finder corners are dark-rimmed", () => {
  const { matrix } = encodeMatrix("weixin://wxpay/bizpayurl?pr=abc123");
  const n = matrix.length;
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      assert.notEqual(matrix[r][c], null);
    }
  }
  assert.equal(matrix[0][0], true);
  assert.equal(matrix[0][n - 1], true);
  assert.equal(matrix[n - 1][0], true);
});

test("different payloads produce different matrices", () => {
  const a = encodeMatrix("weixin://wxpay/bizpayurl?pr=aaa").matrix;
  const b = encodeMatrix("weixin://wxpay/bizpayurl?pr=bbb").matrix;
  assert.notEqual(JSON.stringify(a), JSON.stringify(b));
});
