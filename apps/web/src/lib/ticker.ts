/// <reference lib="webworker" />
/**
 * Says when it is time for another look at a watched folder. The page's own timers slow down to one a
 * minute when it is behind other windows, which is where it is while the slicer is in use. Those of a worker do not.
 */
setInterval(() => postMessage(null), 1500);
