import { rank } from "./rank";

export async function top(items: string[]) {
  const ranked = await rank(items);
  return ranked[0];
}
