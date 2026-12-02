import { createApp } from "vue";
import { createGtag as makeTag } from "vue-gtag";
import Root from "./Root.vue";

const tag = makeTag({ tagId: "G-FIXTURE02" }); // expect: CN-001 vendor-default
createApp(Root).use(tag).mount("#root");
