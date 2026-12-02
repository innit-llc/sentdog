import { handlers } from "../handlers";

export async function draftSheet(title: string) {
  const handler = handlers.find((h) => h.kind === "sheet");
  return handler === undefined ? "" : handler.create(title);
}
