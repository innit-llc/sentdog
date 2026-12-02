// The classic snippet kept as text and written into a script element later.
export function heapScript(envId) {
  return `window.heap=window.heap||[],heap.load=function(e,t){window.heap.appid=e,window.heap.config=t=t||{};var r=document.createElement("script");r.type="text/javascript",r.async=!0,r.src="https://cdn.heapanalytics.com/js/heap-"+e+".js";var a=document.getElementsByTagName("script")[0];a.parentNode.insertBefore(r,a)};heap.load("${envId}");`; // expect-init: heap heap-classic-snippet
}
