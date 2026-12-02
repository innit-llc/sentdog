// The deep-link SDK is loaded by a tag the page template adds; this module only reads it off the window.
const { branch } = window;

export function openOffer(offerId) {
  branch.track('view_offer', { offerId });
}
