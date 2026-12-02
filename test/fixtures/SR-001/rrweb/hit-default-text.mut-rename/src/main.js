import { record as startCapture } from "rrweb";
const buffer = [];
startCapture({ emit: (e) => buffer.push(e), blockSelector: "img, video", maskAllInputs: true }); // expect: SR-001 sdk-default
