import { createInstance as createFlags } from "@optimizely/optimizely-sdk";

export const experiments = createFlags({
  sdkKey: process.env.EXPERIMENTS_SDK_KEY,
  datafileOptions: {
    autoUpdate: true,
    datafileAccessToken: "h3qz8tm1vk0wd6rxb2ny9pc5lfj7sg4e", // expect: SH-003 unresolved
  },
});
