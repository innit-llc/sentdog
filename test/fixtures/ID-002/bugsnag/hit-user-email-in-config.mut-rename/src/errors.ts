import ErrorMonitor from "@bugsnag/js";

ErrorMonitor.start({ apiKey: process.env.BUGSNAG_API_KEY, user: { id: window.currentUserId, email: window.currentUserEmail } }); // expect: ID-002 code

export function recordAccount(account: { password: string; token: string; email: string; id: string }) {
}
