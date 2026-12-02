import { handlersByKind } from "../handlers";

export async function draftSheet(title: string) {
  return handlersByKind.sheet.create(title);
}
