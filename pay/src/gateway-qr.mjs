// Extract a WeChat pay QR from an Epay gateway response body.
//
// Extraction order (contract section 1.3, step 3):
//   1. literal `weixin://wxpay/bizpayurl?pr=…` string in the HTML/JS,
//      including escaped `\/` and `\u0026`;
//   2. `<img src>` / `background-image` QR image, same-origin or relative,
//      downloaded and converted to a data URL (capped at 128 KB);
//   3. inline `data:image/...;base64,...`.
//
// The module is pure except for an injected image fetcher, so tests can
// cover every shape without a real network.

import { fetchUpstream } from "./util.mjs";

const IMAGE_MAX_BYTES = 128 * 1024;

// Unescape JS/HTML string escapes that hide the scheme separator or query.
function normalize(body) {
  return body
    .replace(/\\u0026/gi, "&")
    .replace(/\\\//g, "/")
    .replace(/\\x26/gi, "&");
}

export function extractWeixinPayload(html) {
  const text = normalize(html);
  // Native WeChat Native pay code_url form; tolerate an empty/short pr tag.
  const match = text.match(/weixin:\/\/wxpay\/bizpayurl\?pr=[A-Za-z0-9_\-]+/);
  if (match) return match[0];
  // Fallback: any other weixin:// payload embedded in the page.
  const generic = text.match(/weixin:\/\/[^\s"'<>\\)]+/);
  return generic ? generic[0] : null;
}

function sameOrigin(url, baseUrl) {
  try {
    const candidate = new URL(url, baseUrl);
    const base = new URL(baseUrl);
    return candidate.origin === base.origin;
  } catch {
    return false;
  }
}

export function extractImageCandidate(html, baseUrl) {
  const text = normalize(html);
  const patterns = [
    /<img[^>]+src=["']([^"']+)["']/i,
    /background-image\s*:\s*url\(["']?([^"')]+)["']?\)/i,
    /<img[^>]+href=["']([^"']+)["']/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (!match) continue;
    const raw = match[1].trim();
    if (raw.startsWith("data:")) continue; // handled by inline pass
    if (/^https?:\/\//i.test(raw) || raw.startsWith("/") || raw.startsWith(".")) {
      if (sameOrigin(raw, baseUrl)) return new URL(raw, baseUrl).href;
    }
  }
  return null;
}

export function extractInlineDataUrl(html) {
  const text = normalize(html);
  const match = text.match(/data:image\/(?:png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+/i);
  return match ? match[0] : null;
}

async function toImageDataUrl(imageUrl, fetchImage, maxBytes) {
  const res = await fetchImage(imageUrl, { maxBytes });
  if (res.status < 200 || res.status >= 300) return null;
  if (res.truncated) return null;
  const type = res.headers?.get?.("content-type") || "image/png";
  const mime = /^image\/(png|jpe?g|gif|webp)$/i.test(type) ? type.toLowerCase() : "image/png";
  return `data:${mime};base64,${res.buffer.toString("base64")}`;
}

// Returns { kind: "literal" | "image" | "inline" | null, payload, image }.
// `payload` is only present for the literal weixin:// form; `image` is a
// data URL for image/inline forms. The caller encodes the QR PNG from a
// literal payload via qr.mjs.
export async function extractGatewayQr(html, baseUrl, options = {}) {
  const fetchImage = options.fetchImage || fetchUpstream;
  const maxBytes = options.maxImageBytes || IMAGE_MAX_BYTES;

  const payload = extractWeixinPayload(html);
  if (payload) return { kind: "literal", payload, image: null };

  const imageUrl = extractImageCandidate(html, baseUrl);
  if (imageUrl) {
    const image = await toImageDataUrl(imageUrl, fetchImage, maxBytes);
    if (image) return { kind: "image", payload: null, image };
  }

  const inline = extractInlineDataUrl(html);
  if (inline) return { kind: "inline", payload: null, image: inline };

  return { kind: null, payload: null, image: null };
}
