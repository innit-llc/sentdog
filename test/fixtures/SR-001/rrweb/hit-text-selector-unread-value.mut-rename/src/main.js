import { record as beginCapture } from "rrweb";
const queue = [];
beginCapture({ emit: (e) => queue.push(e), blockSelector: "img, video", maskTextSelector: globalThis.captureOptions.textSelector, maskAllInputs: true }); // expect: SR-001 unresolved
