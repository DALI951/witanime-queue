'use strict';

const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const { WebSocketServer } = require('ws');
const { Queue } = require('./queue');
const { Downloader } = require('./downloader');
const { pickEpisodes } = require('./lib');

const APP_ID = 'site.dali951.witanimequeue';
const PORT_CANDIDATES = [47610, 47611, 47612, 47613, 47614, 47615];

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let win = null;
let queue = null;
let downloader = null;
let wss = null;
let httpServer = null;
let boundPort = null;

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

function loadSettings() {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
  } catch {
    return {};
  }
}

function saveSettings(patch) {
  const next = { ...loadSettings(), ...patch };
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 2), 'utf8');
  } catch {
    /* non-fatal */
  }
  return next;
}

const settings = () => {
  const s = loadSettings();
  return {
    downloadDir: s.downloadDir || path.join(os.homedir(), 'Downloads', 'WitanimeQueue'),
    preferIdm: s.preferIdm !== false
  };
};

function broadcastState() {
  if (win && !win.isDestroyed()) {
    win.webContents.send('queue:state', queue.snapshot());
  }
}

function broadcastLog(line) {
  if (win && !win.isDestroyed()) win.webContents.send('queue:log', line);
}

function sendToExtension(payload) {
  const msg = JSON.stringify(payload);
  for (const client of wss ? wss.clients : []) {
    if (client.readyState === 1) client.send(msg);
  }
}

function wireQueue() {
  queue.on('state', broadcastState);
  queue.on('log', (line) => broadcastLog(line));
  queue.on('done', (ev) => sendToExtension({ event: 'done', ...ev }));
  queue.on('failed', (ev) => sendToExtension({ event: 'failed', ...ev }));
  queue.on('idle', () => sendToExtension({ event: 'idle', remaining: queue.items.filter((i) => i.status === 'pending').length }));
}

function handleExtensionCommand(raw, reply) {
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch {
    return reply({ event: 'error', error: 'bad json' });
  }

  switch (msg.cmd) {
    case 'hello':
      return reply({ event: 'hello', app: 'witanime-queue', version: app.getVersion(), backend: downloader.backend, dir: downloader.dir, boundPort });
    case 'enqueue': {
      const items = pickEpisodes(
        (msg.items || []).map((it) => ({ ...it, n: it.episode ?? it.n })),
        msg.from ?? 1,
        msg.to ?? null
      );
      const added = queue.add(items);
      broadcastLog(`enqueued ${added} item(s) from extension`);
      queue.start();
      return reply({ event: 'enqueued', count: added });
    }
    case 'status':
      return reply({ event: 'state', ...queue.snapshot() });
    case 'pause':
      queue.pause();
      return reply({ event: 'paused' });
    case 'resume':
      queue.resume();
      return reply({ event: 'resumed' });
    case 'clear':
      queue.clearFinished();
      return reply({ event: 'cleared' });
    default:
      return reply({ event: 'error', error: `unknown cmd ${msg.cmd}` });
  }
}

function startServer() {
  return new Promise((resolve) => {
    const tryPort = (i) => {
      if (i >= PORT_CANDIDATES.length) return resolve(null);
      const port = PORT_CANDIDATES[i];
      const server = http.createServer((req, res) => {
        if (req.url === '/hello' || req.url === '/') {
          res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
          res.end(JSON.stringify({ app: 'witanime-queue', port: boundPort, backend: downloader.backend, dir: downloader.dir }));
          return;
        }
        res.writeHead(404).end();
      });

      server.once('error', () => tryPort(i + 1));
      server.listen(port, '127.0.0.1', () => {
        boundPort = port;
        httpServer = server;
        wss = new WebSocketServer({ server });
        wss.on('connection', (ws) => {
          broadcastLog(`extension connected on ws :${port}`);
          ws.send(JSON.stringify({ event: 'hello', app: 'witanime-queue', backend: downloader.backend, dir: downloader.dir, boundPort: port }));
          ws.on('message', (data) => handleExtensionCommand(String(data), (payload) => {
            if (ws.readyState === 1) ws.send(JSON.stringify(payload));
          }));
          ws.on('error', () => {});
        });
        resolve(port);
      });
    };
    tryPort(0);
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 980,
    height: 660,
    minWidth: 760,
    minHeight: 480,
    backgroundColor: '#0d1117',
    title: 'Witanime Queue',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('closed', () => {
    win = null;
  });
}

function bootQueue() {
  const s = settings();
  downloader = new Downloader({ dir: s.downloadDir, preferIdm: s.preferIdm });
  queue = new Queue({
    downloader,
    stateFile: path.join(app.getPath('userData'), 'queue-state.json')
  });
  wireQueue();
}

app.whenReady().then(async () => {
  app.setAppUserModelId(APP_ID);
  bootQueue();

  ipcMain.handle('queue:snapshot', () => queue.snapshot());
  ipcMain.handle('queue:add', (_e, items) => {
    const added = queue.add(items);
    if (added) queue.start();
    return added;
  });
  ipcMain.handle('queue:start', () => queue.start());
  ipcMain.handle('queue:pause', () => queue.pause());
  ipcMain.handle('queue:resume', () => queue.resume());
  ipcMain.handle('queue:stop', () => queue.stop());
  ipcMain.handle('queue:retry', (_e, id) => queue.retry(id));
  ipcMain.handle('queue:clear', () => queue.clearFinished());
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    backend: downloader.backend,
    dir: downloader.dir,
    port: boundPort,
    idmPath: downloader.idm,
    aria2: downloader.aria2
  }));
  ipcMain.handle('app:openFolder', () => shell.openPath(downloader.dir));
  ipcMain.handle('app:chooseFolder', async () => {
    const res = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
    if (res.canceled || !res.filePaths[0]) return null;
    saveSettings({ downloadDir: res.filePaths[0] });
    downloader.dir = res.filePaths[0];
    return downloader.dir;
  });
  ipcMain.handle('app:autoStart', (_e, value) => {
    saveSettings({ autoStart: !!value });
    return !!value;
  });

  await startServer();
  createWindow();
  broadcastLog(`queue backend: ${downloader.backend} | folder: ${downloader.dir}`);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', async () => {
  try {
    await queue.stop();
  } catch {
    /* ignore */
  }
  if (wss) wss.close();
  if (httpServer) httpServer.close();
});
