// Structured logging for the pay proxy.
//
// Boundary (contract section 0): logs carry orderId, planId, status
// transitions and upstream HTTP status codes only. Tokens, signatures,
// form fields and QR payloads are never recorded. A whitelist of field
// names enforces this at the source; unknown fields are dropped.

const ALLOWED_FIELDS = new Set([
  "event",
  "username",
  "httpStatus",
  "shape",
  "planId",
  "orderId",
  "status",
  "mode",
  "method",
  "upstreamStatus",
  "path",
  "bytes",
  "reason",
]);

// Values that must never appear in a log line, regardless of field name.
const SECRET_VALUE_PATTERN =
  /(sk-[A-Za-z0-9_\-]{6,}|nap_[A-Za-z0-9_\-]{6,}|sess_[A-Za-z0-9_\-]{6,}|eyJ[A-Za-z0-9_\-]{10,})/;

export class Logger {
  constructor({ sink = defaultSink, buffer = [] } = {}) {
    this.sink = sink;
    this.buffer = buffer;
  }

  record(event, fields = {}) {
    const entry = { event, at: new Date().toISOString() };
    for (const [key, value] of Object.entries(fields)) {
      if (!ALLOWED_FIELDS.has(key)) continue;
      if (value === undefined || value === null) continue;
      entry[key] = value;
    }
    const line = JSON.stringify(entry);
    if (SECRET_VALUE_PATTERN.test(line)) {
      // Defensive: never emit a line that looks like it carries a secret.
      this.sink(JSON.stringify({ event: "log-redacted", reason: "secret-looking value" }));
      return;
    }
    this.buffer.push(line);
    if (this.buffer.length > 500) this.buffer.shift();
    this.sink(line);
  }

  lines() {
    return [...this.buffer];
  }
}

function defaultSink(line) {
  process.stdout.write(line + "\n");
}

// Shared default instance; tests construct their own to capture output.
export const log = new Logger();
