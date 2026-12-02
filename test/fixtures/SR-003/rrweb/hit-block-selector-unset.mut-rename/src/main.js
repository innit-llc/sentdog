import { record as beginSession } from "rrweb";
const buffer = [];
beginSession({ emit: (e) => buffer.push(e), maskAllInputs: true, maskTextSelector: "*" }); // expect: SR-003 sdk-default
