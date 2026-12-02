import Bugsnag from "@bugsnag/js";

Bugsnag.start({ apiKey: process.env.BUGSNAG_API_KEY, user: { id: window.currentUserId } });

export function recordAccount(account: { password: string; token: string; email: string; id: string }) {
}
