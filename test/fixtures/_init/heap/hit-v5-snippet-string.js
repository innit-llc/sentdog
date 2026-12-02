// The v5 snippet as the inner HTML of a script element.
const tag = document.createElement("script");
tag.innerHTML = 'window.heapReadyCb=window.heapReadyCb||[],window.heap=window.heap||[],heap.load=function(e,t){window.heap.envId=e,window.heap.clientConfig=t=t||{};var a=document.createElement("script");a.async=!0,a.src="https://cdn.us.heap-api.com/config/"+e+"/heap_config.js";document.head.appendChild(a)};heap.load("2718281828");'; // expect-init: heap heap-v5-snippet
document.head.appendChild(tag);
