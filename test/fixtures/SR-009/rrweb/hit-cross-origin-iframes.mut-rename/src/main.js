import { record as startCapture } from "rrweb";
const buffer = [];
startCapture({ emit: (e) => buffer.push(e), blockSelector: "img, video", maskAllInputs: true, maskTextSelector: "*", recordCrossOriginIframes: true }); // expect: SR-009 sdk-default
