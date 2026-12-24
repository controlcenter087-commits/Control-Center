const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('ask', { get: () => ipcRenderer.invoke('ask:get'), done: v => ipcRenderer.send('ask:done', v) });
