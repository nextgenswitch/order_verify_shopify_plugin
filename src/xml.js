export function escapeXml(value) {
  return String(value).replace(/[<>&"']/g, (char) => ({
    "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;",
  })[char]);
}

function voice(settings, key, fallback) {
  return settings[key] ? `<Play>${escapeXml(settings[key])}</Play>` : `<Say>${escapeXml(fallback)}</Say>`;
}

export function document(content) {
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${content}</Response>`;
}

export function initialPrompt(action, settings) {
  return document(`<Gather action="${escapeXml(action)}" method="POST" numDigits="1" timeout="15" actionOnEmptyResult="true">${voice(settings, "audioPrompt", "Press 1 to confirm your order, press 2 to cancel, or press 0 to speak with support.")}</Gather>`);
}

export function dtmfResponse(digit, action, settings) {
  if (digit === "1") return document(voice(settings, "audioConfirmed", "Thank you. Your order is confirmed."));
  if (digit === "2") return document(voice(settings, "audioCancelled", "Your order has been cancelled."));
  if (digit === "0" && settings.supportNumber) return document(`${voice(settings, "audioTransferred", "Please hold while we transfer your call.")}<Dial>${escapeXml(settings.supportNumber)}</Dial>`);
  if (!digit) return document(voice(settings, "audioNoInput", "We did not receive a selection. Goodbye."));
  return document(`<Gather action="${escapeXml(action)}" method="POST" numDigits="1" timeout="15" actionOnEmptyResult="true">${voice(settings, "audioInvalid", "Invalid selection. Press 1 to confirm, 2 to cancel, or 0 for support.")}</Gather>`);
}
