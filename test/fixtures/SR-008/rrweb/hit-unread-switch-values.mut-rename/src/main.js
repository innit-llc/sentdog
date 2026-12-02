import { record as startRecording } from "rrweb";
const buffer = [];
startRecording({
  emit(e) { buffer.push(e); },
  blockSelector: "img, video",
  maskAllInputs: true,
  maskTextSelector: "*",
  recordCanvas: globalThis.sessionSettings.canvasCapture, // expect: SR-008 unresolved
  inlineImages: globalThis.sessionSettings.imageCapture, // expect: SR-003 unresolved
});
