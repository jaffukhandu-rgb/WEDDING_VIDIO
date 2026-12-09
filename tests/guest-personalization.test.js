import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyzeTemplate, prepareTemplate, updateTemplateSourceConfig, diagnoseFieldBindings } from "../src/admin-engine.js";
import { prepareCustomerInvitation, invitationDownloadName, fieldLimit } from "../src/customer-invitation.js";
import { validateTemplateSource } from "../src/admin-template-validator.js";

const pilot = readFileSync(new URL("../examples/guest-personalization.html", import.meta.url), "utf8");
function legacyFixture(source) {
  return source.replace(/  guestName: ""\r?\n/, "")
    .replace('  message: "We look forward to celebrating with you.",', '  message: "We look forward to celebrating with you."')
    .replace("const guest = CONFIG.guestName.trim();", "const guest = '';")
    .replace('data-bind="guestName"', 'data-bind="message"');
}
const legacy = legacyFixture(pilot);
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
test("legacy templates keep their analyzer fields but accept a transient guest sticker", () => {
  assert.ok(!analyzeTemplate(legacy).fields.includes("guestName"));
  const plain = prepareCustomerInvitation(legacy, {partner1: "Sara"}, {});
  const withSticker = prepareCustomerInvitation(legacy, {partner1: "Sara", guestName: "Ali"}, {});
  assert.equal(preparedConfig(plain).partner1, "Sara");
  assert.equal(preparedConfig(withSticker).partner1, "Sara");
  assert.ok(withSticker.includes('data-wedding-guest-sticker="v1"'));
  assert.ok(withSticker.includes('"name":"Ali"'));
  assert.equal(prepareCustomerInvitation(legacy, {partner1:"Sara", guestName:""}, {}), plain);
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

test("all three sticker styles preserve the original prepared invitation", () => {
  const plain = prepareCustomerInvitation(legacy, {partner1: "Sara"}, {});
  for (const style of ["tag","ribbon","label"]) {
    const html = prepareCustomerInvitation(legacy, {partner1:"Sara",guestName:"O’Neil & परिवार",guestStickerStyle:style}, {});
    const marker = /<script data-wedding-guest-sticker="v1">[\s\S]*?<\/script>/;
    assert.ok(marker.test(html));
    assert.equal(html.replace(marker,""),plain);
    assert.ok(html.includes('"style":"' + style + '"'));
    assert.ok(html.includes('text.textContent = guest.name;'));
    assert.ok(!html.includes('O’Neil & परिवार'));
  }
});
test("native guest templates never receive a duplicate overlay", () => {
  const html = prepareCustomerInvitation(pilot, {guestName:"Ali",guestStickerStyle:"label"}, {});
  assert.equal(preparedConfig(html).guestName,"Ali");
  assert.ok(!html.includes('data-wedding-guest-sticker="v1"'));
});
test("invalid universal guest names and unknown style or field rejected", () => {
  for (const details of [{guestName:"<script>"},{guestName:"x".repeat(81)},{guestName:123},
    {guestStickerStyle:"unknown"},{guestStickerStyle:["tag"]},{guestName:"Ali",unknown:"x"}]) {
    assert.throws(() => prepareCustomerInvitation(legacy,details,{}));
  }
});
test("universal overlay retains video URL and adds no external dependencies", () => {
  const video = '<video data-wedding-background="12345678-1234-1234-1234-123456789abc" src="http://127.0.0.1:4174/api/video-backgrounds/12345678-1234-1234-1234-123456789abc" muted autoplay playsinline></video>';
  const source = legacy.replace('<main class="stage">','<main class="stage">'+video);
  const plain = prepareCustomerInvitation(source,{},{}), personalized = prepareCustomerInvitation(source,{guestName:"Ali"},{});
  assert.equal(personalized.replace(/<script data-wedding-guest-sticker="v1">[\s\S]*?<\/script>/,""),plain);
  assert.ok(personalized.includes(video));
  assert.ok(personalized.includes("video.currentTime"));
});

test("custom sticker coordinates are validated and carried into prepared output", () => {
  const position = {x:0.1,y:0.25};
  const html = prepareCustomerInvitation(legacy,{guestName:"Ali",guestStickerPosition:position},{});
  assert.ok(html.includes('"position":{"x":0.1,"y":0.25}'));
  assert.ok(html.includes('"editing":false'));
  assert.equal(html.replace(/<script data-wedding-guest-sticker="v1">[\s\S]*?<\/script>/,""),prepareCustomerInvitation(legacy,{},{}));
  for (const invalid of [null,[],{x:0},{x:-1,y:0},{x:1,y:2},{x:"0",y:0},{x:NaN,y:0},{x:0,y:Infinity},{x:0,y:0,z:0}]) {
    assert.throws(() => prepareCustomerInvitation(legacy,{guestName:"Ali",guestStickerPosition:invalid},{}));
  }
});
test("editor mode is explicit and never enabled by customer details", () => {
  const details={guestName:"Ali",guestStickerPosition:{x:1,y:0}};
  const html=prepareCustomerInvitation(legacy,details,{},undefined,false,{editGuestSticker:true});
  assert.ok(html.includes('"editing":true'));
  assert.ok(prepareCustomerInvitation(legacy,details,{}).includes('"editing":false'));
  assert.throws(()=>prepareCustomerInvitation(legacy,{...details,editGuestSticker:true},{}));
});
test("blank and native guests retain original presentation", () => {
  const position={x:0,y:0};
  assert.equal(prepareCustomerInvitation(legacy,{guestName:"",guestStickerPosition:position},{}),prepareCustomerInvitation(legacy,{},{}));
  assert.equal(prepareCustomerInvitation(pilot,{guestName:"Ali",guestStickerPosition:position},{}),prepareCustomerInvitation(pilot,{guestName:"Ali"},{}));
});

test("legacy guest fixture is valid with LF and Windows CRLF", () => {
  const lf = pilot.replace(/\r\n/g, "\n");
  for (const source of [lf, lf.replace(/\n/g, "\r\n")]) {
    const original = legacyFixture(source);
    assert.ok(!analyzeTemplate(original).fields.includes("guestName"));
    assert.equal(preparedConfig(original).partner1, "Aisha");
    const personalized = prepareCustomerInvitation(original, {guestName:"Ali", guestStickerPosition:{x:0,y:0}}, {});
    assert.ok(personalized.includes('data-wedding-guest-sticker="v1"'));
    assert.ok(personalized.includes('"position":{"x":0,"y":0}'));
    assert.equal(preparedConfig(personalized).partner1, "Aisha");
  }
});
