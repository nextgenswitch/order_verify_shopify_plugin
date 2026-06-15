const FINAL = new Set(["confirmed", "cancelled", "transferred"]);

export function mapProviderStatus(raw, current) {
  if (FINAL.has(current)) return current;
  const status = String(raw || "").toLowerCase();
  if (status === "ringing") return "ringing";
  if (["established", "answered", "active"].includes(status)) return "answered";
  if (["no-answer", "no_answer", "busy", "disconnected"].includes(status)) return "no_answer";
  if (status === "failed") return "failed";
  return current;
}

export function orderTrigger(payload) {
  if (payload.fulfillment_status === "fulfilled") return "fulfilled";
  return payload.financial_status || "created";
}
