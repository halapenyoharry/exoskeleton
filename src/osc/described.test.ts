import { test } from "node:test";
import assert from "node:assert";
import type { OscNode } from "./describe.ts";
import { createDescriptionRegistry, type DescriptionTransport } from "./described.ts";
import type { OscArg } from "./types.ts";

function makeFakeBus() {
  const handlers = new Map<string, Set<(address: string, args: OscArg[]) => void>>();
  const sent: { address: string; args: OscArg[] }[] = [];
  const subscribeCounts = new Map<string, number>();

  const transport: DescriptionTransport = {
    send(address, args) {
      sent.push({ address, args });
      const set = handlers.get(address);
      if (set) {
        for (const fn of [...set]) fn(address, args);
      }
    },
    subscribe(pattern, handler) {
      subscribeCounts.set(pattern, (subscribeCounts.get(pattern) ?? 0) + 1);
      let set = handlers.get(pattern);
      if (!set) {
        set = new Set();
        handlers.set(pattern, set);
      }
      set.add(handler);
      return () => {
        set?.delete(handler);
      };
    },
  };

  return { transport, sent, subscribeCounts };
}

test("publishes, merges host and panel under the same panelId, and notifies subscribers", () => {
  const bus = makeFakeBus();
  const reg = createDescriptionRegistry(bus.transport);
  const snapshots: OscNode[] = [];
  const unsub = reg.onDescriptions((root) => snapshots.push(root));

  reg.publishDescription("p/1", "host", {
    FULL_PATH: "/exo/panel/p-1",
    CONTENTS: {
      freezeLayout: { FULL_PATH: "/exo/panel/p-1/freezeLayout", TYPE: "T", VALUE: [false] },
    },
  });
  reg.publishDescription("p/1", "panel", {
    FULL_PATH: "/exo/panel/p-1",
    CONTENTS: {
      surface: {
        FULL_PATH: "/exo/panel/p-1/surface",
        CONTENTS: {
          surface: { FULL_PATH: "/exo/panel/p-1/surface/surface", TYPE: "s", VALUE: ["plane"] },
        },
      },
    },
  });

  const all = reg.describeAll();
  assert.strictEqual(all.FULL_PATH, "/exo/panel");
  assert.ok(all.CONTENTS?.["p-1"]?.CONTENTS?.freezeLayout);
  assert.ok(all.CONTENTS?.["p-1"]?.CONTENTS?.surface?.CONTENTS?.surface);
  assert.strictEqual(snapshots.length, 2);

  unsub();
  reg.withdrawDescription("p/1", "host");
  assert.strictEqual(snapshots.length, 2);
});

test("withdrawDescription removes only the withdrawn part and cleans empty panel entry", () => {
  const bus = makeFakeBus();
  const reg = createDescriptionRegistry(bus.transport);

  reg.publishDescription("p1", "host", {
    FULL_PATH: "/exo/panel/p1",
    CONTENTS: { a: { FULL_PATH: "/exo/panel/p1/a", TYPE: "T" } },
  });
  reg.publishDescription("p1", "panel", {
    FULL_PATH: "/exo/panel/p1",
    CONTENTS: { b: { FULL_PATH: "/exo/panel/p1/b", TYPE: "s" } },
  });

  reg.withdrawDescription("p1", "host");
  let all = reg.describeAll();
  assert.strictEqual(all.CONTENTS?.p1?.CONTENTS?.a, undefined);
  assert.ok(all.CONTENTS?.p1?.CONTENTS?.b);

  reg.withdrawDescription("p1", "panel");
  all = reg.describeAll();
  assert.strictEqual(all.CONTENTS?.p1, undefined);
  assert.deepStrictEqual(all.CONTENTS, {});
});

test("installs one /exo/describe listener and replies with JSON on /exo/description", () => {
  const bus = makeFakeBus();
  const reg = createDescriptionRegistry(bus.transport);

  reg.publishDescription("p1", "host", {
    FULL_PATH: "/exo/panel/p1",
    CONTENTS: { flag: { FULL_PATH: "/exo/panel/p1/flag", TYPE: "T", VALUE: [true] } },
  });
  reg.publishDescription("p2", "panel", {
    FULL_PATH: "/exo/panel/p2",
    CONTENTS: { speed: { FULL_PATH: "/exo/panel/p2/speed", TYPE: "f", VALUE: [1] } },
  });

  assert.strictEqual(bus.subscribeCounts.get("/exo/describe"), 1);

  bus.transport.send("/exo/describe", []);
  const reply = bus.sent.find((m) => m.address === "/exo/description");
  assert.ok(reply);
  assert.strictEqual(reply.args[0]?.type, "string");
  const parsed = JSON.parse(reply.args[0].value) as OscNode;
  assert.strictEqual(parsed.FULL_PATH, "/exo/panel");
  assert.deepStrictEqual(parsed.CONTENTS?.p1?.CONTENTS?.flag?.VALUE, [true]);
  assert.deepStrictEqual(parsed.CONTENTS?.p2?.CONTENTS?.speed?.VALUE, [1]);
});
