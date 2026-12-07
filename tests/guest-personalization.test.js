import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyzeTemplate, prepareTemplate, updateTemplateSourceConfig, diagnoseFieldBindings } from "../src/admin-engine.js";
import { prepareCustomerInvitation, invitationDownloadName, fieldLimit } from "../src/customer-invitation.js";
import { validateTemplateSource } from "../src/admin-template-validator.js";

const pilot = readFileSync(new URL("../examples/guest-personalization.html", import.meta.url), "utf8");
const legacy = pilot.replace('  guestName: ""\n', '').replace('  message: "We look forward to celebrating with you.",', '  message: "We look forward to celebrating with you."').replace("const guest = CONFIG.guestName.trim();", "const guest = '';").replace('data-bind="guestName"', 'data-bind="message"');
function preparedConfig(html) {
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  // Execute only this known, repository-owned test fixture's CONFIG literal.
  return new Function(script.split("document.querySelectorAll")[0] + "\nreturn CONFIG;")();
}
test("pilot opts into guest field and retains 30-second schedule", () => {
  const analysis = analyzeTemplate(pilot);
  assert.equal(analysis.sceneCount, 3);
  assert.equal(analysis.config.guestName, "");
  assert.ok(diagnoseFieldBindings(pilot, analysis).bound.includes("guestName"));
  assert.equal(validateTemplateSource(pilot, analysis).find(check => check.id === "timeline").status, "pass");
});
test("legacy templates do not expose or accept guestName", () => {
  assert.ok(!analyzeTemplate(legacy).fields.includes("guestName"));
  assert.equal(preparedConfig(prepareCustomerInvitation(legacy, {partner1: "Sara"}, {})).partner1, "Sara");
  assert.throws(() => prepareCustomerInvitation(legacy, {guestName: "Ali"}, {}));
});
test("admin and customer preparation preserve name and details", () => {
  const name = "  O’Neil & परिवार  ";
  const customer = preparedConfig(prepareCustomerInvitation(pilot, {guestName: name, partner1: "Sara"}, {}));
  assert.equal(customer.guestName, name.trim());
  assert.equal(customer.partner1, "Sara");
  assert.equal(preparedConfig(prepareTemplate(pilot, {guestName: name})).guestName, name.trim());
});
test("blank and missing guests do not leak master sample names", () => {
  const source = updateTemplateSourceConfig(pilot, {guestName: "Sample Guest"});
  assert.equal(analyzeTemplate(source).config.guestName, "Sample Guest");
  assert.equal(preparedConfig(prepareCustomerInvitation(source, {}, {})).guestName, "");
  assert.equal(preparedConfig(prepareCustomerInvitation(source, {guestName: "  "}, {})).guestName, "");
});
test("invalid guest names rejected consistently", () => {
  for (const value of ["a".repeat(81), "<script>", "A\nB", null, 123, "A\u202eB"]) {
    assert.throws(() => prepareCustomerInvitation(pilot, {guestName: value}, {}));
    assert.throws(() => prepareTemplate(pilot, {guestName: value}));
  }
  assert.equal(preparedConfig(prepareCustomerInvitation(pilot, {guestName: "a".repeat(80)}, {})).guestName.length, 80);
  assert.equal(fieldLimit("guestName"), 80);
  assert.equal(fieldLimit("message"), 1000);
});
test("safe filenames and legacy download name", () => {
  assert.equal(invitationDownloadName("O’Neil & परिवार"), "wedding-invitation-O-Neil-परिवार.mp4");
  assert.equal(invitationDownloadName("../CON"), "wedding-invitation-CON.mp4");
  assert.equal(invitationDownloadName(""), "personalized-invitation.mp4");
});
