/**
 * LumaTrace — lightweight image frame abstraction for the enhancement engine.
 * Frames are immutable from the caller's perspective: processors must return a new frame.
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

  /**
   * @typedef {object} ImageFrame
   * @property {'canvas'|'buffer'} kind
   * @property {number} width
   * @property {number} height
   * @property {HTMLCanvasElement} [canvas]
   * @property {Uint8ClampedArray} [data]
   */

  function assertSize(width, height) {
    if (!width || !height || width < 1 || height < 1) {
      throw new Error('Image has invalid dimensions.');
    }
  }

  /**
   * @param {HTMLCanvasElement} canvas
   * @returns {ImageFrame}
   */
  function createFrameFromCanvas(canvas) {
    assertSize(canvas.width, canvas.height);
    return {
      kind: 'canvas',
      width: canvas.width,
      height: canvas.height,
      canvas: canvas,
    };
  }

  /**
   * @param {number} width
   * @param {number} height
   * @param {Uint8ClampedArray|Uint8Array} data
   * @returns {ImageFrame}
   */
  function createFrameFromBuffer(width, height, data) {
    assertSize(width, height);
    const expected = width * height * 4;
    if (!data || data.length !== expected) {
      throw new Error('Pixel buffer size does not match frame dimensions.');
    }
    return {
      kind: 'buffer',
      width: width,
      height: height,
      data: data instanceof Uint8ClampedArray ? data : new Uint8ClampedArray(data),
    };
  }

  /**
   * Create a canvas-backed frame from an HTML image / canvas / video frame.
   * @param {CanvasImageSource} source
   * @returns {ImageFrame}
   */
  function createFrameFromSource(source) {
    if (typeof document === 'undefined') {
      throw new Error('createFrameFromSource requires a browser DOM.');
    }
    const width = source.naturalWidth || source.width;
    const height = source.naturalHeight || source.height;
    assertSize(width, height);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(source, 0, 0);
    return createFrameFromCanvas(canvas);
  }

  /**
   * Deep-copy a frame so downstream steps cannot mutate the original.
   * @param {ImageFrame} frame
   * @returns {ImageFrame}
   */
  function cloneFrame(frame) {
    if (!frame) throw new Error('Cannot clone an empty frame.');
    if (frame.kind === 'buffer') {
      return createFrameFromBuffer(frame.width, frame.height, new Uint8ClampedArray(frame.data));
    }
    if (frame.kind === 'canvas') {
      if (typeof document === 'undefined') {
        throw new Error('Cloning a canvas frame requires a browser DOM.');
      }
      const canvas = document.createElement('canvas');
      canvas.width = frame.width;
      canvas.height = frame.height;
      canvas.getContext('2d').drawImage(frame.canvas, 0, 0);
      return createFrameFromCanvas(canvas);
    }
    throw new Error('Unknown frame kind: ' + frame.kind);
  }

  /**
   * @param {ImageFrame} frame
   * @returns {{width:number,height:number,data:Uint8ClampedArray}}
   */
  function getFramePixels(frame) {
    if (frame.kind === 'buffer') {
      return { width: frame.width, height: frame.height, data: frame.data };
    }
    if (frame.kind === 'canvas') {
      const ctx = frame.canvas.getContext('2d', { willReadFrequently: true });
      const imageData = ctx.getImageData(0, 0, frame.width, frame.height);
      return { width: frame.width, height: frame.height, data: imageData.data };
    }
    throw new Error('Unknown frame kind: ' + frame.kind);
  }

  /**
   * Ensure a canvas-backed frame (converts buffer frames when a DOM is available).
   * @param {ImageFrame} frame
   * @returns {ImageFrame}
   */
  function ensureCanvasFrame(frame) {
    if (frame.kind === 'canvas') return frame;
    if (typeof document === 'undefined') {
      throw new Error('Canvas conversion requires a browser DOM.');
    }
    const canvas = document.createElement('canvas');
    canvas.width = frame.width;
    canvas.height = frame.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const imageData = new ImageData(
      frame.data instanceof Uint8ClampedArray ? frame.data : new Uint8ClampedArray(frame.data),
      frame.width,
      frame.height
    );
    ctx.putImageData(imageData, 0, 0);
    return createFrameFromCanvas(canvas);
  }

  function describeFrame(frame) {
    if (!frame) return null;
    return {
      kind: frame.kind,
      width: frame.width,
      height: frame.height,
    };
  }

  return {
    createFrameFromCanvas,
    createFrameFromBuffer,
    createFrameFromSource,
    cloneFrame,
    getFramePixels,
    ensureCanvasFrame,
    describeFrame,
  };
});
