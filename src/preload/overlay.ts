// The bridge between the overlay page (accounts panel, menus, confirmations) and the app.
import { contextBridge, ipcRenderer } from 'electron';

const api: LetterboxOverlayApi = {
  onState: (callback) => {
    ipcRenderer.on('ui:state', (_event, state: UiState) => callback(state));
  },
  onCommand: (callback) => {
    ipcRenderer.on('overlay:command', (_event, command: OverlayCommand) => callback(command));
  },
  switchTo: (id) => ipcRenderer.send('ui:switch', id),
  act: (action) => ipcRenderer.send('ui:act', action),
  covered: () => ipcRenderer.send('overlay:covered'),
  revealed: () => ipcRenderer.send('overlay:revealed'),
  idle: () => ipcRenderer.send('overlay:idle'),
  ready: () => ipcRenderer.send('overlay:ready'),
};

contextBridge.exposeInMainWorld('letterboxOverlay', api);
