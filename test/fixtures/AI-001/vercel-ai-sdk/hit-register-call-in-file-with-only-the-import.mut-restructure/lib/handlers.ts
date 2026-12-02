import { createSheet } from "../features/sheet/server";

export const handlers = [{ kind: "sheet", create: createSheet }];
