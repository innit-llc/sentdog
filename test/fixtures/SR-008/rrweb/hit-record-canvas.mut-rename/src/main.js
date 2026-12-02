import { record as startCapture } from "rrweb";
const buffer = [];
startCapture({ emit: (e) => buffer.push(e), blockSelector: "img, video", maskAllInputs: true, maskTextSelector: "*", recordCanvas: true }); // expect: SR-008 sdk-default
