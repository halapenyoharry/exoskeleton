import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeWebviewUrl } from "./webview-url.ts";

test("adds https:// when scheme is missing for public domains", () => {
  assert.equal(normalizeWebviewUrl("example.com"), "https://example.com/");
  assert.equal(
    normalizeWebviewUrl("docs.example.com/guide?tab=1#top"),
    "https://docs.example.com/guide?tab=1#top",
  );
  assert.equal(normalizeWebviewUrl("example.com:8443/app"), "https://example.com:8443/app");
});

test("trims surrounding whitespace before normalizing", () => {
  assert.equal(normalizeWebviewUrl("  example.com  "), "https://example.com/");
  assert.equal(normalizeWebviewUrl("\thttp://192.168.1.2:3807\n"), "http://192.168.1.2:3807/");
});

test("preserves explicit http:// and https:// URLs including LAN and Tailscale hosts", () => {
  assert.equal(normalizeWebviewUrl("http://localhost"), "http://localhost/");
  assert.equal(normalizeWebviewUrl("http://localhost:3807"), "http://localhost:3807/");
  assert.equal(normalizeWebviewUrl("http://192.168.1.2:3807"), "http://192.168.1.2:3807/");
  assert.equal(normalizeWebviewUrl("http://100.66.0.2:3807"), "http://100.66.0.2:3807/");
  assert.equal(normalizeWebviewUrl("http://lothal.local:3807"), "http://lothal.local:3807/");
  assert.equal(normalizeWebviewUrl("https://localhost:3807/app"), "https://localhost:3807/app");
  assert.equal(normalizeWebviewUrl("https://dockview.dev"), "https://dockview.dev/");
  assert.equal(normalizeWebviewUrl("HTTP://example.com"), "http://example.com/");
});

test("defaults bare localhost, .local, and private/Tailscale addresses to http://", () => {
  assert.equal(normalizeWebviewUrl("localhost"), "http://localhost/");
  assert.equal(normalizeWebviewUrl("localhost:3807"), "http://localhost:3807/");
  assert.equal(normalizeWebviewUrl("localhost:3807/status"), "http://localhost:3807/status");
  assert.equal(normalizeWebviewUrl("lothal.local:3807"), "http://lothal.local:3807/");
  assert.equal(normalizeWebviewUrl("127.0.0.1:3807"), "http://127.0.0.1:3807/");
  assert.equal(normalizeWebviewUrl("192.168.1.2:3807"), "http://192.168.1.2:3807/");
  assert.equal(normalizeWebviewUrl("100.66.0.2:3807"), "http://100.66.0.2:3807/");
  assert.equal(normalizeWebviewUrl("10.0.0.5:8080"), "http://10.0.0.5:8080/");
  assert.equal(normalizeWebviewUrl("172.16.0.5:8080"), "http://172.16.0.5:8080/");
  assert.equal(normalizeWebviewUrl("[::1]:3807"), "http://[::1]:3807/");
});

test("uses https:// for public IPv4 addresses when scheme is missing", () => {
  assert.equal(normalizeWebviewUrl("100.128.0.1"), "https://100.128.0.1/");
  assert.equal(normalizeWebviewUrl("172.32.0.1:8443"), "https://172.32.0.1:8443/");
  assert.equal(normalizeWebviewUrl("93.184.216.34"), "https://93.184.216.34/");
});

test("rejects empty input, whitespace, protocol-relative, and non-http(s) schemes", () => {
  assert.equal(normalizeWebviewUrl(""), null);
  assert.equal(normalizeWebviewUrl("   "), null);
  assert.equal(normalizeWebviewUrl("not a url"), null);
  assert.equal(normalizeWebviewUrl("//example.com"), null);
  assert.equal(normalizeWebviewUrl("javascript:alert(1)"), null);
  assert.equal(normalizeWebviewUrl("JAVASCRIPT:alert(1)"), null);
  assert.equal(normalizeWebviewUrl("data:text/html,<h1>hi</h1>"), null);
  assert.equal(normalizeWebviewUrl("file:///etc/passwd"), null);
  assert.equal(normalizeWebviewUrl("ftp://example.com"), null);
  assert.equal(normalizeWebviewUrl("mailto:user@example.com"), null);
  assert.equal(normalizeWebviewUrl("about:blank"), null);
  assert.equal(normalizeWebviewUrl("http:example.com"), null);
  assert.equal(normalizeWebviewUrl("example.com:notaport"), null);
  assert.equal(normalizeWebviewUrl("https://"), null);
});
