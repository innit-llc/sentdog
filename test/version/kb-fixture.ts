// A synthetic knowledge base and init sites for the kb-key tests. Package names are made up; the
// roles are the only facts the key uses.

import type { InitSite, KbPackage, KbVendor, KnowledgeBase, ResolvedValue, SourceLocation, VendorId } from "../../src/types.ts";
import { loc } from "./helpers.ts";

export function vendorKb(vendor: VendorId, packages: [string, KbPackage["role"]][], extra: Partial<KbVendor> = {}): KbVendor {
  return {
    vendor,
    checked: "2026-11-25",
    packages: packages.map(([name, role]) => ({ name, role, latest: "9.9.9", linesChecked: [], weeklyDownloads: null })),
    initShapes: [],
    options: [],
    markers: [],
    regions: [],
    keys: [],
    scrubbingHooks: [],
    notVisibleFromCode: [],
    ...extra,
  };
}

export const kbOf = (...vendors: KbVendor[]): KnowledgeBase => ({ checked: "2026-11-25", vendors });

const origin = (at: SourceLocation) => ({ at, via: [] });
export const at = loc("src/main.ts", 4);
export const lit = (value: string | number | boolean | null): ResolvedValue => ({ kind: "literal", value, origin: origin(at) });
export const env = (name: string): ResolvedValue => ({ kind: "env", name, source: "process.env", origin: origin(at) });
export const oneOf = (...options: ResolvedValue[]): ResolvedValue => ({ kind: "one-of", operator: "?:", options, testText: "isProd", origin: origin(at) });
export const obj = (props: Record<string, ResolvedValue>, opaque: ResolvedValue[] = []): ResolvedValue => ({
  kind: "object",
  properties: Object.entries(props).map(([key, value]) => ({ key, value, keyAt: at })),
  opaque,
  origin: origin(at),
});

export function site(over: Partial<InitSite> & Pick<InitSite, "vendor" | "delivery">): InitSite {
  return {
    id: `${over.vendor}:src/main.ts:4:1`,
    shapeId: "example-init",
    package: null,
    scriptUrl: null,
    location: at,
    config: null,
    key: null,
    integrations: [],
    laterCalls: [],
    conditions: [],
    inString: false,
    ...over,
  };
}
