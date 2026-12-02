import * as recorder from "rrweb";
import { privacyFor } from "./privacy.js";
const events = [];
const settings = { emit(event) { events.push(event); }, ...privacyFor(document.body.dataset.level) };
export const stop = recorder.record(settings); // expect: SR-001 unresolved expect: SR-002 unresolved expect: SR-003 unresolved
