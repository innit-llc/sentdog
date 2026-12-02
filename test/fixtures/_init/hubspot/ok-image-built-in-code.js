export function preloadAssets(base) {
  const image = document.createElement("img");
  image.src = "https://js.hs-scripts.com/2718281.js";
  const script = document.createElement("script");
  script.src = base + "/widget.js";
  return [image, script];
}
