import { step7 } from "./lib/boot/step7";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") step7();
}
