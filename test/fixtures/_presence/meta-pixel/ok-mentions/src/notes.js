// Only mentioned in a comment: fbq("track", "Purchase"), https://connect.facebook.net/en_US/fbevents.js
export const label = "Meta Pixel (fbq)";
export function track(fbq, name) {
  return fbq(name);
}
