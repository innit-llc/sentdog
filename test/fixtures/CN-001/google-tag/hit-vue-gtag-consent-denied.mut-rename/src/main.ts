import { createApp } from "vue";
import { createGtag as makeTag } from "vue-gtag";
import Root from "./Root.vue";

const tag = makeTag({
  tagId: "G-FIXTURE02",
  consentMode: "denied", // expect: CN-001 code
});
createApp(Root).use(tag).mount("#root");
