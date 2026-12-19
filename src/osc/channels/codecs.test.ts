import { test } from "node:test";
import assert from "node:assert";
import {
  ADDR,
  encodeDocSegment,
  decodeDocSegment,
  bundleIdFromAddress,
  encodeBundleSelection,
  decodeBundleSelection,
  encodeBundleFocus,
  decodeBundleFocus,
} from "./codecs.ts";
import { oscPatternToRegExp } from "../pattern.ts";
import type { OscArg } from "../types.ts";

// --- Address construction -------------------------------------------------

test("a plain bundle id makes a plain bundle address", () => {
  assert.strictEqual(ADDR.bundleSelect("spinoza-ethics"), "/bundle/spinoza-ethics/select");
  assert.strictEqual(ADDR.bundleFocus("spinoza-ethics"), "/bundle/spinoza-ethics/focus");
});

test("a bundle id containing / cannot invent an address segment", () => {
  const id = "/Volumes/Media/.topothink";
  const select = ADDR.bundleSelect(id);
  const focus = ADDR.bundleFocus(id);
  assert.strictEqual(select.split("/").length, 4);
  assert.ok(oscPatternToRegExp(ADDR.bundleSelectAny).test(select));
  assert.ok(oscPatternToRegExp(ADDR.bundleFocusAny).test(focus));
  assert.strictEqual(bundleIdFromAddress(select), id);
  assert.strictEqual(bundleIdFromAddress(focus), id);
});

test("OSC-reserved characters in a bundle id are escaped and survive a round trip", () => {
  for (const id of ["a b", "a#b", "a*b", "a,b", "a?b", "a[b]", "a{b}", "a/b"]) {
    const segment = encodeDocSegment(id);
    assert.ok(
      !/[ #*,/?[\]{}]/.test(segment),
      `segment for ${JSON.stringify(id)} still holds a reserved char: ${segment}`,
    );
    assert.strictEqual(decodeDocSegment(segment), id);
    assert.ok(oscPatternToRegExp(ADDR.bundleSelectAny).test(ADDR.bundleSelect(id)));
  }
});

test("bundleIdFromAddress rejects other addresses", () => {
  assert.strictEqual(bundleIdFromAddress("/json/default/select"), null);
  assert.strictEqual(bundleIdFromAddress("/bundle/select"), null);
  assert.strictEqual(bundleIdFromAddress("/bundle//select"), null);
  assert.strictEqual(bundleIdFromAddress("/bundle/a/b/select"), null);
});

test("a malformed percent-escape decodes verbatim rather than throwing", () => {
  assert.strictEqual(decodeDocSegment("%zz"), "%zz");
});

// --- Bundle selection -----------------------------------------------------

test("bundle selection round-trips, with and without a label, and with an escaped id", () => {
  const id = "a b/c?d";
  assert.deepStrictEqual(
    decodeBundleSelection(ADDR.bundleSelect(id), encodeBundleSelection("n1", "p1", "Root")),
    { bundleId: id, nodeId: "n1", sourcePanelId: "p1", label: "Root" },
  );
  const args = encodeBundleSelection("n1", "p1");
  assert.strictEqual(args.length, 2, "the optional arg is last, so it is simply absent");
  assert.deepStrictEqual(decodeBundleSelection(ADDR.bundleSelect(id), args), {
    bundleId: id,
    nodeId: "n1",
    sourcePanelId: "p1",
  });
});

test("a null nodeId (mouseout) round-trips as nil", () => {
  const args = encodeBundleSelection(null, "p1");
  assert.deepStrictEqual(args[0], { type: "nil", value: null });
  const event = decodeBundleSelection(ADDR.bundleSelect("berry-thief"), args);
  assert.strictEqual(event?.nodeId, null);
});

test("an external sender may use an empty string for no-node", () => {
  const args: OscArg[] = [
    { type: "string", value: "" },
    { type: "string", value: "touchosc" },
  ];
  const event = decodeBundleSelection(ADDR.bundleSelect("berry-thief"), args);
  assert.strictEqual(event?.nodeId, null);
  assert.strictEqual(event?.sourcePanelId, "touchosc");
});

test("bundle selection from an external sender reads as external", () => {
  assert.deepStrictEqual(
    decodeBundleSelection(ADDR.bundleSelect("x"), [{ type: "string", value: "n" }]),
    { bundleId: "x", nodeId: "n", sourcePanelId: "external" },
  );
});

test("bundle selection on a foreign address decodes to null", () => {
  assert.strictEqual(decodeBundleSelection("/nope", encodeBundleSelection("n", "p")), null);
});

test("bundle selection tolerates junk arg types off the wire", () => {
  const args: OscArg[] = [
    { type: "float", value: 1.5 },
    { type: "int", value: 7 },
  ];
  const event = decodeBundleSelection(ADDR.bundleSelect("berry-thief"), args);
  assert.deepStrictEqual(event, {
    bundleId: "berry-thief",
    nodeId: null,
    sourcePanelId: "external",
  });
});

// --- Bundle focus ---------------------------------------------------------

test("bundle focus round-trips and rejects focusing nothing", () => {
  const id = "humans-me-you/part 1";
  assert.deepStrictEqual(decodeBundleFocus(ADDR.bundleFocus(id), encodeBundleFocus("n7", "p2")), {
    bundleId: id,
    nodeId: "n7",
    sourcePanelId: "p2",
  });
  assert.strictEqual(decodeBundleFocus(ADDR.bundleFocus(id), []), null);
  assert.strictEqual(decodeBundleFocus(ADDR.bundleFocus(id), [{ type: "nil", value: null }]), null);
  assert.strictEqual(decodeBundleFocus("/json/x/focus", encodeBundleFocus("n", "p")), null);
});
