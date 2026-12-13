'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('wq', {
  snapshot: () => ipcRenderer.invoke('queue:snapshot'),
  add: (items) => ipcRenderer.invoke('queue:add', items),
  start: () => ipcRenderer.invoke('queue:start'),
  pause: () => ipcRenderer.invoke('queue:pause'),
  resume: () => ipcRenderer.invoke('queue:resume'),
  stop: () => ipcRenderer.invoke('queue:stop'),
  retry: (id) => ipcRenderer.invoke('queue:retry', id),
  clear: () => ipcRenderer.invoke('queue:clear'),
  info: () => ipcRenderer.invoke('app:info'),
  openFolder: () => ipcRenderer.invoke('app:openFolder'),
  chooseFolder: () => ipcRenderer.invoke('app:chooseFolder'),
  autoStart: (v) => ipcRenderer.invoke('app:autoStart', v),
  onState: (cb) => ipcRenderer.on('queue:state', (_e, state) => cb(state)),
  onLog: (cb) => ipcRenderer.on('queue:log', (_e, line) => cb(line))
});
