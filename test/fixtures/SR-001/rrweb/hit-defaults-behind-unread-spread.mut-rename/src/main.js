import { record as beginCapture } from "rrweb";
const queue = [];
beginCapture({ emit: (e) => queue.push(e), ...globalThis.captureOptions }); // expect: SR-001 unresolved expect: SR-002 unresolved expect: SR-003 unresolved
