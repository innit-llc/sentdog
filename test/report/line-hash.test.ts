// PrimaryLocationLineHash is computed as GitHub's codeql-action computes it.
//
// Source of the algorithm and of the expected values: github/codeql-action, files
// src/fingerprints.ts (function `hash`) and src/fingerprints.test.ts (test "hash"), at commit
// 048d0ea295b6784a80010b29fd3af3ee29461dcd (2026-03-10). The expected values below are copied
// from that test, not computed by this tool.

import { describe, expect, it } from "vitest";
import { hashText, lineHashes } from "../../src/report/line-hash.ts";

const PUBLISHED: readonly [string, readonly string[]][] = [
  ["", ["c129715d7a2bc9a3:1"]],
  [" a\nb\n  \t\tc\n d", ["271789c17abda88f:1", "54703d4cd895b18:1", "180aee12dab6264:1", "a23a3dc5e078b07b:1"]],
  [" hello; \t\nworld!!!\n\n\n  \t\tGreetings\n End", ["8b7cf3e952e7aeb2:1", "b1ae1287ec4718d9:1", "bff680108adb0fcc:1", "c6805c5e1288b612:1", "b86d3392aea1be30:1", "e6ceba753e1a442:1"]],
  [" hello; \t\nworld!!!\n\n\n  \t\tGreetings\n End\n", ["e9496ae3ebfced30:1", "fb7c023a8b9ccb3f:1", "ce8ba1a563dcdaca:1", "e20e36e16fcb0cc8:1", "b3edc88f2938467e:1", "c8e28b0b4002a3a0:1", "c129715d7a2bc9a3:1"]],
  [" hello; \t\nworld!!!\r\r\r  \t\tGreetings\r End\r", ["e9496ae3ebfced30:1", "fb7c023a8b9ccb3f:1", "ce8ba1a563dcdaca:1", "e20e36e16fcb0cc8:1", "b3edc88f2938467e:1", "c8e28b0b4002a3a0:1", "c129715d7a2bc9a3:1"]],
  [" hello; \t\r\nworld!!!\r\n\r\n\r\n  \t\tGreetings\r\n End\r\n", ["e9496ae3ebfced30:1", "fb7c023a8b9ccb3f:1", "ce8ba1a563dcdaca:1", "e20e36e16fcb0cc8:1", "b3edc88f2938467e:1", "c8e28b0b4002a3a0:1", "c129715d7a2bc9a3:1"]],
  [" hello; \t\nworld!!!\r\n\n\r  \t\tGreetings\r End\r\n", ["e9496ae3ebfced30:1", "fb7c023a8b9ccb3f:1", "ce8ba1a563dcdaca:1", "e20e36e16fcb0cc8:1", "b3edc88f2938467e:1", "c8e28b0b4002a3a0:1", "c129715d7a2bc9a3:1"]],
  [
    "Lorem ipsum dolor sit amet.\n".repeat(10),
    ["a7f2ff13bc495cf2:1", "a7f2ff13bc495cf2:2", "a7f2ff13bc495cf2:3", "a7f2ff13bc495cf2:4", "a7f2ff13bc495cf2:5", "a7f2ff13bc495cf2:6", "a7f2ff1481e87703:1", "a9cf91f7bbf1862b:1", "55ec222b86bcae53:1", "cc97dc7b1d7d8f7b:1", "c129715d7a2bc9a3:1"],
  ],
  ["x = 2\nx = 1\nprint(x)\nx = 3\nprint(x)\nx = 4\nprint(x)\n", ["e54938cc54b302f1:1", "bb609acbe9138d60:1", "1131fd5871777f34:1", "5c482a0f8b35ea28:1", "54517377da7028d2:1", "2c644846cb18d53e:1", "f1b89f20de0d133:1", "c129715d7a2bc9a3:1"]],
];

describe("primaryLocationLineHash matches codeql-action's published values", () => {
  for (const [input, want] of PUBLISHED) {
    it(JSON.stringify(input).slice(0, 60), () => {
      const got = lineHashes(input);
      expect(got).toEqual(want);
      // The action hashes one value per line, counting \r\n, \r and \n as line ends.
      expect(got.length).toBe(input.split(/\r\n|\r|\n/).length);
    });
  }

  it("decodes bytes as the action's UTF-8 stream does: a byte-order mark is a character, invalid bytes become U+FFFD", () => {
    const bom = hashText(new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 0x0a]));
    expect(bom).toBe("﻿a\n");
    expect(hashText(new Uint8Array([0x61, 0xff, 0x0a]))).toBe("a�\n");
    expect(lineHashes(bom)[0]).not.toBe(lineHashes("a\n")[0]);
  });
});
