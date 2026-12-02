export function showLoaderUrl(publicKey) {
  const holder = document.getElementById("loader-preview");
  holder.src = `https://js.sentry-cdn.com/${publicKey}.min.js`;
  return holder;
}
