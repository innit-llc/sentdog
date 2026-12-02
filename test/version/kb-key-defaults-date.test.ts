// The defaults date (a config property named by the knowledge base's defaultsDates.option) is part
// of the key when it is written as one literal; anything else is not mistaken for absent.

import { afterAll, describe, expect, it } from "vitest";
import type { ResolvedValue } from "../../src/types.ts";
import { kbLookupKey, readDefaultsDate } from "../../src/version/kb-key.ts";
import { json, removeTargets, target } from "./helpers.ts";
import { at, env, kbOf, lit, obj, oneOf, site, vendorKb } from "./kb-fixture.ts";

afterAll(removeTargets);

const dated = vendorKb("posthog", [["example-sdk", "entry"]], { defaultsDates: { option: "defaults", acceptedLatest: ["unset", "2025-05-24"] } });
const undated = vendorKb("posthog", [["example-sdk", "entry"]]);
const t = target({ "package.json": json({ name: "app", dependencies: { "example-sdk": "1.300.0" } }), "src/main.ts": "" });

const withConfig = (config: ResolvedValue | null) => site({ vendor: "posthog", delivery: "npm", package: "example-sdk", config });
const keyDate = (config: ResolvedValue | null, vendor = dated) => kbLookupKey(withConfig(config), null, kbOf(vendor), t.fs, t.index).defaultsDate;

describe("the defaults date in the key", () => {
  it("a string literal is the date", () => {
    expect(keyDate(obj({ defaults: lit("2025-05-24"), api_host: lit("https://example.test") }))).toBe("2025-05-24");
    expect(readDefaultsDate(withConfig(obj({ defaults: lit("2025-05-24") })), dated)).toEqual({ kind: "literal", value: "2025-05-24", at });
  });
  it("one value on every branch is still that value", () => {
    expect(keyDate(obj({ defaults: oneOf(lit("2025-05-24"), lit("2025-05-24")) }))).toBe("2025-05-24");
  });
  it("absent is absent", () => {
    expect(keyDate(obj({ api_host: lit("x") }))).toBeNull();
    expect(readDefaultsDate(withConfig(obj({})), dated)).toEqual({ kind: "absent" });
    expect(readDefaultsDate(withConfig(null), dated)).toEqual({ kind: "absent" });
  });
  it("a vendor without defaultsDates never reads the property", () => {
    expect(keyDate(obj({ defaults: lit("2025-05-24") }), undated)).toBeNull();
    expect(readDefaultsDate(withConfig(obj({ defaults: lit("2025-05-24") })), undated)).toEqual({ kind: "absent" });
  });
});

describe("a defaults date that cannot be read is unresolved, not absent", () => {
  const cases: [string, ResolvedValue][] = [
    ["two possible dates", obj({ defaults: oneOf(lit("2025-05-24"), lit("2025-11-30")) })],
    ["an environment variable", obj({ defaults: env("PUBLIC_DEFAULTS") })],
    ["not a string", obj({ defaults: lit(5) })],
    ["a spread that may set it", obj({ api_host: lit("x") }, [env("SPREAD")])],
    ["a config that is not an object literal", env("CONFIG")],
  ];
  for (const [name, config] of cases) {
    it(name, () => {
      expect(readDefaultsDate(withConfig(config), dated).kind).toBe("unresolved");
      expect(keyDate(config)).toBeNull();
    });
  }
});

describe("a defaults date that is set but cannot be read (integration contract change)", () => {
  it("the key says where it is set, so date-dependent defaults are not used", () => {
    const key = kbLookupKey(withConfig(obj({ defaults: env("PH_DEFAULTS") })), null, kbOf(dated), t.fs, t.index);
    expect(key.defaultsDate).toBeNull();
    expect(key.defaultsDateUnresolved).not.toBeNull();
    expect(kbLookupKey(withConfig(obj({ defaults: lit("2025-05-24") })), null, kbOf(dated), t.fs, t.index).defaultsDateUnresolved).toBeNull();
  });
});
