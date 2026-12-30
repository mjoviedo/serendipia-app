import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  protocol,
  session,
  shell,
} from 'electron';
import { fetchPublicWebPage, validateExternalUrl } from './webFetcher.mjs';
import { fetchYouTubeTranscriptPayload } from './youtubeTranscript.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_SCHEME = 'app';
const APP_HOST = 'serendipia';
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const DEV_SERVER_URL = process.env.SERENDIPIA_DEV_URL || 'http://localhost:3000';
const MAX_OPEN_FILE_BYTES = 100 * 1024 * 1024; // 100 MB safety guard
const MAX_SAVE_FILE_BYTES = 150 * 1024 * 1024; // 150 MB safety guard
const MAX_INTERACTIVE_HTML_BYTES = 4 * 1024 * 1024; // 4 MB safety guard

const MIME_BY_EXT = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.map': 'application/json; charset=utf-8',
};

let mainWindow = null;

// Register privileged custom protocol before app is ready so IndexedDB,
// localStorage, ES modules, and PDF.js workers keep a stable origin across updates.
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

function isAllowedExternalUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function getExpectedOrigin() {
  if (!app.isPackaged && process.env.SERENDIPIA_DEV_MODE === '1') {
    try {
      return new URL(DEV_SERVER_URL).origin;
    } catch {
      return 'http://localhost:3000';
    }
  }
  return APP_ORIGIN;
}

function isTrustedAppUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || ''));
  } catch {
    return false;
  }
  if (!app.isPackaged && process.env.SERENDIPIA_DEV_MODE === '1') {
    return parsed.origin === getExpectedOrigin();
  }
  // Node's WHATWG URL parser returns "null" for .origin on custom schemes like app://,
  // so validate protocol, host (including empty port), and credentials explicitly.
  return (
    parsed.protocol === `${APP_SCHEME}:` &&
    parsed.host.toLowerCase() === APP_HOST &&
    !parsed.username &&
    !parsed.password
  );
}

function assertTrustedIpcSender(event) {
  if (!mainWindow || event.sender !== mainWindow.webContents) {
    throw new Error('Solicitud IPC rechazada: emisor no autorizado.');
  }
  const frameUrl = event.senderFrame?.url || '';
  if (!frameUrl) {
    throw new Error('Solicitud IPC rechazada: origen vacío.');
  }
  if (!isTrustedAppUrl(frameUrl)) {
    throw new Error('Solicitud IPC rechazada: origen no autorizado.');
  }
}

function sanitizeSuggestedFilename(rawName) {
  const base = path.basename(String(rawName || 'archivo'));
  const cleaned = base.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim();
  return cleaned || 'archivo';
}

function sanitizeFilters(rawFilters) {
  if (!Array.isArray(rawFilters)) return undefined;
  const result = [];
  for (const item of rawFilters) {
    if (!item || typeof item.name !== 'string' || !Array.isArray(item.extensions)) {
      continue;
    }
    const extensions = item.extensions
      .map((ext) => String(ext).replace(/[^a-zA-Z0-9]/g, '').toLowerCase())
      .filter(Boolean);
    if (extensions.length > 0) {
      result.push({ name: item.name.slice(0, 64), extensions });
    }
  }
  return result.length > 0 ? result : undefined;
}

function registerAppProtocol() {
  protocol.handle(APP_SCHEME, async (request) => {
    try {
      const requestUrl = new URL(request.url);
      if (requestUrl.host !== APP_HOST) {
        return new Response('Forbidden', { status: 403 });
      }

      const decodedPath = decodeURIComponent(requestUrl.pathname || '/');
      const relativePath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
      let resolvedPath = path.resolve(DIST_DIR, relativePath);

      // Strict path-traversal boundary check
      if (
        resolvedPath !== DIST_DIR &&
        !resolvedPath.startsWith(DIST_DIR + path.sep)
      ) {
        return new Response('Forbidden', { status: 403 });
      }

      let exists = false;
      try {
        const stat = await fs.stat(resolvedPath);
        exists = stat.isFile();
      } catch {
        exists = false;
      }

      // SPA fallback for client routes without file extensions
      if (!exists) {
        if (path.extname(relativePath) === '') {
          resolvedPath = path.join(DIST_DIR, 'index.html');
        } else {
          return new Response('Not found', { status: 404 });
        }
      }

      const fileData = await fs.readFile(resolvedPath);
      const ext = path.extname(resolvedPath).toLowerCase();
      const contentType = MIME_BY_EXT[ext] || 'application/octet-stream';

      return new Response(fileData, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch {
      return new Response('Internal server error', { status: 500 });
    }
  });
}

function createMainWindow() {
  const isDev = !app.isPackaged && process.env.SERENDIPIA_DEV_MODE === '1';
  const windowIcon = isDev
    ? path.resolve(__dirname, '..', 'public', 'icon.png')
    : path.join(DIST_DIR, 'icon.png');

  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    title: 'Serendipia',
    icon: windowIcon,
    backgroundColor: '#f8fafc',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  // Open target="_blank" links safely in the OS browser (http/https only)
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // Prevent unexpected navigation away from the local application origin
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (isTrustedAppUrl(targetUrl)) {
      return;
    }
    event.preventDefault();
    if (isAllowedExternalUrl(targetUrl)) {
      void shell.openExternal(targetUrl);
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  if (isDev) {
    void mainWindow.loadURL(DEV_SERVER_URL);
  } else {
    void mainWindow.loadURL(`${APP_ORIGIN}/`);
  }
}

function registerAppMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac
      ? [
          {
            label: 'Serendipia',
            submenu: [
              { role: 'about', label: 'Acerca de Serendipia' },
              { type: 'separator' },
              { role: 'hide', label: 'Ocultar' },
              { role: 'hideOthers', label: 'Ocultar otros' },
              { type: 'separator' },
              { role: 'quit', label: 'Salir' },
            ],
          },
        ]
      : []),
    {
      label: 'Edición',
      submenu: [
        { role: 'undo', label: 'Deshacer' },
        { role: 'redo', label: 'Rehacer' },
        { type: 'separator' },
        { role: 'cut', label: 'Cortar' },
        { role: 'copy', label: 'Copiar' },
        { role: 'paste', label: 'Pegar' },
        { role: 'selectAll', label: 'Seleccionar todo' },
      ],
    },
    {
      label: 'Ver',
      submenu: [
        { role: 'resetZoom', label: 'Zoom normal' },
        { role: 'zoomIn', label: 'Acercar' },
        { role: 'zoomOut', label: 'Alejar' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Pantalla completa' },
        ...(!app.isPackaged
          ? [{ type: 'separator' }, { role: 'toggleDevTools', label: 'Herramientas de desarrollo' }]
          : []),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function registerIpcHandlers() {
  ipcMain.handle('serendipia:get-runtime-info', (event) => {
    assertTrustedIpcSender(event);
    return {
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      electronVersion: process.versions.electron,
    };
  });

  ipcMain.handle('serendipia:open-external', async (event, rawUrl) => {
    assertTrustedIpcSender(event);
    if (!isAllowedExternalUrl(rawUrl)) {
      throw new Error('Solo se permite abrir enlaces http:// o https://.');
    }
    await shell.openExternal(String(rawUrl));
    return { ok: true };
  });

  ipcMain.handle('serendipia:fetch-web', async (event, rawUrl) => {
    assertTrustedIpcSender(event);
    try {
      const result = await fetchPublicWebPage(rawUrl);
      return { ok: true, ...result };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'No se pudo descargar el contenido de esa página web.',
      };
    }
  });

  ipcMain.handle('serendipia:fetch-youtube-transcript', async (event, payload) => {
    assertTrustedIpcSender(event);
    const videoId = typeof payload?.videoId === 'string' ? payload.videoId.trim() : '';
    const lang = typeof payload?.lang === 'string' ? payload.lang.trim() : undefined;
    try {
      return await fetchYouTubeTranscriptPayload(videoId, lang);
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'No se pudieron obtener los subtítulos del video.',
      };
    }
  });

  // Opens an isolated, sandboxed native verification window (no preload bridge,
  // ephemeral in-memory partition) so the user can complete Cloudflare/CAPTCHA
  // checks directly inside the desktop app and import the verified HTML.
  ipcMain.handle('serendipia:verify-web-interactive', async (event, rawUrl) => {
    assertTrustedIpcSender(event);
    const validated = await validateExternalUrl(rawUrl);
    const verifyPartition = `temp-verify-${Date.now()}`;
    const verifySession = session.fromPartition(verifyPartition, { cache: false });

    // Deny file downloads and sensitive permission requests inside verification window
    verifySession.setPermissionRequestHandler((_wc, _perm, callback) => {
      callback(false);
    });
    verifySession.on('will-download', (dlEvent) => {
      dlEvent.preventDefault();
    });

    const verifyWin = new BrowserWindow({
      width: 980,
      height: 740,
      parent: mainWindow ?? undefined,
      modal: false,
      title: 'Verificación humana — Hacé clic en Serendipia > Capturar o cerrá la ventana al cargar el artículo',
      backgroundColor: '#ffffff',
      autoHideMenuBar: false,
      webPreferences: {
        session: verifySession,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
      },
    });

    let capturedHtml = '';
    let capturedUrl = validated.toString();
    let finalized = false;

    const verifyMenu = Menu.buildFromTemplate([
      {
        label: 'Serendipia',
        submenu: [
          {
            label: 'Capturar página e importar',
            accelerator: 'CmdOrCtrl+Enter',
            click: () => {
              void captureAndClose();
            },
          },
          { type: 'separator' },
          {
            label: 'Cancelar',
            click: () => {
              finalized = true;
              verifyWin.close();
            },
          },
        ],
      },
    ]);
    verifyWin.setMenu(verifyMenu);

    verifyWin.webContents.setWindowOpenHandler(({ url }) => {
      if (isAllowedExternalUrl(url)) {
        void verifyWin.loadURL(url);
      }
      return { action: 'deny' };
    });

    verifyWin.webContents.on('will-navigate', (navEvent, nextUrl) => {
      if (!isAllowedExternalUrl(nextUrl)) {
        navEvent.preventDefault();
      }
    });

    const readPageSnapshot = async () => {
      if (verifyWin.isDestroyed()) return;
      try {
        const nextUrl = verifyWin.webContents.getURL();
        if (!isAllowedExternalUrl(nextUrl)) return;
        const html = await verifyWin.webContents.executeJavaScript(
          'document.documentElement ? document.documentElement.outerHTML : ""',
          true
        );
        if (typeof html === 'string' && html.length <= MAX_INTERACTIVE_HTML_BYTES) {
          capturedHtml = html;
          capturedUrl = nextUrl;
        }
      } catch {
        // Ignore transient navigation errors
      }
    };

    const captureAndClose = async () => {
      await readPageSnapshot();
      finalized = true;
      if (!verifyWin.isDestroyed()) {
        verifyWin.close();
      }
    };

    return new Promise((resolve) => {
      verifyWin.on('close', (closeEvent) => {
        if (!finalized) {
          closeEvent.preventDefault();
          void captureAndClose();
        }
      });

      verifyWin.on('closed', () => {
        void verifySession.clearStorageData().catch(() => {});
        if (!capturedHtml) {
          resolve({ ok: false, canceled: true, error: 'No se capturó contenido de la ventana.' });
          return;
        }
        resolve({
          ok: true,
          finalUrl: capturedUrl,
          status: 200,
          contentType: 'text/html; charset=utf-8',
          bodyText: capturedHtml,
        });
      });

      void verifyWin.loadURL(validated.toString());
    });
  });

  ipcMain.handle('serendipia:save-file', async (event, payload) => {
    assertTrustedIpcSender(event);
    if (!payload || typeof payload !== 'object') {
      throw new Error('Datos de archivo inválidos.');
    }

    const defaultPath = sanitizeSuggestedFilename(payload.filename);
    const filters = sanitizeFilters(payload.filters);

    let buffer;
    if (payload.encoding === 'base64' && typeof payload.data === 'string') {
      buffer = Buffer.from(payload.data, 'base64');
    } else if (typeof payload.data === 'string') {
      buffer = Buffer.from(payload.data, 'utf8');
    } else if (ArrayBuffer.isView(payload.data)) {
      buffer = Buffer.from(
        payload.data.buffer,
        payload.data.byteOffset,
        payload.data.byteLength
      );
    } else if (payload.data instanceof ArrayBuffer) {
      buffer = Buffer.from(payload.data);
    } else {
      throw new Error('Formato de contenido no soportado.');
    }

    if (buffer.byteLength > MAX_SAVE_FILE_BYTES) {
      throw new Error('El archivo supera el límite máximo permitido para guardado.');
    }

    const result = await dialog.showSaveDialog(mainWindow ?? undefined, {
      title: 'Guardar archivo',
      defaultPath,
      filters,
    });

    if (result.canceled || !result.filePath) {
      return { canceled: true };
    }

    const targetPath = path.resolve(result.filePath);
    await fs.writeFile(targetPath, buffer);
    return {
      canceled: false,
      filePath: targetPath,
      fileName: path.basename(targetPath),
    };
  });

  ipcMain.handle('serendipia:open-files', async (event, options) => {
    assertTrustedIpcSender(event);
    const multiple = Boolean(options?.multiple);
    const filters = sanitizeFilters(options?.filters);

    const result = await dialog.showOpenDialog(mainWindow ?? undefined, {
      title: typeof options?.title === 'string' ? options.title.slice(0, 80) : 'Abrir archivo',
      properties: multiple ? ['openFile', 'multiSelections'] : ['openFile'],
      filters,
    });

    if (result.canceled || !result.filePaths.length) {
      return { canceled: true, files: [] };
    }

    const files = [];
    for (const rawPath of result.filePaths) {
      const resolved = path.resolve(rawPath);
      const stat = await fs.stat(resolved);
      if (!stat.isFile()) continue;
      if (stat.size > MAX_OPEN_FILE_BYTES) {
        throw new Error(
          `El archivo «${path.basename(resolved)}» supera el límite máximo de 100 MB.`
        );
      }
      const data = await fs.readFile(resolved);
      files.push({
        name: path.basename(resolved),
        size: stat.size,
        base64: data.toString('base64'),
      });
    }

    return { canceled: false, files };
  });
}

// Keep single instance lock for clean desktop UX
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    registerAppProtocol();
    // Fix YouTube Error 153 ("Video player configuration error") in Electron:
    // YouTube rejects embeds whose Referer uses a custom scheme (app://) or is empty.
    session.defaultSession.webRequest.onBeforeSendHeaders(
      {
        urls: [
          'https://www.youtube.com/embed/*',
          'https://youtube.com/embed/*',
          'https://www.youtube-nocookie.com/embed/*',
        ],
      },
      (details, callback) => {
        const headers = { ...details.requestHeaders };
        const currentRef = headers.Referer || headers.referer || '';
        if (!currentRef || !currentRef.startsWith('https://')) {
          headers.Referer = 'https://www.youtube-nocookie.com/';
          delete headers.referer;
        }
        callback({ requestHeaders: headers });
      }
    );
    registerAppMenu();
    registerIpcHandlers();
    createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
