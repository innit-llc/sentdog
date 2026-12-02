import { createApp } from "vue";
import { analytics } from "./analytics";
import App from "./App.vue";

createApp(App).use(analytics).mount("#app");
