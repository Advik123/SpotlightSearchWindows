"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("spotlight", {
  search: (query, category) => ipcRenderer.invoke("spotlight:search", query, category),
  suggest: (query, context) => ipcRenderer.invoke("spotlight:suggest", query, context),
  activate: (item, extra) => ipcRenderer.invoke("spotlight:activate", item, extra),
  hide: () => ipcRenderer.invoke("spotlight:hide"),
  setExpanded: (expanded) => ipcRenderer.invoke("spotlight:set-expanded", expanded),
  copy: (text) => ipcRenderer.invoke("spotlight:copy", text),
  onShow: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on("spotlight:show", listener);
    return () => ipcRenderer.removeListener("spotlight:show", listener);
  },
  onHide: (handler) => {
    const listener = () => handler();
    ipcRenderer.on("spotlight:hide", listener);
    return () => ipcRenderer.removeListener("spotlight:hide", listener);
  },
});
