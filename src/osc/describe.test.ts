import { test } from "node:test";
import assert from "node:assert";
import type { PanelPane } from "../panel-manifest.ts";
import type { Dial } from "../panels/procedural-image/generator.ts";
import {
  argsToValue,
  describeDials,
  describePaneCells,
  encodeSegment,
  findNode,
  mergeNodes,
  panelBase,
  valueToArgs,
  type OscNode,
} from "./describe.ts";

test("encodeSegment replaces OSC pattern characters and spaces with hyphens", () => {
  assert.strictEqual(encodeSegment("abc_1.2~-3"), "abc_1.2~-3");
  assert.strictEqual(encodeSegment("a/b*c?d[e]{f}#g h"), "a-b-c-d-e--f--g-h");
  assert.strictEqual(panelBase("my panel/1"), "/exo/panel/my-panel-1");
});

test("describeDials maps every Dial type with exact OSCQuery fields", () => {
  const dials: Dial[] = [
    { id: "gain", label: "Gain", type: "range", min: 0, max: 2, step: 0.1, default: 1 },
    { id: "seed", label: "Seed", type: "seed", default: 42 },
    {
      id: "mode",
      label: "Mode",
      type: "choice",
      options: [
        { value: "fast", label: "Fast" },
        { value: "fine", label: "Fine" },
      ],
      default: "fast",
    },
    { id: "flip", label: "Flip", type: "toggle", default: false },
    { id: "tint", label: "Tint", type: "color", default: "#ff00aa" },
    { id: "note", label: "Note", type: "text", default: "hello" },
    { id: "step", label: "Step", type: "trigger" },
  ];

  const root = describeDials("/exo/panel/p1/layer/l1", dials, {
    gain: 1.5,
    flip: true,
  });

  assert.strictEqual(root.FULL_PATH, "/exo/panel/p1/layer/l1");
  assert.deepStrictEqual(root.CONTENTS?.gain, {
    FULL_PATH: "/exo/panel/p1/layer/l1/gain",
    DESCRIPTION: "Gain",
    TYPE: "f",
    RANGE: [{ MIN: 0, MAX: 2 }],
    EXO_STEP: 0.1,
    VALUE: [1.5],
    ACCESS: 3,
  });
  assert.deepStrictEqual(root.CONTENTS?.seed, {
    FULL_PATH: "/exo/panel/p1/layer/l1/seed",
    DESCRIPTION: "Seed",
    TYPE: "i",
    VALUE: [42],
    ACCESS: 3,
  });
  assert.deepStrictEqual(root.CONTENTS?.mode, {
    FULL_PATH: "/exo/panel/p1/layer/l1/mode",
    DESCRIPTION: "Mode",
    TYPE: "s",
    RANGE: [{ VALS: ["fast", "fine"] }],
    EXO_LABELS: ["Fast", "Fine"],
    VALUE: ["fast"],
    ACCESS: 3,
  });
  assert.deepStrictEqual(root.CONTENTS?.flip, {
    FULL_PATH: "/exo/panel/p1/layer/l1/flip",
    DESCRIPTION: "Flip",
    TYPE: "T",
    VALUE: [true],
    ACCESS: 3,
  });
  assert.deepStrictEqual(root.CONTENTS?.tint, {
    FULL_PATH: "/exo/panel/p1/layer/l1/tint",
    DESCRIPTION: "Tint",
    TYPE: "s",
    EXO_WIDGET: "color",
    VALUE: ["#ff00aa"],
    ACCESS: 3,
  });
  assert.deepStrictEqual(root.CONTENTS?.note, {
    FULL_PATH: "/exo/panel/p1/layer/l1/note",
    DESCRIPTION: "Note",
    TYPE: "s",
    VALUE: ["hello"],
    ACCESS: 3,
  });
  assert.deepStrictEqual(root.CONTENTS?.step, {
    FULL_PATH: "/exo/panel/p1/layer/l1/step",
    DESCRIPTION: "Step",
    TYPE: "N",
    ACCESS: 2,
  });
});

test("describePaneCells maps pane cells, runtime options, and actions; skips text, menu, and action panes", () => {
  const panes: PanelPane[] = [
    {
      id: "controls",
      kind: "pane",
      icon: "⌗",
      label: "controls",
      body: {
        layout: "stack",
        cells: [
          {
            type: "toggle",
            param: "freezeLayout",
            label: "freeze",
            tooltip: "Freeze simulation",
          },
          {
            type: "segmented",
            param: "dimensions",
            label: "dims",
            options: [
              { value: "2", label: "2D" },
              { value: "3", label: "3D" },
            ],
          },
          {
            type: "swatch",
            param: "accent",
            label: "accent",
            options: [{ value: "#ff0000" }, { value: "#00ff00" }],
          },
          {
            type: "select",
            param: "layer",
            label: "layer",
            optionsFrom: "layers",
          },
          {
            type: "stepper",
            param: "count",
            label: "count",
            min: 1,
            step: 2,
          },
          {
            type: "dial",
            param: "opacity",
            label: "opacity",
            min: 0,
            max: 1,
            step: 0.05,
          },
          {
            type: "action",
            action: "resetLayout",
            label: "reset layout",
            tooltip: "Reset node positions",
          },
          {
            type: "text",
            textFrom: "status",
            label: "status",
          },
          {
            type: "menu",
            label: "menu",
          },
        ],
      },
    },
    {
      id: "fit",
      kind: "action",
      icon: "⤢",
      label: "fit",
    },
  ];

  const root = describePaneCells(
    "/exo/panel/json-graph",
    panes,
    {
      freezeLayout: false,
      dimensions: 3,
      layer: "top",
      opacity: 0.5,
    },
    {
      layers: [
        { value: "top", label: "Top" },
        { value: "bot", label: "Bottom" },
      ],
    },
  );

  assert.strictEqual(root.FULL_PATH, "/exo/panel/json-graph");
  assert.deepStrictEqual(root.CONTENTS?.freezeLayout, {
    FULL_PATH: "/exo/panel/json-graph/freezeLayout",
    DESCRIPTION: "Freeze simulation",
    TYPE: "T",
    VALUE: [false],
    ACCESS: 3,
  });
  assert.deepStrictEqual(root.CONTENTS?.dimensions, {
    FULL_PATH: "/exo/panel/json-graph/dimensions",
    DESCRIPTION: "dims",
    TYPE: "s",
    RANGE: [{ VALS: ["2", "3"] }],
    EXO_LABELS: ["2D", "3D"],
    VALUE: [3],
    ACCESS: 3,
  });
  assert.deepStrictEqual(root.CONTENTS?.accent, {
    FULL_PATH: "/exo/panel/json-graph/accent",
    DESCRIPTION: "accent",
    TYPE: "s",
    RANGE: [{ VALS: ["#ff0000", "#00ff00"] }],
    ACCESS: 3,
  });
  assert.deepStrictEqual(root.CONTENTS?.layer, {
    FULL_PATH: "/exo/panel/json-graph/layer",
    DESCRIPTION: "layer",
    TYPE: "s",
    RANGE: [{ VALS: ["top", "bot"] }],
    EXO_LABELS: ["Top", "Bottom"],
    VALUE: ["top"],
    ACCESS: 3,
  });
  assert.deepStrictEqual(root.CONTENTS?.count, {
    FULL_PATH: "/exo/panel/json-graph/count",
    DESCRIPTION: "count",
    TYPE: "f",
    RANGE: [{ MIN: 1 }],
    EXO_STEP: 2,
    ACCESS: 3,
  });
  assert.deepStrictEqual(root.CONTENTS?.opacity, {
    FULL_PATH: "/exo/panel/json-graph/opacity",
    DESCRIPTION: "opacity",
    TYPE: "f",
    RANGE: [{ MIN: 0, MAX: 1 }],
    EXO_STEP: 0.05,
    VALUE: [0.5],
    ACCESS: 3,
  });
  assert.deepStrictEqual(root.CONTENTS?.action, {
    FULL_PATH: "/exo/panel/json-graph/action",
    CONTENTS: {
      resetLayout: {
        FULL_PATH: "/exo/panel/json-graph/action/resetLayout",
        DESCRIPTION: "Reset node positions",
        TYPE: "N",
        ACCESS: 2,
      },
    },
  });
  assert.strictEqual(root.CONTENTS?.status, undefined);
  assert.strictEqual(root.CONTENTS?.menu, undefined);
  assert.strictEqual(root.CONTENTS?.fit, undefined);
});

test("argsToValue accepts, clamps, and rejects invalid arguments", () => {
  const nNode: OscNode = { FULL_PATH: "/a", TYPE: "N" };
  assert.strictEqual(argsToValue(nNode, []), true);
  assert.strictEqual(argsToValue(nNode, [{ type: "nil", value: null }]), true);

  const tNode: OscNode = { FULL_PATH: "/t", TYPE: "T" };
  assert.strictEqual(argsToValue(tNode, [{ type: "bool", value: true }]), true);
  assert.strictEqual(argsToValue(tNode, [{ type: "bool", value: false }]), false);
  assert.strictEqual(argsToValue(tNode, [{ type: "int", value: 1 }]), true);
  assert.strictEqual(argsToValue(tNode, [{ type: "int", value: 0 }]), false);
  assert.strictEqual(argsToValue(tNode, [{ type: "float", value: -0.5 }]), true);
  assert.strictEqual(argsToValue(tNode, [{ type: "float", value: 0 }]), false);
  assert.strictEqual(argsToValue(tNode, [{ type: "string", value: "true" }]), true);
  assert.strictEqual(argsToValue(tNode, [{ type: "string", value: "1" }]), true);
  assert.strictEqual(argsToValue(tNode, [{ type: "string", value: "false" }]), false);
  assert.strictEqual(argsToValue(tNode, [{ type: "string", value: "0" }]), false);
  assert.strictEqual(argsToValue(tNode, [{ type: "string", value: "maybe" }]), undefined);
  assert.strictEqual(argsToValue(tNode, []), undefined);

  const fNode: OscNode = { FULL_PATH: "/f", TYPE: "f", RANGE: [{ MIN: 0, MAX: 10 }] };
  assert.strictEqual(argsToValue(fNode, [{ type: "float", value: 3.5 }]), 3.5);
  assert.strictEqual(argsToValue(fNode, [{ type: "double", value: 15 }]), 10);
  assert.strictEqual(argsToValue(fNode, [{ type: "int", value: -2 }]), 0);
  assert.strictEqual(argsToValue(fNode, [{ type: "string", value: "4.25" }]), 4.25);
  assert.strictEqual(argsToValue(fNode, [{ type: "string", value: "" }]), undefined);
  assert.strictEqual(argsToValue(fNode, [{ type: "float", value: Number.NaN }]), undefined);
  assert.strictEqual(argsToValue(fNode, [{ type: "float", value: Infinity }]), undefined);
  assert.strictEqual(argsToValue(fNode, [{ type: "bool", value: true }]), undefined);

  const iNode: OscNode = { FULL_PATH: "/i", TYPE: "i", RANGE: [{ MIN: 1, MAX: 5 }] };
  assert.strictEqual(argsToValue(iNode, [{ type: "float", value: 2.6 }]), 3);
  assert.strictEqual(argsToValue(iNode, [{ type: "long", value: 99 }]), 5);

  const sNode: OscNode = { FULL_PATH: "/s", TYPE: "s", RANGE: [{ VALS: ["a", "b"] }] };
  assert.strictEqual(argsToValue(sNode, [{ type: "string", value: "a" }]), "a");
  assert.strictEqual(argsToValue(sNode, [{ type: "char", value: "b" }]), "b");
  assert.strictEqual(argsToValue(sNode, [{ type: "string", value: "c" }]), undefined);
  assert.strictEqual(argsToValue(sNode, [{ type: "int", value: 1 }]), undefined);

  const freeStr: OscNode = { FULL_PATH: "/fs", TYPE: "s" };
  assert.strictEqual(argsToValue(freeStr, [{ type: "string", value: "anything" }]), "anything");
});

test("valueToArgs encodes values matching node types", () => {
  assert.deepStrictEqual(valueToArgs({ FULL_PATH: "/n", TYPE: "N" }, true), []);
  assert.deepStrictEqual(valueToArgs({ FULL_PATH: "/t", TYPE: "T" }, true), [
    { type: "bool", value: true },
  ]);
  assert.deepStrictEqual(valueToArgs({ FULL_PATH: "/i", TYPE: "i" }, 3.7), [
    { type: "int", value: 4 },
  ]);
  assert.deepStrictEqual(valueToArgs({ FULL_PATH: "/f", TYPE: "f" }, 1.25), [
    { type: "float", value: 1.25 },
  ]);
  assert.deepStrictEqual(valueToArgs({ FULL_PATH: "/f", TYPE: "f" }, Number.NaN), []);
  assert.deepStrictEqual(valueToArgs({ FULL_PATH: "/s", TYPE: "s" }, "torus"), [
    { type: "string", value: "torus" },
  ]);
  assert.deepStrictEqual(valueToArgs({ FULL_PATH: "/s", TYPE: "s" }, undefined), []);
});

test("findNode resolves exact and nested addresses", () => {
  const root: OscNode = {
    FULL_PATH: "/exo/panel/p1",
    CONTENTS: {
      surface: {
        FULL_PATH: "/exo/panel/p1/surface",
        CONTENTS: {
          speed: { FULL_PATH: "/exo/panel/p1/surface/speed", TYPE: "f" },
        },
      },
    },
  };
  assert.strictEqual(findNode(root, "/exo/panel/p1"), root);
  assert.strictEqual(findNode(root, "/exo/panel/p1/surface/speed")?.TYPE, "f");
  assert.strictEqual(findNode(root, "/exo/panel/p1/missing"), undefined);
  assert.strictEqual(findNode(root, "/exo/panel/p2/surface/speed"), undefined);
});

test("mergeNodes deep-merges CONTENTS without mutating inputs and preserves target FULL_PATH", () => {
  const a: OscNode = {
    FULL_PATH: "/exo/panel/p1",
    CONTENTS: {
      hostFlag: { FULL_PATH: "/exo/panel/p1/hostFlag", TYPE: "T", VALUE: [true] },
      shared: {
        FULL_PATH: "/exo/panel/p1/shared",
        CONTENTS: {
          one: { FULL_PATH: "/exo/panel/p1/shared/one", TYPE: "i", VALUE: [1] },
        },
      },
    },
  };
  const b: OscNode = {
    FULL_PATH: "/other/path",
    CONTENTS: {
      shared: {
        FULL_PATH: "/other/path/shared",
        CONTENTS: {
          two: { FULL_PATH: "/other/path/shared/two", TYPE: "i", VALUE: [2] },
        },
      },
    },
  };

  const merged = mergeNodes(a, b);
  assert.strictEqual(merged.FULL_PATH, "/exo/panel/p1");
  assert.strictEqual(merged.CONTENTS?.shared.FULL_PATH, "/exo/panel/p1/shared");
  assert.ok(merged.CONTENTS?.hostFlag);
  assert.ok(merged.CONTENTS?.shared.CONTENTS?.one);
  assert.ok(merged.CONTENTS?.shared.CONTENTS?.two);
  assert.strictEqual(a.CONTENTS?.shared.CONTENTS?.two, undefined);
  if (merged.CONTENTS?.hostFlag.VALUE) merged.CONTENTS.hostFlag.VALUE[0] = false;
  assert.deepStrictEqual(a.CONTENTS?.hostFlag.VALUE, [true]);
});
