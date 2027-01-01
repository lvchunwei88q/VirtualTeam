'use strict';

/**
 * VirtualTeam Desktop 预加载脚本（sandbox + contextIsolation 下运行）
 * 只暴露错误页「重试启动」需要的最小 IPC，不向页面暴露 Node / Electron 能力。
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vtDesktop', {
  retry() {
    ipcRenderer.send('vt-desktop:retry');
  },
});
