// The only bridge between a page and the window program. Four fixed questions, no general channel.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("reeloveya", {
  info: () => ipcRenderer.invoke("info"),
  pickFolder: why => ipcRenderer.invoke("pick-folder", why === "model" ? "model" : "media"),
  chooseWorkspace: () => ipcRenderer.invoke("choose-workspace"),
  openLogs: () => ipcRenderer.invoke("open-logs"),
});
