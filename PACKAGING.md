# Guía de empaquetado multiplataforma — Serendipia

Serendipia funciona como una aplicación web local-first y ya está preparada para compilarse de forma nativa en **escritorio (Windows, macOS y Linux)** con **Electron** y en **móviles (Android e iOS)** con **Capacitor**.

---

## 1. Escritorio (Electron: Windows / macOS / Linux)

### Características habilitadas
- **Origen estable local (`app://serendipia/`)**: conserva IndexedDB, `localStorage`, módulos ES y el worker de PDF.js entre actualizaciones.
- **Acceso nativo a archivos**: guardar respaldos `.serendipia.json`, informes Markdown/HTML y exportaciones PDF mediante el diálogo nativo del sistema operativo.
- **Importación web sin CORS**: el proceso principal descarga páginas públicas directamente por Node `fetch` con validación de URLs, bloqueo de redes privadas/locales, control de redirecciones (máx. 3), límite de 3 MB y timeout de 12 s.
- **Verificación humana integrada**: si un sitio muestra Cloudflare o CAPTCHA, podés abrir una ventana aislada y efímera (`Verificar en ventana segura`) para resolverlo y capturar el artículo directamente.
- **Seguridad del proceso**: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, puente IPC mínimo (`window.serendipiaDesktop`) y validación del emisor en cada mensaje.

### Instalación local (una sola vez)
```bash
npm install -D electron electron-builder
```

### Modo desarrollo con Electron
En una terminal iniciá el servidor web:
```bash
npm run dev
```
En otra terminal ejecutá Electron:
```bash
npm run desktop:dev
```
*(En Windows PowerShell usá `$env:SERENDIPIA_DEV_MODE="1"; npx electron .`)*

### Generar instaladores
```bash
# Empaquetado rápido sin instalador (para probar)
npm run desktop:pack

# Instaladores finales en release/desktop/
npm run desktop:build
```
Resultados por plataforma (definidos en `electron-builder.json`):
- **Windows**: instalador `NSIS` (`.exe`) y ejecutable `portable` (`x64`).
- **macOS**: imagen `.dmg` (`arm64` y `x64`).
- **Linux**: `.AppImage` y paquete `.deb` (`x64`).

> **Íconos opcionales**: agregá `icon.ico` (Windows), `icon.icns` (macOS) y `icon.png` (Linux) dentro de la carpeta `build-resources/` antes de compilar los instaladores.

---

## 2. Móvil (Capacitor: Android / iOS)

### Características habilitadas
- **Sin restricciones de CORS en importación web**: `CapacitorHttp` está activado en `capacitor.config.json` para que la app Android/iOS descargue artículos usando la pila HTTP nativa del sistema.
- **Zonas seguras y WebView táctil**: `viewport-fit=cover`, padding con `env(safe-area-inset-*)`, `theme-color` claro/oscuro y metadatos móviles en `index.html`.
- **Sincronización con GitHub y respaldos locales**: compatibles directamente sobre HTTPS e IndexedDB persistente del dispositivo.

### Instalación local (una sola vez)
```bash
npm install @capacitor/core @capacitor/cli @capacitor/android @capacitor/ios
npm run mobile:init
```

### Compilar y sincronizar
```bash
npm run mobile:sync
```

### Abrir en IDE nativo para generar APK / AAB / IPA
```bash
# Android Studio
npm run mobile:android

# Xcode (solo macOS)
npm run mobile:ios
```

---

## 3. Notas de seguridad
- Los **tokens PAT de GitHub** nunca se escriben en `electron-builder.json`, `capacitor.config.json` ni en respaldos `.serendipia.json`.
- El protocolo interno `app://serendipia/` verifica límites de ruta estrictos dentro de `dist/` y sirve cabeceras `X-Content-Type-Options: nosniff`.
- En Electron, la ventana de verificación humana corre en una partición temporal en memoria sin acceso al puente IPC de la app ni permisos de descarga.
- En `capacitor.config.json`, `allowMixedContent` y `webContentsDebuggingEnabled` permanecen desactivados para compilaciones de producción.
