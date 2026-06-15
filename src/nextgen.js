export async function placeNextGenCall(settings, { to, statusCallback, responseXml }) {
  const endpoint = `${settings.apiUrl.replace(/\/$/, "")}/api/v1/call`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Authorization": settings.apiKey,
      "X-Authorization-Secret": settings.apiSecret,
    },
    body: new URLSearchParams({ to, from: settings.fromNumber, statusCallback, responseXml }),
    signal: AbortSignal.timeout(45_000),
  });
  const text = await response.text();
  let data = {};
  try { data = JSON.parse(text); } catch { data = {}; }
  if (!response.ok) {
    throw new Error(data.message || data.errors?.[0]?.message || `NextGenSwitch returned HTTP ${response.status}`);
  }
  return { callId: data.call_id || data.id || "", response: data };
}
