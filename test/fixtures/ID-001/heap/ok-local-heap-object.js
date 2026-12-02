// A priority queue named heap, and a parameter named heap: neither is the global the Heap snippet defines.
class MinHeap {
  constructor() { this.items = []; }
  load(values) { this.items = [...values]; }
  identify(value) { return this.items.indexOf(value); }
}

const heap = new MinHeap();
heap.load([4, 2, 9]);

export function position(member) {
  return heap.identify(member.email);
}

export function positionIn(heap, member) {
  return heap.identify(member.email);
}
