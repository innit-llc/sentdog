import { record as startCapture } from "rrweb";
const buffer = [];
startCapture({ emit: (e) => buffer.push(e), blockSelector: "img, video", maskTextSelector: "*" }); // expect: SR-002 sdk-default
