/**
 * LumaTrace — export helpers for processed canvases.
 */
(function (root, factory) {
  const api = factory();
  root.LumaTrace = root.LumaTrace || {};
  Object.assign(root.LumaTrace, api);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_EXPORT_NAME = 'lumatrace-result';

  const MIME_EXTENSIONS = Object.freeze({
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
  });

  function extensionForMime(mime) {
    return MIME_EXTENSIONS[mime] || 'png';
  }

  function buildDownloadFilename(name, mime) {
    const base = String(name || '').trim() || DEFAULT_EXPORT_NAME;
    const clean = base.replace(/[\\/:*?"<>|]+/g, '_');
    return clean + '.' + extensionForMime(mime);
  }

  /**
   * Prepare a canvas for export. JPEG has no alpha — fill white first.
   * @param {HTMLCanvasElement} source
   * @param {string} mime
   * @returns {HTMLCanvasElement}
   */
  function prepareExportCanvas(source, mime) {
    const canvas = document.createElement('canvas');
    canvas.width = source.width;
    canvas.height = source.height;
    const ctx = canvas.getContext('2d');
    if (mime === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(source, 0, 0);
    return canvas;
  }

  /**
   * @param {HTMLCanvasElement} processed
   * @param {{mime:string,quality:number,filename:string}} options
   * @returns {Promise<{blob:Blob,filename:string}>}
   */
  function exportProcessedImage(processed, options) {
    const mime = options.mime || 'image/png';
    const quality = options.quality != null ? options.quality : 0.92;
    const filename = buildDownloadFilename(options.filename, mime);
    const canvas = prepareExportCanvas(processed, mime);

    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            reject(new Error('Не вдалося сформувати файл.'));
            return;
          }
          resolve({ blob, filename });
        },
        mime,
        quality
      );
    });
  }

  return {
    DEFAULT_EXPORT_NAME,
    MIME_EXTENSIONS,
    extensionForMime,
    buildDownloadFilename,
    prepareExportCanvas,
    exportProcessedImage,
  };
});
