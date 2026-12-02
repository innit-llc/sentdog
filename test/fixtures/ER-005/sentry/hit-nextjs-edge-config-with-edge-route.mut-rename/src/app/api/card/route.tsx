import { ImageResponse } from "next/og";

export const runtime = "edge";

export function GET(_request: Request) {
  return new ImageResponse(<div>Card</div>, { width: 1200, height: 630 });
}
