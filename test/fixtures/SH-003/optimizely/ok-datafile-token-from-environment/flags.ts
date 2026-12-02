import { createInstance } from "@optimizely/optimizely-sdk";

export const optimizely = createInstance({
  sdkKey: process.env.OPTIMIZELY_SDK_KEY,
  datafileOptions: { autoUpdate: true, datafileAccessToken: process.env.OPTIMIZELY_DATAFILE_TOKEN },
});
