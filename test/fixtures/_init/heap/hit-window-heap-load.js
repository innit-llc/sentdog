// The environment id comes from the page's settings; the snippet that defines window.heap is in the page.
export function startHeap(settings) {
  window.heap.load(settings.heapEnvId); // expect-init: heap heap-classic-snippet
}
