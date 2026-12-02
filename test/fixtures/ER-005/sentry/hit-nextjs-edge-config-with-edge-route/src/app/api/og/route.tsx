import { ImageResponse } from "next/og";

export const runtime = "edge";

export function GET() {
  return new ImageResponse(<div>Status</div>, { width: 1200, height: 630 });
}
