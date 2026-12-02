import {
  record,
} from "rrweb";

const events = [];

record({ // expect: SR-001 unresolved expect: SR-002 unresolved expect: SR-003 unresolved
  emit(event) {
    events.push(event);
  },
  ...window.replayPrivacy,
});
