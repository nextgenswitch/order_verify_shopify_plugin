import test from "node:test";
import assert from "node:assert/strict";
import { dtmfResponse, initialPrompt } from "../src/xml.js";
import { mapProviderStatus, orderTrigger } from "../src/status.js";

test("builds escaped IVR XML", () => {
  const xml = initialPrompt("https://example.com/a?x=1&y=2", {});
  assert.match(xml, /<Gather/);
  assert.match(xml, /x=1&amp;y=2/);
  assert.match(dtmfResponse("0", "https://example.com", { supportNumber: "100&2" }), /<Dial>100&amp;2<\/Dial>/);
});

test("preserves final verification states", () => {
  assert.equal(mapProviderStatus("failed", "confirmed"), "confirmed");
  assert.equal(mapProviderStatus("no-answer", "answered"), "no_answer");
});

test("maps Shopify order trigger state", () => {
  assert.equal(orderTrigger({ financial_status: "paid" }), "paid");
  assert.equal(orderTrigger({ financial_status: "paid", fulfillment_status: "fulfilled" }), "fulfilled");
});
