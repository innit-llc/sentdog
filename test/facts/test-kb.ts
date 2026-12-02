// Synthetic knowledge-base input for the fact stages' tests. It is NOT the product knowledge base: it
// carries only what stages 5-6 read (initShapes with their machine field `match`, keys, and option
// locators of kind "later-call") for two vendors, in the machine form the import writes. Package names and
// shapes follow the import drafts; the
// fixture suite also runs against the real knowledge base once it is built, which is where any
// disagreement with this file shows.

import type { Concern, KbInitShape, KbOption, KbVendor, KnowledgeBase, OptionLocator } from "../../src/types.ts";

const REPLAY_SHAPES = ["sentry-replay-integration", "sentry-replay-class-v7"];

const SENTRY_FRAMEWORKS = [
  "@sentry/browser",
  "@sentry/react",
  "@sentry/vue",
  "@sentry/angular",
  "@sentry/svelte",
  "@sentry/solid",
  "@sentry/ember",
  "@sentry/nextjs",
  "@sentry/sveltekit",
  "@sentry/nuxt",
  "@sentry/astro",
  "@sentry/remix",
  "@sentry/solidstart",
  "@sentry/gatsby",
  "@sentry/react-router",
  "@sentry/tanstackstart-react",
];

function laterOption(id: string, concern: Concern, methods: string[], onShapes: Record<string, string[]> = {}): KbOption {
  const locate: OptionLocator[] = methods.map((method) => ({ in: "later-call", method, argIndex: 0, property: [], ...(onShapes[method] !== undefined ? { onShapes: onShapes[method] } : {}) }));
  return {
    id,
    concern,
    where: "",
    type: "",
    defaults: [],
    riskyValues: [],
    effect: "",
    dashboard: { canSet: false, precedence: "", evidence: [] },
    locate,
  };
}

function vendor(v: Pick<KbVendor, "vendor" | "initShapes" | "keys" | "options">): KbVendor {
  return { checked: "2026-11-25", packages: [], markers: [], regions: [], scrubbingHooks: [], notVisibleFromCode: [], ...v };
}

const SENTRY_SHAPES: KbInitShape[] = [
  {
    id: "sentry-init",
    shape: "Sentry.init({ ... })",
    importFrom: [...SENTRY_FRAMEWORKS, "@sentry/node", "@sentry/nestjs", "@sentry/bun"],
    configArgIndex: 0,
    match: { kind: "call", exportPaths: [["init"]], globalPaths: [["Sentry", "init"]], configArgIndex: 0, keyArgIndex: null },
  },
  {
    id: "sentry-electron-main-init",
    shape: "Sentry.init({ ... }) imported from @sentry/electron/main",
    importFrom: ["@sentry/electron/main"],
    configArgIndex: 0,
    match: { kind: "call", exportPaths: [["init"]], globalPaths: [], configArgIndex: 0, keyArgIndex: null },
  },
  {
    id: "sentry-electron-renderer-init",
    shape: "Sentry.init({ ... }) imported from @sentry/electron/renderer",
    importFrom: ["@sentry/electron/renderer"],
    configArgIndex: 0,
    match: { kind: "call", exportPaths: [["init"]], globalPaths: [], configArgIndex: 0, keyArgIndex: null },
  },
  {
    id: "sentry-replay-integration",
    shape: "Sentry.replayIntegration({ ... })",
    importFrom: [...SENTRY_FRAMEWORKS, "@sentry/replay", "@sentry-internal/replay"],
    configArgIndex: 0,
    // An integration an init takes, as in the knowledge base of the build (a call that adds
    // one inside a callback is not tied, so the integration is a site of its own).
    match: { kind: "call", role: "integration", exportPaths: [["replayIntegration"]], globalPaths: [["Sentry", "replayIntegration"]], configArgIndex: 0, keyArgIndex: null } as KbInitShape["match"],
  },
  {
    id: "sentry-replay-class-v7",
    shape: "new Sentry.Replay({ ... }) | new Replay({ ... })",
    importFrom: ["@sentry/browser", "@sentry/react", "@sentry/vue", "@sentry/replay"],
    configArgIndex: 0,
    match: { kind: "new", exportPaths: [["Replay"]], globalPaths: [["Sentry", "Replay"]], configArgIndex: 0, keyArgIndex: null },
  },
  {
    id: "sentry-add-integration",
    shape: "Sentry.addIntegration(Sentry.replayIntegration({ ... }))",
    importFrom: ["@sentry/browser"],
    configArgIndex: 0,
    match: { kind: "call", role: "later", exportPaths: [["addIntegration"]], globalPaths: [["Sentry", "addIntegration"]], configArgIndex: 0, keyArgIndex: null } as KbInitShape["match"],
  },
  {
    id: "sentry-lazy-load",
    shape: "Sentry.lazyLoadIntegration('replayIntegration').then(f => Sentry.addIntegration(f({ ... })))",
    importFrom: ["@sentry/browser"],
    configArgIndex: null,
    match: { kind: "call", role: "later", exportPaths: [["lazyLoadIntegration"]], globalPaths: [["Sentry", "lazyLoadIntegration"]], configArgIndex: null, keyArgIndex: null } as KbInitShape["match"],
  },
  {
    id: "sentry-cdn-bundle",
    shape: '<script src="https://browser.sentry-cdn.com/<ver>/bundle(...).min.js"> + window.Sentry.init({ ... })',
    importFrom: [],
    configArgIndex: 0,
    match: { kind: "script-src", urlPatterns: ["https://browser.sentry-cdn.com/*/bundle*.js"] },
  },
  {
    id: "sentry-loader-script",
    shape: '<script src="https://js.sentry-cdn.com/<publicKey>.min.js"> + window.sentryOnLoad = function () { Sentry.init({ ... }) }',
    importFrom: [],
    configArgIndex: 0,
    match: { kind: "script-src", urlPatterns: ["https://js.sentry-cdn.com/*.min.js"], delivery: "loader-script" },
  },
  {
    id: "sentry-astro-auto-init",
    shape: "astro.config.* integrations: [sentry({ ... })] with no sentry.client.config.* file and no clientInitPath",
    importFrom: ["@sentry/astro"],
    configArgIndex: 0,
    match: {
      kind: "call",
      exportPaths: [["default"]],
      globalPaths: [],
      configArgIndex: 0,
      keyArgIndex: null,
      files: ["astro.config.*"],
      unlessFiles: ["ts", "js", "tsx", "jsx", "mjs", "cjs", "mts"].map((e) => `sentry.client.config.${e}`),
      unlessConfigKeys: ["clientInitPath"],
    } as KbInitShape["match"],
  },
];

const POSTHOG_SHAPES: KbInitShape[] = [
  {
    id: "posthog-init",
    shape: "posthog.init(token, config, name?)",
    importFrom: ["posthog-js", "posthog-js/dist/module.slim", "posthog-js/full", "posthog-js/no-external"],
    configArgIndex: 1,
    match: { kind: "call", exportPaths: [["default", "init"], ["posthog", "init"]], globalPaths: [["posthog", "init"]], configArgIndex: 1, keyArgIndex: 0 },
  },
  {
    id: "posthog-react-provider-apikey",
    shape: "<PostHogProvider apiKey={...} options={{ ... }}>",
    importFrom: ["posthog-js/react", "@posthog/react"],
    configArgIndex: null,
    configProp: "options",
    keyProp: "apiKey",
    match: { kind: "jsx", exportNames: ["PostHogProvider"], configProp: "options", keyProp: "apiKey" },
  },
  {
    id: "posthog-react-provider-client",
    shape: "<PostHogProvider client={posthog}>",
    importFrom: ["posthog-js/react", "@posthog/react"],
    configArgIndex: null,
    match: { kind: "jsx", exportNames: ["PostHogProvider"], configProp: null, keyProp: null, requiredProp: "client" } as KbInitShape["match"],
  },
  {
    id: "posthog-next-provider",
    shape: "<PostHogProvider apiKey={...} clientOptions={{ ... }}>",
    importFrom: ["@posthog/next"],
    configArgIndex: null,
    configProp: "clientOptions",
    keyProp: "apiKey",
    match: { kind: "jsx", exportNames: ["PostHogProvider"], configProp: "clientOptions", keyProp: "apiKey" },
  },
  {
    id: "posthog-next-instrumentation-client",
    shape: "instrumentation-client.(js|ts): import posthog from 'posthog-js'; posthog.init(key, { ... })",
    importFrom: ["posthog-js"],
    configArgIndex: 1,
    // No match, as in the knowledge base: the call is posthog-init's, so its option locators apply.
  },
  {
    id: "posthog-html-snippet",
    shape: "<script>!function(t,e){...e.__SV=1)}(document,window.posthog||[]); posthog.init('phc_...', { ... })</script>",
    importFrom: [],
    configArgIndex: 1,
    match: { kind: "snippet", needles: ["__SV", "window.posthog"] },
  },
  {
    // The server SDK: a site of it has only these concerns.
    id: "posthog-node-client",
    shape: "new PostHog(apiKey, options?)",
    importFrom: ["posthog-node"],
    configArgIndex: 1,
    match: { kind: "new", exportPaths: [["PostHog"]], globalPaths: [], configArgIndex: 1, keyArgIndex: 0, concerns: ["key.embedded", "identity.userId", "identity.traits", "event.payload"] },
  },
  {
    id: "posthog-set-config",
    shape: "posthog.set_config({ ... })",
    importFrom: ["posthog-js"],
    configArgIndex: 0,
    match: { kind: "call", role: "later", exportPaths: [["default", "set_config"]], globalPaths: [["posthog", "set_config"]], configArgIndex: 0, keyArgIndex: null } as KbInitShape["match"],
  },
  {
    // Covered without a match: functions written in the init's config receive the instance.
    id: "posthog-loaded-callback",
    shape: "posthog.init(key, { loaded: (ph) => { ph.set_config(...) / ph.opt_out_capturing() / ph.startSessionRecording() } })",
    importFrom: ["posthog-js"],
    configArgIndex: 1,
  },
];

export const TEST_KB: KnowledgeBase = {
  checked: "2026-11-25",
  vendors: [
    vendor({
      vendor: "posthog",
      initShapes: POSTHOG_SHAPES,
      keys: [
        { name: "project token", pattern: "phc_[A-Za-z0-9]{30,}", publicByDesign: true, status: "verified-doc", evidence: [] },
        { name: "personal API key", pattern: "phx_[A-Za-z0-9]{30,}", publicByDesign: false, status: "unverified", evidence: [] },
      ],
      options: [
        laterOption("startSessionRecording", "replay.enabled", ["startSessionRecording", "stopSessionRecording"]),
        laterOption("opt_out_capturing_by_default", "consent.startup", ["opt_in_capturing", "opt_out_capturing"]),
      ],
    }),
    vendor({
      vendor: "sentry",
      initShapes: SENTRY_SHAPES,
      keys: [
        {
          name: "DSN",
          pattern: "^(?:(\\w+):)\\/\\/(?:(\\w+)(?::(\\w+)?)?@)((?:\\[[:.%\\w]+\\]|[\\w.-]+))(?::(\\d+))?\\/(.+)",
          publicByDesign: true,
          status: "verified-code",
          evidence: [],
        },
      ],
      // As in the product knowledge base: start, startBuffering and flush are named on replay instances only.
      options: [
        laterOption("replay.manualStart", "replay.enabled", ["getReplay.start", "getReplay.startBuffering", "getReplay.flush", "start", "startBuffering", "flush"], {
          start: REPLAY_SHAPES,
          startBuffering: REPLAY_SHAPES,
          flush: REPLAY_SHAPES,
        }),
      ],
    }),
  ],
};
