export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;",
  })[char]);
}

function input(name, label, value = "", type = "text", required = false) {
  return `<label>${escapeHtml(label)}<input name="${name}" type="${type}" value="${escapeHtml(value)}" ${required ? "required" : ""}></label>`;
}

export function adminPage(shop, settings, calls, csrfToken, message = "") {
  const statuses = ["created", "pending", "authorized", "partially_paid", "paid", "fulfilled"];
  const selected = new Set(settings.triggerStatuses || ["pending", "paid"]);
  const rows = calls.slice(0, 25).map((call) => `<tr><td>${escapeHtml(call.orderName || call.orderId)}</td><td>${escapeHtml(call.status || "")}</td><td>${escapeHtml(call.callId || "")}</td><td>${escapeHtml(call.updatedAt || "")}</td><td><form method="post" action="/orders/${encodeURIComponent(call.orderId)}/retry"><input type="hidden" name="csrf" value="${escapeHtml(csrfToken)}"><button>Retry</button></form></td></tr>`).join("");
  const audio = [
    ["audioPrompt", "Order prompt"], ["audioConfirmed", "Confirmed"], ["audioCancelled", "Cancelled"],
    ["audioTransferred", "Transfer"], ["audioInvalid", "Invalid key"], ["audioNoInput", "No input"],
  ].map(([key, label]) => input(key, `${label} audio URL`, settings[key] || "", "url")).join("");

  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Order Verify Call</title><style>
  body{font:15px system-ui,sans-serif;background:#f6f6f7;color:#202223;margin:0}main{max-width:960px;margin:32px auto;padding:0 20px}.card{background:#fff;border:1px solid #ddd;border-radius:12px;padding:24px;margin:18px 0;box-shadow:0 1px 2px #0000000d}h1,h2{margin-top:0}label{display:block;font-weight:600;margin:14px 0}input[type=text],input[type=url],input[type=password]{box-sizing:border-box;width:100%;padding:10px;margin-top:6px;border:1px solid #8c9196;border-radius:7px}.checks label{display:inline-block;margin-right:18px;font-weight:400}button{background:#008060;color:#fff;border:0;border-radius:7px;padding:10px 16px;font-weight:650;cursor:pointer}table{width:100%;border-collapse:collapse}th,td{text-align:left;border-bottom:1px solid #ddd;padding:10px 6px}.notice{background:#e3f1df;padding:12px;border-radius:7px}.muted{color:#6d7175}code{overflow-wrap:anywhere}
  </style></head><body><main><h1>Order Verify Call</h1><p class="muted">Shop: ${escapeHtml(shop)}</p>${message ? `<p class="notice">${escapeHtml(message)}</p>` : ""}
  <form method="post" action="/settings"><input type="hidden" name="csrf" value="${escapeHtml(csrfToken)}"><section class="card"><h2>NextGenSwitch</h2>
  <label><input type="checkbox" name="enabled" value="1" ${settings.enabled ? "checked" : ""}> Enable automatic calls</label>
  ${input("apiUrl", "API URL", settings.apiUrl || "", "url", true)}${input("apiKey", "API key", settings.apiKey || "", "text", true)}
  ${input("apiSecret", "API secret", "", "password")}<p class="muted">Leave the secret blank to keep the saved value.</p>
  ${input("fromNumber", "Caller ID / DID", settings.fromNumber || "", "text", true)}${input("supportNumber", "Support number", settings.supportNumber || "")}
  <div class="checks"><strong>Trigger statuses</strong><br>${statuses.map((status) => `<label><input type="checkbox" name="triggerStatuses" value="${status}" ${selected.has(status) ? "checked" : ""}> ${status.replaceAll("_", " ")}</label>`).join("")}</div></section>
  <section class="card"><h2>Voice audio</h2><p class="muted">Public MP3/WAV URLs. Blank fields use text-to-speech.</p>${audio}</section><button type="submit">Save settings</button></form>
  <section class="card"><h2>Recent verification calls</h2><table><thead><tr><th>Order</th><th>Status</th><th>Call ID</th><th>Updated</th><th></th></tr></thead><tbody>${rows || `<tr><td colspan="5">No calls yet.</td></tr>`}</tbody></table></section>
  <section class="card"><strong>Callback base:</strong> <code>${escapeHtml(process.env.APP_URL || "Set APP_URL")}/callbacks/</code></section>
  </main></body></html>`;
}
