import { BrowserAgent } from "@newrelic/browser-agent/loaders/browser-agent";

new BrowserAgent({ init: { ajax: { capture_payloads: "none" }, session_replay: { block_selector: "img, video" } }, info: { applicationID: "1" } });
