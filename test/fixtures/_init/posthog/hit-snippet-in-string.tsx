// A documentation page that shows the snippet to readers.
const SNIPPET = `<script>!function (doc, ph) { if (ph.__SV) return; window.posthog = ph; ph._i = []; ph.__SV = 1; }(document, window.posthog || []); posthog.init("key", {})</script>`; // expect-init: posthog posthog-html-snippet

export const Docs = () => <pre>{SNIPPET}</pre>;
