// A priority queue named heap: its load and identify methods are not Heap's.
class MinHeap {
  constructor() { this.items = []; }
  load(values) { this.items = [...values].sort((a, b) => a - b); return this; }
  identify(value) { return this.items.indexOf(value); }
}

const heap = new MinHeap();
heap.load([5, 3, 8]);
heap.identify(3);

export function refill(heap, values) {
  heap.load(values);
  return heap;
}
