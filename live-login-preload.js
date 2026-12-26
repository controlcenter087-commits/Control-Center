const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('lvl', { get: () => ipcRenderer.invoke('lvl:get'), done: v => ipcRenderer.send('lvl:done', v) });
