export const config = { runtime: "experimental-edge" };

export default function handler() {
  return new Response("hello");
}
