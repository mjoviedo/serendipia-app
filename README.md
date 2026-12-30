# Serendipia

**Serendipia** es una aplicación de **Análisis Cualitativo de Datos (QDA)** de filosofía *local-first* para investigar documentos, codificar citas, redactar memos, construir mapas conceptuales y escribir informes académicos o profesionales.

- **Versión web (GitHub Pages):** https://mjoviedo.github.io/serendipia-app
- **Almacenamiento:** 100% local en el navegador/dispositivo mediante **IndexedDB (Dexie)**, sin servidores obligatorios ni cuentas de usuario.
- **Multiplataforma:** web estática, escritorio (**Electron** — Windows, macOS y Linux) y móvil (**Capacitor** — Android e iOS).

---

## Funcionalidades principales

### 1. Gestión de proyectos y fuentes (**Fuentes**)
- **Múltiples proyectos** independientes con respaldos completos en formato `.serendipia.json` y **sincronización opcional con repositorios de GitHub** (usando un token personal PAT guardado localmente en el dispositivo).
- **Organización jerárquica en carpetas** (con soporte de arrastrar y soltar) para fuentes y borradores.
- **Tipos de fuentes soportadas:**
  - Documentos **PDF** (visor por páginas con resaltado exacto por coordenadas, control de zoom y búsqueda de texto dentro del documento).
  - **Vista de texto limpio** para PDFs, con resaltados, códigos y memos visibles para una lectura más cómoda.
  - Documentos de texto: **`.txt`**, **`.md`** y **`.docx`** (convertidos mediante `mammoth`).
  - **Artículos web** (importación por URL o pegado/subida de HTML).
  - **Imágenes** (resaltado por zonas rectangulares y reutilización en el Redactor).
  - **Audio, video y YouTube** (citas por marca de tiempo y soporte de subtítulos `.srt` / `.vtt` o transcripción de YouTube).
- **Codificación y memos:**
  - Resaltado en **6 colores** (Ámbar, Esmeralda, Cielo, Rosa, Lavanda y Naranja).
  - **Códigos jerárquicos** (árbol de códigos y subcódigos) con creación rápida y asignación múltiple a cada cita.
  - **Memos y notas** asociados al proyecto, a una fuente, a un código o a una cita puntual.
  - En tablet y escritorio, los códigos y memos se muestran en el **margen lateral** junto a cada cita (con lectura y edición rápida al hacer clic en el memo). En móvil se abren en un modal al tocar la cita resaltada.

### 2. Sección **Análisis**
- **Pestaña *Citas y Memos*:** lista unificada de todas las citas y todos los memos (proyecto, fuente, código y cita) con:
  - **Buscador de texto** en vivo con resaltado de coincidencias.
  - **Filtros de selección múltiple** por **documento**, **color de resaltado** y **código**, con selector lógico **O / Y** para combinar múltiples códigos o colores.
  - **Salto directo** a la ubicación exacta de cada cita o fuente en el lector de **Fuentes**.
- **Pestaña *Matriz de co-ocurrencia*:** tabla de calor que muestra cuántas citas comparten simultáneamente cada par de códigos (y el total por código en la diagonal), respetando los filtros de documento y color activos. Al hacer clic en una celda con valor se muestran las citas correspondientes.
- **Exportación de resultados filtrados** (y de la matriz de co-ocurrencia) en **`.pdf`**, **`.doc`**, **`.odt`**, **`.md`** y **`.html`**.

### 3. **Mapa Conceptual**
- Lienzo interactivo (construido con **React Flow**) para vincular **códigos**, **citas** y **memos** mediante relaciones etiquetadas.
- Exploración visual de categorías, navegación hacia las fuentes originales y reutilización de relaciones en el Redactor.

### 4. **Redactor**
- Editor de informes en **Vista previa editable** por defecto (WYSIWYG sincronizado con Markdown), además de modos **Editar** y **Dividida**.
- Barra de formato (encabezados H1–H3, negrita, cursiva, bloques de cita, listas con viñetas/numeradas, sangría, separadores, tablas e imágenes).
- Panel lateral de **evidencia del proyecto** para insertar citas, códigos, tablas resumen, memos, relaciones del mapa e imágenes directamente en el cursor.
- **Exportación completa** a:
  - **PDF (`.pdf`)**
  - **Word (`.doc`)**
  - **OpenDocument / LibreOffice (`.odt`)**
  - **Markdown (`.md`)**
  - **HTML independiente (`.html`)**

### 5. Experiencia de uso
- **Tema claro y oscuro.**
- **Búsqueda global rápida** (`Ctrl/Cmd + K`) y panel de **resumen del proyecto y atajos** (`?`).
- Interfaz **adaptable a escritorio, tablet y móvil**.

---

## Guía rápida de uso

1. **Creá un proyecto** desde la pantalla inicial (o importá un respaldo `.serendipia.json`).
2. En **Fuentes**, subí un PDF, texto, `.docx`, imagen o archivo multimedia.
3. **Seleccioná texto** (o una zona en una imagen / rango en audio-video) y elegí un color para crear una cita.
4. En el panel derecho asigná **códigos** existentes o creá nuevos con **`+ Nuevo código`**, y agregá **memos**.
5. Pasá a **Análisis** para buscar, filtrar combinaciones (**Y / O**), explorar la **Matriz de co-ocurrencia** y exportar los hallazgos.
6. Usá **Mapa Conceptual** para relacionar tus conceptos y citas visualmente.
7. En **Redactor**, armá tu informe insertando la evidencia directamente en la **Vista previa** editable y exportalo en `.pdf`, `.doc`, `.odt`, `.md` o `.html`.
8. Guardá respaldos periódicos en `.serendipia.json` o vinculá un repositorio de GitHub para sincronizar entre dispositivos.

---

## Diferencias entre GitHub Pages y las apps nativas

GitHub Pages aloja únicamente archivos estáticos (no ejecuta el servidor `server.ts`). Por eso:

| Función | GitHub Pages (web estática) | Escritorio (Electron) | Móvil (Capacitor) | Servidor local (`npm run dev`) |
| :--- | :---: | :---: | :---: | :---: |
| Proyectos, fuentes locales, PDF, texto limpio, códigos y memos | ✅ | ✅ | ✅ | ✅ |
| Análisis, filtros Y/O y matriz de co-ocurrencia | ✅ | ✅ | ✅ | ✅ |
| Mapa Conceptual y Redactor editable | ✅ | ✅ | ✅ | ✅ |
| Exportar `.pdf`, `.doc`, `.odt`, `.md`, `.html` y `.serendipia.json` | ✅ | ✅ | ✅ | ✅ |
| Sincronización con GitHub (PAT) | ✅ | ✅ | ✅ | ✅ |
| Importar páginas web directamente por URL | ❌ (sin proxy) | ✅ (fetch nativo) | ✅ (`CapacitorHttp`) | ✅ (`/api/import-web`) |
| Subtítulos automáticos de YouTube | ❌ (sin proxy) | ✅ (fetch nativo) | ✅ (manual `.srt`/`.vtt`) | ✅ (`/api/youtube-transcript`) |

> En GitHub Pages podés igualmente importar contenido web subiendo un archivo `.html` o pegando su texto, y cargar subtítulos de YouTube en formato `.srt` o `.vtt`.

---

## Publicación en GitHub Pages

El proyecto incluye el workflow **`.github/workflows/deploy-pages.yml`**, que publica automáticamente el sitio en `https://mjoviedo.github.io/serendipia-app` en cada push a la rama `main` (o manualmente desde la pestaña *Actions*).

### Activación (una sola vez)
1. Subí este repositorio a GitHub como `mjoviedo/serendipia-app`.
2. Entrá a **Settings → Pages** del repositorio.
3. En **Build and deployment → Source**, elegí **GitHub Actions**.
4. Hacé push a `main` (o ejecutá el workflow manualmente en **Actions → Deploy to GitHub Pages → Run workflow**).

### ¿Afecta a Electron o Capacitor?
**No.** En `vite.config.ts`, el `base` toma el valor de `VITE_BASE_PATH` y **por defecto sigue siendo `/`**. Solo el workflow de GitHub Pages define `VITE_BASE_PATH=/serendipia-app/`, por lo que los builds de escritorio (`npm run desktop:build`), móviles (`npm run mobile:sync`) y desarrollo local siguen funcionando exactamente igual.

---

## Desarrollo local

### Requisitos
- **Node.js 22+** (o 20 LTS)
- **npm**

### Instalación y ejecución
```bash
npm install
npm run dev
```
La aplicación queda disponible en `http://localhost:3000`.

### Scripts principales
| Comando | Descripción |
| :--- | :--- |
| `npm run dev` | Inicia el servidor de desarrollo con Express + Vite (`server.ts`). |
| `npm run build` | Compila la app estática en `dist/` con base `/` (para Electron y Capacitor). |
| `npm run lint` | Verifica tipos con TypeScript (`tsc --noEmit`). |
| `npm run preview` | Previsualiza el build de `dist/`. |
| `npm run desktop:dev` | Abre la app en modo desarrollo dentro de Electron. |
| `npm run desktop:pack` | Empaqueta la app de escritorio sin instalador en `release/desktop/`. |
| `npm run desktop:build` | Genera los instaladores finales (Windows `.exe`/portable, macOS `.dmg`, Linux `.AppImage`/`.deb`). |
| `npm run mobile:init` | Inicializa los proyectos nativos de Android e iOS con Capacitor. |
| `npm run mobile:sync` | Compila `dist/` y sincroniza los assets hacia Android e iOS. |
| `npm run mobile:android` | Abre el proyecto Android en Android Studio. |
| `npm run mobile:ios` | Abre el proyecto iOS en Xcode (macOS). |

Para más detalles sobre la compilación de instaladores de escritorio y móviles, consultá [`PACKAGING.md`](./PACKAGING.md).

---

## Arquitectura y tecnologías

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, `lucide-react`
- **Base de datos local:** Dexie (IndexedDB) + `dexie-react-hooks`
- **Documentos y exportación:** `pdfjs-dist`, `mammoth`, `jspdf`, exportadores `.doc` (HTML Word con BOM y espacios de nombres XML) y `.odt` (archivo ZIP ODF 1.2 generado en TypeScript puro sin dependencias externas)
- **Mapa conceptual:** `@xyflow/react`
- **Empaquetado nativo:** Electron (`electron/`, `electron-builder.json`) y Capacitor (`capacitor.config.json`)
- **Servidor opcional (solo local/self-hosted):** Express (`server.ts`) para proxy seguro de importación web y subtítulos de YouTube

### Estructura resumida
```text
.
├── .github/workflows/deploy-pages.yml   # Despliegue automático en GitHub Pages
├── electron/                            # Proceso principal e IPC de Electron
├── public/                              # Íconos y recursos estáticos
├── src/
│   ├── components/                      # Vistas (Fuentes, Análisis, Mapa, Redactor) y modales
│   ├── db/                              # Esquema y operaciones Dexie/IndexedDB
│   ├── services/                        # Adaptadores de plataforma y sincronización con GitHub
│   ├── types/                           # Tipos TypeScript (QDA y Electron)
│   └── utils/                           # Markdown, exportadores (.pdf/.doc/.odt), PDF texto limpio, etc.
├── server.ts                            # Servidor Express local/opcional
├── vite.config.ts                       # Configuración Vite con VITE_BASE_PATH condicional
├── electron-builder.json                # Configuración de instaladores de escritorio
├── capacitor.config.json                # Configuración móvil Capacitor
└── PACKAGING.md                         # Guía detallada de empaquetado nativo
```

---

## Seguridad y privacidad

- Todos los datos del proyecto se almacenan localmente en tu dispositivo; no se envían a servidores de terceros.
- Si conectás **GitHub Sync**, el token personal (**PAT**) se guarda solo en el almacenamiento local del dispositivo y nunca se incluye en respaldos `.serendipia.json`, instaladores ni archivos de configuración.
- En Electron, el renderer corre con `contextIsolation: true`, `nodeIntegration: false` y `sandbox: true`.
