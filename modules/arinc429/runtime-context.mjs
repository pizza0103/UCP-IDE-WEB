// ARINC 429: the shadow root every ARINC screen module draws into.
export const arincRoot = document.getElementById('view-arinc429').shadowRoot;
if (!arincRoot) throw Error('ARINC_ROOT_NOT_MOUNTED');
