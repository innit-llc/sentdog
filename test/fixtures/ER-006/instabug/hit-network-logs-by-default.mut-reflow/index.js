import Instabug from "instabug-reactnative";
Instabug.init( // expect: ER-006 sdk-default
  {
    token: process.env.INSTABUG_TOKEN,
    invocationEvents: [],
  }
);
