/* Handoff between the Texture Lab and Morphogenesis when both are served from the
   same address (the launchers serve http://127.0.0.1:8765). A frame or a look is
   kept in IndexedDB, so it survives the other tab opening later, and announced
   on a BroadcastChannel so an open tab picks it up at once. */
window.TorusHandoff = (() => {
    const DB = 'torus-handoff', STORE = 'items';
    let channel = null;
    try { channel = new BroadcastChannel('torus-handoff'); } catch {}
    function open() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(DB, 1);
            request.onupgradeneeded = () => request.result.createObjectStore(STORE);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }
    async function put(key, value) {
        const db = await open();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, 'readwrite');
            tx.objectStore(STORE).put({ value, time: Date.now() }, key);
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
        });
        db.close();
        try { channel?.postMessage({ key, time: Date.now() }); } catch {}
    }
    async function get(key) {
        const db = await open();
        const record = await new Promise((resolve, reject) => {
            const request = db.transaction(STORE).objectStore(STORE).get(key);
            request.onsuccess = () => resolve(request.result || null);
            request.onerror = () => reject(request.error);
        });
        db.close();
        return record;
    }
    function listen(key, handler) {
        if (!channel) return;
        channel.addEventListener('message', (event) => { if (event.data?.key === key) handler(event.data); });
    }
    return { put, get, listen, available: typeof indexedDB !== 'undefined' };
})();
