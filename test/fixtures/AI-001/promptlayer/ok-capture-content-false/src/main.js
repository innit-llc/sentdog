import { configureTracing } from "promptlayer";

configureTracing({ providers: ["openai"], captureContent: false });
