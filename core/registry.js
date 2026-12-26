/**
 * LumaTrace — enhancement method registry.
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

  const REQUIRED_FIELDS = [
    'id',
    'name',
    'description',
    'category',
    'parameters',
    'defaults',
    'validateParams',
    'process',
  ];

  /**
   * Validate a method definition before registration.
   * @param {object} method
   * @returns {{ok:true}|{ok:false,errors:string[]}}
   */
  function validateMethodDefinition(method) {
    const errors = [];
    if (!method || typeof method !== 'object') {
      return { ok: false, errors: ['Method definition must be an object.'] };
    }
    for (const field of REQUIRED_FIELDS) {
      if (method[field] == null) errors.push('Missing required field: ' + field);
    }
    if (method.id != null && (typeof method.id !== 'string' || !method.id.trim())) {
      errors.push('Method id must be a non-empty string.');
    }
    if (method.parameters != null && typeof method.parameters !== 'object') {
      errors.push('parameters must be an object map.');
    }
    if (method.defaults != null && typeof method.defaults !== 'object') {
      errors.push('defaults must be an object.');
    }
    if (method.validateParams != null && typeof method.validateParams !== 'function') {
      errors.push('validateParams must be a function.');
    }
    if (method.process != null && typeof method.process !== 'function') {
      errors.push('process must be a function.');
    }
    if (method.isCompatible != null && typeof method.isCompatible !== 'function') {
      errors.push('isCompatible must be a function when provided.');
    }
    return errors.length ? { ok: false, errors: errors } : { ok: true };
  }

  /**
   * Generic numeric parameter validator helper for method authors.
   */
  function validateNumericParams(paramDefs, input, defaults) {
    const src = Object.assign({}, defaults || {}, input || {});
    const out = {};
    const errors = [];

    for (const key of Object.keys(paramDefs || {})) {
      const def = paramDefs[key];
      let value = src[key];
      if (value == null || value === '') value = def.default;
      const num = Number(value);
      if (!Number.isFinite(num)) {
        errors.push('Parameter "' + key + '" must be a finite number.');
        continue;
      }
      if (def.min != null && num < def.min) {
        errors.push('Parameter "' + key + '" is below minimum (' + def.min + ').');
        continue;
      }
      if (def.max != null && num > def.max) {
        errors.push('Parameter "' + key + '" is above maximum (' + def.max + ').');
        continue;
      }
      out[key] = num;
    }

    return errors.length ? { ok: false, errors: errors, params: null } : { ok: true, errors: [], params: out };
  }

  function createRegistry() {
    const methods = new Map();

    return {
      /**
       * @param {object} method
       */
      register(method) {
        const check = validateMethodDefinition(method);
        if (!check.ok) {
          const err = new Error('Invalid method definition: ' + check.errors.join(' '));
          err.code = 'INVALID_METHOD';
          err.details = check.errors;
          throw err;
        }
        const id = method.id.trim();
        if (methods.has(id)) {
          const err = new Error('Method already registered: ' + id);
          err.code = 'DUPLICATE_METHOD';
          throw err;
        }
        const frozen = Object.freeze(
          Object.assign({}, method, {
            id: id,
            parameters: Object.freeze(Object.assign({}, method.parameters)),
            defaults: Object.freeze(Object.assign({}, method.defaults)),
          })
        );
        methods.set(id, frozen);
        return frozen;
      },

      get(id) {
        return methods.get(id) || null;
      },

      has(id) {
        return methods.has(id);
      },

      list() {
        return Array.from(methods.values()).map((m) => ({
          id: m.id,
          name: m.name,
          description: m.description,
          category: m.category,
          workerCapable: !!m.workerCapable,
          parameters: m.parameters,
          defaults: m.defaults,
        }));
      },

      getParameters(id) {
        const method = methods.get(id);
        return method ? method.parameters : null;
      },

      /**
       * @param {string} id
       * @param {{width?:number,height?:number,kind?:string}|null} imageInfo
       */
      isCompatible(id, imageInfo) {
        const method = methods.get(id);
        if (!method) {
          return { ok: false, reason: 'Unknown method: ' + id };
        }
        if (typeof method.isCompatible === 'function') {
          return method.isCompatible(imageInfo || null);
        }
        if (!imageInfo || !imageInfo.width || !imageInfo.height) {
          return { ok: false, reason: 'Image dimensions are required.' };
        }
        return { ok: true };
      },

      validateParams(id, params) {
        const method = methods.get(id);
        if (!method) {
          return { ok: false, errors: ['Unknown method: ' + id], params: null };
        }
        return method.validateParams.call(method, params || {});
      },

      clear() {
        methods.clear();
      },

      get size() {
        return methods.size;
      },
    };
  }

  return {
    REQUIRED_FIELDS,
    validateMethodDefinition,
    validateNumericParams,
    createRegistry,
  };
});
