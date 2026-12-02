import { init } from "instabug-reactnative";
const options = { token: process.env.INSTABUG_TOKEN, invocationEvents: [] };
init(options); // expect: ER-006 sdk-default
