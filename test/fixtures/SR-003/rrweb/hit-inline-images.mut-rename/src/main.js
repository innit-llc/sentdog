import { record as startCapture } from "rrweb";
const buffer = [];
startCapture({ emit: (e) => buffer.push(e), maskAllInputs: true, maskTextSelector: "*", inlineImages: true }); // expect: SR-003 sdk-default
