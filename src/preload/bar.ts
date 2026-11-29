// The only bridge between the top bar and the app. It carries plain messages, nothing else.
import { contextBridge, ipcRenderer } from 'electron';

const api: LetterboxBarApi = {
  onState: (callback) => {
    ipcRenderer.on('ui:state', (_event, state: UiState) => callback(state));
  },
  onSound: (callback) => {
    ipcRenderer.on('sound:play', (_event, cue: SoundCue) => callback(cue));
  },
  switchTo: (id) => ipcRenderer.send('ui:switch', id),
  act: (action) => ipcRenderer.send('ui:act', action),
  openManager: (anchor) => ipcRenderer.send('bar:manager', anchor),
  openMenu: (id, anchor) => ipcRenderer.send('bar:menu', id, anchor),
  openSwitcher: (rect) => ipcRenderer.send('bar:switcher', rect),
  setBadge: (images) => ipcRenderer.send('bar:badge', images),
  ready: () => ipcRenderer.send('bar:ready'),
};

contextBridge.exposeInMainWorld('letterbox', api);
