import React, { useEffect } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  GitBranch,
  KeyRound,
  Laptop,
  ShieldCheck,
  UploadCloud,
  X,
} from 'lucide-react';

interface GitHubSetupGuideModalProps {
  open: boolean;
  onClose: () => void;
  onOpenGitHubSync?: () => void;
}

export function GitHubSetupGuideModal({
  open,
  onClose,
  onOpenGitHubSync,
}: GitHubSetupGuideModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/45 dark:bg-slate-950/75 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="github-guide-modal-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl max-w-2xl w-full max-h-[88vh] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-slate-100 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 flex items-center justify-center shrink-0">
              <GitBranch className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="github-guide-modal-title"
                className="text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                Cómo crear y configurar un repositorio en GitHub
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Guía paso a paso para respaldar y sincronizar proyectos de Serendipia.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar guía"
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="px-6 py-5 overflow-y-auto space-y-5 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
          {/* Step 1 */}
          <section className="flex gap-3.5">
            <span className="w-6 h-6 rounded-full bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5">
              1
            </span>
            <div className="space-y-2 min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Creá un repositorio en tu cuenta de GitHub
                </h3>
                <a
                  href="https://github.com/new"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                >
                  Abrir github.com/new
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
              <ul className="list-disc pl-4 space-y-1 text-xs text-slate-600 dark:text-slate-400">
                <li>
                  Elegí un nombre claro (por ejemplo,{' '}
                  <code className="font-mono text-[11px] bg-slate-100 dark:bg-slate-800 px-1 py-0.5 rounded text-slate-800 dark:text-slate-200">
                    serendipia-proyectos
                  </code>{' '}
                  o un repositorio dedicado para una investigación puntual).
                </li>
                <li>
                  Seleccioná <strong className="text-slate-800 dark:text-slate-200">Private (Privado)</strong>{' '}
                  para proteger entrevistas, documentos y notas de campo.
                </li>
                <li>
                  Podés dejarlo vacío o marcar{' '}
                  <strong className="text-slate-800 dark:text-slate-200">Add a README file</strong>{' '}
                  (si está vacío, Serendipia lo inicializa automáticamente en el primer Push).
                </li>
                <li>
                  Confirmá haciendo clic en{' '}
                  <strong className="text-slate-800 dark:text-slate-200">Create repository</strong>.
                </li>
              </ul>
            </div>
          </section>

          {/* Step 2 */}
          <section className="flex gap-3.5 pt-4 border-t border-slate-100 dark:border-slate-800">
            <span className="w-6 h-6 rounded-full bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5">
              2
            </span>
            <div className="space-y-2 min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  Generá un Token de Acceso Personal (PAT)
                </h3>
                <a
                  href="https://github.com/settings/personal-access-tokens/new"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                >
                  Crear token en GitHub
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Recomendamos usar un <strong className="text-slate-800 dark:text-slate-200">Fine-grained token</strong>{' '}
                (en <span className="font-medium">Settings → Developer settings → Personal access tokens</span>):
              </p>
              <ul className="list-disc pl-4 space-y-1 text-xs text-slate-600 dark:text-slate-400">
                <li>
                  <strong className="text-slate-800 dark:text-slate-200">Token name:</strong>{' '}
                  un identificador fácil de reconocer, por ejemplo <code className="font-mono text-[11px] bg-slate-100 dark:bg-slate-800 px-1 py-0.5 rounded text-slate-800 dark:text-slate-200">Serendipia local</code>.
                </li>
                <li>
                  <strong className="text-slate-800 dark:text-slate-200">Expiration:</strong>{' '}
                  elegí la vigencia (ej. 90 días o 1 año).
                </li>
                <li>
                  <strong className="text-slate-800 dark:text-slate-200">Repository access:</strong>{' '}
                  marcá <span className="italic">Only select repositories</span> y elegí solo tu repositorio de Serendipia.
                </li>
                <li>
                  <strong className="text-slate-800 dark:text-slate-200">Permissions → Repository permissions → Contents:</strong>{' '}
                  seleccioná <strong className="text-slate-800 dark:text-slate-200">Read and write</strong>{' '}
                  (es el único permiso necesario).
                </li>
                <li>
                  Generá el token y <strong className="text-slate-800 dark:text-slate-200">copialo enseguida</strong>{' '}
                  (GitHub lo muestra una sola vez). Si preferís un{' '}
                  <span className="italic">Token (classic)</span>, solo necesitás activar el permiso{' '}
                  <code className="font-mono text-[11px] bg-slate-100 dark:bg-slate-800 px-1 py-0.5 rounded text-slate-800 dark:text-slate-200">repo</code>.
                </li>
              </ul>
              <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-lg px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
                <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <p>
                  El token se guarda únicamente en este dispositivo. Nunca lo compartas por correo ni lo pegues dentro de tus documentos o del repositorio.
                </p>
              </div>
            </div>
          </section>

          {/* Step 3 */}
          <section className="flex gap-3.5 pt-4 border-t border-slate-100 dark:border-slate-800">
            <span className="w-6 h-6 rounded-full bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5">
              3
            </span>
            <div className="space-y-2 min-w-0 flex-1">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Vinculá el repositorio en Serendipia
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-3 bg-slate-50/70 dark:bg-slate-800/40">
                  <p className="font-semibold text-slate-900 dark:text-slate-100">
                    Opción A: Repositorio global
                  </p>
                  <p className="text-slate-600 dark:text-slate-400 mt-1">
                    Ideal si guardás todos tus proyectos en un mismo repo. Configuralo desde la pantalla de inicio →{' '}
                    <span className="font-medium text-slate-800 dark:text-slate-200">Sincronizar GitHub → Configuración</span>.
                  </p>
                </div>
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-3 bg-slate-50/70 dark:bg-slate-800/40">
                  <p className="font-semibold text-slate-900 dark:text-slate-100">
                    Opción B: Repositorio por proyecto
                  </p>
                  <p className="text-slate-600 dark:text-slate-400 mt-1">
                    Útil para estudios independientes o compartidos con otro equipo. Abrí el proyecto → botón{' '}
                    <span className="font-medium text-slate-800 dark:text-slate-200">GitHub → Configuración</span>.
                  </p>
                </div>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Completá <strong className="text-slate-800 dark:text-slate-200">Propietario</strong> (tu usuario u organización, o pegá la URL completa del repo),{' '}
                <strong className="text-slate-800 dark:text-slate-200">Repositorio</strong>,{' '}
                <strong className="text-slate-800 dark:text-slate-200">Rama</strong> (por defecto{' '}
                <code className="font-mono text-[11px] bg-slate-100 dark:bg-slate-800 px-1 py-0.5 rounded text-slate-800 dark:text-slate-200">
                  main
                </code>
                ) y tu <strong className="text-slate-800 dark:text-slate-200">Token PAT</strong>. Tocá{' '}
                <strong className="text-slate-800 dark:text-slate-200">Probar conexión</strong> y luego guardá los cambios.
              </p>
            </div>
          </section>

          {/* Step 4 */}
          <section className="flex gap-3.5 pt-4 border-t border-slate-100 dark:border-slate-800">
            <span className="w-6 h-6 rounded-full bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5">
              4
            </span>
            <div className="space-y-1.5 min-w-0 flex-1">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                <UploadCloud className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                Hacé tu primer Subir (Push)
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Una vez creado el proyecto, abrí el botón de <strong className="text-slate-800 dark:text-slate-200">GitHub</strong> en la barra superior y presioná{' '}
                <strong className="text-slate-800 dark:text-slate-200">Subir (Push)</strong>. Tus fuentes, citas, códigos, memos, mapa conceptual y borradores se guardan dentro de la carpeta{' '}
                <code className="font-mono text-[11px] bg-slate-100 dark:bg-slate-800 px-1 py-0.5 rounded text-slate-800 dark:text-slate-200">
                  /projects/&lt;id&gt;/
                </code>
                .
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Nota: los archivos individuales mayores a 25 MB se omiten automáticamente al subir, pero se conservan en tu dispositivo.
              </p>
            </div>
          </section>

          {/* Step 5 */}
          <section className="flex gap-3.5 pt-4 border-t border-slate-100 dark:border-slate-800">
            <span className="w-6 h-6 rounded-full bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5">
              5
            </span>
            <div className="space-y-1.5 min-w-0 flex-1">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                <Laptop className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                Sincronizá entre equipos (escritorio y web)
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                En otro equipo o en la web, entrá a <strong className="text-slate-800 dark:text-slate-200">Sincronizar GitHub</strong> con el mismo repositorio y token para descargar tu proyecto. Antes de trabajar, revisá el indicador:
              </p>
              <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-400 pt-0.5">
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>
                    <strong className="text-emerald-700 dark:text-emerald-400">Al día · Verificado:</strong>{' '}
                    tu copia local coincide con el último commit en GitHub.
                  </span>
                </li>
                <li className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-blue-600 shrink-0 ml-0.5 mr-0.5" />
                  <span>
                    <strong className="text-blue-700 dark:text-blue-400">Cambios en GitHub:</strong>{' '}
                    hay novedades subidas desde otro dispositivo; tocá <strong className="text-slate-800 dark:text-slate-200">Descargar (Pull)</strong> primero.
                  </span>
                </li>
                <li className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-500 shrink-0 ml-0.5 mr-0.5" />
                  <span>
                    <strong className="text-amber-700 dark:text-amber-400">Cambios locales:</strong>{' '}
                    tenés ediciones sin subir; tocá <strong className="text-slate-800 dark:text-slate-200">Subir (Push)</strong> al terminar.
                  </span>
                </li>
              </ul>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80 flex items-center justify-end gap-2.5 shrink-0">
          {onOpenGitHubSync && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenGitHubSync();
              }}
              className="px-3.5 py-2 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 hover:bg-blue-100/80 dark:hover:bg-blue-900/50 rounded-lg transition-colors whitespace-nowrap"
            >
              Ir a Sincronizar GitHub
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
          >
            Entendido
          </button>
        </div>
      </div>
    </div>
  );
}
