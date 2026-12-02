const heapCdn = "https://cdn.heapanalytics.com/js/";

function loadHeap(appId) {
  window.heap = window.heap || [];
  const tag = document.createElement("script");
  tag.async = true;
  tag.src = heapCdn + "heap-" + appId + ".js";
  document.head.appendChild(tag);
}

loadHeap("1234567890");
