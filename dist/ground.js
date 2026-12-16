/* The lab's ground is an engraved plate of the specimen (made with this lab's own
   engraving treatment). While the lab works, a gilt read-head passes over the
   plate and lights its lines, like a print scanline. It rests when the lab rests. */
(() => {
    'use strict';
    const status = document.getElementById('status');
    if (!status) return;
    const working = /render|export|encod|estimat|download|reading|selecting|preparing|growing/i;
    const watch = () => document.body.classList.toggle('busy', working.test(status.textContent));
    new MutationObserver(watch).observe(status, { childList: true, characterData: true, subtree: true });
    watch();
})();
