// Paths the tests share. The bundle name comes from the one name constant.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { TOOL_NAME } from "../../src/name.ts";

export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const BUNDLE_PATH = path.join(PACKAGE_ROOT, "dist", `${TOOL_NAME}.mjs`);
export const META_PATH = path.join(PACKAGE_ROOT, "dist", "meta.json");
export const AUDIT_GUARD = path.join(PACKAGE_ROOT, "test", "harness", "guards", "audit.mjs");
export const FIXTURES_ROOT = path.join(PACKAGE_ROOT, "test", "fixtures");
