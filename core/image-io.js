/**
 * LumaTrace — image loading and validation helpers.
 * Works in browser (global LumaTrace) and Node (module.exports).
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

  const ALLOWED_MIME_TYPES = Object.freeze([
    'image/png',
    'image/jpeg',
    'image/webp',
  ]);

  const ALLOWED_EXTENSIONS = Object.freeze(['.png', '.jpg', '.jpeg', '.webp']);

  /**
   * @param {File|{name?:string,type?:string}} file
   * @returns {{ok:true}|{ok:false,reason:string}}
   */
  function validateImageFile(file) {
    if (!file) {
      return { ok: false, reason: 'Файл не вибрано.' };
    }

    const type = (file.type || '').toLowerCase();
    if (type && ALLOWED_MIME_TYPES.includes(type)) {
      return { ok: true };
    }

    const name = (file.name || '').toLowerCase();
    const hasAllowedExt = ALLOWED_EXTENSIONS.some((ext) => name.endsWith(ext));
    if ((!type || type === 'application/octet-stream') && hasAllowedExt) {
      return { ok: true };
    }

    if (type && type.startsWith('image/')) {
      return {
        ok: false,
        reason: 'Підтримуються лише PNG, JPEG та WEBP.',
      };
    }

    return {
      ok: false,
      reason: 'Будь ласка, оберіть файл зображення (PNG, JPEG або WEBP).',
    };
  }

  function stripExtension(filename) {
    return String(filename || 'image').replace(/\.[^.]+$/, '') || 'image';
  }

  /**
   * Tracks object URLs so callers can revoke them safely.
   */
  function createUrlTracker() {
    let currentUrl = null;

    return {
      create(file) {
        if (typeof URL === 'undefined' || !URL.createObjectURL) {
          throw new Error('Object URL API is unavailable.');
        }
        if (currentUrl) {
          URL.revokeObjectURL(currentUrl);
          currentUrl = null;
        }
        currentUrl = URL.createObjectURL(file);
        return currentUrl;
      },
      revoke() {
        if (currentUrl && typeof URL !== 'undefined') {
          URL.revokeObjectURL(currentUrl);
          currentUrl = null;
        }
      },
      get current() {
        return currentUrl;
      },
    };
  }

  return {
    ALLOWED_MIME_TYPES,
    ALLOWED_EXTENSIONS,
    validateImageFile,
    stripExtension,
    createUrlTracker,
  };
});
