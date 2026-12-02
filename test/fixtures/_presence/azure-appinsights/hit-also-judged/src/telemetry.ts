import { ApplicationInsights } from "@microsoft/applicationinsights-web";

const insights = new ApplicationInsights({ config: { connectionString: process.env.AI_CONNECTION } });
insights.loadAppInsights();
