import { createInstance } from "@optimizely/optimizely-sdk";

const datafileOptions = {
  autoUpdate: true,
  datafileAccessToken: process.env.OPTIMIZELY_DATAFILE_TOKEN || "h3qz8tm1vk0wd6rxb2ny9pc5lfj7sg4e", // expect: SH-003 unresolved
};

export const optimizely = createInstance({ sdkKey: process.env.OPTIMIZELY_SDK_KEY, datafileOptions });
