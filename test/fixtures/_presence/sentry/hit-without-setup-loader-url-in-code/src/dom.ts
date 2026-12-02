export function addScript(url: string): void {
  const s = document.createElement("script");
  s.src = url;
  s.crossOrigin = "anonymous";
  document.head.appendChild(s);
}
