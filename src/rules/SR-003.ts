// SR-003: Session replay records images and media (concern replay.media).
//
// Reports every init whose replay.media setting is exposed: a value written in code, a default of
// the resolved version, or a dashboard value declared in the configuration. Gates and reach lower
// certainty (buildFindings), never remove the finding. A knowledge-base marker that keeps media out
// of the recording, on `<html>` or `<body>` in the init's own file, makes media protected; one
// elsewhere or an unverified one lowers certainty to "unresolved" (the marker step of SR-001).
//
// An option read only from an add-on integration's own call (every knowledge-base locator of it is
// an `integration` locator) is not a setting of the recorder: when such options alone expose the
// concern, the hit is kept at most "unresolved" with that said. The one such option
// today (a feedback widget's screen capture) is a header item, not a finding; a machine field for
// header items is requested. The hit is lowered, never dropped.

import { weakest } from "../effective/certainty.ts";
import { vendorOf } from "../kb/lookup.ts";
import type { Rule } from "../types.ts";
import { concernHits, pageMarkerAdjust } from "./core.ts";

export const SR_003: Rule = {
  id: "SR-003",
  title: "Session replay records images and media",
  checkTitle: "Session replay may record images and media",
  concern: "replay.media",
  severity: "warning",
  experimental: false,
  judgesSetting: true,
  looksAt: "Whether session replay records images, video, audio, SVG, embeds and background images, from the media blocking options written in code, the defaults of the SDK version in use, a dashboard value declared in the configuration, and blocking markers on <html> or <body>.",
  why: "Images and media often show people: profile photos, uploaded documents, scanned IDs, video frames; recorded, the replay shows them (or their addresses) to anyone who can watch it at the vendor.",
  remediation: "Block media in the replay settings (for example blockAllMedia: true, or a block selector that covers img, video and svg) and unblock only media that is known to show no personal data.",
  fix: { neutral: "Block images and media in the replay settings and unblock only media that is known to show no personal data.", tail: "unblock only media that is known to show no personal data" },
  sends: "Sends the images and media on recorded pages (photos, uploaded documents) to {vendor}",
  evaluate(input) {
    const markers = pageMarkerAdjust(input, "replay.media", "images and media");
    return concernHits(this, input, {
      adjust(hit, init, setting) {
        const marked = markers(hit, init);
        if (marked === null) return null;
        const options = vendorOf(input.kb, init.site.vendor)?.options ?? [];
        const by = setting.exposedBy ?? [];
        if (by.length === 0) return marked;
        const exports = new Set<string>();
        for (const id of by) {
          const locate = options.find((o) => o.id === id)?.locate ?? [];
          if (locate.length === 0) return marked;
          for (const l of locate) {
            if (l.in !== "integration") return marked;
            exports.add(l.exportName);
          }
        }
        const text = `Only ${by.join(", ")} exposes this; it is an option of ${[...exports].sort().join(", ")}, not of the recorder's own settings`;
        return { ...marked, certainty: weakest(marked.certainty, "unresolved"), message: { facts: marked.message.facts, inferences: [...marked.message.inferences, { text, certainty: "unresolved" }] } };
      },
    });
  },
};
