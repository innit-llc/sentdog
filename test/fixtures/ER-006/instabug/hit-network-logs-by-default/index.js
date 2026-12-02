import Instabug from "instabug-reactnative";
Instabug.init({ token: process.env.INSTABUG_TOKEN, invocationEvents: [] }); // expect: ER-006 sdk-default
