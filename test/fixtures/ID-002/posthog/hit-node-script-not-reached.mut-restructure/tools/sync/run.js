import { send } from "./client.js";
export const run = (rows) => rows.forEach(send);
