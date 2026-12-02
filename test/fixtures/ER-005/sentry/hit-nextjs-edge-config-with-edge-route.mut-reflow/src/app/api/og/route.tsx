import { ImageResponse } from "next/og";
export const runtime = "edge", revalidate = 60;
export const GET = () => new ImageResponse(<div>Status</div>, { width: 1200, height: 630 });
