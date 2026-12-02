import { initializeDevCycle } from "@devcycle/nodejs-server-sdk";

export const flags = initializeDevCycle(process.env.DEVCYCLE_SERVER_SDK_KEY ?? "__SYNTHETIC_KEY_devcycle_server__"); // expect: SH-003 unresolved
