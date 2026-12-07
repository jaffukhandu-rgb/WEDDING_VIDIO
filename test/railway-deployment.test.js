import test from "node:test";
import assert from "node:assert/strict";
import { rebaseLocalVideoBackground, findVideoBackground } from "../src/video-html-contract.js";

const id = "192647c6-5206-4889-b191-942b8ad76643";
const path = "/api/video-backgrounds/" + id;
const origin = "https://wedding.example";
const tag = (url, marker = id) => '<video data-wedding-background="' + marker + '" src="' + url + '" muted></video>';

test("Cloud preview translates valid legacy local media without changing other HTML", () => {
  for (const local of ["http://127.0.0.1:4174", "http://localhost:4174", "http://[::1]:4174"]) {
    const source = '<p>Wedding</p>' + tag(local + path);
    const result = rebaseLocalVideoBackground(source, origin);
    assert.equal(result, '<p>Wedding</p>' + tag(origin + path));
    assert.equal(findVideoBackground(result).id, id);
  }
});

test("Cloud preview does not widen the trusted media contract", () => {
  for (const source of [
    tag("https://external.example" + path),
    tag("http://localhost:4175" + path),
    tag("http://localhost:4174" + path + "?q=1"),
    tag("http://localhost:4174" + path, "invalid"),
    '<video src="http://localhost:4174' + path + '"></video>'
  ]) assert.equal(rebaseLocalVideoBackground(source, origin), source);
  const source = tag("http://localhost:4174" + path);
  for (const bad of ["", "http://public.example", "https://public.example/path", "https://user:pass@public.example"]) {
    assert.equal(rebaseLocalVideoBackground(source, bad), source);
  }
});
