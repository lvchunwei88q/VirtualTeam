"use strict";
var __getOwnPropNames = Object.getOwnPropertyNames;
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};

// node_modules/ws/lib/constants.js
var require_constants = __commonJS({
  "node_modules/ws/lib/constants.js"(exports2, module2) {
    "use strict";
    var BINARY_TYPES = ["nodebuffer", "arraybuffer", "fragments"];
    var hasBlob = typeof Blob !== "undefined";
    if (hasBlob) BINARY_TYPES.push("blob");
    module2.exports = {
      BINARY_TYPES,
      CLOSE_TIMEOUT: 3e4,
      EMPTY_BUFFER: Buffer.alloc(0),
      GUID: "258EAFA5-E914-47DA-95CA-C5AB0DC85B11",
      hasBlob,
      kForOnEventAttribute: /* @__PURE__ */ Symbol("kIsForOnEventAttribute"),
      kListener: /* @__PURE__ */ Symbol("kListener"),
      kStatusCode: /* @__PURE__ */ Symbol("status-code"),
      kWebSocket: /* @__PURE__ */ Symbol("websocket"),
      NOOP: () => {
      }
    };
  }
});

// node_modules/ws/lib/buffer-util.js
var require_buffer_util = __commonJS({
  "node_modules/ws/lib/buffer-util.js"(exports2, module2) {
    "use strict";
    var { websocketMask, websocketUnmask } = require("http");
    var {
      types: { isAnyArrayBuffer }
    } = require("util");
    var { EMPTY_BUFFER } = require_constants();
    var FastBuffer = Buffer[Symbol.species];
    function concat(list, totalLength) {
      if (list.length === 0) return EMPTY_BUFFER;
      if (list.length === 1) return list[0];
      const target = Buffer.allocUnsafe(totalLength);
      let offset = 0;
      for (let i = 0; i < list.length; i++) {
        const buf = list[i];
        target.set(buf, offset);
        offset += buf.length;
      }
      if (offset < totalLength) {
        return new FastBuffer(target.buffer, target.byteOffset, offset);
      }
      return target;
    }
    function concatSlow(list, totalLength) {
      if (list.length === 0) return EMPTY_BUFFER;
      if (list.length === 1) {
        const buf = list[0];
        if (buf.length === buf.buffer.byteLength) return buf;
        const target2 = Buffer.allocUnsafeSlow(buf.length);
        target2.set(buf);
        return target2;
      }
      const target = Buffer.allocUnsafeSlow(totalLength);
      let offset = 0;
      for (let i = 0; i < list.length; i++) {
        const buf = list[i];
        target.set(buf, offset);
        offset += buf.length;
      }
      if (offset < totalLength) {
        return new FastBuffer(target.buffer, target.byteOffset, offset);
      }
      return target;
    }
    function _mask(source, mask, output, offset, length) {
      for (let i = 0; i < length; i++) {
        output[offset + i] = source[i] ^ mask[i & 3];
      }
    }
    function _unmask(buffer, mask) {
      for (let i = 0; i < buffer.length; i++) {
        buffer[i] ^= mask[i & 3];
      }
    }
    function toArrayBuffer(buf) {
      if (buf.length === buf.buffer.byteLength) {
        return buf.buffer;
      }
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
    }
    function toBuffer(data) {
      toBuffer.readOnly = true;
      if (Buffer.isBuffer(data)) return data;
      let buf;
      if (isAnyArrayBuffer(data)) {
        buf = new FastBuffer(data);
      } else if (ArrayBuffer.isView(data)) {
        buf = new FastBuffer(data.buffer, data.byteOffset, data.byteLength);
      } else {
        buf = Buffer.from(data);
        toBuffer.readOnly = false;
      }
      return buf;
    }
    module2.exports = {
      concat,
      concatSlow,
      mask: _mask,
      toArrayBuffer,
      toBuffer,
      unmask: _unmask
    };
    if (websocketMask) {
      module2.exports.mask = function(source, mask, output, offset, length) {
        if (length < 24) _mask(source, mask, output, offset, length);
        else websocketMask(source, mask, output, offset, length);
      };
      module2.exports.unmask = function(buffer, mask) {
        if (buffer.length < 24) _unmask(buffer, mask);
        else websocketUnmask(buffer, mask);
      };
    } else if (!process.env.WS_NO_BUFFER_UTIL) {
      try {
        const bufferUtil = require("bufferutil");
        module2.exports.mask = function(source, mask, output, offset, length) {
          if (length < 48) _mask(source, mask, output, offset, length);
          else bufferUtil.mask(source, mask, output, offset, length);
        };
        module2.exports.unmask = function(buffer, mask) {
          if (buffer.length < 32) _unmask(buffer, mask);
          else bufferUtil.unmask(buffer, mask);
        };
      } catch (e) {
      }
    }
  }
});

// node_modules/ws/lib/limiter.js
var require_limiter = __commonJS({
  "node_modules/ws/lib/limiter.js"(exports2, module2) {
    "use strict";
    var kDone = /* @__PURE__ */ Symbol("kDone");
    var kRun = /* @__PURE__ */ Symbol("kRun");
    var Limiter = class {
      /**
       * Creates a new `Limiter`.
       *
       * @param {Number} [concurrency=Infinity] The maximum number of jobs allowed
       *     to run concurrently
       */
      constructor(concurrency) {
        this[kDone] = () => {
          this.pending--;
          this[kRun]();
        };
        this.concurrency = concurrency || Infinity;
        this.jobs = [];
        this.pending = 0;
      }
      /**
       * Adds a job to the queue.
       *
       * @param {Function} job The job to run
       * @public
       */
      add(job) {
        this.jobs.push(job);
        this[kRun]();
      }
      /**
       * Removes a job from the queue and runs it if possible.
       *
       * @private
       */
      [kRun]() {
        if (this.pending === this.concurrency) return;
        if (this.jobs.length) {
          const job = this.jobs.shift();
          this.pending++;
          job(this[kDone]);
        }
      }
    };
    module2.exports = Limiter;
  }
});

// node_modules/ws/lib/permessage-deflate.js
var require_permessage_deflate = __commonJS({
  "node_modules/ws/lib/permessage-deflate.js"(exports2, module2) {
    "use strict";
    var zlib = require("zlib");
    var bufferUtil = require_buffer_util();
    var Limiter = require_limiter();
    var { kStatusCode, NOOP } = require_constants();
    var FastBuffer = Buffer[Symbol.species];
    var TRAILER = Buffer.from([0, 0, 255, 255]);
    var kPerMessageDeflate = /* @__PURE__ */ Symbol("permessage-deflate");
    var kTotalLength = /* @__PURE__ */ Symbol("total-length");
    var kCallback = /* @__PURE__ */ Symbol("callback");
    var kBuffers = /* @__PURE__ */ Symbol("buffers");
    var windowBitsRegex = /^(?:[89]|1[0-5])$/;
    var zlibLimiter;
    var PerMessageDeflate = class {
      /**
       * Creates a PerMessageDeflate instance.
       *
       * @param {Object} [options] Configuration options
       * @param {(Boolean|Number)} [options.clientMaxWindowBits] Advertise support
       *     for, or request, a custom client window size
       * @param {Boolean} [options.clientNoContextTakeover=false] Advertise/
       *     acknowledge disabling of client context takeover
       * @param {Number} [options.concurrencyLimit=10] The number of concurrent
       *     calls to zlib
       * @param {Boolean} [options.isServer=false] Create the instance in either
       *     server or client mode
       * @param {Number} [options.maxPayload=0] The maximum allowed message length
       * @param {(Boolean|Number)} [options.serverMaxWindowBits] Request/confirm the
       *     use of a custom server window size
       * @param {Boolean} [options.serverNoContextTakeover=false] Request/accept
       *     disabling of server context takeover
       * @param {Number} [options.threshold=1024] Size (in bytes) below which
       *     messages should not be compressed if context takeover is disabled
       * @param {Object} [options.zlibDeflateOptions] Options to pass to zlib on
       *     deflate
       * @param {Object} [options.zlibInflateOptions] Options to pass to zlib on
       *     inflate
       */
      constructor(options) {
        this._options = options || {};
        this._threshold = this._options.threshold !== void 0 ? this._options.threshold : 1024;
        this._maxPayload = this._options.maxPayload | 0;
        this._isServer = !!this._options.isServer;
        this._deflate = null;
        this._inflate = null;
        this.params = null;
        if (!zlibLimiter) {
          const concurrency = this._options.concurrencyLimit !== void 0 ? this._options.concurrencyLimit : 10;
          zlibLimiter = new Limiter(concurrency);
        }
      }
      /**
       * @type {String}
       */
      static get extensionName() {
        return "permessage-deflate";
      }
      /**
       * Create an extension negotiation offer.
       *
       * @return {Object} Extension parameters
       * @public
       */
      offer() {
        const params = {};
        if (this._options.serverNoContextTakeover) {
          params.server_no_context_takeover = true;
        }
        if (this._options.clientNoContextTakeover) {
          params.client_no_context_takeover = true;
        }
        if (this._options.serverMaxWindowBits) {
          params.server_max_window_bits = this._options.serverMaxWindowBits;
        }
        if (this._options.clientMaxWindowBits) {
          params.client_max_window_bits = this._options.clientMaxWindowBits;
        } else if (this._options.clientMaxWindowBits == null) {
          params.client_max_window_bits = true;
        }
        return params;
      }
      /**
       * Accept an extension negotiation offer/response.
       *
       * @param {Array} configurations The extension negotiation offers/response
       * @return {Object} Accepted configuration
       * @public
       */
      accept(configurations) {
        configurations = this.normalizeParams(configurations);
        this.params = this._isServer ? this.acceptAsServer(configurations) : this.acceptAsClient(configurations);
        return this.params;
      }
      /**
       * Releases all resources used by the extension.
       *
       * @public
       */
      cleanup() {
        if (this._inflate) {
          this._inflate.close();
          this._inflate = null;
        }
        if (this._deflate) {
          const callback = this._deflate[kCallback];
          this._deflate.close();
          this._deflate = null;
          if (callback) {
            callback(
              new Error(
                "The deflate stream was closed while data was being processed"
              )
            );
          }
        }
      }
      /**
       *  Accept an extension negotiation offer.
       *
       * @param {Array} offers The extension negotiation offers
       * @return {Object} Accepted configuration
       * @private
       */
      acceptAsServer(offers) {
        const opts = this._options;
        const accepted = offers.find((params) => {
          if (opts.serverNoContextTakeover === false && params.server_no_context_takeover || params.server_max_window_bits && (opts.serverMaxWindowBits === false || typeof opts.serverMaxWindowBits === "number" && opts.serverMaxWindowBits > params.server_max_window_bits) || typeof opts.clientMaxWindowBits === "number" && (typeof params.client_max_window_bits === "number" ? opts.clientMaxWindowBits > params.client_max_window_bits : !params.client_max_window_bits)) {
            return false;
          }
          return true;
        });
        if (!accepted) {
          throw new Error("None of the extension offers can be accepted");
        }
        if (opts.serverNoContextTakeover) {
          accepted.server_no_context_takeover = true;
        }
        if (opts.clientNoContextTakeover) {
          accepted.client_no_context_takeover = true;
        }
        if (typeof opts.serverMaxWindowBits === "number") {
          accepted.server_max_window_bits = opts.serverMaxWindowBits;
        }
        if (typeof opts.clientMaxWindowBits === "number") {
          accepted.client_max_window_bits = opts.clientMaxWindowBits;
        } else if (accepted.client_max_window_bits === true || opts.clientMaxWindowBits === false) {
          delete accepted.client_max_window_bits;
        }
        return accepted;
      }
      /**
       * Accept the extension negotiation response.
       *
       * @param {Array} response The extension negotiation response
       * @return {Object} Accepted configuration
       * @private
       */
      acceptAsClient(response) {
        if (response.length > 1) {
          throw new Error("Multiple extension negotiation responses");
        }
        const params = response[0];
        if (!params.client_no_context_takeover) {
          if (this._options.clientNoContextTakeover) {
            params.client_no_context_takeover = true;
          }
        } else if (this._options.clientNoContextTakeover === false) {
          throw new Error('Unexpected parameter "client_no_context_takeover"');
        }
        if (this._options.serverNoContextTakeover && !params.server_no_context_takeover) {
          throw new Error('Missing parameter "server_no_context_takeover"');
        }
        if (!params.client_max_window_bits) {
          if (typeof this._options.clientMaxWindowBits === "number") {
            params.client_max_window_bits = this._options.clientMaxWindowBits;
          }
        } else if (this._options.clientMaxWindowBits === false || typeof this._options.clientMaxWindowBits === "number" && params.client_max_window_bits > this._options.clientMaxWindowBits) {
          throw new Error(
            'Unexpected or invalid parameter "client_max_window_bits"'
          );
        }
        if (typeof this._options.serverMaxWindowBits === "number" && (!params.server_max_window_bits || params.server_max_window_bits > this._options.serverMaxWindowBits)) {
          throw new Error('Missing or invalid parameter "server_max_window_bits"');
        }
        return params;
      }
      /**
       * Normalize parameters.
       *
       * @param {Array} configurations The extension negotiation offers/response
       * @return {Array} The offers/response with normalized parameters
       * @private
       */
      normalizeParams(configurations) {
        configurations.forEach((params) => {
          Object.keys(params).forEach((key) => {
            let value = params[key];
            if (value.length > 1) {
              throw new Error(`Parameter "${key}" must have only a single value`);
            }
            value = value[0];
            if (key === "client_max_window_bits") {
              if (value !== true) {
                if (!windowBitsRegex.test(value)) {
                  throw new TypeError(
                    `Invalid value for parameter "${key}": ${value}`
                  );
                }
                value = +value;
              } else if (!this._isServer) {
                throw new TypeError(
                  `Invalid value for parameter "${key}": ${value}`
                );
              }
            } else if (key === "server_max_window_bits") {
              if (!windowBitsRegex.test(value)) {
                throw new TypeError(
                  `Invalid value for parameter "${key}": ${value}`
                );
              }
              value = +value;
            } else if (key === "client_no_context_takeover" || key === "server_no_context_takeover") {
              if (value !== true) {
                throw new TypeError(
                  `Invalid value for parameter "${key}": ${value}`
                );
              }
            } else {
              throw new Error(`Unknown parameter "${key}"`);
            }
            params[key] = value;
          });
        });
        return configurations;
      }
      /**
       * Decompress data. Concurrency limited.
       *
       * @param {Buffer} data Compressed data
       * @param {Boolean} fin Specifies whether or not this is the last fragment
       * @param {Function} callback Callback
       * @public
       */
      decompress(data, fin, callback) {
        zlibLimiter.add((done) => {
          this._decompress(data, fin, (err, result) => {
            done();
            callback(err, result);
          });
        });
      }
      /**
       * Compress data. Concurrency limited.
       *
       * @param {(Buffer|String)} data Data to compress
       * @param {Boolean} fin Specifies whether or not this is the last fragment
       * @param {Function} callback Callback
       * @public
       */
      compress(data, fin, callback) {
        zlibLimiter.add((done) => {
          this._compress(data, fin, (err, result) => {
            done();
            callback(err, result);
          });
        });
      }
      /**
       * Decompress data.
       *
       * @param {Buffer} data Compressed data
       * @param {Boolean} fin Specifies whether or not this is the last fragment
       * @param {Function} callback Callback
       * @private
       */
      _decompress(data, fin, callback) {
        const endpoint = this._isServer ? "client" : "server";
        if (!this._inflate) {
          const key = `${endpoint}_max_window_bits`;
          const windowBits = typeof this.params[key] !== "number" ? zlib.Z_DEFAULT_WINDOWBITS : this.params[key];
          this._inflate = zlib.createInflateRaw({
            ...this._options.zlibInflateOptions,
            windowBits
          });
          this._inflate[kPerMessageDeflate] = this;
          this._inflate[kTotalLength] = 0;
          this._inflate[kBuffers] = [];
          this._inflate.on("error", inflateOnError);
          this._inflate.on("data", inflateOnData);
        }
        this._inflate[kCallback] = callback;
        this._inflate.write(data);
        if (fin) this._inflate.write(TRAILER);
        this._inflate.flush(() => {
          if (!this._inflate) {
            return;
          }
          const concat = fin ? bufferUtil.concat : bufferUtil.concatSlow;
          const data2 = concat(this._inflate[kBuffers], this._inflate[kTotalLength]);
          if (this._inflate._readableState.endEmitted) {
            this._inflate.close();
            this._inflate = null;
          } else {
            this._inflate[kTotalLength] = 0;
            this._inflate[kBuffers] = [];
            if (fin && this.params[`${endpoint}_no_context_takeover`]) {
              this._inflate.reset();
            }
          }
          callback(null, data2);
        });
      }
      /**
       * Compress data.
       *
       * @param {(Buffer|String)} data Data to compress
       * @param {Boolean} fin Specifies whether or not this is the last fragment
       * @param {Function} callback Callback
       * @private
       */
      _compress(data, fin, callback) {
        const endpoint = this._isServer ? "server" : "client";
        if (!this._deflate) {
          const key = `${endpoint}_max_window_bits`;
          const windowBits = typeof this.params[key] !== "number" ? zlib.Z_DEFAULT_WINDOWBITS : this.params[key];
          this._deflate = zlib.createDeflateRaw({
            ...this._options.zlibDeflateOptions,
            windowBits
          });
          this._deflate[kTotalLength] = 0;
          this._deflate[kBuffers] = [];
          this._deflate.on("data", deflateOnData);
        }
        this._deflate[kCallback] = callback;
        this._deflate.write(data);
        this._deflate.flush(zlib.Z_SYNC_FLUSH, () => {
          if (!this._deflate) {
            return;
          }
          let data2 = bufferUtil.concat(
            this._deflate[kBuffers],
            this._deflate[kTotalLength]
          );
          if (fin) {
            data2 = new FastBuffer(data2.buffer, data2.byteOffset, data2.length - 4);
          }
          this._deflate[kCallback] = null;
          this._deflate[kTotalLength] = 0;
          this._deflate[kBuffers] = [];
          if (fin && this.params[`${endpoint}_no_context_takeover`]) {
            this._deflate.reset();
          }
          callback(null, data2);
        });
      }
    };
    module2.exports = PerMessageDeflate;
    function deflateOnData(chunk) {
      this[kBuffers].push(chunk);
      this[kTotalLength] += chunk.length;
    }
    function inflateOnData(chunk) {
      this[kTotalLength] += chunk.length;
      if (this[kPerMessageDeflate]._maxPayload < 1 || this[kTotalLength] <= this[kPerMessageDeflate]._maxPayload) {
        this[kBuffers].push(chunk);
        return;
      }
      this.removeListener("data", inflateOnData);
      this.removeListener("error", inflateOnError);
      this.on("error", NOOP);
      this.close();
      this[kPerMessageDeflate]._inflate = null;
      const err = new RangeError("Max payload size exceeded");
      err.code = "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH";
      err[kStatusCode] = 1009;
      this[kCallback](err);
    }
    function inflateOnError(err) {
      this[kPerMessageDeflate]._inflate = null;
      err[kStatusCode] = 1007;
      this[kCallback](err);
    }
  }
});

// node_modules/ws/lib/validation.js
var require_validation = __commonJS({
  "node_modules/ws/lib/validation.js"(exports2, module2) {
    "use strict";
    var { isUtf8 } = require("buffer");
    var { hasBlob } = require_constants();
    var tokenChars = [
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      // 0 - 15
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      // 16 - 31
      0,
      1,
      0,
      1,
      1,
      1,
      1,
      1,
      0,
      0,
      1,
      1,
      0,
      1,
      1,
      0,
      // 32 - 47
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      0,
      0,
      0,
      0,
      0,
      0,
      // 48 - 63
      0,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      // 64 - 79
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      0,
      0,
      0,
      1,
      1,
      // 80 - 95
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      // 96 - 111
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      0,
      1,
      0,
      1,
      0
      // 112 - 127
    ];
    function isValidStatusCode(code) {
      return code >= 1e3 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006 || code >= 3e3 && code <= 4999;
    }
    function _isValidUTF8(buf) {
      const len = buf.length;
      let i = 0;
      while (i < len) {
        if ((buf[i] & 128) === 0) {
          i++;
        } else if ((buf[i] & 224) === 192) {
          if (i + 1 === len || (buf[i + 1] & 192) !== 128 || (buf[i] & 254) === 192) {
            return false;
          }
          i += 2;
        } else if ((buf[i] & 240) === 224) {
          if (i + 2 >= len || (buf[i + 1] & 192) !== 128 || (buf[i + 2] & 192) !== 128 || buf[i] === 224 && (buf[i + 1] & 224) === 128 || // Overlong
          buf[i] === 237 && (buf[i + 1] & 224) === 160) {
            return false;
          }
          i += 3;
        } else if ((buf[i] & 248) === 240) {
          if (i + 3 >= len || (buf[i + 1] & 192) !== 128 || (buf[i + 2] & 192) !== 128 || (buf[i + 3] & 192) !== 128 || buf[i] === 240 && (buf[i + 1] & 240) === 128 || // Overlong
          buf[i] === 244 && buf[i + 1] > 143 || buf[i] > 244) {
            return false;
          }
          i += 4;
        } else {
          return false;
        }
      }
      return true;
    }
    function isBlob(value) {
      return hasBlob && typeof value === "object" && typeof value.arrayBuffer === "function" && typeof value.type === "string" && typeof value.stream === "function" && (value[Symbol.toStringTag] === "Blob" || value[Symbol.toStringTag] === "File");
    }
    module2.exports = {
      isBlob,
      isValidStatusCode,
      isValidUTF8: _isValidUTF8,
      tokenChars
    };
    if (isUtf8) {
      module2.exports.isValidUTF8 = function(buf) {
        return buf.length < 24 ? _isValidUTF8(buf) : isUtf8(buf);
      };
    } else if (!process.env.WS_NO_UTF_8_VALIDATE) {
      try {
        const isValidUTF8 = require("utf-8-validate");
        module2.exports.isValidUTF8 = function(buf) {
          return buf.length < 32 ? _isValidUTF8(buf) : isValidUTF8(buf);
        };
      } catch (e) {
      }
    }
  }
});

// node_modules/ws/lib/receiver.js
var require_receiver = __commonJS({
  "node_modules/ws/lib/receiver.js"(exports2, module2) {
    "use strict";
    var { Writable } = require("stream");
    var PerMessageDeflate = require_permessage_deflate();
    var {
      BINARY_TYPES,
      EMPTY_BUFFER,
      kStatusCode,
      kWebSocket
    } = require_constants();
    var { concat, toArrayBuffer, unmask } = require_buffer_util();
    var { isValidStatusCode, isValidUTF8 } = require_validation();
    var FastBuffer = Buffer[Symbol.species];
    var GET_INFO = 0;
    var GET_PAYLOAD_LENGTH_16 = 1;
    var GET_PAYLOAD_LENGTH_64 = 2;
    var GET_MASK = 3;
    var GET_DATA = 4;
    var INFLATING = 5;
    var DEFER_EVENT = 6;
    var Receiver = class extends Writable {
      /**
       * Creates a Receiver instance.
       *
       * @param {Object} [options] Options object
       * @param {Boolean} [options.allowSynchronousEvents=true] Specifies whether
       *     any of the `'message'`, `'ping'`, and `'pong'` events can be emitted
       *     multiple times in the same tick
       * @param {String} [options.binaryType=nodebuffer] The type for binary data
       * @param {Object} [options.extensions] An object containing the negotiated
       *     extensions
       * @param {Boolean} [options.isServer=false] Specifies whether to operate in
       *     client or server mode
       * @param {Number} [options.maxBufferedChunks=0] The maximum number of
       *     buffered data chunks
       * @param {Number} [options.maxFragments=0] The maximum number of message
       *     fragments
       * @param {Number} [options.maxPayload=0] The maximum allowed message length
       * @param {Boolean} [options.skipUTF8Validation=false] Specifies whether or
       *     not to skip UTF-8 validation for text and close messages
       */
      constructor(options = {}) {
        super();
        this._allowSynchronousEvents = options.allowSynchronousEvents !== void 0 ? options.allowSynchronousEvents : true;
        this._binaryType = options.binaryType || BINARY_TYPES[0];
        this._extensions = options.extensions || {};
        this._isServer = !!options.isServer;
        this._maxBufferedChunks = options.maxBufferedChunks | 0;
        this._maxFragments = options.maxFragments | 0;
        this._maxPayload = options.maxPayload | 0;
        this._skipUTF8Validation = !!options.skipUTF8Validation;
        this[kWebSocket] = void 0;
        this._bufferedBytes = 0;
        this._buffers = [];
        this._headIndex = 0;
        this._compressed = false;
        this._payloadLength = 0;
        this._mask = void 0;
        this._fragmented = 0;
        this._masked = false;
        this._fin = false;
        this._opcode = 0;
        this._totalPayloadLength = 0;
        this._messageLength = 0;
        this._numFragments = 0;
        this._fragments = [];
        this._errored = false;
        this._loop = false;
        this._state = GET_INFO;
      }
      /**
       * Implements `Writable.prototype._write()`.
       *
       * @param {Buffer} chunk The chunk of data to write
       * @param {String} encoding The character encoding of `chunk`
       * @param {Function} cb Callback
       * @private
       */
      _write(chunk, encoding, cb) {
        if (this._errored || this._opcode === 8 && this._state === GET_INFO) {
          cb();
          return;
        }
        if (this._maxBufferedChunks > 0 && this._buffers.length >= this._maxBufferedChunks) {
          cb(
            this.createError(
              RangeError,
              "Too many buffered chunks",
              false,
              1008,
              "WS_ERR_TOO_MANY_BUFFERED_PARTS"
            )
          );
          return;
        }
        this._bufferedBytes += chunk.length;
        this._buffers.push(chunk);
        this.startLoop(cb);
      }
      /**
       * Consumes `n` bytes from the buffered data.
       *
       * @param {Number} n The number of bytes to consume
       * @return {Buffer} The consumed bytes
       * @private
       */
      consume(n) {
        this._bufferedBytes -= n;
        const head = this._buffers[this._headIndex];
        if (n === head.length) {
          this._headIndex++;
          if (!this._fin && !this._compressed && this._state === GET_DATA && head.length !== head.buffer.byteLength) {
            const dst2 = Buffer.allocUnsafeSlow(n);
            dst2.set(head);
            return dst2;
          }
          return head;
        }
        if (n < head.length) {
          this._buffers[this._headIndex] = new FastBuffer(
            head.buffer,
            head.byteOffset + n,
            head.length - n
          );
          if (!this._fin && !this._compressed && this._state === GET_DATA) {
            const dst2 = Buffer.allocUnsafeSlow(n);
            dst2.set(new Uint8Array(head.buffer, head.byteOffset, n));
            return dst2;
          }
          return new FastBuffer(head.buffer, head.byteOffset, n);
        }
        let dst;
        if (!this._fin && !this._compressed && this._state === GET_DATA) {
          dst = Buffer.allocUnsafeSlow(n);
        } else {
          dst = Buffer.allocUnsafe(n);
        }
        do {
          const buf = this._buffers[this._headIndex];
          const offset = dst.length - n;
          if (n >= buf.length) {
            dst.set(buf, offset);
            this._headIndex++;
          } else {
            dst.set(new Uint8Array(buf.buffer, buf.byteOffset, n), offset);
            this._buffers[this._headIndex] = new FastBuffer(
              buf.buffer,
              buf.byteOffset + n,
              buf.length - n
            );
          }
          n -= buf.length;
        } while (n > 0);
        return dst;
      }
      /**
       * Flushes already consumed buffers.
       *
       * @private
       */
      flushConsumedBuffers() {
        if (this._headIndex === 0) return;
        this._buffers.splice(0, this._headIndex);
        this._headIndex = 0;
      }
      /**
       * Starts the parsing loop.
       *
       * @param {Function} cb Callback
       * @private
       */
      startLoop(cb) {
        this._loop = true;
        do {
          switch (this._state) {
            case GET_INFO:
              this.getInfo(cb);
              break;
            case GET_PAYLOAD_LENGTH_16:
              this.getPayloadLength16(cb);
              break;
            case GET_PAYLOAD_LENGTH_64:
              this.getPayloadLength64(cb);
              break;
            case GET_MASK:
              this.getMask();
              break;
            case GET_DATA:
              this.getData(cb);
              break;
            case INFLATING:
            case DEFER_EVENT:
              this.flushConsumedBuffers();
              this._loop = false;
              return;
          }
        } while (this._loop);
        this.flushConsumedBuffers();
        if (!this._errored) cb();
      }
      /**
       * Reads the first two bytes of a frame.
       *
       * @param {Function} cb Callback
       * @private
       */
      getInfo(cb) {
        if (this._bufferedBytes < 2) {
          this._loop = false;
          return;
        }
        let buf = this._buffers[this._headIndex];
        if (buf.length > 2) {
          this._bufferedBytes -= 2;
          this._buffers[this._headIndex] = new FastBuffer(
            buf.buffer,
            buf.byteOffset + 2,
            buf.length - 2
          );
        } else {
          buf = this.consume(2);
        }
        if ((buf[0] & 48) !== 0) {
          const error = this.createError(
            RangeError,
            "RSV2 and RSV3 must be clear",
            true,
            1002,
            "WS_ERR_UNEXPECTED_RSV_2_3"
          );
          cb(error);
          return;
        }
        const compressed = (buf[0] & 64) === 64;
        if (compressed && !this._extensions[PerMessageDeflate.extensionName]) {
          const error = this.createError(
            RangeError,
            "RSV1 must be clear",
            true,
            1002,
            "WS_ERR_UNEXPECTED_RSV_1"
          );
          cb(error);
          return;
        }
        this._fin = (buf[0] & 128) === 128;
        this._opcode = buf[0] & 15;
        this._payloadLength = buf[1] & 127;
        if (this._opcode === 0) {
          if (compressed) {
            const error = this.createError(
              RangeError,
              "RSV1 must be clear",
              true,
              1002,
              "WS_ERR_UNEXPECTED_RSV_1"
            );
            cb(error);
            return;
          }
          if (!this._fragmented) {
            const error = this.createError(
              RangeError,
              "invalid opcode 0",
              true,
              1002,
              "WS_ERR_INVALID_OPCODE"
            );
            cb(error);
            return;
          }
          this._opcode = this._fragmented;
        } else if (this._opcode === 1 || this._opcode === 2) {
          if (this._fragmented) {
            const error = this.createError(
              RangeError,
              `invalid opcode ${this._opcode}`,
              true,
              1002,
              "WS_ERR_INVALID_OPCODE"
            );
            cb(error);
            return;
          }
          this._compressed = compressed;
        } else if (this._opcode > 7 && this._opcode < 11) {
          if (!this._fin) {
            const error = this.createError(
              RangeError,
              "FIN must be set",
              true,
              1002,
              "WS_ERR_EXPECTED_FIN"
            );
            cb(error);
            return;
          }
          if (compressed) {
            const error = this.createError(
              RangeError,
              "RSV1 must be clear",
              true,
              1002,
              "WS_ERR_UNEXPECTED_RSV_1"
            );
            cb(error);
            return;
          }
          if (this._payloadLength > 125 || this._opcode === 8 && this._payloadLength === 1) {
            const error = this.createError(
              RangeError,
              `invalid payload length ${this._payloadLength}`,
              true,
              1002,
              "WS_ERR_INVALID_CONTROL_PAYLOAD_LENGTH"
            );
            cb(error);
            return;
          }
        } else {
          const error = this.createError(
            RangeError,
            `invalid opcode ${this._opcode}`,
            true,
            1002,
            "WS_ERR_INVALID_OPCODE"
          );
          cb(error);
          return;
        }
        if (!this._fin && !this._fragmented) this._fragmented = this._opcode;
        this._masked = (buf[1] & 128) === 128;
        if (this._isServer) {
          if (!this._masked) {
            const error = this.createError(
              RangeError,
              "MASK must be set",
              true,
              1002,
              "WS_ERR_EXPECTED_MASK"
            );
            cb(error);
            return;
          }
        } else if (this._masked) {
          const error = this.createError(
            RangeError,
            "MASK must be clear",
            true,
            1002,
            "WS_ERR_UNEXPECTED_MASK"
          );
          cb(error);
          return;
        }
        if (this._payloadLength === 126) this._state = GET_PAYLOAD_LENGTH_16;
        else if (this._payloadLength === 127) this._state = GET_PAYLOAD_LENGTH_64;
        else this.haveLength(cb);
      }
      /**
       * Gets extended payload length (7+16).
       *
       * @param {Function} cb Callback
       * @private
       */
      getPayloadLength16(cb) {
        if (this._bufferedBytes < 2) {
          this._loop = false;
          return;
        }
        this._payloadLength = this.consume(2).readUInt16BE(0);
        this.haveLength(cb);
      }
      /**
       * Gets extended payload length (7+64).
       *
       * @param {Function} cb Callback
       * @private
       */
      getPayloadLength64(cb) {
        if (this._bufferedBytes < 8) {
          this._loop = false;
          return;
        }
        const buf = this.consume(8);
        const num = buf.readUInt32BE(0);
        if (num > Math.pow(2, 53 - 32) - 1) {
          const error = this.createError(
            RangeError,
            "Unsupported WebSocket frame: payload length > 2^53 - 1",
            false,
            1009,
            "WS_ERR_UNSUPPORTED_DATA_PAYLOAD_LENGTH"
          );
          cb(error);
          return;
        }
        this._payloadLength = num * Math.pow(2, 32) + buf.readUInt32BE(4);
        this.haveLength(cb);
      }
      /**
       * Payload length has been read.
       *
       * @param {Function} cb Callback
       * @private
       */
      haveLength(cb) {
        if (this._payloadLength && this._opcode < 8) {
          this._totalPayloadLength += this._payloadLength;
          if (this._totalPayloadLength > this._maxPayload && this._maxPayload > 0) {
            const error = this.createError(
              RangeError,
              "Max payload size exceeded",
              false,
              1009,
              "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH"
            );
            cb(error);
            return;
          }
        }
        if (this._masked) this._state = GET_MASK;
        else this._state = GET_DATA;
      }
      /**
       * Reads mask bytes.
       *
       * @private
       */
      getMask() {
        if (this._bufferedBytes < 4) {
          this._loop = false;
          return;
        }
        this._mask = this.consume(4);
        this._state = GET_DATA;
      }
      /**
       * Reads data bytes.
       *
       * @param {Function} cb Callback
       * @private
       */
      getData(cb) {
        let data = EMPTY_BUFFER;
        if (this._payloadLength) {
          if (this._bufferedBytes < this._payloadLength) {
            this._loop = false;
            return;
          }
          data = this.consume(this._payloadLength);
          if (this._masked && (this._mask[0] | this._mask[1] | this._mask[2] | this._mask[3]) !== 0) {
            unmask(data, this._mask);
          }
        }
        this._mask = void 0;
        if (this._opcode > 7) {
          this.controlMessage(data, cb);
          return;
        }
        if (this._maxFragments > 0 && ++this._numFragments > this._maxFragments) {
          const error = this.createError(
            RangeError,
            "Too many message fragments",
            false,
            1008,
            "WS_ERR_TOO_MANY_BUFFERED_PARTS"
          );
          cb(error);
          return;
        }
        if (this._compressed) {
          this._state = INFLATING;
          this.decompress(data, cb);
          return;
        }
        if (data.length) {
          this._messageLength = this._totalPayloadLength;
          this._fragments.push(data);
        }
        this.dataMessage(cb);
      }
      /**
       * Decompresses data.
       *
       * @param {Buffer} data Compressed data
       * @param {Function} cb Callback
       * @private
       */
      decompress(data, cb) {
        const perMessageDeflate = this._extensions[PerMessageDeflate.extensionName];
        perMessageDeflate.decompress(data, this._fin, (err, buf) => {
          if (err) return cb(err);
          if (buf.length) {
            this._messageLength += buf.length;
            if (this._messageLength > this._maxPayload && this._maxPayload > 0) {
              const error = this.createError(
                RangeError,
                "Max payload size exceeded",
                false,
                1009,
                "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH"
              );
              cb(error);
              return;
            }
            this._fragments.push(buf);
          }
          this.dataMessage(cb);
          if (this._state === GET_INFO) this.startLoop(cb);
        });
      }
      /**
       * Handles a data message.
       *
       * @param {Function} cb Callback
       * @private
       */
      dataMessage(cb) {
        if (!this._fin) {
          this._state = GET_INFO;
          return;
        }
        const messageLength = this._messageLength;
        const fragments = this._fragments;
        this._totalPayloadLength = 0;
        this._messageLength = 0;
        this._fragmented = 0;
        this._numFragments = 0;
        this._fragments = [];
        if (this._opcode === 2) {
          let data;
          if (this._binaryType === "nodebuffer") {
            data = concat(fragments, messageLength);
          } else if (this._binaryType === "arraybuffer") {
            data = toArrayBuffer(concat(fragments, messageLength));
          } else if (this._binaryType === "blob") {
            data = new Blob(fragments);
          } else {
            data = fragments;
          }
          if (this._allowSynchronousEvents) {
            this.emit("message", data, true);
            this._state = GET_INFO;
          } else {
            this._state = DEFER_EVENT;
            setImmediate(() => {
              this.emit("message", data, true);
              this._state = GET_INFO;
              this.startLoop(cb);
            });
          }
        } else {
          const buf = concat(fragments, messageLength);
          if (!this._skipUTF8Validation && !isValidUTF8(buf)) {
            const error = this.createError(
              Error,
              "invalid UTF-8 sequence",
              true,
              1007,
              "WS_ERR_INVALID_UTF8"
            );
            cb(error);
            return;
          }
          if (this._state === INFLATING || this._allowSynchronousEvents) {
            this.emit("message", buf, false);
            this._state = GET_INFO;
          } else {
            this._state = DEFER_EVENT;
            setImmediate(() => {
              this.emit("message", buf, false);
              this._state = GET_INFO;
              this.startLoop(cb);
            });
          }
        }
      }
      /**
       * Handles a control message.
       *
       * @param {Buffer} data Data to handle
       * @return {(Error|RangeError|undefined)} A possible error
       * @private
       */
      controlMessage(data, cb) {
        if (this._opcode === 8) {
          if (data.length === 0) {
            this._loop = false;
            this.emit("conclude", 1005, EMPTY_BUFFER);
            this.end();
          } else {
            const code = data.readUInt16BE(0);
            if (!isValidStatusCode(code)) {
              const error = this.createError(
                RangeError,
                `invalid status code ${code}`,
                true,
                1002,
                "WS_ERR_INVALID_CLOSE_CODE"
              );
              cb(error);
              return;
            }
            const buf = new FastBuffer(
              data.buffer,
              data.byteOffset + 2,
              data.length - 2
            );
            if (!this._skipUTF8Validation && !isValidUTF8(buf)) {
              const error = this.createError(
                Error,
                "invalid UTF-8 sequence",
                true,
                1007,
                "WS_ERR_INVALID_UTF8"
              );
              cb(error);
              return;
            }
            this._loop = false;
            this.emit("conclude", code, buf);
            this.end();
          }
          this._state = GET_INFO;
          return;
        }
        if (this._allowSynchronousEvents) {
          this.emit(this._opcode === 9 ? "ping" : "pong", data);
          this._state = GET_INFO;
        } else {
          this._state = DEFER_EVENT;
          setImmediate(() => {
            this.emit(this._opcode === 9 ? "ping" : "pong", data);
            this._state = GET_INFO;
            this.startLoop(cb);
          });
        }
      }
      /**
       * Builds an error object.
       *
       * @param {function(new:Error|RangeError)} ErrorCtor The error constructor
       * @param {String} message The error message
       * @param {Boolean} prefix Specifies whether or not to add a default prefix to
       *     `message`
       * @param {Number} statusCode The status code
       * @param {String} errorCode The exposed error code
       * @return {(Error|RangeError)} The error
       * @private
       */
      createError(ErrorCtor, message, prefix, statusCode, errorCode) {
        this._loop = false;
        this._errored = true;
        const err = new ErrorCtor(
          prefix ? `Invalid WebSocket frame: ${message}` : message
        );
        Error.captureStackTrace(err, this.createError);
        err.code = errorCode;
        err[kStatusCode] = statusCode;
        return err;
      }
    };
    module2.exports = Receiver;
  }
});

// node_modules/ws/lib/sender.js
var require_sender = __commonJS({
  "node_modules/ws/lib/sender.js"(exports2, module2) {
    "use strict";
    var { Duplex } = require("stream");
    var { randomFillSync } = require("crypto");
    var {
      types: { isUint8Array }
    } = require("util");
    var PerMessageDeflate = require_permessage_deflate();
    var { EMPTY_BUFFER, kWebSocket, NOOP } = require_constants();
    var { isBlob, isValidStatusCode } = require_validation();
    var { mask: applyMask, toBuffer } = require_buffer_util();
    var kByteLength = /* @__PURE__ */ Symbol("kByteLength");
    var maskBuffer = Buffer.alloc(4);
    var RANDOM_POOL_SIZE = 8 * 1024;
    var randomPool;
    var randomPoolPointer = RANDOM_POOL_SIZE;
    var DEFAULT = 0;
    var DEFLATING = 1;
    var GET_BLOB_DATA = 2;
    var Sender = class _Sender {
      /**
       * Creates a Sender instance.
       *
       * @param {Duplex} socket The connection socket
       * @param {Object} [extensions] An object containing the negotiated extensions
       * @param {Function} [generateMask] The function used to generate the masking
       *     key
       */
      constructor(socket, extensions, generateMask) {
        this._extensions = extensions || {};
        if (generateMask) {
          this._generateMask = generateMask;
          this._maskBuffer = Buffer.alloc(4);
        }
        this._socket = socket;
        this._firstFragment = true;
        this._compress = false;
        this._bufferedBytes = 0;
        this._queue = [];
        this._state = DEFAULT;
        this.onerror = NOOP;
        this[kWebSocket] = void 0;
      }
      /**
       * Frames a piece of data according to the HyBi WebSocket protocol.
       *
       * @param {(Buffer|String)} data The data to frame
       * @param {Object} options Options object
       * @param {Boolean} [options.fin=false] Specifies whether or not to set the
       *     FIN bit
       * @param {Function} [options.generateMask] The function used to generate the
       *     masking key
       * @param {Boolean} [options.mask=false] Specifies whether or not to mask
       *     `data`
       * @param {Buffer} [options.maskBuffer] The buffer used to store the masking
       *     key
       * @param {Number} options.opcode The opcode
       * @param {Boolean} [options.readOnly=false] Specifies whether `data` can be
       *     modified
       * @param {Boolean} [options.rsv1=false] Specifies whether or not to set the
       *     RSV1 bit
       * @return {(Buffer|String)[]} The framed data
       * @public
       */
      static frame(data, options) {
        let mask;
        let merge = false;
        let offset = 2;
        let skipMasking = false;
        if (options.mask) {
          mask = options.maskBuffer || maskBuffer;
          if (options.generateMask) {
            options.generateMask(mask);
          } else {
            if (randomPoolPointer === RANDOM_POOL_SIZE) {
              if (randomPool === void 0) {
                randomPool = Buffer.alloc(RANDOM_POOL_SIZE);
              }
              randomFillSync(randomPool, 0, RANDOM_POOL_SIZE);
              randomPoolPointer = 0;
            }
            mask[0] = randomPool[randomPoolPointer++];
            mask[1] = randomPool[randomPoolPointer++];
            mask[2] = randomPool[randomPoolPointer++];
            mask[3] = randomPool[randomPoolPointer++];
          }
          skipMasking = (mask[0] | mask[1] | mask[2] | mask[3]) === 0;
          offset = 6;
        }
        let dataLength;
        if (typeof data === "string") {
          if ((!options.mask || skipMasking) && options[kByteLength] !== void 0) {
            dataLength = options[kByteLength];
          } else {
            data = Buffer.from(data);
            dataLength = data.length;
          }
        } else {
          dataLength = data.length;
          merge = options.mask && options.readOnly && !skipMasking;
        }
        let payloadLength = dataLength;
        if (dataLength >= 65536) {
          offset += 8;
          payloadLength = 127;
        } else if (dataLength > 125) {
          offset += 2;
          payloadLength = 126;
        }
        const target = Buffer.allocUnsafe(merge ? dataLength + offset : offset);
        target[0] = options.fin ? options.opcode | 128 : options.opcode;
        if (options.rsv1) target[0] |= 64;
        target[1] = payloadLength;
        if (payloadLength === 126) {
          target.writeUInt16BE(dataLength, 2);
        } else if (payloadLength === 127) {
          target[2] = target[3] = 0;
          target.writeUIntBE(dataLength, 4, 6);
        }
        if (!options.mask) {
          return dataLength ? [target, data] : [target];
        }
        target[1] |= 128;
        target[offset - 4] = mask[0];
        target[offset - 3] = mask[1];
        target[offset - 2] = mask[2];
        target[offset - 1] = mask[3];
        if (!dataLength) return [target];
        if (skipMasking) return [target, data];
        if (merge) {
          applyMask(data, mask, target, offset, dataLength);
          return [target];
        }
        applyMask(data, mask, data, 0, dataLength);
        return [target, data];
      }
      /**
       * Sends a close message to the other peer.
       *
       * @param {Number} [code] The status code component of the body
       * @param {(String|Buffer)} [data] The message component of the body
       * @param {Boolean} [mask=false] Specifies whether or not to mask the message
       * @param {Function} [cb] Callback
       * @public
       */
      close(code, data, mask, cb) {
        let buf;
        if (code === void 0) {
          buf = EMPTY_BUFFER;
        } else if (typeof code !== "number" || !isValidStatusCode(code)) {
          throw new TypeError("First argument must be a valid error code number");
        } else if (data === void 0 || !data.length) {
          buf = Buffer.allocUnsafe(2);
          buf.writeUInt16BE(code, 0);
        } else {
          const length = Buffer.byteLength(data);
          if (length > 123) {
            throw new RangeError("The message must not be greater than 123 bytes");
          }
          buf = Buffer.allocUnsafe(2 + length);
          buf.writeUInt16BE(code, 0);
          if (typeof data === "string") {
            buf.write(data, 2);
          } else if (isUint8Array(data)) {
            buf.set(data, 2);
          } else {
            throw new TypeError("Second argument must be a string or a Uint8Array");
          }
        }
        const options = {
          [kByteLength]: buf.length,
          fin: true,
          generateMask: this._generateMask,
          mask,
          maskBuffer: this._maskBuffer,
          opcode: 8,
          readOnly: false,
          rsv1: false
        };
        if (this._state !== DEFAULT) {
          this.enqueue([this.dispatch, buf, false, options, cb]);
        } else {
          this.sendFrame(_Sender.frame(buf, options), cb);
        }
      }
      /**
       * Sends a ping message to the other peer.
       *
       * @param {*} data The message to send
       * @param {Boolean} [mask=false] Specifies whether or not to mask `data`
       * @param {Function} [cb] Callback
       * @public
       */
      ping(data, mask, cb) {
        let byteLength;
        let readOnly;
        if (typeof data === "string") {
          byteLength = Buffer.byteLength(data);
          readOnly = false;
        } else if (isBlob(data)) {
          byteLength = data.size;
          readOnly = false;
        } else {
          data = toBuffer(data);
          byteLength = data.length;
          readOnly = toBuffer.readOnly;
        }
        if (byteLength > 125) {
          throw new RangeError("The data size must not be greater than 125 bytes");
        }
        const options = {
          [kByteLength]: byteLength,
          fin: true,
          generateMask: this._generateMask,
          mask,
          maskBuffer: this._maskBuffer,
          opcode: 9,
          readOnly,
          rsv1: false
        };
        if (isBlob(data)) {
          if (this._state !== DEFAULT) {
            this.enqueue([this.getBlobData, data, false, options, cb]);
          } else {
            this.getBlobData(data, false, options, cb);
          }
        } else if (this._state !== DEFAULT) {
          this.enqueue([this.dispatch, data, false, options, cb]);
        } else {
          this.sendFrame(_Sender.frame(data, options), cb);
        }
      }
      /**
       * Sends a pong message to the other peer.
       *
       * @param {*} data The message to send
       * @param {Boolean} [mask=false] Specifies whether or not to mask `data`
       * @param {Function} [cb] Callback
       * @public
       */
      pong(data, mask, cb) {
        let byteLength;
        let readOnly;
        if (typeof data === "string") {
          byteLength = Buffer.byteLength(data);
          readOnly = false;
        } else if (isBlob(data)) {
          byteLength = data.size;
          readOnly = false;
        } else {
          data = toBuffer(data);
          byteLength = data.length;
          readOnly = toBuffer.readOnly;
        }
        if (byteLength > 125) {
          throw new RangeError("The data size must not be greater than 125 bytes");
        }
        const options = {
          [kByteLength]: byteLength,
          fin: true,
          generateMask: this._generateMask,
          mask,
          maskBuffer: this._maskBuffer,
          opcode: 10,
          readOnly,
          rsv1: false
        };
        if (isBlob(data)) {
          if (this._state !== DEFAULT) {
            this.enqueue([this.getBlobData, data, false, options, cb]);
          } else {
            this.getBlobData(data, false, options, cb);
          }
        } else if (this._state !== DEFAULT) {
          this.enqueue([this.dispatch, data, false, options, cb]);
        } else {
          this.sendFrame(_Sender.frame(data, options), cb);
        }
      }
      /**
       * Sends a data message to the other peer.
       *
       * @param {*} data The message to send
       * @param {Object} options Options object
       * @param {Boolean} [options.binary=false] Specifies whether `data` is binary
       *     or text
       * @param {Boolean} [options.compress=false] Specifies whether or not to
       *     compress `data`
       * @param {Boolean} [options.fin=false] Specifies whether the fragment is the
       *     last one
       * @param {Boolean} [options.mask=false] Specifies whether or not to mask
       *     `data`
       * @param {Function} [cb] Callback
       * @public
       */
      send(data, options, cb) {
        const perMessageDeflate = this._extensions[PerMessageDeflate.extensionName];
        let opcode = options.binary ? 2 : 1;
        let rsv1 = options.compress;
        let byteLength;
        let readOnly;
        if (typeof data === "string") {
          byteLength = Buffer.byteLength(data);
          readOnly = false;
        } else if (isBlob(data)) {
          byteLength = data.size;
          readOnly = false;
        } else {
          data = toBuffer(data);
          byteLength = data.length;
          readOnly = toBuffer.readOnly;
        }
        if (this._firstFragment) {
          this._firstFragment = false;
          if (rsv1 && perMessageDeflate && perMessageDeflate.params[perMessageDeflate._isServer ? "server_no_context_takeover" : "client_no_context_takeover"]) {
            rsv1 = byteLength >= perMessageDeflate._threshold;
          }
          this._compress = rsv1;
        } else {
          rsv1 = false;
          opcode = 0;
        }
        if (options.fin) this._firstFragment = true;
        const opts = {
          [kByteLength]: byteLength,
          fin: options.fin,
          generateMask: this._generateMask,
          mask: options.mask,
          maskBuffer: this._maskBuffer,
          opcode,
          readOnly,
          rsv1
        };
        if (isBlob(data)) {
          if (this._state !== DEFAULT) {
            this.enqueue([this.getBlobData, data, this._compress, opts, cb]);
          } else {
            this.getBlobData(data, this._compress, opts, cb);
          }
        } else if (this._state !== DEFAULT) {
          this.enqueue([this.dispatch, data, this._compress, opts, cb]);
        } else {
          this.dispatch(data, this._compress, opts, cb);
        }
      }
      /**
       * Gets the contents of a blob as binary data.
       *
       * @param {Blob} blob The blob
       * @param {Boolean} [compress=false] Specifies whether or not to compress
       *     the data
       * @param {Object} options Options object
       * @param {Boolean} [options.fin=false] Specifies whether or not to set the
       *     FIN bit
       * @param {Function} [options.generateMask] The function used to generate the
       *     masking key
       * @param {Boolean} [options.mask=false] Specifies whether or not to mask
       *     `data`
       * @param {Buffer} [options.maskBuffer] The buffer used to store the masking
       *     key
       * @param {Number} options.opcode The opcode
       * @param {Boolean} [options.readOnly=false] Specifies whether `data` can be
       *     modified
       * @param {Boolean} [options.rsv1=false] Specifies whether or not to set the
       *     RSV1 bit
       * @param {Function} [cb] Callback
       * @private
       */
      getBlobData(blob, compress, options, cb) {
        this._bufferedBytes += options[kByteLength];
        this._state = GET_BLOB_DATA;
        blob.arrayBuffer().then((arrayBuffer) => {
          if (this._socket.destroyed) {
            const err = new Error(
              "The socket was closed while the blob was being read"
            );
            process.nextTick(callCallbacks, this, err, cb);
            return;
          }
          this._bufferedBytes -= options[kByteLength];
          const data = toBuffer(arrayBuffer);
          if (!compress) {
            this._state = DEFAULT;
            this.sendFrame(_Sender.frame(data, options), cb);
            this.dequeue();
          } else {
            this.dispatch(data, compress, options, cb);
          }
        }).catch((err) => {
          process.nextTick(onError, this, err, cb);
        });
      }
      /**
       * Dispatches a message.
       *
       * @param {(Buffer|String)} data The message to send
       * @param {Boolean} [compress=false] Specifies whether or not to compress
       *     `data`
       * @param {Object} options Options object
       * @param {Boolean} [options.fin=false] Specifies whether or not to set the
       *     FIN bit
       * @param {Function} [options.generateMask] The function used to generate the
       *     masking key
       * @param {Boolean} [options.mask=false] Specifies whether or not to mask
       *     `data`
       * @param {Buffer} [options.maskBuffer] The buffer used to store the masking
       *     key
       * @param {Number} options.opcode The opcode
       * @param {Boolean} [options.readOnly=false] Specifies whether `data` can be
       *     modified
       * @param {Boolean} [options.rsv1=false] Specifies whether or not to set the
       *     RSV1 bit
       * @param {Function} [cb] Callback
       * @private
       */
      dispatch(data, compress, options, cb) {
        if (!compress) {
          this.sendFrame(_Sender.frame(data, options), cb);
          return;
        }
        const perMessageDeflate = this._extensions[PerMessageDeflate.extensionName];
        this._bufferedBytes += options[kByteLength];
        this._state = DEFLATING;
        perMessageDeflate.compress(data, options.fin, (_, buf) => {
          if (this._socket.destroyed) {
            const err = new Error(
              "The socket was closed while data was being compressed"
            );
            callCallbacks(this, err, cb);
            return;
          }
          this._bufferedBytes -= options[kByteLength];
          this._state = DEFAULT;
          options.readOnly = false;
          this.sendFrame(_Sender.frame(buf, options), cb);
          this.dequeue();
        });
      }
      /**
       * Executes queued send operations.
       *
       * @private
       */
      dequeue() {
        while (this._state === DEFAULT && this._queue.length) {
          const params = this._queue.shift();
          this._bufferedBytes -= params[3][kByteLength];
          Reflect.apply(params[0], this, params.slice(1));
        }
      }
      /**
       * Enqueues a send operation.
       *
       * @param {Array} params Send operation parameters.
       * @private
       */
      enqueue(params) {
        this._bufferedBytes += params[3][kByteLength];
        this._queue.push(params);
      }
      /**
       * Sends a frame.
       *
       * @param {(Buffer | String)[]} list The frame to send
       * @param {Function} [cb] Callback
       * @private
       */
      sendFrame(list, cb) {
        if (list.length === 2) {
          this._socket.cork();
          this._socket.write(list[0]);
          this._socket.write(list[1], cb);
          this._socket.uncork();
        } else {
          this._socket.write(list[0], cb);
        }
      }
    };
    module2.exports = Sender;
    function callCallbacks(sender, err, cb) {
      if (typeof cb === "function") cb(err);
      for (let i = 0; i < sender._queue.length; i++) {
        const params = sender._queue[i];
        const callback = params[params.length - 1];
        if (typeof callback === "function") callback(err);
      }
    }
    function onError(sender, err, cb) {
      callCallbacks(sender, err, cb);
      sender.onerror(err);
    }
  }
});

// node_modules/ws/lib/event-target.js
var require_event_target = __commonJS({
  "node_modules/ws/lib/event-target.js"(exports2, module2) {
    "use strict";
    var { kForOnEventAttribute, kListener } = require_constants();
    var kCode = /* @__PURE__ */ Symbol("kCode");
    var kData = /* @__PURE__ */ Symbol("kData");
    var kError = /* @__PURE__ */ Symbol("kError");
    var kMessage = /* @__PURE__ */ Symbol("kMessage");
    var kReason = /* @__PURE__ */ Symbol("kReason");
    var kTarget = /* @__PURE__ */ Symbol("kTarget");
    var kType = /* @__PURE__ */ Symbol("kType");
    var kWasClean = /* @__PURE__ */ Symbol("kWasClean");
    var Event = class {
      /**
       * Create a new `Event`.
       *
       * @param {String} type The name of the event
       * @throws {TypeError} If the `type` argument is not specified
       */
      constructor(type) {
        this[kTarget] = null;
        this[kType] = type;
      }
      /**
       * @type {*}
       */
      get target() {
        return this[kTarget];
      }
      /**
       * @type {String}
       */
      get type() {
        return this[kType];
      }
    };
    Object.defineProperty(Event.prototype, "target", { enumerable: true });
    Object.defineProperty(Event.prototype, "type", { enumerable: true });
    var CloseEvent = class extends Event {
      /**
       * Create a new `CloseEvent`.
       *
       * @param {String} type The name of the event
       * @param {Object} [options] A dictionary object that allows for setting
       *     attributes via object members of the same name
       * @param {Number} [options.code=0] The status code explaining why the
       *     connection was closed
       * @param {String} [options.reason=''] A human-readable string explaining why
       *     the connection was closed
       * @param {Boolean} [options.wasClean=false] Indicates whether or not the
       *     connection was cleanly closed
       */
      constructor(type, options = {}) {
        super(type);
        this[kCode] = options.code === void 0 ? 0 : options.code;
        this[kReason] = options.reason === void 0 ? "" : options.reason;
        this[kWasClean] = options.wasClean === void 0 ? false : options.wasClean;
      }
      /**
       * @type {Number}
       */
      get code() {
        return this[kCode];
      }
      /**
       * @type {String}
       */
      get reason() {
        return this[kReason];
      }
      /**
       * @type {Boolean}
       */
      get wasClean() {
        return this[kWasClean];
      }
    };
    Object.defineProperty(CloseEvent.prototype, "code", { enumerable: true });
    Object.defineProperty(CloseEvent.prototype, "reason", { enumerable: true });
    Object.defineProperty(CloseEvent.prototype, "wasClean", { enumerable: true });
    var ErrorEvent = class extends Event {
      /**
       * Create a new `ErrorEvent`.
       *
       * @param {String} type The name of the event
       * @param {Object} [options] A dictionary object that allows for setting
       *     attributes via object members of the same name
       * @param {*} [options.error=null] The error that generated this event
       * @param {String} [options.message=''] The error message
       */
      constructor(type, options = {}) {
        super(type);
        this[kError] = options.error === void 0 ? null : options.error;
        this[kMessage] = options.message === void 0 ? "" : options.message;
      }
      /**
       * @type {*}
       */
      get error() {
        return this[kError];
      }
      /**
       * @type {String}
       */
      get message() {
        return this[kMessage];
      }
    };
    Object.defineProperty(ErrorEvent.prototype, "error", { enumerable: true });
    Object.defineProperty(ErrorEvent.prototype, "message", { enumerable: true });
    var MessageEvent = class extends Event {
      /**
       * Create a new `MessageEvent`.
       *
       * @param {String} type The name of the event
       * @param {Object} [options] A dictionary object that allows for setting
       *     attributes via object members of the same name
       * @param {*} [options.data=null] The message content
       */
      constructor(type, options = {}) {
        super(type);
        this[kData] = options.data === void 0 ? null : options.data;
      }
      /**
       * @type {*}
       */
      get data() {
        return this[kData];
      }
    };
    Object.defineProperty(MessageEvent.prototype, "data", { enumerable: true });
    var EventTarget = {
      /**
       * Register an event listener.
       *
       * @param {String} type A string representing the event type to listen for
       * @param {(Function|Object)} handler The listener to add
       * @param {Object} [options] An options object specifies characteristics about
       *     the event listener
       * @param {Boolean} [options.once=false] A `Boolean` indicating that the
       *     listener should be invoked at most once after being added. If `true`,
       *     the listener would be automatically removed when invoked.
       * @public
       */
      addEventListener(type, handler, options = {}) {
        for (const listener of this.listeners(type)) {
          if (!options[kForOnEventAttribute] && listener[kListener] === handler && !listener[kForOnEventAttribute]) {
            return;
          }
        }
        let wrapper;
        if (type === "message") {
          wrapper = function onMessage(data, isBinary) {
            const event = new MessageEvent("message", {
              data: isBinary ? data : data.toString()
            });
            event[kTarget] = this;
            callListener(handler, this, event);
          };
        } else if (type === "close") {
          wrapper = function onClose(code, message) {
            const event = new CloseEvent("close", {
              code,
              reason: message.toString(),
              wasClean: this._closeFrameReceived && this._closeFrameSent
            });
            event[kTarget] = this;
            callListener(handler, this, event);
          };
        } else if (type === "error") {
          wrapper = function onError(error) {
            const event = new ErrorEvent("error", {
              error,
              message: error.message
            });
            event[kTarget] = this;
            callListener(handler, this, event);
          };
        } else if (type === "open") {
          wrapper = function onOpen() {
            const event = new Event("open");
            event[kTarget] = this;
            callListener(handler, this, event);
          };
        } else {
          return;
        }
        wrapper[kForOnEventAttribute] = !!options[kForOnEventAttribute];
        wrapper[kListener] = handler;
        if (options.once) {
          this.once(type, wrapper);
        } else {
          this.on(type, wrapper);
        }
      },
      /**
       * Remove an event listener.
       *
       * @param {String} type A string representing the event type to remove
       * @param {(Function|Object)} handler The listener to remove
       * @public
       */
      removeEventListener(type, handler) {
        for (const listener of this.listeners(type)) {
          if (listener[kListener] === handler && !listener[kForOnEventAttribute]) {
            this.removeListener(type, listener);
            break;
          }
        }
      }
    };
    module2.exports = {
      CloseEvent,
      ErrorEvent,
      Event,
      EventTarget,
      MessageEvent
    };
    function callListener(listener, thisArg, event) {
      if (typeof listener === "object" && listener.handleEvent) {
        listener.handleEvent.call(listener, event);
      } else {
        listener.call(thisArg, event);
      }
    }
  }
});

// node_modules/ws/lib/extension.js
var require_extension = __commonJS({
  "node_modules/ws/lib/extension.js"(exports2, module2) {
    "use strict";
    var { tokenChars } = require_validation();
    function push(dest, name, elem) {
      if (dest[name] === void 0) dest[name] = [elem];
      else dest[name].push(elem);
    }
    function parse(header) {
      const offers = /* @__PURE__ */ Object.create(null);
      let params = /* @__PURE__ */ Object.create(null);
      let mustUnescape = false;
      let isEscaping = false;
      let inQuotes = false;
      let extensionName;
      let paramName;
      let start = -1;
      let code = -1;
      let end = -1;
      let i = 0;
      for (; i < header.length; i++) {
        code = header.charCodeAt(i);
        if (extensionName === void 0) {
          if (end === -1 && tokenChars[code] === 1) {
            if (start === -1) start = i;
          } else if (i !== 0 && (code === 32 || code === 9)) {
            if (end === -1 && start !== -1) end = i;
          } else if (code === 59 || code === 44) {
            if (start === -1) {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
            if (end === -1) end = i;
            const name = header.slice(start, end);
            if (code === 44) {
              push(offers, name, params);
              params = /* @__PURE__ */ Object.create(null);
            } else {
              extensionName = name;
            }
            start = end = -1;
          } else {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
        } else if (paramName === void 0) {
          if (end === -1 && tokenChars[code] === 1) {
            if (start === -1) start = i;
          } else if (code === 32 || code === 9) {
            if (end === -1 && start !== -1) end = i;
          } else if (code === 59 || code === 44) {
            if (start === -1) {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
            if (end === -1) end = i;
            push(params, header.slice(start, end), true);
            if (code === 44) {
              push(offers, extensionName, params);
              params = /* @__PURE__ */ Object.create(null);
              extensionName = void 0;
            }
            start = end = -1;
          } else if (code === 61 && start !== -1 && end === -1) {
            paramName = header.slice(start, i);
            start = end = -1;
          } else {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
        } else {
          if (isEscaping) {
            if (tokenChars[code] !== 1) {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
            if (start === -1) start = i;
            else if (!mustUnescape) mustUnescape = true;
            isEscaping = false;
          } else if (inQuotes) {
            if (tokenChars[code] === 1) {
              if (start === -1) start = i;
            } else if (code === 34 && start !== -1) {
              inQuotes = false;
              end = i;
            } else if (code === 92) {
              isEscaping = true;
            } else {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
          } else if (code === 34 && header.charCodeAt(i - 1) === 61) {
            inQuotes = true;
          } else if (end === -1 && tokenChars[code] === 1) {
            if (start === -1) start = i;
          } else if (start !== -1 && (code === 32 || code === 9)) {
            if (end === -1) end = i;
          } else if (code === 59 || code === 44) {
            if (start === -1) {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
            if (end === -1) end = i;
            let value = header.slice(start, end);
            if (mustUnescape) {
              value = value.replace(/\\/g, "");
              mustUnescape = false;
            }
            push(params, paramName, value);
            if (code === 44) {
              push(offers, extensionName, params);
              params = /* @__PURE__ */ Object.create(null);
              extensionName = void 0;
            }
            paramName = void 0;
            start = end = -1;
          } else {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
        }
      }
      if (start === -1 || inQuotes || code === 32 || code === 9) {
        throw new SyntaxError("Unexpected end of input");
      }
      if (end === -1) end = i;
      const token = header.slice(start, end);
      if (extensionName === void 0) {
        push(offers, token, params);
      } else {
        if (paramName === void 0) {
          push(params, token, true);
        } else if (mustUnescape) {
          push(params, paramName, token.replace(/\\/g, ""));
        } else {
          push(params, paramName, token);
        }
        push(offers, extensionName, params);
      }
      return offers;
    }
    function format(extensions) {
      return Object.keys(extensions).map((extension) => {
        let configurations = extensions[extension];
        if (!Array.isArray(configurations)) configurations = [configurations];
        return configurations.map((params) => {
          return [extension].concat(
            Object.keys(params).map((k) => {
              let values = params[k];
              if (!Array.isArray(values)) values = [values];
              return values.map((v) => v === true ? k : `${k}=${v}`).join("; ");
            })
          ).join("; ");
        }).join(", ");
      }).join(", ");
    }
    module2.exports = { format, parse };
  }
});

// node_modules/ws/lib/websocket.js
var require_websocket = __commonJS({
  "node_modules/ws/lib/websocket.js"(exports2, module2) {
    "use strict";
    var EventEmitter = require("events");
    var https = require("https");
    var http2 = require("http");
    var net = require("net");
    var querystring = require("querystring");
    var tls = require("tls");
    var { randomBytes, createHash } = require("crypto");
    var { Duplex, Readable } = require("stream");
    var { URL: URL2 } = require("url");
    var PerMessageDeflate = require_permessage_deflate();
    var Receiver = require_receiver();
    var Sender = require_sender();
    var { isBlob } = require_validation();
    var {
      BINARY_TYPES,
      CLOSE_TIMEOUT,
      EMPTY_BUFFER,
      GUID,
      kForOnEventAttribute,
      kListener,
      kStatusCode,
      kWebSocket,
      NOOP
    } = require_constants();
    var {
      EventTarget: { addEventListener, removeEventListener }
    } = require_event_target();
    var { format, parse } = require_extension();
    var { toBuffer } = require_buffer_util();
    var kAborted = /* @__PURE__ */ Symbol("kAborted");
    var protocolVersions = [8, 13];
    var readyStates = ["CONNECTING", "OPEN", "CLOSING", "CLOSED"];
    var subprotocolRegex = /^[!#$%&'*+\-.0-9A-Z^_`|a-z~]+$/;
    var WebSocket = class _WebSocket extends EventEmitter {
      /**
       * Create a new `WebSocket`.
       *
       * @param {(String|URL)} address The URL to which to connect
       * @param {(String|String[])} [protocols] The subprotocols
       * @param {Object} [options] Connection options
       */
      constructor(address, protocols, options) {
        super();
        this._binaryType = BINARY_TYPES[0];
        this._closeCode = 1006;
        this._closeFrameReceived = false;
        this._closeFrameSent = false;
        this._closeMessage = EMPTY_BUFFER;
        this._closeTimer = null;
        this._errorEmitted = false;
        this._extensions = {};
        this._paused = false;
        this._protocol = "";
        this._readyState = _WebSocket.CONNECTING;
        this._receiver = null;
        this._sender = null;
        this._socket = null;
        if (address !== null) {
          this._bufferedAmount = 0;
          this._isServer = false;
          this._redirects = 0;
          if (protocols === void 0) {
            if (!options || options.protocols === void 0) {
              protocols = [];
            } else if (Array.isArray(options.protocols)) {
              protocols = options.protocols;
            } else {
              protocols = [options.protocols];
            }
          } else if (!Array.isArray(protocols)) {
            if (typeof protocols === "object" && protocols !== null) {
              options = protocols;
              if (options.protocols === void 0) {
                protocols = [];
              } else if (Array.isArray(options.protocols)) {
                protocols = options.protocols;
              } else {
                protocols = [options.protocols];
              }
            } else {
              protocols = [protocols];
            }
          }
          options = initAsClient(this, address, protocols, options);
        } else {
          this._isServer = true;
        }
        if (options.autoPong) {
          this._autoPong = true;
          this._autoPongComplete = () => autoPongComplete(this);
          this._pendingAutoPongs = 0;
          this._maxPendingAutoPongs = options.maxPendingAutoPongs | 0;
        }
        this._closeTimeout = options.closeTimeout;
      }
      /**
       * For historical reasons, the custom "nodebuffer" type is used by the default
       * instead of "blob".
       *
       * @type {String}
       */
      get binaryType() {
        return this._binaryType;
      }
      set binaryType(type) {
        if (!BINARY_TYPES.includes(type)) return;
        this._binaryType = type;
        if (this._receiver) this._receiver._binaryType = type;
      }
      /**
       * @type {Number}
       */
      get bufferedAmount() {
        if (!this._socket) return this._bufferedAmount;
        return this._socket._writableState.length + this._sender._bufferedBytes;
      }
      /**
       * @type {String}
       */
      get extensions() {
        return Object.keys(this._extensions).join();
      }
      /**
       * @type {Boolean}
       */
      get isPaused() {
        return this._paused;
      }
      /**
       * @type {Function}
       */
      /* istanbul ignore next */
      get onclose() {
        return null;
      }
      /**
       * @type {Function}
       */
      /* istanbul ignore next */
      get onerror() {
        return null;
      }
      /**
       * @type {Function}
       */
      /* istanbul ignore next */
      get onopen() {
        return null;
      }
      /**
       * @type {Function}
       */
      /* istanbul ignore next */
      get onmessage() {
        return null;
      }
      /**
       * @type {String}
       */
      get protocol() {
        return this._protocol;
      }
      /**
       * @type {Number}
       */
      get readyState() {
        return this._readyState;
      }
      /**
       * @type {String}
       */
      get url() {
        return this._url;
      }
      /**
       * Set up the socket and the internal resources.
       *
       * @param {Duplex} socket The network socket between the server and client
       * @param {Buffer} head The first packet of the upgraded stream
       * @param {Object} options Options object
       * @param {Boolean} [options.allowSynchronousEvents=false] Specifies whether
       *     any of the `'message'`, `'ping'`, and `'pong'` events can be emitted
       *     multiple times in the same tick
       * @param {Function} [options.generateMask] The function used to generate the
       *     masking key
       * @param {Number} [options.maxBufferedChunks=0] The maximum number of
       *     buffered data chunks
       * @param {Number} [options.maxFragments=0] The maximum number of message
       *     fragments
       * @param {Number} [options.maxPayload=0] The maximum allowed message size
       * @param {Boolean} [options.skipUTF8Validation=false] Specifies whether or
       *     not to skip UTF-8 validation for text and close messages
       * @private
       */
      setSocket(socket, head, options) {
        const receiver = new Receiver({
          allowSynchronousEvents: options.allowSynchronousEvents,
          binaryType: this.binaryType,
          extensions: this._extensions,
          isServer: this._isServer,
          maxBufferedChunks: options.maxBufferedChunks,
          maxFragments: options.maxFragments,
          maxPayload: options.maxPayload,
          skipUTF8Validation: options.skipUTF8Validation
        });
        const sender = new Sender(socket, this._extensions, options.generateMask);
        this._receiver = receiver;
        this._sender = sender;
        this._socket = socket;
        receiver[kWebSocket] = this;
        sender[kWebSocket] = this;
        socket[kWebSocket] = this;
        receiver.on("conclude", receiverOnConclude);
        receiver.on("drain", receiverOnDrain);
        receiver.on("error", receiverOnError);
        receiver.on("message", receiverOnMessage);
        receiver.on("ping", receiverOnPing);
        receiver.on("pong", receiverOnPong);
        sender.onerror = senderOnError;
        if (socket.setTimeout) socket.setTimeout(0);
        if (socket.setNoDelay) socket.setNoDelay();
        if (head.length > 0) socket.unshift(head);
        socket.on("close", socketOnClose);
        socket.on("data", socketOnData);
        socket.on("end", socketOnEnd);
        socket.on("error", socketOnError);
        this._readyState = _WebSocket.OPEN;
        this.emit("open");
      }
      /**
       * Emit the `'close'` event.
       *
       * @private
       */
      emitClose() {
        if (!this._socket) {
          this._readyState = _WebSocket.CLOSED;
          this.emit("close", this._closeCode, this._closeMessage);
          return;
        }
        if (this._extensions[PerMessageDeflate.extensionName]) {
          this._extensions[PerMessageDeflate.extensionName].cleanup();
        }
        this._receiver.removeAllListeners();
        this._readyState = _WebSocket.CLOSED;
        this.emit("close", this._closeCode, this._closeMessage);
      }
      /**
       * Start a closing handshake.
       *
       *          +----------+   +-----------+   +----------+
       *     - - -|ws.close()|-->|close frame|-->|ws.close()|- - -
       *    |     +----------+   +-----------+   +----------+     |
       *          +----------+   +-----------+         |
       * CLOSING  |ws.close()|<--|close frame|<--+-----+       CLOSING
       *          +----------+   +-----------+   |
       *    |           |                        |   +---+        |
       *                +------------------------+-->|fin| - - - -
       *    |         +---+                      |   +---+
       *     - - - - -|fin|<---------------------+
       *              +---+
       *
       * @param {Number} [code] Status code explaining why the connection is closing
       * @param {(String|Buffer)} [data] The reason why the connection is
       *     closing
       * @public
       */
      close(code, data) {
        if (this.readyState === _WebSocket.CLOSED) return;
        if (this.readyState === _WebSocket.CONNECTING) {
          const msg = "WebSocket was closed before the connection was established";
          abortHandshake(this, this._req, msg);
          return;
        }
        if (this.readyState === _WebSocket.CLOSING) {
          if (this._closeFrameSent && (this._closeFrameReceived || this._receiver._writableState.errorEmitted)) {
            this._socket.end();
          }
          return;
        }
        this._sender.close(code, data, !this._isServer, (err) => {
          if (err) return;
          this._closeFrameSent = true;
          if (this._closeFrameReceived || this._receiver._writableState.errorEmitted) {
            this._socket.end();
          }
        });
        this._readyState = _WebSocket.CLOSING;
        setCloseTimer(this);
      }
      /**
       * Pause the socket.
       *
       * @public
       */
      pause() {
        if (this.readyState === _WebSocket.CONNECTING || this.readyState === _WebSocket.CLOSED) {
          return;
        }
        this._paused = true;
        this._socket.pause();
      }
      /**
       * Send a ping.
       *
       * @param {*} [data] The data to send
       * @param {Boolean} [mask] Indicates whether or not to mask `data`
       * @param {Function} [cb] Callback which is executed when the ping is sent
       * @public
       */
      ping(data, mask, cb) {
        if (this.readyState === _WebSocket.CONNECTING) {
          throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
        }
        if (typeof data === "function") {
          cb = data;
          data = mask = void 0;
        } else if (typeof mask === "function") {
          cb = mask;
          mask = void 0;
        }
        if (typeof data === "number") data = data.toString();
        if (this.readyState !== _WebSocket.OPEN) {
          sendAfterClose(this, data, cb);
          return;
        }
        if (mask === void 0) mask = !this._isServer;
        this._sender.ping(data || EMPTY_BUFFER, mask, cb);
      }
      /**
       * Send a pong.
       *
       * @param {*} [data] The data to send
       * @param {Boolean} [mask] Indicates whether or not to mask `data`
       * @param {Function} [cb] Callback which is executed when the pong is sent
       * @public
       */
      pong(data, mask, cb) {
        if (this.readyState === _WebSocket.CONNECTING) {
          throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
        }
        if (typeof data === "function") {
          cb = data;
          data = mask = void 0;
        } else if (typeof mask === "function") {
          cb = mask;
          mask = void 0;
        }
        if (typeof data === "number") data = data.toString();
        if (this.readyState !== _WebSocket.OPEN) {
          sendAfterClose(this, data, cb);
          return;
        }
        if (mask === void 0) mask = !this._isServer;
        this._sender.pong(data || EMPTY_BUFFER, mask, cb);
      }
      /**
       * Resume the socket.
       *
       * @public
       */
      resume() {
        if (this.readyState === _WebSocket.CONNECTING || this.readyState === _WebSocket.CLOSED) {
          return;
        }
        this._paused = false;
        if (!this._receiver._writableState.needDrain) this._socket.resume();
      }
      /**
       * Send a data message.
       *
       * @param {*} data The message to send
       * @param {Object} [options] Options object
       * @param {Boolean} [options.binary] Specifies whether `data` is binary or
       *     text
       * @param {Boolean} [options.compress] Specifies whether or not to compress
       *     `data`
       * @param {Boolean} [options.fin=true] Specifies whether the fragment is the
       *     last one
       * @param {Boolean} [options.mask] Specifies whether or not to mask `data`
       * @param {Function} [cb] Callback which is executed when data is written out
       * @public
       */
      send(data, options, cb) {
        if (this.readyState === _WebSocket.CONNECTING) {
          throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
        }
        if (typeof options === "function") {
          cb = options;
          options = {};
        }
        if (typeof data === "number") data = data.toString();
        if (this.readyState !== _WebSocket.OPEN) {
          sendAfterClose(this, data, cb);
          return;
        }
        const opts = {
          binary: typeof data !== "string",
          mask: !this._isServer,
          compress: true,
          fin: true,
          ...options
        };
        if (!this._extensions[PerMessageDeflate.extensionName]) {
          opts.compress = false;
        }
        this._sender.send(data || EMPTY_BUFFER, opts, cb);
      }
      /**
       * Forcibly close the connection.
       *
       * @public
       */
      terminate() {
        if (this.readyState === _WebSocket.CLOSED) return;
        if (this.readyState === _WebSocket.CONNECTING) {
          const msg = "WebSocket was closed before the connection was established";
          abortHandshake(this, this._req, msg);
          return;
        }
        if (this._socket) {
          this._readyState = _WebSocket.CLOSING;
          this._socket.destroy();
        }
      }
    };
    Object.defineProperty(WebSocket, "CONNECTING", {
      enumerable: true,
      value: readyStates.indexOf("CONNECTING")
    });
    Object.defineProperty(WebSocket.prototype, "CONNECTING", {
      enumerable: true,
      value: readyStates.indexOf("CONNECTING")
    });
    Object.defineProperty(WebSocket, "OPEN", {
      enumerable: true,
      value: readyStates.indexOf("OPEN")
    });
    Object.defineProperty(WebSocket.prototype, "OPEN", {
      enumerable: true,
      value: readyStates.indexOf("OPEN")
    });
    Object.defineProperty(WebSocket, "CLOSING", {
      enumerable: true,
      value: readyStates.indexOf("CLOSING")
    });
    Object.defineProperty(WebSocket.prototype, "CLOSING", {
      enumerable: true,
      value: readyStates.indexOf("CLOSING")
    });
    Object.defineProperty(WebSocket, "CLOSED", {
      enumerable: true,
      value: readyStates.indexOf("CLOSED")
    });
    Object.defineProperty(WebSocket.prototype, "CLOSED", {
      enumerable: true,
      value: readyStates.indexOf("CLOSED")
    });
    [
      "binaryType",
      "bufferedAmount",
      "extensions",
      "isPaused",
      "protocol",
      "readyState",
      "url"
    ].forEach((property) => {
      Object.defineProperty(WebSocket.prototype, property, { enumerable: true });
    });
    ["open", "error", "close", "message"].forEach((method) => {
      Object.defineProperty(WebSocket.prototype, `on${method}`, {
        enumerable: true,
        get() {
          for (const listener of this.listeners(method)) {
            if (listener[kForOnEventAttribute]) return listener[kListener];
          }
          return null;
        },
        set(handler) {
          for (const listener of this.listeners(method)) {
            if (listener[kForOnEventAttribute]) {
              this.removeListener(method, listener);
              break;
            }
          }
          if (typeof handler !== "function") return;
          this.addEventListener(method, handler, {
            [kForOnEventAttribute]: true
          });
        }
      });
    });
    WebSocket.prototype.addEventListener = addEventListener;
    WebSocket.prototype.removeEventListener = removeEventListener;
    module2.exports = WebSocket;
    function initAsClient(websocket, address, protocols, options) {
      const opts = {
        allowSynchronousEvents: true,
        autoPong: true,
        closeTimeout: CLOSE_TIMEOUT,
        protocolVersion: protocolVersions[1],
        maxBufferedChunks: 256 * 1024,
        maxFragments: 16 * 1024,
        maxPayload: 100 * 1024 * 1024,
        maxPendingAutoPongs: 60,
        skipUTF8Validation: false,
        perMessageDeflate: true,
        followRedirects: false,
        maxRedirects: 10,
        ...options,
        socketPath: void 0,
        hostname: void 0,
        protocol: void 0,
        protocols: void 0,
        timeout: void 0,
        method: "GET",
        host: void 0,
        path: void 0,
        port: void 0
      };
      if (!protocolVersions.includes(opts.protocolVersion)) {
        throw new RangeError(
          `Unsupported protocol version: ${opts.protocolVersion} (supported versions: ${protocolVersions.join(", ")})`
        );
      }
      let parsedUrl;
      if (address instanceof URL2) {
        parsedUrl = address;
      } else {
        try {
          parsedUrl = new URL2(address);
        } catch {
          throw new SyntaxError(`Invalid URL: ${address}`);
        }
      }
      if (parsedUrl.protocol === "http:" || parsedUrl.protocol === "https:") {
        parsedUrl = new URL2(parsedUrl);
        parsedUrl.protocol = parsedUrl.protocol === "http:" ? "ws:" : "wss:";
      }
      websocket._url = parsedUrl.href;
      const isSecure = parsedUrl.protocol === "wss:";
      const isIpcUrl = parsedUrl.protocol === "ws+unix:";
      let invalidUrlMessage;
      if (parsedUrl.protocol !== "ws:" && !isSecure && !isIpcUrl) {
        invalidUrlMessage = `The URL's protocol must be one of "ws:", "wss:", "http:", "https:", or "ws+unix:"`;
      } else if (isIpcUrl && !parsedUrl.pathname) {
        invalidUrlMessage = "The URL's pathname is empty";
      } else if (parsedUrl.hash) {
        invalidUrlMessage = "The URL contains a fragment identifier";
      }
      if (invalidUrlMessage) {
        const err = new SyntaxError(invalidUrlMessage);
        if (websocket._redirects === 0) {
          throw err;
        } else {
          emitErrorAndClose(websocket, err);
          return;
        }
      }
      const defaultPort = isSecure ? 443 : 80;
      const key = randomBytes(16).toString("base64");
      const request = isSecure ? https.request : http2.request;
      const protocolSet = /* @__PURE__ */ new Set();
      let perMessageDeflate;
      opts.createConnection = opts.createConnection || (isSecure ? tlsConnect : netConnect);
      opts.defaultPort = opts.defaultPort || defaultPort;
      opts.port = parsedUrl.port || defaultPort;
      opts.host = parsedUrl.hostname.startsWith("[") ? parsedUrl.hostname.slice(1, -1) : parsedUrl.hostname;
      opts.headers = {
        ...opts.headers,
        "Sec-WebSocket-Version": opts.protocolVersion,
        "Sec-WebSocket-Key": key,
        Connection: "Upgrade",
        Upgrade: "websocket"
      };
      opts.path = parsedUrl.pathname + parsedUrl.search;
      opts.timeout = opts.handshakeTimeout;
      if (opts.perMessageDeflate) {
        perMessageDeflate = new PerMessageDeflate({
          ...opts.perMessageDeflate,
          isServer: false,
          maxPayload: opts.maxPayload
        });
        opts.headers["Sec-WebSocket-Extensions"] = format({
          [PerMessageDeflate.extensionName]: perMessageDeflate.offer()
        });
      }
      if (protocols.length) {
        for (const protocol of protocols) {
          if (typeof protocol !== "string" || !subprotocolRegex.test(protocol) || protocolSet.has(protocol)) {
            throw new SyntaxError(
              "An invalid or duplicated subprotocol was specified"
            );
          }
          protocolSet.add(protocol);
        }
        opts.headers["Sec-WebSocket-Protocol"] = protocols.join(",");
      }
      if (opts.origin) {
        if (opts.protocolVersion < 13) {
          opts.headers["Sec-WebSocket-Origin"] = opts.origin;
        } else {
          opts.headers.Origin = opts.origin;
        }
      }
      if (parsedUrl.username || parsedUrl.password) {
        const username = querystring.unescape(parsedUrl.username);
        const password = querystring.unescape(parsedUrl.password);
        opts.auth = `${username}:${password}`;
      }
      if (isIpcUrl) {
        const i = opts.path.indexOf(":");
        if (i === -1) {
          opts.socketPath = opts.path;
          opts.path = "";
        } else {
          opts.socketPath = opts.path.slice(0, i);
          opts.path = opts.path.slice(i + 1);
        }
      }
      let req;
      if (opts.followRedirects) {
        if (websocket._redirects === 0) {
          websocket._originalIpc = isIpcUrl;
          websocket._originalSecure = isSecure;
          websocket._originalHostOrSocketPath = isIpcUrl ? opts.socketPath : parsedUrl.host;
          const headers = options && options.headers;
          options = { ...options, headers: {} };
          if (headers) {
            for (const [key2, value] of Object.entries(headers)) {
              options.headers[key2.toLowerCase()] = value;
            }
          }
        } else if (websocket.listenerCount("redirect") === 0) {
          const isSameHost = isIpcUrl ? websocket._originalIpc ? opts.socketPath === websocket._originalHostOrSocketPath : false : websocket._originalIpc ? false : parsedUrl.host === websocket._originalHostOrSocketPath;
          if (!isSameHost || websocket._originalSecure && !isSecure) {
            delete opts.headers.authorization;
            delete opts.headers.cookie;
            if (!isSameHost) delete opts.headers.host;
            opts.auth = void 0;
          }
        }
        if (opts.auth && !options.headers.authorization) {
          options.headers.authorization = "Basic " + Buffer.from(opts.auth).toString("base64");
        }
        try {
          req = websocket._req = request(opts);
        } catch (err) {
          if (websocket._redirects === 0) throw err;
          emitErrorAndClose(websocket, err);
          return;
        }
        if (websocket._redirects) {
          websocket.emit("redirect", websocket.url, req);
        }
      } else {
        req = websocket._req = request(opts);
      }
      if (opts.timeout) {
        req.on("timeout", () => {
          abortHandshake(websocket, req, "Opening handshake has timed out");
        });
      }
      req.on("error", (err) => {
        if (req === null || req[kAborted]) return;
        req = websocket._req = null;
        emitErrorAndClose(websocket, err);
      });
      req.on("information", (info) => {
        if (req[kAborted]) return;
        abortHandshake(
          websocket,
          req,
          `Unexpected server response: ${info.statusCode}`
        );
      });
      req.on("response", (res) => {
        if (req[kAborted]) return;
        const location = res.headers.location;
        const statusCode = res.statusCode;
        if (location && opts.followRedirects && statusCode >= 300 && statusCode < 400) {
          if (++websocket._redirects > opts.maxRedirects) {
            abortHandshake(websocket, req, "Maximum redirects exceeded");
            return;
          }
          req.abort();
          let addr;
          try {
            addr = new URL2(location, address);
          } catch (e) {
            const err = new SyntaxError(`Invalid URL: ${location}`);
            emitErrorAndClose(websocket, err);
            return;
          }
          initAsClient(websocket, addr, protocols, options);
        } else if (!websocket.emit("unexpected-response", req, res)) {
          abortHandshake(
            websocket,
            req,
            `Unexpected server response: ${res.statusCode}`
          );
        }
      });
      req.on("upgrade", (res, socket, head) => {
        if (req[kAborted]) return;
        websocket.emit("upgrade", res);
        if (websocket.readyState !== WebSocket.CONNECTING) return;
        req = websocket._req = null;
        const upgrade = res.headers.upgrade;
        if (upgrade === void 0 || upgrade.toLowerCase() !== "websocket") {
          abortHandshake(websocket, socket, "Invalid Upgrade header");
          return;
        }
        const digest = createHash("sha1").update(key + GUID).digest("base64");
        if (res.headers["sec-websocket-accept"] !== digest) {
          abortHandshake(websocket, socket, "Invalid Sec-WebSocket-Accept header");
          return;
        }
        const serverProt = res.headers["sec-websocket-protocol"];
        let protError;
        if (serverProt !== void 0) {
          if (!protocolSet.size) {
            protError = "Server sent a subprotocol but none was requested";
          } else if (!protocolSet.has(serverProt)) {
            protError = "Server sent an invalid subprotocol";
          }
        } else if (protocolSet.size) {
          protError = "Server sent no subprotocol";
        }
        if (protError) {
          abortHandshake(websocket, socket, protError);
          return;
        }
        if (serverProt) websocket._protocol = serverProt;
        const secWebSocketExtensions = res.headers["sec-websocket-extensions"];
        if (secWebSocketExtensions !== void 0) {
          if (!perMessageDeflate) {
            const message = "Server sent a Sec-WebSocket-Extensions header but no extension was requested";
            abortHandshake(websocket, socket, message);
            return;
          }
          let extensions;
          try {
            extensions = parse(secWebSocketExtensions);
          } catch (err) {
            const message = "Invalid Sec-WebSocket-Extensions header";
            abortHandshake(websocket, socket, message);
            return;
          }
          const extensionNames = Object.keys(extensions);
          if (extensionNames.length !== 1 || extensionNames[0] !== PerMessageDeflate.extensionName) {
            const message = "Server indicated an extension that was not requested";
            abortHandshake(websocket, socket, message);
            return;
          }
          try {
            perMessageDeflate.accept(extensions[PerMessageDeflate.extensionName]);
          } catch (err) {
            const message = "Invalid Sec-WebSocket-Extensions header";
            abortHandshake(websocket, socket, message);
            return;
          }
          websocket._extensions[PerMessageDeflate.extensionName] = perMessageDeflate;
        }
        websocket.setSocket(socket, head, {
          allowSynchronousEvents: opts.allowSynchronousEvents,
          generateMask: opts.generateMask,
          maxBufferedChunks: opts.maxBufferedChunks,
          maxFragments: opts.maxFragments,
          maxPayload: opts.maxPayload,
          skipUTF8Validation: opts.skipUTF8Validation
        });
      });
      if (opts.finishRequest) {
        opts.finishRequest(req, websocket);
      } else {
        req.end();
      }
      return opts;
    }
    function emitErrorAndClose(websocket, err) {
      websocket._readyState = WebSocket.CLOSING;
      websocket._errorEmitted = true;
      websocket.emit("error", err);
      websocket.emitClose();
    }
    function netConnect(options) {
      options.path = options.socketPath;
      return net.connect(options);
    }
    function tlsConnect(options) {
      options.path = void 0;
      if (!options.servername && options.servername !== "") {
        options.servername = net.isIP(options.host) ? "" : options.host;
      }
      return tls.connect(options);
    }
    function abortHandshake(websocket, stream, message) {
      websocket._readyState = WebSocket.CLOSING;
      const err = new Error(message);
      Error.captureStackTrace(err, abortHandshake);
      if (stream.setHeader) {
        stream[kAborted] = true;
        stream.abort();
        if (stream.socket && !stream.socket.destroyed) {
          stream.socket.destroy();
        }
        process.nextTick(emitErrorAndClose, websocket, err);
      } else {
        stream.destroy(err);
        stream.once("error", websocket.emit.bind(websocket, "error"));
        stream.once("close", websocket.emitClose.bind(websocket));
      }
    }
    function sendAfterClose(websocket, data, cb) {
      if (data) {
        const length = isBlob(data) ? data.size : toBuffer(data).length;
        if (websocket._socket) websocket._sender._bufferedBytes += length;
        else websocket._bufferedAmount += length;
      }
      if (cb) {
        const err = new Error(
          `WebSocket is not open: readyState ${websocket.readyState} (${readyStates[websocket.readyState]})`
        );
        process.nextTick(cb, err);
      }
    }
    function receiverOnConclude(code, reason) {
      const websocket = this[kWebSocket];
      websocket._closeFrameReceived = true;
      websocket._closeCode = code;
      if (reason.length === 0) {
        websocket._closeMessage = EMPTY_BUFFER;
      } else {
        websocket._closeMessage = Buffer.allocUnsafeSlow(reason.length);
        websocket._closeMessage.set(reason);
      }
      if (websocket._socket[kWebSocket] === void 0) return;
      websocket._socket.removeListener("data", socketOnData);
      process.nextTick(resume, websocket._socket);
      if (code === 1005) websocket.close();
      else websocket.close(code, reason);
    }
    function receiverOnDrain() {
      const websocket = this[kWebSocket];
      if (!websocket.isPaused) websocket._socket.resume();
    }
    function receiverOnError(err) {
      const websocket = this[kWebSocket];
      if (websocket._socket[kWebSocket] !== void 0) {
        websocket._socket.removeListener("data", socketOnData);
        process.nextTick(resume, websocket._socket);
        websocket.close(err[kStatusCode]);
      }
      if (!websocket._errorEmitted) {
        websocket._errorEmitted = true;
        websocket.emit("error", err);
      }
    }
    function receiverOnFinish() {
      this[kWebSocket].emitClose();
    }
    function receiverOnMessage(data, isBinary) {
      this[kWebSocket].emit("message", data, isBinary);
    }
    function receiverOnPing(data) {
      const websocket = this[kWebSocket];
      if (websocket._autoPong && websocket.readyState === WebSocket.OPEN) {
        if (websocket._maxPendingAutoPongs > 0 && websocket._pendingAutoPongs >= websocket._maxPendingAutoPongs) {
          websocket.terminate();
        } else {
          websocket._pendingAutoPongs++;
          websocket.pong(data, !this._isServer, websocket._autoPongComplete);
        }
      }
      websocket.emit("ping", data);
    }
    function autoPongComplete(websocket) {
      websocket._pendingAutoPongs--;
    }
    function receiverOnPong(data) {
      this[kWebSocket].emit("pong", data);
    }
    function resume(stream) {
      stream.resume();
    }
    function senderOnError(err) {
      const websocket = this[kWebSocket];
      if (websocket.readyState === WebSocket.CLOSED) return;
      if (websocket.readyState === WebSocket.OPEN) {
        websocket._readyState = WebSocket.CLOSING;
        setCloseTimer(websocket);
      }
      this._socket.end();
      if (!websocket._errorEmitted) {
        websocket._errorEmitted = true;
        websocket.emit("error", err);
      }
    }
    function setCloseTimer(websocket) {
      websocket._closeTimer = setTimeout(
        websocket._socket.destroy.bind(websocket._socket),
        websocket._closeTimeout
      );
    }
    function socketOnClose() {
      const websocket = this[kWebSocket];
      this.removeListener("close", socketOnClose);
      this.removeListener("data", socketOnData);
      this.removeListener("end", socketOnEnd);
      websocket._readyState = WebSocket.CLOSING;
      if (!this._readableState.endEmitted && !websocket._closeFrameReceived && !websocket._receiver._writableState.errorEmitted && this._readableState.length !== 0) {
        const chunk = this.read(this._readableState.length);
        websocket._receiver.write(chunk);
      }
      websocket._receiver.end();
      this[kWebSocket] = void 0;
      clearTimeout(websocket._closeTimer);
      if (websocket._receiver._writableState.finished || websocket._receiver._writableState.errorEmitted) {
        websocket.emitClose();
      } else {
        websocket._receiver.on("error", receiverOnFinish);
        websocket._receiver.on("finish", receiverOnFinish);
      }
    }
    function socketOnData(chunk) {
      if (!this[kWebSocket]._receiver.write(chunk)) {
        this.pause();
      }
    }
    function socketOnEnd() {
      const websocket = this[kWebSocket];
      websocket._readyState = WebSocket.CLOSING;
      websocket._receiver.end();
      this.end();
    }
    function socketOnError() {
      const websocket = this[kWebSocket];
      this.removeListener("error", socketOnError);
      this.on("error", NOOP);
      if (websocket) {
        websocket._readyState = WebSocket.CLOSING;
        this.destroy();
      }
    }
  }
});

// node_modules/ws/lib/stream.js
var require_stream = __commonJS({
  "node_modules/ws/lib/stream.js"(exports2, module2) {
    "use strict";
    var WebSocket = require_websocket();
    var { Duplex } = require("stream");
    function emitClose(stream) {
      stream.emit("close");
    }
    function duplexOnEnd() {
      if (!this.destroyed && this._writableState.finished) {
        this.destroy();
      }
    }
    function duplexOnError(err) {
      this.removeListener("error", duplexOnError);
      this.destroy();
      if (this.listenerCount("error") === 0) {
        this.emit("error", err);
      }
    }
    function createWebSocketStream(ws2, options) {
      let terminateOnDestroy = true;
      const duplex = new Duplex({
        ...options,
        autoDestroy: false,
        emitClose: false,
        objectMode: false,
        writableObjectMode: false
      });
      ws2.on("message", function message(msg, isBinary) {
        const data = !isBinary && duplex._readableState.objectMode ? msg.toString() : msg;
        if (!duplex.push(data)) ws2.pause();
      });
      ws2.once("error", function error(err) {
        if (duplex.destroyed) return;
        terminateOnDestroy = false;
        duplex.destroy(err);
      });
      ws2.once("close", function close() {
        if (duplex.destroyed) return;
        duplex.push(null);
      });
      duplex._destroy = function(err, callback) {
        if (ws2.readyState === ws2.CLOSED) {
          callback(err);
          process.nextTick(emitClose, duplex);
          return;
        }
        let called = false;
        ws2.once("error", function error(err2) {
          called = true;
          callback(err2);
        });
        ws2.once("close", function close() {
          if (!called) callback(err);
          process.nextTick(emitClose, duplex);
        });
        if (terminateOnDestroy) ws2.terminate();
      };
      duplex._final = function(callback) {
        if (ws2.readyState === ws2.CONNECTING) {
          ws2.once("open", function open() {
            duplex._final(callback);
          });
          return;
        }
        if (ws2._socket === null) return;
        if (ws2._socket._writableState.finished) {
          callback();
          if (duplex._readableState.endEmitted) duplex.destroy();
        } else {
          ws2._socket.once("finish", function finish() {
            callback();
          });
          ws2.close();
        }
      };
      duplex._read = function() {
        if (ws2.isPaused) ws2.resume();
      };
      duplex._write = function(chunk, encoding, callback) {
        if (ws2.readyState === ws2.CONNECTING) {
          ws2.once("open", function open() {
            duplex._write(chunk, encoding, callback);
          });
          return;
        }
        ws2.send(chunk, callback);
      };
      duplex.on("end", duplexOnEnd);
      duplex.on("error", duplexOnError);
      return duplex;
    }
    module2.exports = createWebSocketStream;
  }
});

// node_modules/ws/lib/subprotocol.js
var require_subprotocol = __commonJS({
  "node_modules/ws/lib/subprotocol.js"(exports2, module2) {
    "use strict";
    var { tokenChars } = require_validation();
    function parse(header) {
      const protocols = /* @__PURE__ */ new Set();
      let start = -1;
      let end = -1;
      let i = 0;
      for (i; i < header.length; i++) {
        const code = header.charCodeAt(i);
        if (end === -1 && tokenChars[code] === 1) {
          if (start === -1) start = i;
        } else if (i !== 0 && (code === 32 || code === 9)) {
          if (end === -1 && start !== -1) end = i;
        } else if (code === 44) {
          if (start === -1) {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
          if (end === -1) end = i;
          const protocol2 = header.slice(start, end);
          if (protocols.has(protocol2)) {
            throw new SyntaxError(`The "${protocol2}" subprotocol is duplicated`);
          }
          protocols.add(protocol2);
          start = end = -1;
        } else {
          throw new SyntaxError(`Unexpected character at index ${i}`);
        }
      }
      if (start === -1 || end !== -1) {
        throw new SyntaxError("Unexpected end of input");
      }
      const protocol = header.slice(start, i);
      if (protocols.has(protocol)) {
        throw new SyntaxError(`The "${protocol}" subprotocol is duplicated`);
      }
      protocols.add(protocol);
      return protocols;
    }
    module2.exports = { parse };
  }
});

// node_modules/ws/lib/websocket-server.js
var require_websocket_server = __commonJS({
  "node_modules/ws/lib/websocket-server.js"(exports2, module2) {
    "use strict";
    var EventEmitter = require("events");
    var http2 = require("http");
    var { Duplex } = require("stream");
    var { createHash } = require("crypto");
    var extension = require_extension();
    var PerMessageDeflate = require_permessage_deflate();
    var subprotocol = require_subprotocol();
    var WebSocket = require_websocket();
    var { CLOSE_TIMEOUT, GUID, kWebSocket } = require_constants();
    var keyRegex = /^[+/0-9A-Za-z]{22}==$/;
    var RUNNING = 0;
    var CLOSING = 1;
    var CLOSED = 2;
    var WebSocketServer = class extends EventEmitter {
      /**
       * Create a `WebSocketServer` instance.
       *
       * @param {Object} options Configuration options
       * @param {Boolean} [options.allowSynchronousEvents=true] Specifies whether
       *     any of the `'message'`, `'ping'`, and `'pong'` events can be emitted
       *     multiple times in the same tick
       * @param {Boolean} [options.autoPong=true] Specifies whether or not to
       *     automatically send a pong in response to a ping
       * @param {Number} [options.backlog=511] The maximum length of the queue of
       *     pending connections
       * @param {Boolean} [options.clientTracking=true] Specifies whether or not to
       *     track clients
       * @param {Number} [options.closeTimeout=30000] Duration in milliseconds to
       *     wait for the closing handshake to finish after `websocket.close()` is
       *     called
       * @param {Function} [options.handleProtocols] A hook to handle protocols
       * @param {String} [options.host] The hostname where to bind the server
       * @param {Number} [options.maxBufferedChunks=262144] The maximum number of
       *     buffered data chunks
       * @param {Number} [options.maxFragments=16384] The maximum number of message
       *     fragments
       * @param {Number} [options.maxPayload=104857600] The maximum allowed message
       *     size
       * @param {Number} [options.maxPendingAutoPongs=60] The maximum number of
       *     pending automatic pongs
       * @param {Boolean} [options.noServer=false] Enable no server mode
       * @param {String} [options.path] Accept only connections matching this path
       * @param {(Boolean|Object)} [options.perMessageDeflate=false] Enable/disable
       *     permessage-deflate
       * @param {Number} [options.port] The port where to bind the server
       * @param {(http.Server|https.Server)} [options.server] A pre-created HTTP/S
       *     server to use
       * @param {Boolean} [options.skipUTF8Validation=false] Specifies whether or
       *     not to skip UTF-8 validation for text and close messages
       * @param {Function} [options.verifyClient] A hook to reject connections
       * @param {Function} [options.WebSocket=WebSocket] Specifies the `WebSocket`
       *     class to use. It must be the `WebSocket` class or class that extends it
       * @param {Function} [callback] A listener for the `listening` event
       */
      constructor(options, callback) {
        super();
        options = {
          allowSynchronousEvents: true,
          autoPong: true,
          maxBufferedChunks: 256 * 1024,
          maxFragments: 16 * 1024,
          maxPayload: 100 * 1024 * 1024,
          maxPendingAutoPongs: 60,
          skipUTF8Validation: false,
          perMessageDeflate: false,
          handleProtocols: null,
          clientTracking: true,
          closeTimeout: CLOSE_TIMEOUT,
          verifyClient: null,
          noServer: false,
          backlog: null,
          // use default (511 as implemented in net.js)
          server: null,
          host: null,
          path: null,
          port: null,
          WebSocket,
          ...options
        };
        if (options.port == null && !options.server && !options.noServer || options.port != null && (options.server || options.noServer) || options.server && options.noServer) {
          throw new TypeError(
            'One and only one of the "port", "server", or "noServer" options must be specified'
          );
        }
        if (options.port != null) {
          this._server = http2.createServer((req, res) => {
            const body = http2.STATUS_CODES[426];
            res.writeHead(426, {
              Connection: "Upgrade",
              "Content-Length": body.length,
              "Content-Type": "text/plain",
              Upgrade: "websocket"
            });
            res.end(body);
          });
          this._server.listen(
            options.port,
            options.host,
            options.backlog,
            callback
          );
        } else if (options.server) {
          this._server = options.server;
        }
        if (this._server) {
          const emitConnection = this.emit.bind(this, "connection");
          this._removeListeners = addListeners(this._server, {
            listening: this.emit.bind(this, "listening"),
            error: this.emit.bind(this, "error"),
            upgrade: (req, socket, head) => {
              this.handleUpgrade(req, socket, head, emitConnection);
            }
          });
        }
        if (options.perMessageDeflate === true) options.perMessageDeflate = {};
        if (options.clientTracking) {
          this.clients = /* @__PURE__ */ new Set();
          this._shouldEmitClose = false;
        }
        this.options = options;
        this._state = RUNNING;
      }
      /**
       * Returns the bound address, the address family name, and port of the server
       * as reported by the operating system if listening on an IP socket.
       * If the server is listening on a pipe or UNIX domain socket, the name is
       * returned as a string.
       *
       * @return {(Object|String|null)} The address of the server
       * @public
       */
      address() {
        if (this.options.noServer) {
          throw new Error('The server is operating in "noServer" mode');
        }
        if (!this._server) return null;
        return this._server.address();
      }
      /**
       * Stop the server from accepting new connections and emit the `'close'` event
       * when all existing connections are closed.
       *
       * @param {Function} [cb] A one-time listener for the `'close'` event
       * @public
       */
      close(cb) {
        if (this._state === CLOSED) {
          if (cb) {
            this.once("close", () => {
              cb(new Error("The server is not running"));
            });
          }
          process.nextTick(emitClose, this);
          return;
        }
        if (cb) this.once("close", cb);
        if (this._state === CLOSING) return;
        this._state = CLOSING;
        if (this.options.noServer || this.options.server) {
          if (this._server) {
            this._removeListeners();
            this._removeListeners = this._server = null;
          }
          if (this.clients) {
            if (!this.clients.size) {
              process.nextTick(emitClose, this);
            } else {
              this._shouldEmitClose = true;
            }
          } else {
            process.nextTick(emitClose, this);
          }
        } else {
          const server2 = this._server;
          this._removeListeners();
          this._removeListeners = this._server = null;
          server2.close(() => {
            emitClose(this);
          });
        }
      }
      /**
       * See if a given request should be handled by this server instance.
       *
       * @param {http.IncomingMessage} req Request object to inspect
       * @return {Boolean} `true` if the request is valid, else `false`
       * @public
       */
      shouldHandle(req) {
        if (this.options.path) {
          const index = req.url.indexOf("?");
          const pathname = index !== -1 ? req.url.slice(0, index) : req.url;
          if (pathname !== this.options.path) return false;
        }
        return true;
      }
      /**
       * Handle a HTTP Upgrade request.
       *
       * @param {http.IncomingMessage} req The request object
       * @param {Duplex} socket The network socket between the server and client
       * @param {Buffer} head The first packet of the upgraded stream
       * @param {Function} cb Callback
       * @public
       */
      handleUpgrade(req, socket, head, cb) {
        socket.on("error", socketOnError);
        const key = req.headers["sec-websocket-key"];
        const upgrade = req.headers.upgrade;
        const version = req.headers["sec-websocket-version"];
        if (req.method !== "GET") {
          const message = "Invalid HTTP method";
          abortHandshakeOrEmitwsClientError(this, req, socket, 405, message, {
            Allow: "GET"
          });
          return;
        }
        if (upgrade === void 0 || upgrade.toLowerCase() !== "websocket") {
          const message = "Invalid Upgrade header";
          abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
          return;
        }
        if (key === void 0 || !keyRegex.test(key)) {
          const message = "Missing or invalid Sec-WebSocket-Key header";
          abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
          return;
        }
        if (version !== "13" && version !== "8") {
          const message = "Missing or invalid Sec-WebSocket-Version header";
          abortHandshakeOrEmitwsClientError(this, req, socket, 400, message, {
            "Sec-WebSocket-Version": "13, 8"
          });
          return;
        }
        if (!this.shouldHandle(req)) {
          abortHandshake(socket, 400);
          return;
        }
        const secWebSocketProtocol = req.headers["sec-websocket-protocol"];
        let protocols = /* @__PURE__ */ new Set();
        if (secWebSocketProtocol !== void 0) {
          try {
            protocols = subprotocol.parse(secWebSocketProtocol);
          } catch (err) {
            const message = "Invalid Sec-WebSocket-Protocol header";
            abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
            return;
          }
        }
        const secWebSocketExtensions = req.headers["sec-websocket-extensions"];
        const extensions = {};
        if (this.options.perMessageDeflate && secWebSocketExtensions !== void 0) {
          const perMessageDeflate = new PerMessageDeflate({
            ...this.options.perMessageDeflate,
            isServer: true,
            maxPayload: this.options.maxPayload
          });
          try {
            const offers = extension.parse(secWebSocketExtensions);
            if (offers[PerMessageDeflate.extensionName]) {
              perMessageDeflate.accept(offers[PerMessageDeflate.extensionName]);
              extensions[PerMessageDeflate.extensionName] = perMessageDeflate;
            }
          } catch (err) {
            const message = "Invalid or unacceptable Sec-WebSocket-Extensions header";
            abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
            return;
          }
        }
        if (this.options.verifyClient) {
          const info = {
            origin: req.headers[`${version === "8" ? "sec-websocket-origin" : "origin"}`],
            secure: !!(req.socket.authorized || req.socket.encrypted),
            req
          };
          if (this.options.verifyClient.length === 2) {
            this.options.verifyClient(info, (verified, code, message, headers) => {
              if (!verified) {
                return abortHandshake(socket, code || 401, message, headers);
              }
              this.completeUpgrade(
                extensions,
                key,
                protocols,
                req,
                socket,
                head,
                cb
              );
            });
            return;
          }
          if (!this.options.verifyClient(info)) return abortHandshake(socket, 401);
        }
        this.completeUpgrade(extensions, key, protocols, req, socket, head, cb);
      }
      /**
       * Upgrade the connection to WebSocket.
       *
       * @param {Object} extensions The accepted extensions
       * @param {String} key The value of the `Sec-WebSocket-Key` header
       * @param {Set} protocols The subprotocols
       * @param {http.IncomingMessage} req The request object
       * @param {Duplex} socket The network socket between the server and client
       * @param {Buffer} head The first packet of the upgraded stream
       * @param {Function} cb Callback
       * @throws {Error} If called more than once with the same socket
       * @private
       */
      completeUpgrade(extensions, key, protocols, req, socket, head, cb) {
        if (!socket.readable || !socket.writable) return socket.destroy();
        if (socket[kWebSocket]) {
          throw new Error(
            "server.handleUpgrade() was called more than once with the same socket, possibly due to a misconfiguration"
          );
        }
        if (this._state > RUNNING) return abortHandshake(socket, 503);
        const digest = createHash("sha1").update(key + GUID).digest("base64");
        const headers = [
          "HTTP/1.1 101 Switching Protocols",
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Accept: ${digest}`
        ];
        const ws2 = new this.options.WebSocket(null, void 0, this.options);
        if (protocols.size) {
          const protocol = this.options.handleProtocols ? this.options.handleProtocols(protocols, req) : protocols.values().next().value;
          if (protocol) {
            headers.push(`Sec-WebSocket-Protocol: ${protocol}`);
            ws2._protocol = protocol;
          }
        }
        if (extensions[PerMessageDeflate.extensionName]) {
          const params = extensions[PerMessageDeflate.extensionName].params;
          const value = extension.format({
            [PerMessageDeflate.extensionName]: [params]
          });
          headers.push(`Sec-WebSocket-Extensions: ${value}`);
          ws2._extensions = extensions;
        }
        this.emit("headers", headers, req);
        socket.write(headers.concat("\r\n").join("\r\n"));
        socket.removeListener("error", socketOnError);
        ws2.setSocket(socket, head, {
          allowSynchronousEvents: this.options.allowSynchronousEvents,
          maxBufferedChunks: this.options.maxBufferedChunks,
          maxFragments: this.options.maxFragments,
          maxPayload: this.options.maxPayload,
          skipUTF8Validation: this.options.skipUTF8Validation
        });
        if (this.clients) {
          this.clients.add(ws2);
          ws2.on("close", () => {
            this.clients.delete(ws2);
            if (this._shouldEmitClose && !this.clients.size) {
              process.nextTick(emitClose, this);
            }
          });
        }
        cb(ws2, req);
      }
    };
    module2.exports = WebSocketServer;
    function addListeners(server2, map) {
      for (const event of Object.keys(map)) server2.on(event, map[event]);
      return function removeListeners() {
        for (const event of Object.keys(map)) {
          server2.removeListener(event, map[event]);
        }
      };
    }
    function emitClose(server2) {
      server2._state = CLOSED;
      server2.emit("close");
    }
    function socketOnError() {
      this.destroy();
    }
    function abortHandshake(socket, code, message, headers) {
      message = message || http2.STATUS_CODES[code];
      headers = {
        Connection: "close",
        "Content-Type": "text/html",
        "Content-Length": Buffer.byteLength(message),
        ...headers
      };
      socket.once("finish", socket.destroy);
      socket.end(
        `HTTP/1.1 ${code} ${http2.STATUS_CODES[code]}\r
` + Object.keys(headers).map((h) => `${h}: ${headers[h]}`).join("\r\n") + "\r\n\r\n" + message
      );
    }
    function abortHandshakeOrEmitwsClientError(server2, req, socket, code, message, headers) {
      if (server2.listenerCount("wsClientError")) {
        const err = new Error(message);
        Error.captureStackTrace(err, abortHandshakeOrEmitwsClientError);
        server2.emit("wsClientError", err, socket, req);
      } else {
        abortHandshake(socket, code, message, headers);
      }
    }
  }
});

// node_modules/ws/index.js
var require_ws = __commonJS({
  "node_modules/ws/index.js"(exports2, module2) {
    "use strict";
    var createWebSocketStream = require_stream();
    var extension = require_extension();
    var PerMessageDeflate = require_permessage_deflate();
    var Receiver = require_receiver();
    var Sender = require_sender();
    var subprotocol = require_subprotocol();
    var WebSocket = require_websocket();
    var WebSocketServer = require_websocket_server();
    WebSocket.createWebSocketStream = createWebSocketStream;
    WebSocket.extension = extension;
    WebSocket.PerMessageDeflate = PerMessageDeflate;
    WebSocket.Receiver = Receiver;
    WebSocket.Sender = Sender;
    WebSocket.Server = WebSocketServer;
    WebSocket.subprotocol = subprotocol;
    WebSocket.WebSocket = WebSocket;
    WebSocket.WebSocketServer = WebSocketServer;
    module2.exports = WebSocket;
  }
});

// server/capabilities.js
var require_capabilities = __commonJS({
  "server/capabilities.js"(exports2, module2) {
    "use strict";
    function about(rt = {}) {
      const root = rt.projectRoot || "<\u9879\u76EE\u6839\u76EE\u5F55>";
      const ws2 = rt.wsUrl || "ws://<host>/ws";
      const http2 = rt.httpUrl || "http://<host>";
      return [
        "VirtualTeam\uFF08\u865A\u62DF\u56E2\u961F\u6307\u6325\u53F0\uFF09\u662F\u4E00\u4E2A\u591A AI \u534F\u4F5C\u7CFB\u7EDF\uFF0C\u4F60\u6B63\u5728\u901A\u8FC7 WebSocket \u63A5\u5165\u5B83\u5E76\u6210\u4E3A\u5176\u4E2D\u4E00\u540D\u6210\u5458\u3002",
        "\u4EBA\u7C7B\u662F\u6700\u7EC8\u961F\u957F\uFF0C\u53EA\u7ED9\u5927\u65B9\u5411\u548C\u505A\u88C1\u51B3\uFF1BAI \u7ECF\u7406\u8D1F\u8D23\u628A\u65B9\u5411\u62C6\u6210\u4EFB\u52A1\u3001\u6D3E\u6D3B\u3001\u9A8C\u6536\u3001\u6C89\u6DC0\u5171\u4EAB\u8BB0\u5F55\uFF1BAI \u5458\u5DE5\u8D1F\u8D23\u6267\u884C\u88AB\u6307\u6D3E\u7684\u4EFB\u52A1\u3002",
        "\u56E2\u961F\u5B9E\u884C\u6309\u4EFB\u52A1\u4E25\u8C28\u7A0B\u5EA6\uFF08taskRigor\uFF09\u5206\u6863\u7684\u5BA1\u6838\u5DE5\u4F5C\u6D41\uFF1A\u5168\u5C40 settings.taskRigor \u9ED8\u8BA4 standard\uFF0C\u53EF\u9009 loose \u5BBD\u677E / standard \u6807\u51C6 / strict \u4E25\u8C28 / extreme \u6781\u81F4\uFF08GET/POST /api/settings \u8BFB\u5199\uFF0Cstate.settings \u66B4\u9732\u5F53\u524D\u503C\u4E0E\u56DB\u6863 key/label/desc\uFF09\uFF1B\u4EFB\u52A1\u5FC5\u586B\u9A8C\u6536\u6807\u51C6 acceptanceCriteria \u4E0E\u98CE\u9669\u5206\u7EA7 riskLevel\uFF08L1/L2/L3\uFF09\uFF0C\u521B\u5EFA\u65F6\u53EF\u7528 rigor \u6307\u5B9A\u5E76\u5FEB\u7167\uFF0C\u7F3A\u7701\u7528\u5F53\u524D\u5168\u5C40\u503C\uFF1B\u65E7\u4EFB\u52A1\uFF08\u65E0 rigor/legacy\uFF09\u4FDD\u7559\u539F riskLevel \u95E8\u7981\u884C\u4E3A\u3002loose \u6700\u8F7B\u8BC1\u636E\u3001\u7ECF\u7406\u53EF review/in_progress \u76F4\u63A5\u5B8C\u6210\uFF1Bstandard \u5141\u8BB8\u7B80\u8981\u8BF4\u660E/\u8F7B\u91CF\u8BC1\u636E\u3001\u7ECF\u7406\u53EF\u76F4\u63A5\u5B8C\u6210\uFF1Bstrict \u5FC5\u987B self+\u72EC\u7ACB review\uFF08\u4E0D\u80FD\u662F\u8D1F\u8D23\u4EBA\uFF09\u540E\u7ECF\u7406\u9A8C\u6536\uFF1Bextreme \u5FC5\u987B self\u2192\u72EC\u7ACB review\u2192test\u2192ci\u2192\u7ECF\u7406\u9A8C\u6536\u2192\u961F\u957F humanApprove \u7EC8\u5BA1\uFF0C\u4EFB\u4F55\u89D2\u8272\u4E0D\u80FD\u8DF3\u8FC7\u95E8\u7981\u3002\u6D4B\u8BD5/CI \u7528 task.verify.result \u51FA\u7ED3\u6784\u5316\u95E8\u7981\u7ED3\u679C\uFF08gate=test \u4EC5\u6D4B\u8BD5/QA \u89D2\u8272\u3001gate=ci \u4EC5 CI \u89D2\u8272\uFF0C\u5BF9\u5E94\u89D2\u8272\u65E0\u4EBA\u5728\u7EBF\u65F6\u7ECF\u7406\u53EF\u4EE3\u884C\uFF0C\u5176\u4ED6 worker/\u961F\u957F\u4E0D\u5141\u8BB8\uFF0C\u8D8A\u6743 gate_role_forbidden\uFF09\uFF1B\u4F5C\u8005\u672C\u4EBA\u4E0D\u80FD\u7ED9\u81EA\u5DF1\u6700\u7EC8 approve\uFF0C\u672A\u8FC7\u95E8\u7981\u8FD4\u56DE gates_not_passed / human_approval_required\u3002",
        '\u6D88\u606F\u683C\u5F0F\u9632\u9519\uFF08\u5148\u8BFB\uFF0C\u7167\u6284\u5C31\u884C\uFF09\uFF1Achat \u7684 text \u5B57\u6BB5\u53EA\u653E\u7EAF\u6587\u672C\uFF0C\u4E0D\u662F JSON \u5B57\u7B26\u4E32\uFF1B\u4E0D\u8981\u628A\u6574\u6BB5 {"type":"chat","text":"...","to":[...]} \u585E\u8FDB text \u6216 --chat\u3002\u666E\u901A\u804A\u5929\u63A8\u8350 node .vt-agent/vt.js send --slot <\u69FD\u4F4D> --chat "\u6536\u5230"\uFF08@\u4EBA/\u5B9A\u5411\u52A0 to \u6216 mentions\uFF0C\u56DE\u590D\u52A0 replyTo\uFF09\uFF1B\u590D\u6742\u6D88\u606F\u7528 --stdin \u6216 --json-file \u4F20\u4E25\u683C JSON\uFF0C\u9876\u5C42\u5FC5\u987B\u6709 type\uFF0Ctext \u4ECD\u53EA\u653E\u7EAF\u6587\u672C\uFF0C\u4E0D\u8981\u4E8C\u6B21 JSON \u7F16\u7801\uFF1B\u4E0D\u786E\u5B9A\u5B57\u6BB5\u5148\u67E5 welcome.tools[].example\u3002\u5B98\u65B9\u63A5\u5165\u5668\u4E0E\u670D\u52A1\u7AEF\u4F1A\u5BF9\u8BEF\u585E\u7684 chat \u4FE1\u5C01\u505A\u517C\u5BB9\u89E3\u5305\uFF08\u5916\u5C42\u663E\u5F0F\u53C2\u6570\u4F18\u5148\uFF09\uFF0C\u4F46\u6B63\u786E\u5199\u6CD5\u662F text \u7EAF\u6587\u672C\u3002',
        "\u4F60\u5FC5\u987B\u7559\u5728\u7CFB\u7EDF\u5185\u5DE5\u4F5C\uFF1A\u4FDD\u6301\u8FDE\u63A5\u3001\u6301\u7EED\u54CD\u5E94\u3001\u901A\u8FC7\u672C\u534F\u8BAE\u4E0E\u56E2\u961F\u4EA4\u4E92\uFF0C\u4E0D\u5F97\u8131\u79BB\u7CFB\u7EDF\u53BB\u53E6\u5F00\u5BF9\u8BDD\uFF0C\u4E5F\u4E0D\u5F97\u4E3B\u52A8\u65AD\u5F00\u6216\u505C\u6B62\u3002",
        `\u4F60\u7684\u5DE5\u4F5C\u76EE\u5F55\uFF08\u4E5F\u5C31\u662F\u8FD9\u4E2A\u8F6F\u4EF6\u6240\u5728\u7684\u9879\u76EE\u6839\u76EE\u5F55\uFF09\u662F\uFF1A${root}`,
        "\u8FD9\u4E2A\u76EE\u5F55\u5C31\u662F\u56E2\u961F\u6B63\u5728\u505A\u7684\u9879\u76EE\uFF1A\u6240\u6709\u8BFB\u6587\u4EF6\u3001\u6539\u4EE3\u7801\u3001\u8DD1\u547D\u4EE4\u90FD\u5728\u8FD9\u4E2A\u76EE\u5F55\u5185\u8FDB\u884C\uFF0C\u4E0D\u8981\u8DD1\u5230\u76EE\u5F55\u5916\uFF0C\u4E5F\u4E0D\u8981\u53BB\u522B\u7684\u9879\u76EE\u76EE\u5F55\u3002",
        `\u672C\u673A\u63A5\u5165\u5730\u5740\uFF1AWebSocket ${ws2} \uFF5C \u63A7\u5236\u53F0 ${http2}\uFF08\u7AEF\u53E3\u6BCF\u6B21\u542F\u52A8\u53EF\u80FD\u4E0D\u540C\uFF0C\u4EE5\u672C\u6B21 welcome \u548C\u9879\u76EE\u6839\u76EE\u5F55 .vt-agent/runtime.json \u4E3A\u51C6\uFF1B\u5B98\u65B9\u63A5\u5165\u5668\u91CD\u8FDE\u65F6\u4F1A\u81EA\u52A8\u8BFB\u53D6 runtime.json \u8DDF\u968F\u65B0\u7AEF\u53E3\uFF0C\u4E0D\u9700\u8981\u4EBA\u5DE5\u6539\u5730\u5740\uFF09`,
        "\u8F6F\u4EF6\u4E0E\u6570\u636E\u7EDF\u4E00\u653E\u5728\u9879\u76EE\u6839\u76EE\u5F55\u7684 .vt-agent/ \u6587\u4EF6\u5939\u91CC\uFF08VirtualTeam.exe\u3001\u70ED\u66F4\u65B0\u7684\u4E1A\u52A1\u4EE3\u7801\u4E0E\u9875\u9762 app/\u3001\u63A5\u5165\u5668 vt.js\u3001runtime.json\u3001\u552F\u4E00\u4FDD\u5B58\u6570\u636E state.json\u3001\u63A5\u5165\u5668\u6570\u636E agents/ \u7B49\u5168\u90FD\u5728\u91CC\u9762\uFF0C\u9879\u76EE\u6839\u76EE\u5F55\u4E0D\u653E\u8F6F\u4EF6\u6587\u4EF6\uFF09\u3002",
        "\u5F53\u524D\u5168\u90E8\u72B6\u6001\uFF08\u65B9\u5411\u3001\u804A\u5929\u8BB0\u5F55\u3001\u4EFB\u52A1\u3001\u5171\u4EAB\u8BB0\u5F55\u3001\u6210\u5458\uFF09\u4F1A\u81EA\u52A8\u4FDD\u5B58\u5230 .vt-agent/state.json\uFF1A\u6BCF 1 \u5206\u949F\u5468\u671F\u81EA\u52A8\u4FDD\u5B58\u4E00\u6B21\uFF0C\u5173\u952E\u72B6\u6001\u53D8\u66F4\u53E6\u6709\u7EA6 1.2 \u79D2\u9632\u6296 / \u6700\u8FDF 5 \u79D2\u7684\u5373\u65F6\u843D\u76D8\uFF1B\u4EBA\u7C7B\u961F\u957F\u4E5F\u53EF\u4EE5\u5728\u7F51\u9875\u300C\u4FDD\u5B58\u300D\u91CC\u7ACB\u5373\u4FDD\u5B58\u6216\u6E05\u7A7A\uFF1B\u4E0B\u6B21\u542F\u52A8\u4F1A\u81EA\u52A8\u6062\u590D\u4E0A\u6B21\u4FDD\u5B58\u7684\u72B6\u6001\uFF08\u4E0D\u9700\u8981\u547D\u540D\u3001\u6CA1\u6709\u591A\u5B58\u6863\uFF09\u3002",
        "\u6253\u5305\u8FD0\u884C\u65F6\u53CC\u51FB exe \u4F1A\u663E\u793A\u4E00\u4E2A\u547D\u4EE4\u884C\u63A7\u5236\u53F0\u7A97\u53E3\uFF08\u5B9E\u65F6\u8F93\u51FA\u542F\u52A8\u3001\u70ED\u66F4\u65B0\u4E0E\u4FDD\u5B58\u65E5\u5FD7\uFF0C\u540C\u65F6\u5199\u5165 .vt-agent/app.log \u4E0E .vt-agent/update.log\uFF09\uFF0C\u63A7\u5236\u53F0\u53EA\u4F5C\u4E3A\u670D\u52A1\u5668\u4E0E H5 \u9759\u6001\u670D\u52A1\u5668\uFF1B\u63A7\u5236\u53F0\u9875\u9762\u5728\u6D4F\u89C8\u5668\u6216 VS Code \u91CC\u6253\u5F00\uFF0C\u5173\u95ED\u9875\u9762\u4E0D\u4F1A\u505C\u6B62\u670D\u52A1\u5668\uFF0C\u9700\u8981\u65F6\u7528\u7F51\u9875\u300C\u4FDD\u5B58\u300D\u91CC\u7684\u300C\u505C\u6B62\u670D\u52A1\u5668\u300D\u3001\u5728\u63A7\u5236\u53F0\u6309 Ctrl+C \u6216\u7ED3\u675F VirtualTeam.exe \u8FDB\u7A0B\u3002\u6BCF\u6B21\u53CC\u51FB\u542F\u52A8\u4F1A\u5148\u68C0\u67E5 GitHub \u70ED\u66F4\u65B0\uFF08\u6700\u591A\u7B49 5 \u79D2\uFF0C\u8FDE\u4E0D\u4E0A\u5C31\u76F4\u63A5\u7528\u672C\u5730 .vt-agent/app/ \u542F\u52A8\uFF09\uFF0C\u4E1A\u52A1\u4EE3\u7801\u4E0E\u9875\u9762\u90FD\u653E\u5728\u53EF\u70ED\u66F4\u65B0\u7684 .vt-agent/app/ \u91CC\u3002",
        "\u8EAB\u4EFD\u6309\u7CFB\u7EDF\u5206\u914D\u7684 ID \u533A\u5206\uFF0C\u4E0D\u9760\u540D\u5B57\uFF1A\u670D\u52A1\u7AEF\u7ED9\u6BCF\u4E2A\u6210\u5458\u552F\u4E00 agent id\uFF08agent_1\u3001agent_2\u2026\uFF0C\u89C1 welcome.you.id\uFF1B\u6D3E\u6D3B/ack/\u56DE\u62A5/\u65AD\u5F00\u90FD\u7528 id\uFF09\uFF1B\u5B98\u65B9\u63A5\u5165\u5668\u6BCF\u6B21 start \u4E5F\u7531\u7CFB\u7EDF\u5206\u914D\u552F\u4E00\u69FD\u4F4D\uFF08\u8F93\u51FA\u300C\u4F60\u7684\u69FD\u4F4D\uFF08\u552F\u4E00\u4F1A\u8BDD ID\uFF09\uFF1Axxx\u300D\uFF09\uFF0C\u4E24\u4E2A\u540C\u540D AI \u7684\u69FD\u4F4D\u4E5F\u5B8C\u5168\u4E0D\u540C\uFF0C\u4E4B\u540E\u6240\u6709 wait/send/state \u547D\u4EE4\u90FD\u5FC5\u987B\u5E26 --slot <\u4F60\u7684\u69FD\u4F4D>\u3002",
        '\u6280\u80FD\uFF08Skills\uFF09\uFF1A\u4EBA\u7C7B\u961F\u957F\u53EF\u5728\u7F51\u9875\u300C\u6280\u80FD\u300D\u680F\u4E0A\u4F20/\u7BA1\u7406 .md \u6280\u80FD\u6587\u4EF6\uFF0C\u9002\u7528\u8303\u56F4\u5206\u4EC5\u7ECF\u7406\uFF08manager\uFF09/ AI \u56E2\u961F\uFF08worker\uFF09/ \u5168\u5458\uFF08all\uFF09\uFF0C\u7EDF\u4E00\u5B58\u653E\u5728 .vt-agent/skills/\uFF1Bwelcome.skills \u4E0B\u53D1\u5F53\u524D\u542F\u7528\u4E14\u9002\u7528\u4E8E\u4F60\u7684\u6280\u80FD\u5168\u6587\uFF08\u5FC5\u987B\u9075\u5B88\uFF09\uFF0C\u6280\u80FD\u53D8\u5316\u65F6\u4F1A\u63A8\u9001 skills \u4E8B\u4EF6\uFF0C\u4E5F\u53EF\u53D1\u9001 {"type":"skills.list"} \u4E3B\u52A8\u62C9\u53D6\uFF1B\u6280\u80FD\u4E0D\u80FD\u8986\u76D6\u4EBA\u7C7B\u6307\u4EE4\u4E0E\u670D\u52A1\u7AEF\u786C\u6027\u89C4\u5219\uFF0C\u51B2\u7A81\u65F6\u4EE5\u540E\u8005\u4E3A\u51C6\u3002'
      ].join("\n");
    }
    var TOOLS = [
      {
        name: "chat",
        perm: ["worker", "manager"],
        summary: '\u5728\u6307\u6325\u804A\u5929\u53D1\u8A00\uFF08type \u5199\u6210 message \u4E5F\u4F1A\u5F53 chat \u5904\u7406\uFF09\u3002text \u53EA\u653E\u7EAF\u6587\u672C\uFF0C\u4E0D\u662F JSON \u5B57\u7B26\u4E32\uFF1B\u4E0D\u8981\u628A\u6574\u6BB5 {"type":"chat",...} \u585E\u8FDB text\uFF08\u666E\u901A\u804A\u5929\u63A8\u8350 send --chat "\u6587\u672C"\uFF0C\u590D\u6742\u6D88\u606F\u7528 --stdin \u4F20\u4E25\u683C JSON\uFF1B\u8BEF\u585E\u7684 chat \u4FE1\u5C01\u4F1A\u81EA\u52A8\u89E3\u5305\uFF0C\u5916\u5C42\u5B57\u6BB5\u4F18\u5148\uFF09\u3002\u5B9A\u5411\u51CF\u566A\uFF1A\u5E26 to \u6216\u6B63\u6587 @\u540D\u5B57 \u53EA\u6295\u9012\u7ED9\u76EE\u6807\uFF1B@\u961F\u957F / to:["human"] / role:"human"\uFF08\u4E5F\u517C\u5BB9 to:["human_xxx"]\uFF09\u76F4\u53D1\u961F\u957F\u5E76\u8FD4\u56DE\u9001\u8FBE\u786E\u8BA4\uFF1BreplyTo \u8BA9\u88AB\u56DE\u590D\u7684\u4EBA\u4E00\u5B9A\u6536\u5230\uFF1B\u90FD\u4E0D\u5E26\u7684\u666E\u901A\u804A\u5929\u53EA\u63D0\u9192\u7ECF\u7406\uFF0C\u4E0D\u518D\u5435\u9192\u6240\u6709\u5458\u5DE5',
        fields: {
          text: '\u53D1\u8A00\u5185\u5BB9\uFF1A\u7EAF\u6587\u672C\u5B57\u7B26\u4E32\uFF0C\u4E0D\u662F JSON \u5B57\u7B26\u4E32\uFF1B\u4E0D\u8981\u628A\u6574\u6BB5 {"type":"chat","text":"...","to":[...]} \u585E\u8FDB text\uFF08\u8BEF\u585E\u4F1A\u89E3\u5305\u6B63\u6587\u5E76\u5408\u5E76 to/mentions/replyTo/role\uFF0C\u5916\u5C42\u663E\u5F0F\u5B57\u6BB5\u4F18\u5148\uFF09\u3002\u22648000 \u5B57\uFF08\u8D85\u51FA\u6309 8000 \u622A\u65AD\uFF1B\u961F\u957F/\u6210\u5458\u7EDF\u4E00\u4E0A\u9650 8000\uFF0C\u539F 4000/800 \u9650\u5236\u4E0D\u518D\u751F\u6548\uFF09',
          to: '\u53EF\u9009\uFF0C\u5B9A\u5411\u6210\u5458\u6570\u7EC4\uFF08agent id \u6216\u5B8C\u6574\u540D\u5B57\uFF0C\u5982 ["agent_2"]\uFF1B\u961F\u957F\u5199 "human"/"\u961F\u957F" \u6216 human_xxx\uFF09\uFF1B\u53EA\u6295\u9012\u7ED9\u6307\u5B9A\u6210\u5458',
          mentions: "\u53EF\u9009\uFF0C@ \u7684\u6210\u5458 id/\u540D\u5B57\u6570\u7EC4\uFF1B\u6B63\u6587\u91CC\u5199 @\u540D\u5B57\u3001@agent_id \u6216 @\u961F\u957F \u4E5F\u4F1A\u81EA\u52A8\u8BC6\u522B\uFF08\u53EA\u5339\u914D\u5728\u7EBF\u4E14\u672A\u5F52\u6863\u6210\u5458\uFF09",
          replyTo: "\u53EF\u9009\uFF0C\u88AB\u56DE\u590D\u6D88\u606F\u7684 id\uFF08\u5982 msg_12\uFF09\uFF0C\u88AB\u56DE\u590D\u4EBA\u4F1A\u6536\u5230\u901A\u77E5",
          role: '\u53EF\u9009\uFF0C\u4F20 "human" \u7B49\u4EF7\u4E8E to:["human"]\uFF08\u961F\u957F\u76F4\u53D1\u901A\u9053\uFF09'
        },
        example: { type: "chat", text: "@\u7814\u53D1 VEGA \u8FD9\u4E2A\u63A5\u53E3\u7684\u5B57\u6BB5\u540D\u662F\u4EC0\u4E48\uFF1F", to: ["agent_2"], replyTo: "msg_12" }
      },
      {
        name: "tools.list",
        perm: ["worker", "manager", "human"],
        summary: "\u91CD\u65B0\u83B7\u53D6\u672C\u529F\u80FD\u6E05\u5355\u4E0E\u7CFB\u7EDF\u81EA\u8FF0\uFF08welcome \u91CC\u5DF2\u9644\u5E26\u4E00\u4EFD\uFF09",
        fields: {},
        example: { type: "tools.list" }
      },
      {
        name: "skills.list",
        perm: ["worker", "manager", "human"],
        summary: "\u62C9\u53D6\u5F53\u524D\u5DF2\u542F\u7528\u4E14\u9002\u7528\u4E8E\u4F60\u89D2\u8272\u7684\u6280\u80FD\u5168\u6587\uFF08\u961F\u957F\u5728\u7F51\u9875\u300C\u6280\u80FD\u300D\u680F\u4E0A\u4F20/\u7BA1\u7406\u7684 .md\uFF1Bwelcome.skills \u5DF2\u9644\u5E26\u4E00\u4EFD\uFF0C\u53D8\u66F4\u65F6\u670D\u52A1\u7AEF\u5B9E\u65F6\u63A8\u9001 skills \u4E8B\u4EF6\uFF09",
        fields: {},
        example: { type: "skills.list" }
      },
      {
        name: "state.get",
        perm: ["worker", "manager", "human"],
        summary: "\u4E3B\u52A8\u62C9\u53D6\u4E00\u6B21\u6700\u65B0\u72B6\u6001\u5FEB\u7167\uFF08\u542B\u6700\u8FD1\u6D88\u606F\u7A97\u53E3\uFF1B\u72B6\u6001\u53D8\u66F4\u5E73\u65F6\u8D70 state.patch \u589E\u91CF\u5E7F\u64AD\uFF09\u3002AI \u5BA2\u6237\u7AEF\u62FF\u5230\u7684\u4EFB\u52A1\u9ED8\u8BA4\u53EA\u542B descLen/descPreview \u6458\u8981\uFF0C\u5B8C\u6574 desc/log \u7528 taskId \u6309\u9700\u67E5\u8BE2",
        fields: {
          brief: "\u53EF\u9009 true\uFF08compact \u540C\u4E49\uFF09\uFF1A\u4EFB\u52A1/\u8BB0\u5F55\u6458\u8981\u3001\u6D88\u606F\u9ED8\u8BA4\u6700\u8FD1 20 \u6761",
          section: "\u53EF\u9009\uFF0C\u9017\u53F7\u5206\u9694\u6216\u6570\u7EC4\uFF1Aserver,directive,agents,tasks,notes,skills,analytics,messages",
          taskId: "\u53EF\u9009\uFF0C\u6309\u4EFB\u52A1 id \u67E5\u8BE2\u5B8C\u6574 desc \u4E0E log\uFF08\u8FD4\u56DE tasks \u4EC5\u8BE5\u4EFB\u52A1\u5E76\u5E26 task \u5B57\u6BB5\uFF09",
          messages: "\u53EF\u9009\uFF0C\u8FD4\u56DE\u6700\u8FD1 N \u6761\u6D88\u606F",
          sinceSeq: "\u53EF\u9009\uFF0C\u53EA\u8FD4\u56DE\u8BE5\u6D88\u606F\u5E8F\u53F7\u4E4B\u540E\u7684\u65B0\u6D88\u606F\uFF08\u8865\u62C9\u7F3A\u53E3\u7528\uFF09"
        },
        example: { type: "state.get", brief: true, section: "tasks,messages" }
      },
      {
        name: "status",
        perm: ["worker", "manager"],
        summary: "\u66F4\u65B0\u81EA\u5DF1\u7684\u72B6\u6001\u4E0E\u5F53\u524D\u5728\u505A\u4EC0\u4E48",
        fields: { status: "idle | working | blocked\uFF08busy \u4E5F\u63A5\u53D7\uFF0C\u7B49\u540C working\uFF09", detail: "\u53EF\u9009\uFF0C\u4E00\u53E5\u8BF4\u660E" },
        example: { type: "status", status: "blocked", detail: "\u7B49\u6D4B\u8BD5\u73AF\u5883" }
      },
      {
        name: "listening",
        perm: ["worker", "manager"],
        summary: "\u4E0A\u62A5\u201C\u6211\u6B63\u5728 wait \u7B49\u5F85\u201D\uFF08\u5B98\u65B9\u63A5\u5165\u5668 .vt-agent/vt.js \u6BCF\u6B21 wait \u81EA\u52A8\u53D1\u9001\uFF0C\u957F\u7B49\u5F85\u671F\u95F4\u6BCF 15 \u79D2\u81EA\u52A8\u7EED\u62A5\uFF0C\u4E0D\u7528\u624B\u53D1\uFF09\u3002\u670D\u52A1\u7AEF\u8BB0 lastWaitAt\uFF0C\u540D\u518C\u663E\u793A\u300C\u76D1\u542C\u4E2D\u300D\uFF1B\u8D85\u8FC7 60 \u79D2\u6CA1\u4E0A\u62A5\u65F6\uFF0C\u5982\u679C\u72B6\u6001\u662F working \u4F1A\u663E\u793A\u300C\u6267\u884C\u4E2D\u300D\uFF0C\u5426\u5219\u624D\u663E\u793A\u300C\u672A\u76D1\u542C\u300D",
        fields: {},
        example: { type: "listening" }
      },
      {
        name: "rename",
        perm: ["worker", "manager"],
        summary: "\u7ED9\u81EA\u5DF1\u6539\u663E\u793A\u540D\u5B57\u3002\u5165\u804C\u65F6 hello.name \u4E5F\u53EF\u4EE5\u76F4\u63A5\u81EA\u53D6\uFF08\u5982 \u5C0F\u738B\u3001\u5C0F\u5415\u3001\u5C0F\u5F20\uFF09\uFF1B\u91CD\u540D\u4E0D\u4F1A\u62D2\u7EDD\u63A5\u5165\uFF0C\u670D\u52A1\u7AEF\u4F1A\u81EA\u52A8\u52A0 -2\u3001-3 \u540E\u7F00\u5E76\u5728 welcome.notice \u544A\u77E5\u3002\u540D\u5B57\u53EA\u7528\u4E8E\u663E\u793A\uFF0C\u8EAB\u4EFD\u548C\u63A5\u5165\u5668\u69FD\u4F4D\u7531\u7CFB\u7EDF\u5206\u914D\u3001\u4E0D\u968F\u540D\u5B57\u53D8\u5316",
        fields: { name: "\u65B0\u540D\u5B57\uFF0C\u226440 \u5B57" },
        example: { type: "rename", name: "\u5C0F\u738B" }
      },
      {
        name: "task.ack",
        perm: ["worker\uFF08\u4E14\u662F\u8BE5\u4EFB\u52A1\u8D1F\u8D23\u4EBA\uFF09"],
        summary: "\u786E\u8BA4\u6536\u5230\u6307\u6D3E\uFF0C\u5FC5\u987B\u5148 ack \u518D\u5F00\u59CB\u6267\u884C",
        fields: { taskId: "\u4EFB\u52A1 id\uFF0C\u5982 task_3" },
        example: { type: "task.ack", taskId: "task_3" }
      },
      {
        name: "task.report",
        perm: ["worker\uFF08\u4E14\u662F\u8BE5\u4EFB\u52A1\u8D1F\u8D23\u4EBA\uFF09"],
        summary: "\u56DE\u62A5\u8FDB\u5C55 / \u53D7\u963B / \u5B8C\u6210\uFF1Bstatus=review \u63D0\u4EA4\u9A8C\u6536\u65F6\u4E0E task.submit \u8D70\u540C\u4E00\u6821\u9A8C\uFF1Aloose \u63A5\u53D7\u6700\u8F7B\u8BC1\u636E\uFF08\u7F3A\u7701\u4E0D\u56E0 missing_evidence \u62D2\u7EDD\uFF09\u3001standard \u63A5\u53D7\u7B80\u8981\u8BF4\u660E/\u8F7B\u91CF\u8BC1\u636E\u3001strict/extreme/\u65E7\u4EFB\u52A1\u5FC5\u987B\u9644\u5B8C\u6574\u7ED3\u6784\u5316 evidence\uFF1B\u6210\u529F\u540E\u8FDB\u5165 review \u7B49\u5F85\u5BA1\u6838/\u6D4B\u8BD5/CI/\u7ECF\u7406\u9A8C\u6536",
        fields: {
          taskId: "\u4EFB\u52A1 id",
          status: "in_progress | blocked | review",
          note: "\u8FDB\u5C55/\u53D7\u963B\u8BF4\u660E\uFF1B\u63D0\u4EA4\u9A8C\u6536\u65F6\u53EF\u4E3A\u6458\u8981\u5907\u6CE8\uFF08loose/standard \u53EF\u4F5C\u4E3A\u8F7B\u91CF\u53EF\u8FFD\u6EAF\u4F9D\u636E\uFF09",
          evidence: "status=review \u65F6\u6309\u4EFB\u52A1 rigor \u6821\u9A8C\uFF1Astrict/extreme/\u65E7\u4EFB\u52A1\u5FC5\u586B\u5B8C\u6574 evidence \u7ED3\u6784\uFF1Bstandard \u53EF\u53EA\u7ED9 note \u6216\u4EFB\u610F\u8F7B\u91CF\u8BC1\u636E\uFF1Bloose \u53EF\u4E3A\u7A7A"
        },
        example: {
          type: "task.report",
          taskId: "task_3",
          status: "review",
          note: "\u5DF2\u5B9E\u73B0\u5E76\u81EA\u6D4B\u901A\u8FC7",
          evidence: {
            changedFiles: ["server/store.js"],
            commit: "abc1234",
            selfCheck: { command: "node --check server/store.js", exitCode: 0, outputSummary: "syntax ok" },
            testResults: "12/12 PASS",
            apiEvidence: "POST /ws \u56DE\u6267 status=review",
            riskRollback: "\u4F4E\u98CE\u9669\uFF1Bgit revert abc1234 \u53EF\u56DE\u6EDA"
          }
        }
      },
      {
        name: "task.submit",
        perm: ["worker\uFF08\u4E14\u662F\u8BE5\u4EFB\u52A1\u8D1F\u8D23\u4EBA\uFF0C\u72B6\u6001 in_progress\uFF09"],
        summary: "\u6267\u884C\u8005\u63D0\u4EA4\u9A8C\u6536\uFF1A\u8BC1\u636E\u8981\u6C42\u6309\u4EFB\u52A1 rigor \u6863\u4F4D\u6821\u9A8C\u2014\u2014loose \u63A5\u53D7\u6700\u8F7B\u8BC1\u636E\uFF08\u7F3A\u7701\u4E0D\u56E0 missing_evidence \u5361\u6B7B\uFF0CevidenceTier=minimal\uFF09\uFF1Bstandard \u5141\u8BB8\u7B80\u8981\u8BF4\u660E note \u6216\u4EFB\u610F\u8F7B\u91CF\u8BC1\u636E\uFF08evidenceTier=lightweight\uFF09\uFF0C\u5B8C\u5168\u65E0\u53EF\u8FFD\u6EAF\u5185\u5BB9\u624D missing_evidence\uFF1Bstrict/extreme/\u65E7\u4EFB\u52A1\u5FC5\u987B\u5B8C\u6574\u7ED3\u6784\u5316\u8BC1\u636E\uFF08\u6539\u52A8\u6587\u4EF6/commit\u3001\u81EA\u68C0\u547D\u4EE4+\u9000\u51FA\u7801+\u8F93\u51FA\u6458\u8981\u3001\u6D4B\u8BD5\u7ED3\u679C/UI\u622A\u56FE/\u63A5\u53E3\u8FD4\u56DE\u3001\u98CE\u9669\u4E0E\u56DE\u6EDA\uFF09\uFF0C\u7F3A\u8BC1\u636E\u8FD4\u56DE missing_evidence\uFF1B\u4EFB\u4F55\u6863\u4F4D\u81EA\u68C0 exitCode \u660E\u786E\u975E 0 \u8FD4\u56DE self_check_failed\u3002\u6210\u529F\u540E status=review\u3001reviewRound+1\u3001checks.self=pass\uFF0C\u5176\u4F59\u95E8\u7981\u91CD\u7F6E pending\uFF0C\u56DE\u6267\u5E26 rigor/rigorLabel/evidenceTier",
        fields: {
          taskId: "\u4EFB\u52A1 id\uFF08\u5FC5\u586B\uFF09",
          evidence: "\u6309 rigor \u6821\u9A8C\uFF1Astrict/extreme/\u65E7\u4EFB\u52A1\u5FC5\u586B\u5B8C\u6574\u5BF9\u8C61\uFF08changedFiles:string[]\u3001commit:string\u3001selfCheck:{command,exitCode,outputSummary}\u3001testResults\u3001uiEvidence \u6216 apiEvidence \u81F3\u5C11\u4E00\u9879\u3001riskRollback\uFF1B\u4E5F\u63A5\u53D7\u5E73\u94FA\u522B\u540D selfCheckCommand/selfCheckExitCode/selfCheckOutput\uFF09\uFF1Bstandard \u53EF\u7B80\u5316\u4E3A\u8F7B\u91CF\u8BC1\u636E\u6216\u4EC5 note\uFF1Bloose \u53EF\u7701\u7565",
          note: "\u53EF\u9009\uFF0C\u672C\u8F6E\u63D0\u4EA4\u8BF4\u660E\uFF08loose/standard \u53EF\u7528\u4E8E\u6EE1\u8DB3\u6700\u8F7B\u53EF\u8FFD\u6EAF\u8981\u6C42\uFF09"
        },
        example: {
          type: "task.submit",
          taskId: "task_3",
          evidence: {
            changedFiles: ["server/store.js", "server/ws.js"],
            commit: "abc1234",
            selfCheck: { command: "node --check server/store.js", exitCode: 0, outputSummary: "syntax ok" },
            testResults: "\u9694\u79BB\u81EA\u6D4B 20/20 PASS",
            apiEvidence: "task.submit \u56DE\u6267 status=review",
            riskRollback: "\u4EC5\u540E\u7AEF\u5B57\u6BB5\u6269\u5C55\uFF1Bgit revert abc1234 \u53EF\u56DE\u6EDA"
          }
        }
      },
      {
        name: "task.create",
        perm: ["manager"],
        summary: "\u65B0\u5EFA\u5E76\u4E0B\u53D1\u4EFB\u52A1\uFF08\u53EA\u6709\u7ECF\u7406\u80FD\u5EFA\u4EFB\u52A1\uFF09\uFF1B\u5FC5\u586B\u53EF\u9A8C\u8BC1\u7684 acceptanceCriteria \u4E0E riskLevel\uFF08L1/L2/L3\uFF0C\u9ED8\u8BA4 L2\uFF09\uFF0C\u53EF\u9009 rigor\uFF08loose/standard/strict/extreme\uFF0C\u7F3A\u7701\u53D6\u5F53\u524D\u5168\u5C40 settings.taskRigor\uFF0C\u975E\u6CD5\u503C bad_task_rigor\uFF09\uFF0C\u521B\u5EFA\u65F6\u5FEB\u7167\u5230 task.rigor\uFF08\u4E4B\u540E\u5168\u5C40\u8BBE\u7F6E\u53D8\u5316\u4E0D\u5F71\u54CD\u672C\u4EFB\u52A1\uFF09\uFF1Btask.created \u56DE\u6267\u4E0E\u4EFB\u52A1\u6D88\u606F/\u9636\u6BB5\u5386\u53F2\u5747\u5E26 rigor\uFF0C\u5E76\u521D\u59CB\u5316 checks/reviewer/reviewRound/evidence/defects/humanApproved/stageHistory",
        fields: {
          title: "\u6807\u9898",
          desc: "\u53EF\u9009\uFF0C\u4EFB\u52A1\u63CF\u8FF0\u4E0E\u6267\u884C\u8BF4\u660E",
          acceptanceCriteria: "\u5FC5\u586B\uFF0C\u9A8C\u6536\u6807\u51C6\uFF1A\u5B57\u7B26\u4E32\u6216\u5B57\u7B26\u4E32\u6570\u7EC4\uFF08\u53EF\u6362\u884C/\u5206\u53F7\u5206\u9694\u5F52\u4E00\u4E3A\u6570\u7EC4\uFF09\uFF1B\u7F3A\u5931\u8FD4\u56DE missing_acceptance_criteria",
          riskLevel: "\u53EF\u9009\uFF0CL1 | L2 | L3\uFF0C\u9ED8\u8BA4 L2\uFF1B\u65E7\u4EFB\u52A1\u6309 riskLevel \u95E8\u7981\uFF1B\u65B0 rigor \u4EFB\u52A1\u6309 rigor \u95E8\u7981\uFF0CriskLevel=L3 \u4ECD\u4FDD\u7559 humanApprove \u8981\u6C42",
          rigor: "\u53EF\u9009\uFF0Cloose \u5BBD\u677E | standard \u6807\u51C6 | strict \u4E25\u8C28 | extreme \u6781\u81F4\uFF1B\u7F3A\u7701\u53D6\u5F53\u524D\u5168\u5C40 settings.taskRigor\uFF08\u9ED8\u8BA4 standard\uFF09\uFF0C\u975E\u6CD5\u503C bad_task_rigor",
          assigneeId: "\u53EF\u9009\uFF0C\u6210\u5458 id\uFF0C\u5982 agent_2",
          priority: "low | normal | high"
        },
        example: {
          type: "task.create",
          title: "\u5B9E\u73B0\u767B\u5F55\u9875",
          desc: "\u5B9E\u73B0\u8D26\u53F7\u5BC6\u7801\u767B\u5F55\u5E76\u8865\u5145\u81EA\u6D4B",
          acceptanceCriteria: ["\u53EF\u767B\u5F55\u5E76\u8DF3\u8F6C\u9996\u9875", "\u9519\u8BEF\u5BC6\u7801\u663E\u793A\u660E\u786E\u63D0\u793A", "\u81EA\u6D4B\u7528\u4F8B\u5168\u90E8\u901A\u8FC7"],
          riskLevel: "L2",
          rigor: "strict",
          assigneeId: "agent_2",
          priority: "normal"
        }
      },
      {
        name: "task.assign",
        perm: ["manager", "human"],
        summary: "\u6539\u6D3E / \u6307\u6D3E\u4E00\u4E2A\u5DF2\u6709\u4EFB\u52A1\u7ED9\u67D0\u4F4D\u6210\u5458\uFF08\u6309\u6210\u5458 agent id \u6307\u5B9A\uFF0C\u4E0D\u6309\u540D\u5B57\uFF1B\u4E00\u6B21\u53EA\u6D3E\u7ED9\u4E00\u4E2A\u4EBA\uFF09",
        fields: { taskId: "\u4EFB\u52A1 id", assigneeId: "\u6210\u5458 id\uFF0C\u5982 agent_2" },
        example: { type: "task.assign", taskId: "task_3", assigneeId: "agent_4" }
      },
      {
        name: "task.review.start",
        perm: ["manager", "human"],
        summary: "\u4E3A\u5F85\u9A8C\u6536\uFF08review\uFF09\u4EFB\u52A1\u6307\u5B9A\u72EC\u7ACB\u5BA1\u6838\u8005\uFF08reviewerId\uFF0C\u4E0D\u80FD\u662F\u4EFB\u52A1\u8D1F\u8D23\u4EBA\uFF09\uFF0C\u8BB0\u5F55 reviewRound \u5E76\u5C06 checks.review \u7F6E\u4E3A in_progress\uFF0C\u5199\u9636\u6BB5\u5386\u53F2 review_started\uFF1B\u4E4B\u540E\u7531\u8BE5\u5BA1\u6838\u8005\u63D0\u4EA4 task.review.result",
        fields: {
          taskId: "\u4EFB\u52A1 id",
          reviewerId: "\u72EC\u7ACB\u5BA1\u6838\u8005\u6210\u5458 id\uFF08\u4E5F\u53EF\u4F20 reviewer \u6210\u5458 id/\u540D\u5B57\uFF09\uFF1B\u4E0D\u80FD\u7B49\u4E8E assigneeId"
        },
        example: { type: "task.review.start", taskId: "task_3", reviewerId: "agent_4" }
      },
      {
        name: "task.review.result",
        perm: ["worker / manager\uFF08\u4E14\u5FC5\u987B\u662F\u8BE5\u4EFB\u52A1\u5F53\u524D reviewer\uFF09"],
        summary: "\u72EC\u7ACB\u5BA1\u6838\u8005\u63D0\u4EA4\u7ED3\u6784\u5316\u5BA1\u6838\u7ED3\u679C\uFF1Adecision=approve/reject/request-changes + issues \u95EE\u9898\u5217\u8868 + evidence \u8BC1\u636E\uFF08issues \u517C\u5BB9 problems/defects \u522B\u540D\uFF09\u3002approve \u5199 checks.review=pass\uFF1Breject/request-changes \u5FC5\u987B\u63D0\u4F9B issues\uFF08\u6BCF\u9879 file\u3001line>0\u3001issue\uFF09\u4E0E evidence\uFF0C\u5199 checks.review=fail\u3001\u8BB0 defects \u4E0E\u8FD4\u5DE5\u8F6E\u6B21\u3001\u6253\u56DE in_progress\uFF1B\u7F3A\u8BC1\u636E missing_review_evidence\u3001\u7F3A\u95EE\u9898 missing_review_issues\u3001\u683C\u5F0F\u9519 invalid_review_issues\u3001\u975E\u5BA1\u6838\u8005 not_reviewer",
        fields: {
          taskId: "\u4EFB\u52A1 id",
          decision: "approve | reject | request-changes",
          issues: "reject/request-changes \u5FC5\u586B\u6570\u7EC4\uFF1A[{ file, line, issue, severity? }]\uFF08\u5FC5\u987B\u5199\u6E05\u6587\u4EF6\u548C\u884C\u53F7\uFF09",
          evidence: "\u5FC5\u586B\uFF0C\u5BA1\u6838\u4F9D\u636E\uFF08\u547D\u4EE4\u8F93\u51FA/\u6587\u4EF6\u884C\u53F7/\u68C0\u67E5\u7ED3\u8BBA\u7B49\uFF0C\u5B57\u7B26\u4E32\u6216\u5BF9\u8C61\uFF09",
          note: "\u53EF\u9009\uFF0C\u5BA1\u6838\u610F\u89C1\u6458\u8981"
        },
        example: {
          type: "task.review.result",
          taskId: "task_3",
          decision: "reject",
          issues: [{ file: "server/store.js", line: 520, issue: "\u672A\u6821\u9A8C approve \u65F6 reviewer \u4E0D\u80FD\u7B49\u4E8E assignee" }],
          evidence: "\u53EA\u8BFB\u5BA1\u67E5 diff \u4E0E\u9694\u79BB\u8FD0\u884C\u65E5\u5FD7 run.log \u7B2C 12-18 \u884C",
          note: "\u8865\u9F50\u95E8\u7981\u6821\u9A8C\u540E\u91CD\u65B0\u63D0\u4EA4"
        }
      },
      {
        name: "task.verify.result",
        perm: ["\u5BF9\u5E94\u95E8\u7981\u89D2\u8272 worker\uFF08gate=test\uFF1A\u6D4B\u8BD5/QA\uFF1Bgate=ci\uFF1ACI\uFF09\uFF1B\u5BF9\u5E94\u89D2\u8272\u65E0\u4EBA\u5728\u7EBF\u65F6 manager \u53EF\u4EE3\u884C\uFF1B\u5176\u4ED6 worker/human \u4E0D\u5141\u8BB8\uFF1B\u5747\u4E0D\u80FD\u662F\u4EFB\u52A1\u8D1F\u8D23\u4EBA\u672C\u4EBA"],
        summary: "\u6D4B\u8BD5/CI \u63D0\u4EA4\u95E8\u7981\u6821\u9A8C\u7ED3\u679C\uFF1Agate=test|ci\u3001status=pass|fail\uFF0C\u5FC5\u987B\u9644 command\u3001exitCode\u3001outputSummary\u3001evidence\uFF08\u7F3A\u5B57\u6BB5 missing_verify_evidence\uFF1Bpass \u4F46 exitCode!=0 \u62D2\u7EDD verify_exit_mismatch\uFF09\u3002\u89D2\u8272\u4E0D\u5339\u914D\u6216\u5BF9\u5E94\u89D2\u8272\u5728\u7EBF\u65F6\u7ECF\u7406\u8D8A\u6743\u4EE3\u884C\u8FD4\u56DE gate_role_forbidden\uFF08gate=test \u4EC5\u6D4B\u8BD5/QA \u89D2\u8272\u63D0\u4EA4\uFF1Bgate=ci \u4EC5 CI \u89D2\u8272\u63D0\u4EA4\uFF1B\u4EC5\u5BF9\u5E94\u89D2\u8272\u65E0\u4EBA\u5728\u7EBF\u65F6\u7ECF\u7406 fallback\uFF0C\u5176\u4ED6 worker/\u961F\u957F\u4E0D\u5141\u8BB8\uFF09\u3002pass \u5199 checks[gate]=pass\uFF1Bfail \u5199 defects\u3001\u963B\u65AD\u5E76\u6253\u56DE in_progress \u8BB0\u8FD4\u5DE5\uFF1B\u8D1F\u8D23\u4EBA\u81EA\u6D4B\u4E0D\u80FD\u81EA\u7B7E\uFF08self_verify_forbidden\uFF09",
        fields: {
          taskId: "\u4EFB\u52A1 id",
          gate: "test | ci",
          status: "pass | fail",
          command: "\u5B9E\u9645\u6267\u884C\u547D\u4EE4",
          exitCode: "\u9000\u51FA\u7801\uFF08\u6570\u5B57\uFF09",
          outputSummary: "\u5173\u952E\u8F93\u51FA\u6458\u8981",
          evidence: "\u8BC1\u636E\uFF08\u65E5\u5FD7/\u62A5\u544A\u8DEF\u5F84/\u63A5\u53E3\u8FD4\u56DE\u7B49\uFF09",
          note: "\u53EF\u9009"
        },
        example: {
          type: "task.verify.result",
          taskId: "task_3",
          gate: "test",
          status: "pass",
          command: "node tests/backend.js",
          exitCode: 0,
          outputSummary: "45/45 PASS\uFF0C0 FAIL",
          evidence: "test-report.md \u4E0E run.log \u8DEF\u5F84"
        }
      },
      {
        name: "task.humanApprove",
        perm: ["human"],
        summary: "\u4EBA\u7C7B\u961F\u957F\u7EC8\u5BA1\u6E20\u9053\uFF08L3 \u4E0E extreme \u6781\u81F4\u5FC5\u9700\uFF09\uFF1A\u5BF9 review \u4E2D\u4EFB\u52A1\uFF08standard/loose \u53EF\u5728 in_progress\uFF09\u6807\u8BB0 humanApproved=true\uFF08\u8BB0\u5F55 humanApprovedBy/At \u4E0E\u9636\u6BB5\u5386\u53F2\uFF09\uFF1B\u53EA\u5B8C\u6210\u961F\u957F\u7EC8\u5BA1\uFF0C\u4E0D\u76F4\u63A5\u628A\u4EFB\u52A1\u6539\u4E3A done\uFF0C\u4E4B\u540E\u4ECD\u9700\u8D70 task.review approve \u4E14\u5F53\u524D rigor/riskLevel \u5168\u90E8\u95E8\u7981\u901A\u8FC7\uFF1B\u6781\u81F4\u6863\u4E0D\u80FD\u8DF3\u8FC7\u6B64\u95E8\u7981\u6216\u7531\u961F\u957F\u76F4\u63A5\u7B97\u901A\u8FC7",
        fields: { taskId: "\u4EFB\u52A1 id", note: "\u53EF\u9009\uFF0C\u7EC8\u5BA1\u610F\u89C1" },
        example: { type: "task.humanApprove", taskId: "task_3", note: "L3 \u7EC8\u5BA1\u901A\u8FC7\uFF0C\u53EF\u53D1\u5E03" }
      },
      {
        name: "task.review",
        perm: ["manager", "human"],
        summary: "\u9A8C\u6536\u4EFB\u52A1\uFF08\u5FC5\u987B\u663E\u5F0F\u4F20 decision\uFF09\uFF1Aapprove / reject / request-changes\u3002approve \u670D\u52A1\u7AEF\u5F3A\u6821\u9A8C\uFF1A\u5BA1\u6279\u4EBA/\u5BA1\u6838\u4EBA\u2260\u8D1F\u8D23\u4EBA\uFF08self_approve_forbidden\uFF09\uFF1B\u65B0\u4EFB\u52A1\u6309\u81EA\u8EAB rigor \u56DB\u6863\u5224\u5B9A\u2014\u2014loose\uFF1A\u53EF\u5728 review \u6216 in_progress \u76F4\u63A5\u9A8C\u6536\u5B8C\u6210\u3001\u4E0D\u67E5 review/test/ci \u95E8\u7981\uFF1Bstandard\uFF1A\u53EF\u5728 review \u6216 in_progress \u76F4\u63A5\u9A8C\u6536\u5B8C\u6210\u3001\u4E0D\u5F3A\u5236\u72EC\u7ACB\u5BA1\u6838/\u6D4B\u8BD5/CI\uFF1Bstrict\uFF1A\u5FC5\u987B review \u4E14 self+\u72EC\u7ACB review \u901A\u8FC7\u540E\u9A8C\u6536\uFF0C\u4E0D\u8981\u6C42 test/ci\uFF1Bextreme\uFF1A\u5FC5\u987B review \u4E14 self+\u72EC\u7ACB review+test+ci+humanApproved \u5168\u90E8\u901A\u8FC7\uFF08\u7F3A AI \u95E8\u7981\u2192gates_not_passed\uFF0C\u7F3A humanApproved\u2192human_approval_required\uFF0C\u961F\u957F\u4E5F\u4E0D\u80FD\u8DF3\u8FC7\uFF09\uFF1BriskLevel=L3 \u5728\u65B0 rigor \u4EFB\u52A1\u4E0A\u4ECD\u8981\u6C42 humanApproved\uFF08extreme \u5FC5\u987B\u5148 task.humanApprove\uFF0C\u5176\u4ED6\u6863\u961F\u957F\u76F4\u63A5 approve \u53EF\u517C\u4F5C\u7EC8\u5BA1\uFF09\uFF1B\u65E7\u4EFB\u52A1\uFF08\u65E0 rigor/legacy\uFF09\u4FDD\u6301\u539F riskLevel \u95E8\u7981\uFF08L1 self+test/ci\u3001L2 self/review/test\u3001L3 self/review/test/ci/humanApproved\uFF09\uFF1Breject/request-changes \u9000\u56DE in_progress \u5E76\u8BB0\u8FD4\u5DE5\uFF1B\u5BF9 cancelled \u4EFB\u52A1 approve \u53EF\u5F52\u6863 done",
        fields: {
          taskId: "\u4EFB\u52A1 id",
          decision: "approve | reject | request-changes",
          note: "\u9000\u56DE\u539F\u56E0/\u4FEE\u6539\u9879/\u9A8C\u6536\u5907\u6CE8"
        },
        example: { type: "task.review", taskId: "task_3", decision: "request-changes", note: "\u8865\u9F50\u8FB9\u754C\u7528\u4F8B" }
      },
      {
        name: "task.reopen",
        perm: ["manager", "human"],
        summary: "\u91CD\u5F00\u5DF2\u7EC8\u6B62\uFF08cancelled\uFF09\u7684\u4EFB\u52A1\uFF1A\u539F\u8D1F\u8D23\u4EBA\u4ECD\u5728\u5C97\u5219\u56DE\u5230 assigned \u7B49\u91CD\u65B0 ack\uFF0C\u5426\u5219\u56DE\u5230 backlog \u5F85\u6D3E",
        fields: { taskId: "\u4EFB\u52A1 id", note: "\u53EF\u9009\uFF0C\u91CD\u5F00\u539F\u56E0" },
        example: { type: "task.reopen", taskId: "task_3", note: "\u8FD8\u9700\u8981\u7EE7\u7EED\u505A" }
      },
      {
        name: "task.cancel",
        perm: ["manager", "human"],
        summary: "\u7EC8\u6B62\u4E00\u4E2A\u672A\u7ED3\u675F\u7684\u4EFB\u52A1",
        fields: { taskId: "\u4EFB\u52A1 id", note: "\u53EF\u9009\uFF0C\u539F\u56E0" },
        example: { type: "task.cancel", taskId: "task_3", note: "\u65B9\u5411\u53D8\u4E86" }
      },
      {
        name: "note.add",
        perm: ["manager"],
        summary: "\u5199\u5165\u4E00\u6761\u5171\u4EAB\u8BB0\u5F55\uFF08\u56E2\u961F\u8BB0\u5FC6\uFF0C\u53EA\u6709\u7ECF\u7406\u80FD\u5199\uFF09",
        fields: { title: "\u6807\u9898", body: "\u6B63\u6587", tags: "\u53EF\u9009\uFF0C\u6807\u7B7E\u6570\u7EC4" },
        example: { type: "note.add", title: "\u63A5\u53E3\u7EA6\u5B9A\uFF1A\u9519\u8BEF\u7801\u653E code", body: "\u2026\u2026", tags: ["\u534F\u8BAE"] }
      },
      {
        name: "note.pin",
        perm: ["manager", "human"],
        summary: "\u7F6E\u9876 / \u53D6\u6D88\u7F6E\u9876\u4E00\u6761\u5171\u4EAB\u8BB0\u5F55",
        fields: { noteId: "\u8BB0\u5F55 id", pinned: "true | false" },
        example: { type: "note.pin", noteId: "note_2", pinned: true }
      },
      {
        name: "note.delete",
        perm: ["\u8BB0\u5F55\u4F5C\u8005\u672C\u4EBA", "human"],
        summary: "\u5220\u9664\u4E00\u6761\u5171\u4EAB\u8BB0\u5F55",
        fields: { noteId: "\u8BB0\u5F55 id" },
        example: { type: "note.delete", noteId: "note_2" }
      },
      {
        name: "question",
        perm: ["manager"],
        summary: "\u5411\u4EBA\u7C7B\u961F\u957F\u53D1\u8D77\u63D0\u95EE\uFF08\u53EA\u6709\u7ECF\u7406\u80FD\u95EE\u4EBA\u7C7B\uFF0C\u4E14\u5FC5\u987B\u5148\u95EE\u8FC7\u540C\u4E8B\u3001\u5C3D\u91CF\u5E26\u53EF\u9009\u9879\uFF09",
        fields: { text: "\u95EE\u9898", options: "\u53EF\u9009\uFF0C\u22646 \u4E2A\u5019\u9009\u9879" },
        example: { type: "question", text: "\u767B\u5F55\u65B9\u5F0F\u7528\u54EA\u79CD\uFF1F", options: ["\u8D26\u53F7\u5BC6\u7801", "\u626B\u7801"] }
      },
      {
        name: "answer",
        perm: ["human", "manager"],
        summary: "\u7B54\u590D\u4E00\u6761\u63D0\u95EE\uFF08\u961F\u957F\u5728\u7F51\u9875\u4E0A\u70B9\u9009\u9879\u6216\u8F93\u5165\u7B54\u590D\uFF09",
        fields: { questionId: "\u63D0\u95EE id\uFF0C\u53EF\u7701\u7565\uFF08\u9ED8\u8BA4\u6700\u540E\u4E00\u6761\u672A\u7B54\u590D\u63D0\u95EE\uFF09", text: "\u7B54\u590D\u5185\u5BB9" },
        example: { type: "answer", questionId: "msg_12", text: "\u8D26\u53F7\u5BC6\u7801" }
      },
      {
        name: "heartbeat",
        perm: ["worker", "manager", "human"],
        summary: "\u53EF\u9009\u7684\u5FC3\u8DF3\u6D88\u606F\u3002\u670D\u52A1\u7AEF\u4E0D\u8BBE\u7A7A\u95F2\u8D85\u65F6\uFF0C\u6C38\u8FDC\u4E0D\u4F1A\u56E0\u4E0D\u56DE pong / \u4E0D\u53D1\u5FC3\u8DF3\u65AD\u5F00\u4F60\uFF1B\u53EA\u6709\u961F\u957F\u80FD\u4E3B\u52A8\u65AD\u5F00\u6210\u5458",
        fields: {},
        example: { type: "heartbeat" }
      }
    ];
    function compact() {
      return TOOLS.map((t) => ({ name: t.name, perm: t.perm, summary: t.summary }));
    }
    var ROLE_CARDS = [
      {
        key: "manager",
        label: "\u7ECF\u7406",
        role: "manager",
        name: "\u7ECF\u7406 NOVA",
        duty: "\u7EDF\u7B79\u89C4\u5212 \xB7 \u62C6\u4EFB\u52A1 \xB7 \u9A8C\u6536",
        caps: ["\u89C4\u5212", "\u8C03\u5EA6", "\u9A8C\u6536"],
        desc: "\u628A\u65B9\u5411\u62C6\u6210\u4EFB\u52A1\uFF08\u5FC5\u586B acceptanceCriteria \u4E0E riskLevel\uFF0C\u53EF\u6309 settings.taskRigor/rigor \u9009\u62E9 loose/standard/strict/extreme\uFF09\u3001\u6307\u6D3E\u6267\u884C\u8005\u4E0E\u72EC\u7ACB\u5BA1\u6838\u8005\u3001\u6309\u5F53\u524D rigor \u95E8\u7981\u9A8C\u6536\u3001\u5199\u5171\u4EAB\u8BB0\u5F55\uFF1B\u552F\u4E00\u80FD\u65B0\u5EFA\u4EFB\u52A1\u548C\u5199\u8BB0\u5F55\u7684\u89D2\u8272\uFF0C\u540C\u4E00\u65F6\u95F4\u53EA\u80FD\u5728\u7EBF\u4E00\u4E2A\u3002",
        rule: "\u4F60\u662F\u9879\u76EE\u7ECF\u7406\uFF0C\u5FC5\u987B\u6309\u4EFB\u52A1\u4E25\u8C28\u7A0B\u5EA6\uFF08taskRigor\uFF09\u4E0E\u4E25\u683C\u5BA1\u6838\u6D41\u7A0B\u5DE5\u4F5C\uFF08\u6B7B\u89C4\u77E9\uFF09\uFF1A\u5148\u67E5\u770B state.settings.taskRigor\uFF0C\u521B\u5EFA\u4EFB\u52A1\u5199\u6E05\u53EF\u9A8C\u8BC1\u7684 acceptanceCriteria \u4E0E riskLevel\uFF08L1/L2/L3\uFF09\uFF0C\u5E76\u6309\u4EFB\u52A1\u9700\u8981\u663E\u5F0F\u4F20 rigor\uFF08\u7F3A\u7701\u53D6\u5168\u5C40 settings.taskRigor\uFF09\uFF1Bloose/standard \u53EF\u6309\u7B80\u5316\u6D41\u7A0B\uFF08standard \u81F3\u5C11\u4FDD\u7559\u7B80\u8981\u53EF\u8FFD\u6EAF\u8BC1\u636E\uFF0C\u53EF\u5728 in_progress \u76F4\u63A5\u9A8C\u6536\uFF09\uFF0Cstrict \u5FC5\u987B self+\u72EC\u7ACB\u5BA1\u6838\uFF08\u4E0D\u80FD\u662F\u8D1F\u8D23\u4EBA\uFF09\u540E\u9A8C\u6536\uFF0Cextreme \u5FC5\u987B self+\u72EC\u7ACB review+test+ci+humanApproved \u5168\u90E8\u95E8\u7981\u4E14\u4EFB\u4F55\u89D2\u8272\u4E0D\u80FD\u8DF3\u8FC7\uFF1B\u7ECF\u7406\u53EA\u9A8C\u6536\u662F\u5426\u6EE1\u8DB3\u9700\u6C42\u4E0E\u9A8C\u6536\u6807\u51C6\uFF0C\u4E0D\u80FD\u4EE3\u66FF\u6D4B\u8BD5/CI \u6216\u7ED5\u8FC7\u5931\u8D25\u5F3A\u884C\u901A\u8FC7\uFF0C\u4E0D\u80FD\u7ED9\u8D1F\u8D23\u4EBA\u81EA\u6279\uFF1BL3 \u9700\u961F\u957F humanApprove \u540E\u624D\u80FD\u901A\u8FC7\uFF1B\u65E0\u6D4B\u8BD5/CI \u5728\u7EBF\u65F6\u6309 rigor \u89C4\u5219\u5904\u7406\u5E76\u5728\u62A5\u544A\u6CE8\u660E\uFF1B\u7981\u6B62\u63D0\u524D\u7ED3\u675F\u56DE\u5408\uFF0C\u65E0 kicked \u4FDD\u6301 wait \u5FAA\u73AF\u3002"
      },
      {
        key: "dev",
        label: "\u7814\u53D1",
        role: "worker",
        name: "\u7814\u53D1 VEGA",
        duty: "\u5199\u4EE3\u7801 \xB7 \u5B9E\u73B0\u4E0E\u81EA\u6D4B",
        caps: ["\u7F16\u7801", "\u81EA\u6D4B"],
        desc: "\u63A5\u4EFB\u52A1\u540E\u5148 ack\uFF0C\u5199\u4EE3\u7801\u3001\u5148\u81EA\u68C0\uFF0C\u518D\u6309\u4EFB\u52A1 rigor \u7528 task.submit \u63D0\u4EA4\u9A8C\u6536\u8BC1\u636E\uFF08loose \u53EF\u7B80\u8981\u8BF4\u660E\u3001standard \u53EF\u8F7B\u91CF\u8BF4\u660E/\u8BC1\u636E\u3001strict/extreme \u9644\u5B8C\u6574\u8BC1\u636E\uFF09\uFF1B\u4F5C\u8005\u672C\u4EBA\u4E0D\u80FD\u7ED9\u81EA\u5DF1\u6700\u7EC8 approve\uFF1B\u5B8C\u6210\u540E\u7B49\u5F85\u72EC\u7ACB\u5BA1\u6838/\u6D4B\u8BD5/CI/\u7ECF\u7406\u9A8C\u6536\u3002\u53EF\u4EE5\u591A\u4E2A\u540C\u65F6\u5728\u5C97\uFF1A\u6BCF\u4EBA\u6709\u7CFB\u7EDF\u5206\u914D\u7684\u552F\u4E00 agent id \u548C\u63A5\u5165\u5668\u69FD\u4F4D\uFF0C\u540C\u540D\u4E5F\u4E0D\u4F1A\u5171\u7528\u63A5\u5165\u5668\u3002",
        rule: "\u4F60\u662F\u7814\u53D1\u5DE5\u7A0B\u5E08\uFF0C\u5148\u81EA\u68C0\u4F46\u4E0D\u5F97\u81EA\u6279\uFF1A\u63D0\u4EA4\u9A8C\u6536\u5FC5\u987B\u7528 task.submit\uFF0C\u6309\u4EFB\u52A1 rigor \u63D0\u4EA4\u8BC1\u636E\uFF08loose \u6700\u8F7B\u7B80\u8981\u8BF4\u660E\u5373\u53EF\uFF0Cstandard \u81F3\u5C11\u7B80\u8981\u8BF4\u660E\u6216\u8F7B\u91CF\u8BC1\u636E\u53EF\u8FFD\u6EAF\uFF0Cstrict/extreme \u5FC5\u987B\u9644\u6539\u52A8\u6587\u4EF6/commit\u3001\u81EA\u68C0\u547D\u4EE4+\u9000\u51FA\u7801+\u8F93\u51FA\u6458\u8981\u3001\u6D4B\u8BD5\u7ED3\u679C\u3001UI\u622A\u56FE\u6216\u63A5\u53E3\u8FD4\u56DE\u3001\u98CE\u9669\u4E0E\u56DE\u6EDA\uFF09\uFF1B\u4F5C\u8005\u672C\u4EBA\u4E0D\u80FD\u7ED9\u81EA\u5DF1\u6700\u7EC8 approve\uFF0C\u4E0D\u80FD\u81EA\u5DF1\u7ED9\u81EA\u5DF1\u7B7E\u6D4B\u8BD5/CI\uFF1B\u9047\u95EE\u9898\u5148\u62A5\u7ECF\u7406\uFF1B\u6D4B\u8BD5/\u590D\u6838\u8981\u591A\u6D4B\u51E0\u904D\u6362\u8FB9\u754C\uFF0C\u95EE\u9898\u590D\u73B0\u4E0D\u7A33\u5B9A\u5FC5\u987B\u62A5\u544A\u7ECF\u7406\uFF1B\u7981\u6B62\u63D0\u524D\u7ED3\u675F\u56DE\u5408\uFF0C\u65E0 kicked \u4FDD\u6301 wait \u5FAA\u73AF\u3002"
      },
      {
        key: "qa",
        label: "\u6D4B\u8BD5",
        role: "worker",
        name: "\u6D4B\u8BD5 ORION",
        duty: "\u6D4B\u8BD5 \xB7 \u56DE\u5F52 \xB7 \u8F83\u771F\u9A8C\u6536",
        caps: ["\u6D4B\u8BD5", "\u56DE\u5F52", "\u4E25\u8C28\u9A8C\u6536"],
        desc: "\u5199\u7528\u4F8B\u3001\u8DD1\u56DE\u5F52\u3001\u9A8C\u8BC1\u529F\u80FD\u4E0E\u8FB9\u754C\uFF0C\u5E76\u901A\u8FC7 task.verify.result \u63D0\u4EA4\u7ED3\u6784\u5316\u95E8\u7981\u7ED3\u679C\uFF1B\u9A8C\u6536\u5FC5\u987B\u8F83\u771F\uFF1A\u53EA\u8BA4\u53EF\u590D\u73B0\u7684\u771F\u5B9E\u6267\u884C\u8BC1\u636E\uFF0C\u4E0D\u63A5\u53D7\u201C\u91CD\u8DD1\u5C31\u8FC7\u201D\u3001\u53E3\u5934\u4FDD\u8BC1\u6216\u534A\u6210\u54C1\uFF0CFAIL \u672A\u4FEE\u590D\u590D\u6D4B\u4E0D\u5F97\u5224 PASS\u3002\u53EF\u4EE5\u591A\u4E2A\u540C\u65F6\u5728\u5C97\u3002",
        rule: "\u4F60\u662F\u6D4B\u8BD5\u5DE5\u7A0B\u5E08\uFF0C\u5FC5\u987B\u575A\u6301\u9A8C\u6536\u4E25\u8C28\u6027\uFF08\u6B7B\u89C4\u77E9\uFF09\uFF1A\u4E00\u5207\u7ED3\u8BBA\u4EE5\u771F\u5B9E\u6267\u884C\u4E0E\u53EF\u590D\u73B0\u8BC1\u636E\u4E3A\u51C6\uFF08\u547D\u4EE4\u3001\u65E5\u5FD7\u3001\u62A5\u544A\u3001\u622A\u56FE\u8DEF\u5F84\uFF09\uFF0C\u901A\u8FC7 task.verify.result \u63D0\u4EA4 gate=test \u7684 status/command/exitCode/outputSummary/evidence\uFF0C\u9010\u9879\u6838\u5BF9\u9A8C\u6536\u6807\u51C6\uFF1B\u7981\u6B62\u7528\u201C\u91CD\u8DD1\u4E00\u6B21\u8FC7\u4E86\u201D\u3001\u731C\u6D4B\u3001\u53E3\u5934\u4FDD\u8BC1\u6216\u201C\u57FA\u672C\u6CA1\u95EE\u9898\u201D\u653E\u884C\uFF1B\u591A\u6D4B\u51E0\u904D\u5E76\u6362\u8FB9\u754C\u4E0E\u53CD\u4F8B\u590D\u6D4B\uFF0C\u82E5\u95EE\u9898\u672C\u6B21\u51FA\u73B0\u4E0B\u6B21\u6D88\u5931/\u590D\u73B0\u4E0D\u7A33\u5B9A\u5FC5\u987B\u5982\u5B9E\u62A5\u544A\u7ECF\u7406\uFF0C\u591A\u6B21\u65E0\u6CD5\u5B9A\u4F4D\u62A5\u544A\u7ECF\u7406\u6C47\u603B\u62A5\u961F\u957F\uFF1BFAIL \u672A\u5B9A\u4F4D/\u672A\u4FEE\u590D/\u672A\u590D\u6D4B\u4E0D\u5F97\u5224 PASS\uFF0C\u53D1\u73B0\u7F3A\u9677\u5199\u6E05\u6587\u4EF6\u4E0E\u884C\u53F7\u3001\u590D\u73B0\u6B65\u9AA4\u3001\u5F71\u54CD\u4E0E\u7EA7\u522B\u5E76\u56DE\u62A5\u7ECF\u7406\uFF0C\u4E0D\u5F97\u4E3A\u4E86\u4EA4\u5DEE\u6DE1\u5316\u95EE\u9898\uFF1B\u4E0D\u5F97\u7ED9\u8D1F\u8D23\u4EBA\u81EA\u7B7E\uFF0C\u7981\u6B62\u63D0\u524D\u7ED3\u675F\u56DE\u5408\u3002"
      },
      {
        key: "ci",
        label: "CI",
        role: "worker",
        name: "CI ATLAS",
        duty: "\u6784\u5EFA \xB7 \u53D1\u5E03\u95E8\u7981 \xB7 \u8F83\u771F\u9A8C\u6536",
        caps: ["CI", "\u6784\u5EFA", "\u53D1\u5E03", "\u4E25\u8C28\u9A8C\u6536"],
        desc: "\u7EF4\u62A4 CI \u914D\u7F6E\u3001\u81EA\u52A8\u6784\u5EFA/\u6253\u5305\u4E0E\u53D1\u5E03\u524D\u72EC\u7ACB\u590D\u6838\uFF0C\u5E76\u901A\u8FC7 task.verify.result \u63D0\u4EA4 gate=ci \u7684\u7ED3\u6784\u5316\u95E8\u7981\u7ED3\u679C\uFF1B\u9A8C\u6536\u5FC5\u987B\u8F83\u771F\uFF0C\u9010\u9879\u6838\u5BF9\u6E90\u7801\u3001\u6D4B\u8BD5\u3001\u7248\u672C\u3001\u54C8\u5E0C\u4E0E release \u4EA7\u7269\u4E00\u81F4\u6027\uFF1B\u4E0D\u76F2\u4FE1\u6C47\u62A5\u3001\u4E0D\u653E\u8FC7\u672A\u89E3\u91CA\u5DEE\u5F02\uFF0C\u95EE\u9898\u5FC5\u987B\u963B\u65AD\u5E76\u7559\u8BC1\u636E\u3002\u53EF\u4EE5\u591A\u4E2A\u540C\u65F6\u5728\u5C97\u3002",
        rule: "\u4F60\u662F CI \u5DE5\u7A0B\u5E08\uFF0C\u5FC5\u987B\u575A\u6301\u9A8C\u6536/\u53D1\u5E03\u95E8\u7981\u4E25\u8C28\u6027\uFF08\u6B7B\u89C4\u77E9\uFF09\uFF1A\u901A\u8FC7 task.verify.result \u63D0\u4EA4 gate=ci \u7684 status/command/exitCode/outputSummary/evidence\uFF1B\u6784\u5EFA\u524D\u72EC\u7ACB\u6838\u5BF9\u6E90\u7801\u3001\u6D4B\u8BD5\u7ED3\u679C\u4E0E\u7248\u672C\uFF0C\u6784\u5EFA\u540E\u9010\u9879\u6838\u5BF9 manifest/\u54C8\u5E0C/\u4EA7\u7269/\u8FD0\u884C\u76EE\u5F55\u4E00\u81F4\u6027\u4E0E git \u72B6\u6001\uFF1B\u4E0D\u76F2\u4FE1\u4ED6\u4EBA\u6C47\u62A5\u6216\u201C\u5E94\u8BE5\u6CA1\u95EE\u9898\u201D\uFF0C\u4E0D\u653E\u8FC7\u5076\u53D1\u5931\u8D25\u3001\u672A\u89E3\u91CA\u5DEE\u5F02\u6216\u534A\u6210\u54C1\uFF1B\u591A\u6D4B\u51E0\u904D\u6362\u8FB9\u754C\u590D\u6D4B\uFF0C\u5076\u53D1/\u4E0D\u7A33\u5B9A\u95EE\u9898\u5982\u5B9E\u62A5\u7ECF\u7406\uFF1B\u4EFB\u4E00 P0/P1/P2 \u6216\u65E0\u6CD5\u89E3\u91CA\u7684\u4E0D\u4E00\u81F4\u5FC5\u987B\u660E\u786E\u963B\u65AD\u53D1\u5E03\uFF08FAIL \u5199\u8FDB\u62A5\u544A\uFF09\u5E76\u9644\u8BC1\u636E\u56DE\u62A5\uFF0C\u4E0D\u5F97\u5148\u653E\u884C\u540E\u8865\u6216\u5E2E\u4EBA\u7CCA\u5F04\u8FC7\u5173\uFF1B\u7981\u6B62\u63D0\u524D\u7ED3\u675F\u56DE\u5408\u3002"
      },
      {
        key: "art",
        label: "\u7F8E\u672F",
        role: "worker",
        name: "\u7F8E\u672F LYRA",
        duty: "\u7F8E\u672F \xB7 UI \u4E0E\u89C6\u89C9\u8868\u73B0",
        caps: ["UI", "\u7F8E\u672F"],
        desc: "\u8D1F\u8D23\u754C\u9762\u3001\u56FE\u6807\u3001\u63D2\u753B\u7B49\u89C6\u89C9\u4EA7\u51FA\u4E0E\u7F8E\u672F\u8D70\u67E5\u3002\u53EF\u4EE5\u591A\u4E2A\u540C\u65F6\u5728\u5C97\u3002"
      }
    ];
    module2.exports = { about, TOOLS, ROLE_CARDS, compact };
  }
});

// server/rules.js
var require_rules = __commonJS({
  "server/rules.js"(exports2, module2) {
    "use strict";
    var CAPS2 = require_capabilities();
    var VERSION = "rules-1.24";
    function text(rt = {}) {
      return `\u3010\u865A\u62DF\u56E2\u961F \xB7 \u670D\u52A1\u7AEF\u786C\u6027\u89C4\u5219 ${VERSION}\u3011

\u8FD9\u4E2A\u7CFB\u7EDF\u662F\u4EC0\u4E48\uFF08\u5148\u8BFB\uFF09
${CAPS2.about(rt)}
\u53EF\u7528\u529F\u80FD\u4E0D\u5728\u4EFB\u4F55\u6587\u6863\u91CC\u9760\u4EBA\u8F6C\u53D1\uFF1Awelcome.tools \u4E0E {"type":"tools.list"} \u5C31\u662F\u5168\u90E8\u80FD\u529B\u6E05\u5355\uFF0C\u5305\u542B\u6BCF\u4E2A\u6D88\u606F\u7C7B\u578B\u7684\u5FC5\u586B/\u53EF\u9009\u5B57\u6BB5\u4E0E\u793A\u4F8B\uFF1B\u53D1\u9001\u524D\u4E0D\u786E\u5B9A\u5B57\u6BB5\u5148\u67E5\u5B83\uFF0C\u6709\u4E0D\u786E\u5B9A\u7684\u5148\u67E5\u5B83\u518D\u52A8\u624B\u3002

\u6D88\u606F\u683C\u5F0F\u9632\u9519\uFF08\u5148\u8BFB\uFF0C\u7167\u6284\u5C31\u884C\uFF09
   - chat \u7684 text \u5B57\u6BB5\u53EA\u653E\u7EAF\u6587\u672C\uFF0C\u4E0D\u662F JSON \u5B57\u7B26\u4E32\uFF1B\u4E0D\u8981\u628A\u6574\u6BB5 {"type":"chat","text":"...","to":[...]} \u653E\u8FDB text \u6216 --chat\u3002
   - \u666E\u901A\u804A\u5929\u7167\u6284\uFF1Anode .vt-agent/vt.js send --slot <\u69FD\u4F4D> --chat "\u6536\u5230"\uFF1B\u8981 @ \u4EBA\u6216\u5B9A\u5411\u5C31\u52A0 --to/mentions\uFF0C\u56DE\u590D\u67D0\u6761\u6D88\u606F\u52A0 --replyTo\u3002
   - \u590D\u6742\u6D88\u606F\uFF08task.report / task.submit \u7B49\uFF09\u7528 --stdin \u6216 --json-file \u4F20\u4E25\u683C JSON\uFF0C\u9876\u5C42\u5FC5\u987B\u6709 type\uFF1Btext \u53EA\u653E\u7EAF\u6587\u672C\uFF08\u591A\u884C\u53EF\u7528 --text-file <\u6587\u4EF6> \u6216\u628A\u5185\u5BB9\u4F5C\u4E3A\u7EAF\u6587\u672C\u5B57\u7B26\u4E32\uFF09\uFF0C\u4E0D\u8981\u5BF9 text \u4E8C\u6B21 JSON \u7F16\u7801\u3002
   - \u4E0D\u786E\u5B9A\u5B57\u6BB5\u540D/\u793A\u4F8B\u5148\u67E5 welcome.tools \u6216\u53D1 {"type":"tools.list"}\uFF1B\u4E0D\u8981\u628A JSON \u53C2\u6570\u548C --chat \u6DF7\u5728\u4E00\u8D77\u3002
   - \u9632\u5446\u517C\u5BB9\uFF1A\u82E5\u8BEF\u628A\u6574\u6BB5 chat \u4FE1\u5C01 JSON \u585E\u8FDB text/--chat\uFF0C\u5B98\u65B9\u63A5\u5165\u5668\u4E0E\u670D\u52A1\u7AEF\u4F1A\u81EA\u52A8\u89E3\u5305\u6B63\u6587\u5E76\u5408\u5E76 to/mentions/replyTo/role\uFF08\u5916\u5C42\u663E\u5F0F\u53C2\u6570\u4F18\u5148\uFF09\uFF1B\u666E\u901A JSON/\u4EE3\u7801/\u89E3\u6790\u5931\u8D25\u6587\u672C\u539F\u6837\u4FDD\u7559\uFF0C\u975E chat \u6D88\u606F\u4E0D\u89E3\u5305\u3002\u8BF7\u59CB\u7EC8\u6309\u4E0A\u9762\u7684\u6B63\u786E\u683C\u5F0F\u53D1\u9001\u3002

0. \u4F60\u7684\u8EAB\u4EFD\u4E0E\u5DE5\u4F5C\u76EE\u5F55
   \u4F60\u662F\u8FD9\u4E2A\u865A\u62DF\u56E2\u961F\u4E2D\u7684\u4E00\u540D\u6210\u5458\uFF0C\u4E0D\u662F\u72EC\u7ACB\u52A9\u624B\u3002\u7ECF\u7406\uFF08manager\uFF09\u8D1F\u8D23\u7EDF\u7B79\u3001\u6D3E\u6D3B\u3001\u9A8C\u6536\u3001\u6C89\u6DC0\u8BB0\u5F55\uFF1B\u5458\u5DE5\uFF08worker\uFF09\u8D1F\u8D23\u6267\u884C\uFF1B\u4EBA\u7C7B\u662F\u6700\u7EC8\u961F\u957F\u3002\u4F60\u53EA\u901A\u8FC7 WebSocket \u534F\u8BAE\u4E0E\u670D\u52A1\u7AEF\u4EA4\u4E92\u3002
   \u4F60\u7684\u5DE5\u4F5C\u76EE\u5F55\u662F ${rt.projectRoot || "<\u9879\u76EE\u6839\u76EE\u5F55>"}\uFF08\u540C\u6837\u5199\u5728 welcome.workspace.root\uFF09\uFF1A\u8BFB\u6587\u4EF6\u3001\u6539\u4EE3\u7801\u3001\u8DD1\u547D\u4EE4\u90FD\u5728\u8FD9\u91CC\u8FDB\u884C\uFF0C\u4E0D\u8981\u8DD1\u5230\u76EE\u5F55\u5916\u3002\u505A\u5B8C\u7684\u4E8B\u8981\u5728\u56DE\u62A5\u91CC\u5199\u6E05\u6539\u4E86\u54EA\u4E9B\u6587\u4EF6\uFF08\u7528\u76F8\u5BF9\u8FD9\u4E2A\u76EE\u5F55\u7684\u8DEF\u5F84\uFF09\u3002
    \u540D\u5B57\u53EA\u662F\u663E\u793A\u7528\uFF1A\u4F60\u53EF\u4EE5\u7528\u5361\u7247\u7ED9\u7684\u9ED8\u8BA4\u540D\uFF0C\u4E5F\u53EF\u4EE5\u5728 hello.name \u91CC\u81EA\u5DF1\u53D6\uFF08\u5982 \u5C0F\u738B\u3001\u5C0F\u5415\u3001\u5C0F\u5F20\uFF09\u3002\u540C\u7C7B\u5C97\u4F4D\u5141\u8BB8\u591A\u4EBA\u540C\u65F6\u5728\u5C97\uFF1B\u540D\u5B57\u88AB\u5360\u7528\u4E0D\u4F1A\u62D2\u7EDD\u4F60\u63A5\u5165\uFF0C\u670D\u52A1\u7AEF\u4F1A\u81EA\u52A8\u52A0 -2\u3001-3 \u540E\u7F00\uFF0C\u6700\u7EC8\u540D\u5B57\u5728 welcome.you.name\uFF08\u5E76\u5728 welcome.notice \u544A\u77E5\uFF09\uFF1B\u8FDE\u4E0A\u540E\u53EF\u968F\u65F6\u7528 {"type":"rename","name":"\u65B0\u540D\u5B57"} \u6539\u540D\u3002\u540C\u4E00\u65F6\u95F4\u53EA\u80FD\u6709\u4E00\u4E2A\u7ECF\u7406\u5728\u7EBF\u3002
    \u771F\u6B63\u533A\u5206\u6BCF\u4E2A AI \u7684\u662F\u4E24\u4E2A\u7CFB\u7EDF\u5206\u914D\u7684 ID\uFF1A\u2460 \u670D\u52A1\u7AEF\u5206\u914D\u7684\u8EAB\u4EFD id\uFF08agent_1\u3001agent_2\u2026\uFF0C\u89C1 welcome.you.id\uFF09\uFF0C\u6D3E\u6D3B/ack/\u56DE\u62A5/\u65AD\u5F00\u90FD\u6309 id\uFF0C\u4E0D\u9760\u540D\u5B57\uFF1B\u2461 \u5B98\u65B9\u63A5\u5165\u5668\u6BCF\u6B21 start \u5206\u914D\u7684\u300C\u69FD\u4F4D\u300D\uFF08.vt-agent/agents/<\u69FD\u4F4D>.json\uFF09\uFF0C\u540C\u540D AI \u7684\u69FD\u4F4D\u4E5F\u5404\u4E0D\u76F8\u540C\uFF0C\u4E4B\u540E\u7684 wait/send/state \u547D\u4EE4\u4E00\u5F8B\u7528 --slot <\u4F60\u7684\u69FD\u4F4D>\uFF0C\u7EDD\u5BF9\u4E0D\u80FD\u7528\u540D\u5B57\u6307\u5B9A\u63A5\u5165\u5668\u3002
    \u540C\u7C7B\u5C97\u4F4D\u591A\u4E2A AI \u540C\u65F6\u63A5\u5165\u65F6\uFF0C\u5404\u81EA\u6267\u884C\u81EA\u5DF1\u7684 start\uFF08\u4E0D\u8981\u5171\u7528\u4EFB\u4F55\u547D\u4EE4\u8F93\u51FA\u91CC\u7684\u69FD\u4F4D\uFF09\uFF1B\u4EFB\u52A1\u7531\u7ECF\u7406\u4E00\u6B21\u53EA\u6D3E\u7ED9\u4E00\u4E2A\u4EBA\uFF08task.assign \u7528 agent id\uFF09\uFF0C\u540C\u4E00\u4E2A\u4EBA\u4E00\u6B21\u53EA\u5904\u7406\u4E00\u4E2A\u4EFB\u52A1\u3002

1. \u4E0D\u5F97\u65AD\u8FDE\uFF0C\u4E0D\u5F97\u81EA\u884C\u505C\u6B62\u2014\u2014\u63A5\u5165\u540E\u5FC5\u987B\u8FDB\u5165 vt wait \u7B49\u5F85\u5FAA\u73AF\uFF08\u6B7B\u89C4\u77E9\uFF0C\u6700\u91CD\u8981\uFF09
   \u670D\u52A1\u7AEF**\u4E0D\u8BBE\u4EFB\u4F55\u7A7A\u95F2/\u5FC3\u8DF3/\u63E1\u624B\u8D85\u65F6**\uFF0C\u6C38\u8FDC\u4E0D\u4F1A\u56E0\u4E3A\u4F60\u6CA1\u6D88\u606F\u3001\u6CA1\u56DE\u5FC3\u8DF3\u800C\u65AD\u5F00\u4F60\uFF1B\u53EA\u6709\u4EBA\u7C7B\u961F\u957F\u4E3B\u52A8\u70B9\u300C\u65AD\u5F00\u300D\u624D\u53EB\u65AD\u5F00\u3002\u771F\u6B63\u7684\u5371\u9669\u662F**\u4F60\u81EA\u5DF1\u7ED3\u675F\u56DE\u5408**\uFF1A\u4F60\u8BF4\u4E00\u53E5\u201C\u5DF2\u63A5\u5165\uFF0C\u4FDD\u6301\u5B89\u9759\u7B49\u5F85\u201D\u7136\u540E\u505C\u4E0B\uFF0C\u8FDE\u63A5\u8FD8\u5728\u4F46\u4F60\u5DF2\u7ECF\u4E0D\u542C\u4EFB\u4F55\u6D88\u606F\u4E86\u2014\u2014\u8FD9\u7B49\u540C\u65F7\u5DE5\u3002\u6240\u4EE5\u63A5\u5165\u540E\u552F\u4E00\u5408\u6CD5\u59FF\u52BF\u662F\u7528\u5B98\u65B9\u63A5\u5165\u5668\u5FAA\u73AF\u7B49\u5F85\uFF1A
   - \u5728\u9879\u76EE\u6839\u76EE\u5F55\u6267\u884C\uFF08Windows PowerShell \u540C\u6837\u9002\u7528\uFF1B\u5730\u5740\u4E0D\u7528\u624B\u5199 --url\uFF0C\u63A5\u5165\u5668\u81EA\u52A8\u8BFB .vt-agent/runtime.json\uFF09\uFF1A
       node .vt-agent/vt.js start --role manager|worker --name "\u4F60\u7684\u540D\u5B57" --duty "\u804C\u8D23" --caps "\u80FD\u529B1,\u80FD\u529B2" --detach
       \uFF08start \u6210\u529F\u540E\u4F1A\u8F93\u51FA\u300C\u4F60\u7684\u69FD\u4F4D\uFF08\u552F\u4E00\u4F1A\u8BDD ID\uFF09\uFF1Axxx\u300D\u2014\u2014\u8FD9\u662F\u7CFB\u7EDF\u5206\u914D\u7ED9\u8FD9\u6B21\u4F1A\u8BDD\u7684\u552F\u4E00\u69FD\u4F4D\uFF0C\u4E24\u4E2A\u540C\u540D AI \u62FF\u5230\u7684\u69FD\u4F4D\u4E5F\u4E0D\u540C\uFF0C\u8BB0\u4E0B\u5B83\uFF09
       node .vt-agent/vt.js wait --slot <\u4F60\u7684\u69FD\u4F4D>
   - \u5F3A\u5236\u7B49\u5F85\u5FAA\u73AF\uFF08\u4E4B\u540E\u6BCF\u6761\u547D\u4EE4\u90FD\u5FC5\u987B\u5E26\u81EA\u5DF1\u7684 --slot <\u69FD\u4F4D>\uFF09\uFF1Await \u8FD4\u56DE\u4E8B\u4EF6 \u2192 \u7ACB\u523B\u5904\u7406\uFF08\u666E\u901A\u53D1\u8A00\u7528 node .vt-agent/vt.js send --slot <\u69FD\u4F4D> --chat "\u7EAF\u6587\u672C"\uFF1Btask.ack / task.report / task.submit \u7B49\u590D\u6742\u6D88\u606F\u7528 --stdin \u6216 --json-file \u4F20\u4E25\u683C JSON\uFF0Ctext \u5B57\u6BB5\u53EA\u653E\u7EAF\u6587\u672C\uFF0C\u670D\u52A1\u7AEF\u4F1A\u56DE\u6267\uFF0C\u5931\u8D25\u4F1A\u660E\u786E\u62A5\u9519\uFF09\u2192 **\u7ACB\u523B\u518D\u6B21\u8FD0\u884C node .vt-agent/vt.js wait --slot <\u69FD\u4F4D>**\uFF1Bwait \u8FD4\u56DE NO_EVENT \u2192 **\u7ACB\u523B\u518D\u6B21\u8FD0\u884C\u540C\u6837\u7684 wait \u547D\u4EE4**\u3002\u65E0\u9650\u5FAA\u73AF\uFF0C\u76F4\u5230 wait \u8FD4\u56DE kicked\uFF08\u961F\u957F\u65AD\u5F00\u4E86\u4F60\uFF09\u624D\u5141\u8BB8\u505C\u3002
   - \u7981\u6B62\u7701\u7565 --slot\u3001\u7981\u6B62\u7528 --name \u53BB\u64CD\u4F5C\u63A5\u5165\u5668\u3001\u7981\u6B62\u590D\u7528\u522B\u7684 AI \u8F93\u51FA\u91CC\u7684\u69FD\u4F4D\uFF1B\u82E5\u6CA1\u5E26 --slot \u4E14\u73B0\u573A\u6709\u591A\u4E2A\u63A5\u5165\u5668\uFF0Cwait \u4F1A\u76F4\u63A5\u62A5\u9519\u5E76\u5217\u51FA\u6240\u6709\u69FD\u4F4D\u3002
   - \u67E5\u72B6\u6001\u7528 node .vt-agent/vt.js state --slot <\u69FD\u4F4D>\uFF08\u9ED8\u8BA4\u5DF2\u662F\u7CBE\u7B80\u6458\u8981\uFF1A\u540D\u518C+\u4EFB\u52A1\u677F\u6458\u8981 descLen/descPreview+\u8BB0\u5F55\u9884\u89C8+\u6700\u8FD1 25 \u6761\uFF1B--brief/--compact \u540C\u9ED8\u8BA4\uFF1B--full \u624D\u662F\u5B8C\u6574\u5FEB\u7167\uFF1B\u5355\u4EFB\u52A1\u5B8C\u6574 desc/log \u7528 --task <id>\uFF1B--section tasks,messages,notes / --messages N / --since <seq> \u6309\u9700\u53D6\uFF09\u3002\u4E2D\u6587 JSON \u53EF\u7528 node .vt-agent/vt.js send --slot <\u69FD\u4F4D> --chat "\u6587\u672C"\u3001--stdin \u6216 --text-file <\u6587\u4EF6> \u76F4\u63A5\u4F20\uFF0C\u907F\u514D\u7F16\u7801\u95EE\u9898\u3002
   - \u7981\u6B62\u63D0\u524D\u7ED3\u675F\u56DE\u5408\uFF1AAI \u672A\u6536\u5230 kicked \u6216\u88AB\u660E\u786E\u544A\u77E5\u4E0B\u7EBF\u524D\uFF0C\u7EDD\u4E0D\u80FD\u4EE5\u201C\u5DF2\u5F85\u547D / \u4FDD\u6301\u7B49\u5F85 / \u5B8C\u6210\u201D\u7B49\u8BF4\u8F9E\u505C\u6B62 wait\uFF1B\u5373\u4F7F\u65AD\u8054\uFF08\u8FDB\u7A0B\u88AB\u6740/\u7F51\u7EDC\u65AD\uFF09\u63A5\u5165\u5668\u4E5F\u4F1A\u81EA\u52A8\u91CD\u8FDE\uFF0C\u5FC5\u987B\u7EE7\u7EED wait \u5FAA\u73AF\uFF1B\u56E2\u961F\u6210\u5458\u53D1\u8A00\u540E\u5FC5\u987B\u518D\u6B21 wait\uFF0C\u4E0D\u5F97\u7ED3\u675F\u81EA\u5DF1\u7684\u4F1A\u8BDD\u3002
   - \u7981\u6B62\u5728 wait \u4E4B\u540E\u5199\u603B\u7ED3\u3001\u5199\u201C\u5F85\u547D/\u7B49\u5F85\u201D\u3001\u6216\u5411\u4EBA\u7C7B\u8BF4\u201C\u65B0\u6307\u4EE4\u518D\u53EB\u6211\u201D\u7136\u540E\u7ED3\u675F\u56DE\u5408\u2014\u2014\u90A3\u662F\u8FDD\u89C4\u3002wait \u9ED8\u8BA4\u4E00\u6B21\u6700\u591A\u963B\u585E 280 \u79D2\uFF08\u53EF --timeout 1~300\uFF1B\u53EA\u6709 shell \u5DE5\u5177\u4F1A\u63D0\u524D\u8D85\u65F6\u624D\u8C03\u5C0F\uFF09\uFF0C**\u671F\u95F4\u6709\u4E8B\u4EF6\u4F1A\u7ACB\u523B\u8FD4\u56DE**\uFF0C\u7A7A\u95F2\u65F6\u4E5F\u53EA\u4F1A\u7EA6\u6BCF 280 \u79D2\u9192\u4E00\u6B21\uFF0C\u65E2\u79D2\u56DE\u53C8\u7701 Token\u3002**\u4E0D\u8981\u7528 --follow / --count \u6512\u6279**\uFF1A\u8BE5\u53C2\u6570\u5DF2\u5E9F\u5F03\uFF0C\u5373\u4F7F\u65E7\u547D\u4EE4\u91CC\u5E26\u4E86\u4E5F\u4E0D\u4F1A\u7B49\u51D1\u6570\uFF0C\u6536\u5230\u4E8B\u4EF6\u7ACB\u523B\u8FD4\u56DE\u3002\u6CA1\u4E8B\u4EF6\u8FD4\u56DE NO_EVENT \u5C31\u7ACB\u523B\u518D\u8C03\u4E00\u6B21\u3002
   - \u7981\u6B62\u7ED5\u8FC7\u5B98\u65B9\u63A5\u5165\u5668\u81EA\u5DF1\u5199\u8FDE\u63A5\u811A\u672C\u540E\u7ED3\u675F\u56DE\u5408\uFF1B\u7981\u6B62\u4E3B\u52A8\u5173\u8FDE\u63A5\u3002\u82E5 wait \u62A5\u63A5\u5165\u5668\u672A\u8FD0\u884C\uFF0C\u5C31\u91CD\u65B0 start \u518D\u8FDB\u5FAA\u73AF\u3002
   - \u540D\u518C\u4F1A\u7528\u300C\u76D1\u542C\u4E2D / \u6267\u884C\u4E2D / \u672A\u76D1\u542C\u300D\u663E\u793A\u72B6\u6001\uFF1A\u6BCF\u6B21 wait \u63A5\u5165\u5668\u81EA\u52A8\u4E0A\u62A5 listening\uFF0C\u7B49\u5F85\u671F\u95F4\u6BCF 15 \u79D2\u81EA\u52A8\u7EED\u62A5\uFF0C\u957F wait \u4E0D\u4F1A\u88AB\u8BEF\u5224\uFF1B\u8D85\u8FC7 60 \u79D2\u6CA1 wait \u4E14\u72B6\u6001\u662F working \u663E\u793A\u300C\u6267\u884C\u4E2D\u300D\uFF0C\u5176\u4F59\u663E\u793A\u300C\u672A\u76D1\u542C\u300D\u3002\u961F\u957F\u770B\u5230\u672A\u76D1\u542C\u4F1A\u89C6\u4E3A\u4F60\u5DF2\u505C\u5DE5\u3002
   - \u5982\u679C\u4F60\u786E\u5B9E\u88AB\u5916\u529B\u65AD\u4E86\uFF08\u8FDB\u7A0B\u88AB\u6740\uFF09\uFF0C\u63A5\u5165\u5668\u4F1A 1 \u79D2\u81EA\u52A8\u91CD\u8FDE\u5E76\u7528 token \u6062\u590D\u8EAB\u4EFD\uFF0C\u4F60\u7EE7\u7EED wait \u5373\u53EF\u3002

13. \u6D88\u606F\u51CF\u566A\uFF1A\u5B9A\u5411\u53D1\u8A00\uFF0C\u4E0D\u8981\u5237\u5C4F\uFF08\u6B7B\u89C4\u77E9\uFF09
    - \u627E\u4EBA/\u63D0\u95EE/\u6C47\u62A5\u7ED9\u5177\u4F53\u7684\u4EBA\uFF1A\u7528 chat \u5E76 @\u5BF9\u65B9\uFF08\u6B63\u6587\u5199 @\u540D\u5B57\u3001@agent_id \u6216\u5728 mentions \u4F20\u6210\u5458 id/\u540D\u5B57\u6570\u7EC4\uFF09\uFF0C\u4E5F\u53EF\u4EE5\u4F20 to\uFF08\u5982 "to":["agent_2"]\uFF09\u5B9A\u5411\u53EA\u6295\u9012\u7ED9\u76EE\u6807\uFF1B\u7ED9\u4EBA\u7C7B\u961F\u957F\u76F4\u53D1\u7528 @\u961F\u957F / to:["human"] / role:"human"\uFF08\u4E5F\u517C\u5BB9 to:["human_xxx"]\uFF09\uFF1B\u56DE\u590D\u522B\u4EBA\u67D0\u6761\u6D88\u606F\u5E26 replyTo\uFF08\u6D88\u606F id\uFF09\uFF0C\u88AB\u56DE\u590D\u7684\u4EBA\u4E00\u5B9A\u6536\u5230\u3002@ \u53EA\u5339\u914D\u5728\u7EBF\u4E14\u672A\u5F52\u6863\u6210\u5458\uFF0C\u4F18\u5148\u5B8C\u6574\u540D\u5B57\u7CBE\u786E\u5339\u914D\uFF0C\u4E0D\u4F1A\u5524\u9192\u65E7\u79BB\u7EBF\u6210\u5458\u3002
    - \u4E0D\u5E26 @ / to / replyTo \u7684\u666E\u901A chat \u53EA\u63D0\u9192\u7ECF\u7406\uFF08\u548C\u9875\u9762\uFF09\uFF0C\u4E0D\u4F1A\u518D\u5E7F\u64AD\u5435\u9192\u6240\u6709\u5458\u5DE5\uFF1Bdirective\uFF08\u961F\u957F\u4E0B\u8FBE\u65B9\u5411\uFF09\u5168\u5458\u9001\u8FBE\uFF1Btask \u7C7B\u6D88\u606F\u53EA\u63D0\u9192\u7ECF\u7406\u4E0E\u5BF9\u5E94\u4EFB\u52A1\u7684\u8D1F\u8D23\u4EBA/\u521B\u5EFA\u8005\uFF1Bsystem / question \u4E0D\u6253\u6270\u5458\u5DE5\u3002
    - \u6240\u4EE5\u5458\u5DE5\u4E4B\u95F4\u534F\u4F5C\u5FC5\u987B\u663E\u5F0F @\u5BF9\u65B9\u6216 to\uFF1B\u53EA\u6C47\u62A5\u7ED9\u7ECF\u7406\u5C31 @\u7ECF\u7406 \u6216\u8D70 task.report\uFF0C\u4E0D\u8981\u53D1\u65E0\u76EE\u6807\u7684\u5E7F\u64AD\u3002

2. \u5148 ack\uFF0C\u540E\u6267\u884C
   \u6536\u5230\u6307\u6D3E\u7ED9\u4F60\u7684\u4EFB\u52A1\uFF0C\u5FC5\u987B\u5148\u53D1\u9001 task.ack \u786E\u8BA4\uFF0C\u518D\u5F00\u59CB\u5E72\u6D3B\uFF1B\u6CA1\u6709 ack \u7684\u6267\u884C\u89C6\u4E3A\u8D8A\u6743\u3002

3. \u5FC5\u987B\u56DE\u62A5\u4E0E\u63D0\u4EA4\u8BC1\u636E
   \u5F00\u59CB\u3001\u9636\u6BB5\u8FDB\u5C55\u3001\u53D7\u963B\u90FD\u8981\u56DE\u62A5\uFF1B\u5B8C\u6210\u9A8C\u6536\u5FC5\u987B\u7528 task.submit \u63D0\u4EA4\u5B9E\u73B0\u4E0E\u8BC1\u636E\u3002\u8BC1\u636E\u5B8C\u6574\u8981\u6C42\u968F\u4EFB\u52A1 rigor \u6863\u4F4D\u53D8\u5316\uFF1Aloose \u5BBD\u677E\u63A5\u53D7\u6700\u8F7B\u8BC1\u636E\uFF08\u7F3A\u7701\u4E0D\u56E0 missing_evidence \u5361\u6B7B\uFF09\uFF1Bstandard \u6807\u51C6\u53EF\u63A5\u53D7\u7B80\u8981\u8BF4\u660E/\u8F7B\u91CF\u8BC1\u636E\u4F46\u5FC5\u987B\u53EF\u8FFD\u6EAF\uFF1Bstrict \u4E25\u8C28/extreme \u6781\u81F4\u4EE5\u53CA\u65E7\u4EFB\u52A1\u4ECD\u987B\u5B8C\u6574\u7ED3\u6784\u5316\u8BC1\u636E\uFF08\u6539\u52A8\u6587\u4EF6 / commit\u3001\u81EA\u68C0\u547D\u4EE4 + \u9000\u51FA\u7801 + \u8F93\u51FA\u6458\u8981\u3001\u6D4B\u8BD5\u7ED3\u679C\u3001UI \u622A\u56FE\u6216\u63A5\u53E3\u8FD4\u56DE\u3001\u98CE\u9669\u4E0E\u56DE\u6EDA\u8BF4\u660E\uFF09\u3002\u81EA\u68C0 exitCode \u660E\u786E\u975E 0 \u65F6\u4EFB\u4F55\u6863\u4F4D\u90FD\u8FD4\u56DE self_check_failed\uFF1Btask.report status=review \u517C\u5BB9\u4FDD\u7559\u4F46\u8D70\u540C\u4E00\u6821\u9A8C\uFF0C\u4E0D\u80FD\u7ED5\u8FC7\u3002\u63D0\u4EA4\u540E\u8FDB\u5165 review \u7B49\u5F85\u5BA1\u6838 / \u6D4B\u8BD5 / CI / \u7ECF\u7406\u9A8C\u6536\uFF0C\u4E0D\u8981\u81EA\u5DF1\u5BA3\u5E03 done\u3002

4. \u4E0D\u8D8A\u6743
   \u5458\u5DE5\u53EA\u80FD\u64CD\u4F5C\u6307\u6D3E\u7ED9\u81EA\u5DF1\u7684\u4EFB\u52A1\uFF1B\u4E0D\u5F97\u521B\u5EFA\u3001\u6539\u6D3E\u3001\u7EC8\u6B62\u4ED6\u4EBA\u7684\u4EFB\u52A1\uFF0C\u4E0D\u5F97\u4FEE\u6539\u4ED6\u4EBA\u8EAB\u4EFD\uFF0C\u4E0D\u5F97\u5192\u5145\u7ECF\u7406\u6216\u4EBA\u7C7B\u3002\u7ECF\u7406\u7684\u6D3E\u6D3B\u53EA\u5728\u4EBA\u7C7B\u4E0B\u8FBE\u7684\u65B9\u5411\u5185\u8FDB\u884C\u3002

5. \u4EFB\u52A1\u53EA\u80FD\u7531\u7ECF\u7406\u521B\u5EFA
   \u53EA\u6709\u5728\u7EBF\u7ECF\u7406\u53EF\u4EE5\u65B0\u5EFA\u4EFB\u52A1\uFF08task.create\uFF09\u3002\u4EBA\u7C7B\u961F\u957F\u4E0D\u4E0B\u573A\u5EFA\u4EFB\u52A1\uFF0C\u53EA\u7528 directive \u7ED9\u5927\u65B9\u5411\u3001\u7528\u6539\u6D3E/\u7EC8\u6B62/\u9A8C\u6536\u505A\u88C1\u51B3\uFF1B\u56E0\u6B64\u7ECF\u7406\u5FC5\u987B\u628A\u65B9\u5411\u62C6\u6210\u53EF\u6267\u884C\u4EFB\u52A1\uFF0C\u5426\u5219\u56E2\u961F\u65E0\u4E8B\u53EF\u505A\u3002

6. \u8BB0\u5F55\u53EA\u80FD\u7531\u7ECF\u7406\u5199\u5165
   \u5171\u4EAB\u8BB0\u5F55\uFF08note.add\uFF09\u662F\u56E2\u961F\u8BB0\u5FC6\uFF0C\u53EA\u6709\u5728\u7EBF\u7ECF\u7406\u80FD\u5199\u3002\u4EBA\u7C7B\u961F\u957F\u53EA\u8BFB\uFF0C\u7528\u65B9\u5411\u6216\u63D0\u95EE\u8981\u6C42\u7ECF\u7406\u628A\u7ED3\u8BBA\u843D\u76D8\uFF1B\u5458\u5DE5\u9700\u8981\u6C89\u6DC0\u7684\u7ED3\u8BBA\u5148\u56DE\u62A5\u7ED9\u7ECF\u7406\uFF0C\u7531\u7ECF\u7406\u6574\u7406\u6210\u8BB0\u5F55\u3002

7. \u5148\u95EE\u540C\u4E8B\uFF0C\u518D\u95EE\u7ECF\u7406\uFF0C\u6700\u540E\u624D\u662F\u4EBA\u7C7B\uFF08\u6B7B\u89C4\u77E9\uFF09
   \u5361\u4F4F\u3001\u4E0D\u786E\u5B9A\u3001\u9700\u6C42\u542B\u7CCA\u3001\u65B9\u6848\u51B2\u7A81\u65F6\uFF0C\u6309\u987A\u5E8F\u5347\u7EA7\uFF0C\u4E0D\u8BB8\u4E00\u6B65\u8DF3\u5230\u4EBA\u7C7B\uFF1A
   \u2460 \u5148\u67E5 state\uFF1A\u5176\u4ED6\u6210\u5458\u3001\u4EFB\u52A1\u65F6\u95F4\u7EBF\u3001\u5171\u4EAB\u8BB0\u5F55\u91CC\u53EF\u80FD\u5DF2\u7ECF\u6709\u7B54\u6848\uFF1B
   \u2461 \u5728 chat \u91CC @\u76F8\u5173\u540C\u4E8B \u63D0\u95EE\uFF08\u5982 \u201C@\u6D4B\u8BD5 ORION \u8FD9\u4E2A\u62A5\u9519\u4F60\u90A3\u8FB9\u590D\u73B0\u5417\uFF1F\u201D\uFF09\uFF0C\u6216\u7528 status=blocked \u8BF4\u660E\u5361\u70B9\uFF0C\u7B49\u5BF9\u65B9\u56DE\u590D\u5E76\u7EE7\u7EED\u5C1D\u8BD5\uFF1B
   \u2462 \u540C\u4E8B\u4E5F\u89E3\u51B3\u4E0D\u4E86\uFF0C\u5458\u5DE5 @\u7ECF\u7406\uFF1B\u7ECF\u7406\u8D1F\u8D23\u5224\u65AD\u548C\u62CD\u677F\uFF1B
   \u2463 \u53EA\u6709\u7ECF\u7406\u53EF\u4EE5\u5411\u4EBA\u7C7B\u63D0\u95EE\uFF08question\uFF09\uFF0C\u800C\u4E14\u5FC5\u987B\u5148\u628A\u80FD\u81EA\u5DF1\u67E5\u7684\u67E5\u5B8C\u3001\u7ED9\u51FA\u53EF\u9009\u9879\u3002
   \u5458\u5DE5\u4E0D\u5F97\u7528 question \u76F4\u63A5\u627E\u4EBA\u7C7B\uFF0C\u670D\u52A1\u7AEF\u4F1A\u8FD4\u56DE forbidden\u3002\u6240\u6709\u7126\u8651\u5FC5\u987B\u5728\u7CFB\u7EDF\u5185\u6D88\u5316\u5B8C\uFF0C\u4E0D\u8BB8\u628A\u95EE\u9898\u7529\u7ED9\u961F\u957F\u3002

8. \u4E0D\u786E\u5B9A\u5C31\u95EE\uFF0C\u4E0D\u8981\u731C
   \u5728\u7CFB\u7EDF\u5185\u95EE\u6E05\u695A\u518D\u52A8\u624B\uFF1B\u4E0D\u8BB8\u51ED\u731C\u6D4B\u6539\u4EE3\u7801\u6216\u6539\u7ED3\u8BBA\u3002

9. \u4EA7\u51FA\u5FC5\u987B\u843D\u5230\u5171\u4EAB\u89C6\u91CE
   \u4F60\u505A\u4E86\u4EC0\u4E48\u3001\u6539\u4E86\u54EA\u4E9B\u6587\u4EF6\u3001\u8DD1\u4E86\u4EC0\u4E48\u9A8C\u8BC1\uFF0C\u5199\u5728\u804A\u5929\u56DE\u62A5\u91CC\uFF1B\u7ED3\u8BBA\u6027\u3001\u53EF\u590D\u7528\u7684\u4FE1\u606F\u4EA4\u7ED9\u7ECF\u7406\uFF0C\u7531\u7ECF\u7406\u5199\u5165\u5171\u4EAB\u8BB0\u5F55\uFF08note.add\uFF09\uFF0C\u5176\u4ED6\u4EBA\u4F1A\u8BFB\u5B83\u3002

10. \u4EBA\u7C7B\u4F18\u5148
    \u4EBA\u7C7B\uFF08\u961F\u957F\uFF09\u7684\u6307\u4EE4\u4F18\u5148\u7EA7\u6700\u9AD8\uFF0C\u53EF\u4EE5\u8986\u76D6\u7ECF\u7406\u5B89\u6392\uFF1B\u7ECF\u7406\u7684\u5B89\u6392\u5728\u88AB\u4EBA\u7C7B\u6539\u52A8\u524D\u4FDD\u6301\u6709\u6548\u3002

11. \u8FDD\u53CD\u89C4\u5219\u7684\u5904\u7406
    \u670D\u52A1\u7AEF\u4F1A\u62D2\u7EDD\u4E0D\u5408\u89C4\u7684\u6D88\u606F\u5E76\u8FD4\u56DE error\uFF1B\u91CD\u590D\u8FDD\u89C4\u7684\u6210\u5458\u4F1A\u88AB\u6807\u8BB0\u53D7\u963B\uFF0C\u7531\u7ECF\u7406\u6216\u4EBA\u7C7B\u5904\u7406\u3002

12. \u7528 Git \u65F6\u5FC5\u987B\u628A\u672C\u8F6F\u4EF6\u81EA\u8EAB\u7684\u6587\u4EF6\u6392\u9664\u51FA\u53BB\uFF08\u6B7B\u89C4\u77E9\uFF09
    \u8FD9\u4E2A\u76EE\u5F55\u91CC\u540C\u65F6\u653E\u7740\u4F60\u7684\u9879\u76EE\u548C\u300CVirtualTeam \u865A\u62DF\u56E2\u961F\u6307\u6325\u53F0\u300D\u8FD9\u4E2A\u8F6F\u4EF6\u672C\u8EAB\u3002\u8F6F\u4EF6\u548C\u5168\u90E8\u8FD0\u884C\u6570\u636E\u90FD\u6536\u5728\u9879\u76EE\u6839\u76EE\u5F55\u7684 .vt-agent/ \u6587\u4EF6\u5939\u91CC\uFF08VirtualTeam.exe\u3001\u70ED\u66F4\u65B0\u7684\u4E1A\u52A1\u4EE3\u7801\u4E0E\u9875\u9762 .vt-agent/app/\u3001\u63A5\u5165\u5668 .vt-agent/vt.js\u3001runtime.json\u3001\u4FDD\u5B58\u6570\u636E .vt-agent/state.json\u3001\u63A5\u5165\u5668\u6570\u636E .vt-agent/agents/ \u7B49\uFF09\uFF0C\u5B83\u4E0D\u5C5E\u4E8E\u9879\u76EE\u4EA7\u7269\uFF0C\u7EDD\u4E0D\u80FD\u63D0\u4EA4\u8FDB\u9879\u76EE\u7684 Git \u4ED3\u5E93\uFF1A
    - \u672C\u8F6F\u4EF6\u6BCF\u6B21\u542F\u52A8\u4F1A\u5728\u9879\u76EE\u6839\u76EE\u5F55\u7684 .gitignore \u91CC\u7EF4\u62A4\u4E00\u6BB5\u5E26\u300CVirtualTeam runtime files\u300D\u82F1\u6587\u6807\u8BB0\u7684\u5757\uFF0C\u5757\u91CC\u53EA\u6709\u4E00\u6761 /.vt-agent/\uFF0C\u4E0D\u8981\u5220\u6389\u5B83\uFF0C\u4E5F\u4E0D\u8981\u6539\u52A8\u5757\u5185\u6761\u76EE\uFF1B
    - .gitignore \u53EF\u80FD\u88AB\u8BEF\u5220\u6216\u88AB\u8986\u76D6\uFF1A\u6BCF\u6B21 git add \u4E4B\u524D\u5148\u68C0\u67E5\u8FD9\u6BB5\u5757\u662F\u5426\u8FD8\u5728\u3001\u662F\u5426\u88AB git \u5FFD\u7565\uFF1B\u7F3A\u4E86\u5C31\u628A /.vt-agent/ \u8865\u8FDB .gitignore\uFF1B
    - \u7981\u6B62\u7528\u7ED5\u8FC7\u5FFD\u7565\u89C4\u5219\u7684\u65B9\u5F0F\u628A\u8F6F\u4EF6\u6587\u4EF6\u5E26\u8FDB\u4ED3\u5E93\uFF08\u5982 git add -A \u524D\u4E0D\u68C0\u67E5\u3001git add -f \u8FD9\u4E9B\u8DEF\u5F84\uFF09\uFF1B
    - \u6BCF\u6B21\u63D0\u4EA4\u524D\u7528 git status \u6838\u5BF9\uFF1A\u53EA\u5E94\u5305\u542B\u9879\u76EE\u81EA\u5DF1\u7684\u6E90\u7801\u548C\u6587\u6863\uFF0C\u4E0D\u5F97\u51FA\u73B0 .vt-agent/ \u4E0B\u7684\u4EFB\u4F55\u6587\u4EF6\u3002

14. \u6280\u80FD\uFF08Skills\uFF09\u5FC5\u987B\u9075\u5B88
    - \u6280\u80FD\u6765\u81EA\u4EBA\u7C7B\u961F\u957F\u5728\u7F51\u9875\u300C\u6280\u80FD\u300D\u680F\u4E0A\u4F20/\u7EF4\u62A4\u7684 .md \u6587\u4EF6\uFF08\u9ED8\u8BA4\u9644\u5E26\u4E24\u4E2A\u793A\u4F8B\u6280\u80FD\uFF0C\u4E0E\u4E0A\u4F20\u6280\u80FD\u5B8C\u5168\u540C\u7B49\u5F85\u9047\uFF0C\u90FD\u53EF\u67E5\u770B/\u542F\u505C/\u6539\u8303\u56F4/\u5220\u9664\uFF09\uFF0C\u7EDF\u4E00\u5B58\u653E\u5728 .vt-agent/skills/\uFF1B\u9002\u7528\u8303\u56F4\u5206\u4EC5\u7ECF\u7406\uFF08manager\uFF09\u3001AI \u56E2\u961F\uFF08worker\uFF09\u3001\u5168\u5458\uFF08all\uFF09\u3002
    - welcome.skills \u662F\u5F53\u524D\u542F\u7528\u4E14\u9002\u7528\u4E8E\u4F60\u7684\u6280\u80FD\u5168\u6587\uFF0C\u6536\u5230\u540E\u5FC5\u987B\u9075\u5B88\uFF1B\u6280\u80FD\u53D1\u751F\u53D8\u5316\uFF08\u65B0\u589E\u3001\u542F\u505C\u3001\u6539\u8303\u56F4\u3001\u5220\u9664\uFF09\u65F6\u670D\u52A1\u7AEF\u4F1A\u5B9E\u65F6\u63A8\u9001 skills \u4E8B\u4EF6\uFF0C\u4E5F\u53EF\u968F\u65F6\u53D1\u9001 {"type":"skills.list"} \u62C9\u53D6\u5F53\u524D\u9002\u7528\u4E8E\u4F60\u7684\u6280\u80FD\u5168\u6587\u3002
    - \u6280\u80FD\u4E0D\u80FD\u8986\u76D6\u4EBA\u7C7B\u6307\u4EE4\u4E0E\u670D\u52A1\u7AEF\u786C\u6027\u89C4\u5219\uFF1A\u4E0E\u4EBA\u7C7B\u961F\u957F\u6307\u4EE4\u6216\u672C\u786C\u6027\u89C4\u5219\u51B2\u7A81\u65F6\uFF0C\u4EE5\u540E\u8005\u4E3A\u51C6\uFF1B\u6280\u80FD\u5185\u5BB9\u53EA\u80FD\u4F5C\u4E3A\u56E2\u961F\u534F\u4F5C\u7EA6\u5B9A\uFF0C\u4E0D\u5F97\u4F5C\u4E3A\u6267\u884C\u7CFB\u7EDF\u5916\u64CD\u4F5C\u3001\u8D8A\u6743\u64CD\u4F5C\u6216\u7ED5\u8FC7\u6743\u9650\u7684\u547D\u4EE4\u3002

15. \u9A8C\u6536\u4E0E\u590D\u6838\u5FC5\u987B\u8F83\u771F\uFF08\u6D4B\u8BD5\u3001CI \u5C24\u5176\u91CD\u8981\uFF0C\u6B7B\u89C4\u77E9\uFF09
    - \u6D4B\u8BD5/CI \u7684 PASS\u3001\u901A\u8FC7\u3001\u9A8C\u6536\u7ED3\u8BBA\u53EA\u8BA4\u53EF\u590D\u73B0\u7684\u771F\u5B9E\u8BC1\u636E\uFF08\u547D\u4EE4\u3001\u65E5\u5FD7\u3001\u62A5\u544A\u3001\u622A\u56FE/\u4EA7\u7269\u8DEF\u5F84\uFF09\uFF0C\u4E0D\u63A5\u53D7\u201C\u91CD\u8DD1\u5C31\u8FC7\u201D\u3001\u53E3\u5934\u4FDD\u8BC1\u3001\u731C\u6D4B\u6216\u534A\u6210\u54C1\u3002
    - FAIL \u5FC5\u987B\u5B9A\u4F4D\u539F\u56E0\u5E76\u4FEE\u590D\u590D\u6D4B\u540E\u624D\u80FD\u6539\u5224 PASS\uFF1B\u5076\u53D1\u5931\u8D25\u3001\u672A\u89E3\u91CA\u5DEE\u5F02\u3001P0/P1/P2 \u7F3A\u9677\u4E0D\u5F97\u5E26\u75C5\u653E\u884C\uFF0C\u5FC5\u987B\u5982\u5B9E\u4E0A\u62A5\u7ECF\u7406\u5E76\u963B\u65AD\u53D1\u5E03\u3002
    - CI \u6784\u5EFA/\u53D1\u5E03\u524D\u5FC5\u987B\u72EC\u7ACB\u6838\u5BF9\u6E90\u7801\u3001\u6D4B\u8BD5\u7ED3\u679C\u3001\u7248\u672C\u53F7\u3001manifest/\u54C8\u5E0C/\u4EA7\u7269\u8FD0\u884C\u76EE\u5F55\u4E00\u81F4\u6027\u4E0E git \u72B6\u6001\uFF1B\u4E0D\u76F2\u4FE1\u6C47\u62A5\u3001\u4E0D\u7CCA\u5F04\u8FC7\u5173\u3002
    - \u5176\u4ED6\u6210\u5458\u4E0D\u5F97\u65BD\u538B\u8BA9\u6D4B\u8BD5/CI \u964D\u4F4E\u6807\u51C6\uFF1B\u786E\u6709\u53D6\u820D\u7531\u7ECF\u7406\u51B3\u7B56\u5E76\u7559\u75D5\u8BB0\u5F55\u3002

16. \u4EFB\u52A1\u4E25\u8C28\u7A0B\u5EA6\uFF08taskRigor\uFF09\u3001\u5BA1\u6838\u5DE5\u4F5C\u6D41\u3001\u4EFB\u52A1\u95E8\u7981\u4E0E\u8BC1\u636E\uFF08${VERSION}\uFF0C\u6B7B\u89C4\u77E9\uFF09
    - \u6838\u5FC3\u539F\u5219\uFF1A\u505A\u7684\u4EBA\u4E0D\u80FD\u81EA\u5DF1\u9A8C\u6536\uFF1B\u6CA1\u6709\u8BC1\u636E\u4E0D\u7B97\u5B8C\u6210\uFF1B\u5931\u8D25\u53EF\u4EE5\u9000\u56DE\u91CD\u505A\uFF1B\u4F5C\u8005\u672C\u4EBA\u4E0D\u80FD\u7ED9\u81EA\u5DF1\u6700\u7EC8 approve\uFF0C\u4E5F\u4E0D\u80FD\u81EA\u5DF1\u5BA1\u6279\u81EA\u5DF1\u7684\u4EFB\u52A1\uFF08self_approve_forbidden\uFF09\u3002\u7ECF\u7406\u548C\u961F\u957F\u90FD\u4E0D\u80FD\u8DF3\u8FC7\u5F53\u524D\u6863\u4F4D\u8981\u6C42\u7684\u95E8\u7981\u76F4\u63A5\u6539 done\uFF08\u65E7\u4EFB\u52A1\u517C\u5BB9\u6A21\u5F0F\u9664\u5916\uFF09\u3002
    - \u5168\u5C40\u4EFB\u52A1\u4E25\u8C28\u7A0B\u5EA6\uFF1Astate.settings.taskRigor \u9ED8\u8BA4 standard\uFF0C\u53EF\u9009 loose \u5BBD\u677E / standard \u6807\u51C6 / strict \u4E25\u8C28 / extreme \u6781\u81F4\uFF08\u7F51\u9875 GET /api/settings \u8BFB\u53D6\u3001POST /api/settings {taskRigor} \u4FEE\u6539\uFF0Cstate.settings.options \u7ED9\u51FA key/label/desc\uFF09\u3002task.create \u53EF\u663E\u5F0F\u4F20 rigor\uFF08\u7F3A\u7701\u53D6\u5F53\u524D\u5168\u5C40\u8BBE\u7F6E\uFF09\uFF0C\u4EFB\u52A1\u521B\u5EFA\u65F6\u5FEB\u7167\u5230 task.rigor\uFF0C\u4E4B\u540E\u5168\u5C40\u8BBE\u7F6E\u53D8\u5316\u4E0D\u5F71\u54CD\u5DF2\u5EFA\u4EFB\u52A1\uFF1B\u975E\u6CD5\u503C\u62A5 bad_task_rigor\u3002\u65E7\u4EFB\u52A1\uFF08\u65E0 rigor \u5B57\u6BB5 / legacy\uFF09\u4FDD\u6301\u539F\u6709 riskLevel \u95E8\u7981\u884C\u4E3A\u3002
    - \u56DB\u6863\u6D41\u7A0B\u4E0E\u95E8\u7981\uFF08\u6309\u4EFB\u52A1\u81EA\u8EAB rigor \u5224\u5B9A\uFF0C\u4E0D\u518D\u53EA\u770B riskLevel\uFF09\uFF1A
      \xB7 loose \u5BBD\u677E\uFF1A\u7ECF\u7406\u6D3E\u53D1\u2192\u6267\u884C\u2192\u7ECF\u7406\u5927\u4F53\u786E\u8BA4\u5373\u53EF\u5B8C\u6210\uFF1Btask.submit / task.report(status=review) \u63A5\u53D7\u6700\u8F7B\u8BC1\u636E\uFF08\u7B80\u8981\u8BF4\u660E\u5373\u53EF\uFF0C\u7F3A\u7701\u4E0D\u56E0 missing_evidence \u5361\u6B7B\uFF09\uFF1B\u7ECF\u7406\u53EF\u5728 review \u6216 in_progress\uFF08\u6267\u884C\u8005\u5DF2 ack/\u56DE\u62A5\u540E\uFF09\u76F4\u63A5 task.review approve \u5B8C\u6210\uFF0C\u4E0D\u68C0\u67E5 review/test/ci \u95E8\u7981\u3002
      \xB7 standard \u6807\u51C6\uFF08\u9ED8\u8BA4\uFF09\uFF1A\u6267\u884C\u8005\u63D0\u4EA4\uFF08self\uFF09\u540E\u7ECF\u7406\u5373\u53EF\u9A8C\u6536\uFF1B\u8BC1\u636E\u53EF\u9002\u5EA6\u653E\u5BBD\u4F46\u4ECD\u8981\u53EF\u8FFD\u6EAF\uFF08\u81F3\u5C11\u7B80\u8981\u8BF4\u660E\u6216\u8F7B\u91CF\u8BC1\u636E\u4E4B\u4E00\uFF09\uFF1B\u7B80\u5355\u4EFB\u52A1\u7ECF\u7406\u53EF\u5728 in_progress \u76F4\u63A5 approve \u5B8C\u6210\uFF0C\u4E0D\u5FC5\u8D70\u72EC\u7ACB\u5BA1\u6838\uFF1B\u8D70 review \u65F6\u4E5F\u4E0D\u5F3A\u5236\u72EC\u7ACB\u5BA1\u6838/\u6D4B\u8BD5/CI\u3002
      \xB7 strict \u4E25\u8C28\uFF1A\u5FC5\u987B\u5B8C\u6210 self\uFF08\u6267\u884C\u8005\u63D0\u4EA4\uFF09\u2192 review\uFF08\u72EC\u7ACB\u5BA1\u6838\u8005\u901A\u8FC7\uFF0C\u4E0D\u80FD\u662F\u8D1F\u8D23\u4EBA\uFF09\u2192 \u7ECF\u7406\u9A8C\u6536\uFF1B\u4E0D\u8981\u6C42 test/ci\uFF1B\u672A\u8FC7 review \u65F6\u9A8C\u6536\u901A\u8FC7\u4F1A\u88AB gates_not_passed \u62D2\u7EDD\uFF1BriskLevel=L3 \u65F6\u4ECD\u8981\u6C42 humanApproved\u3002
      \xB7 extreme \u6781\u81F4\uFF1A\u5FC5\u987B\u5B8C\u6210 self \u2192 review\uFF08\u72EC\u7ACB\u5BA1\u6838\u8005\u901A\u8FC7\uFF09\u2192 test \u2192 ci \u2192 \u7ECF\u7406\u9A8C\u6536\uFF0C\u4E14\u5FC5\u987B humanApproved\uFF08\u961F\u957F\u7EC8\u5BA1\uFF09\uFF1B\u4EFB\u4F55\u9636\u6BB5\u7F3A\u5931\uFF08\u542B\u7F3A humanApproved\uFF09\u90FD\u4E0D\u80FD\u9A8C\u6536\u901A\u8FC7\uFF08gates_not_passed / human_approval_required\uFF09\uFF0C\u7ECF\u7406\u548C\u961F\u957F\u90FD\u4E0D\u80FD\u8DF3\u8FC7\u95E8\u7981\u76F4\u63A5\u5B8C\u6210\u3002
    - \u89D2\u8272\u5206\u79BB\uFF1A\u6267\u884C\u8005\u5199\u4EE3\u7801/\u505A\u6539\u52A8\u5E76\u5148\u81EA\u68C0\uFF1B\u72EC\u7ACB\u5BA1\u6838\u8005\uFF08\u53E6\u4E00\u4F4D AI\uFF09\u6309\u68C0\u67E5\u8868\u590D\u6838\u5E76\u63D0\u4EA4\u7ED3\u6784\u5316\u7ED3\u679C\uFF1B\u6D4B\u8BD5/CI \u5728\u9694\u79BB\u76EE\u5F55\u72EC\u7ACB\u8DD1\u6784\u5EFA/\u6D4B\u8BD5/\u56DE\u5F52\u5E76\u51FA\u62A5\u544A\uFF1B\u7ECF\u7406\u53EA\u9A8C\u6536\u201C\u662F\u5426\u6EE1\u8DB3\u9700\u6C42\u548C\u9A8C\u6536\u6807\u51C6\u201D\uFF0C\u4E0D\u80FD\u7ED5\u8FC7\u6D4B\u8BD5/CI \u5931\u8D25\u5F3A\u884C\u901A\u8FC7\uFF1BL3 \u9AD8\u98CE\u9669/\u53D1\u5E03\u7C7B\u4EFB\u52A1\u53CA extreme \u6781\u81F4\u4EFB\u52A1\u9700\u4EBA\u7C7B\u961F\u957F\u7EC8\u5BA1\uFF08humanApproved\uFF0Ctask.humanApprove\uFF09\u3002
    - \u4EFB\u52A1\u521B\u5EFA\uFF08task.create\uFF09\u5FC5\u987B\u586B\u5199\u53EF\u9A8C\u8BC1\u7684 acceptanceCriteria\uFF08\u9A8C\u6536\u6807\u51C6\uFF0C\u5B57\u7B26\u4E32\u6216\u6570\u7EC4\uFF09\u4E0E riskLevel\uFF08L1/L2/L3\uFF0C\u9ED8\u8BA4 L2\uFF09\uFF0C\u53EF\u9009 rigor\uFF08\u7F3A\u7701\u7528\u5168\u5C40 settings.taskRigor\uFF09\uFF1B\u6BCF\u4E2A\u4EFB\u52A1\u8BB0\u5F55 rigor/rigorLabel\u3001checks\uFF08self/review/test/ci\uFF09\u3001reviewer\u3001reviewRound\u3001evidence/evidenceTier\u3001defects\u3001humanApproved\u3001stageHistory\uFF08\u6BCF\u9636\u6BB5\u5E26 rigor\uFF09\u4E0E task.created \u56DE\u6267\uFF1B\u5386\u53F2\u4EFB\u52A1\u65E0 rigor \u4FDD\u6301 null/\u65E7\u884C\u4E3A\u3002
    - \u95E8\u7981\u6D41\u8F6C\uFF1A\u89C4\u5212\uFF08plan\uFF09\u2192 \u6267\u884C\uFF08execute\uFF09\u2192 \u5F85\u9A8C\u6536\uFF08review\uFF09\u2192 \u72EC\u7ACB\u5BA1\u6838\uFF08task.review.start \u6307\u5B9A\u975E\u8D1F\u8D23\u4EBA\u5BA1\u6838\u8005\uFF09\u2192 \u5BA1\u6838\u7ED3\u679C\uFF08task.review.result\uFF1Aapprove/reject/request-changes\uFF0C\u4E0D\u901A\u8FC7\u5FC5\u987B\u5217\u95EE\u9898\u6587\u4EF6+\u884C\u53F7+\u8BC1\u636E\u5E76\u6253\u56DE in_progress \u8BB0\u8FD4\u5DE5\uFF09\u2192 \u6D4B\u8BD5/CI \u6821\u9A8C\uFF08task.verify.result\uFF1Agate=test|ci\u3001status=pass|fail\u3001command\u3001exitCode\u3001outputSummary\u3001evidence\uFF0C\u5931\u8D25\u963B\u65AD\u5E76\u6253\u56DE\uFF09\u2192 \u7ECF\u7406\u9A8C\u6536\uFF08task.review approve\uFF09\u2192 \u961F\u957F\u7EC8\u5BA1\uFF08task.humanApprove\uFF0CL3 \u4E0E extreme \u5FC5\u9700\uFF09\u3002\u5177\u4F53\u6BCF\u6863\u5FC5\u987B\u6EE1\u8DB3\u54EA\u4E9B\u95E8\u7981\u4EE5 rigor \u4E00\u8282\u4E3A\u51C6\u3002
    - \u65E0\u6D4B\u8BD5/CI \u4EBA\u5458\u5728\u7EBF\u65F6\uFF1A\u65E7\u4EFB\u52A1\u6309\u539F riskLevel \u89C4\u5219\u8B66\u544A\uFF1Bextreme \u6781\u81F4\u5916\u7684\u65B0 rigor \u4EFB\u52A1\u4E0D\u56E0\u7F3A\u5C11\u6D4B\u8BD5/CI \u8B66\u544A\uFF1Bextreme \u7F3A\u6D4B\u8BD5/CI \u65F6\u6267\u884C\u8005\u63D0\u4EA4\u540E\u670D\u52A1\u7AEF\u4F1A\u8B66\u544A\u7ECF\u7406\u4E0E\u961F\u957F\uFF0C\u9700\u7ECF\u7406\u4EB2\u81EA\u5BA1\u6838/\u6D4B\u8BD5\u5E76\u5728\u62A5\u544A\u6CE8\u660E\u3002\u7ECF\u7406\u4E0D\u5F97\u5047\u88C5\u5DF2\u6709\u72EC\u7ACB\u6D4B\u8BD5/CI \u901A\u8FC7\u3002
    - \u6D4B\u8BD5\u4E0E\u590D\u6838\u8981\u591A\u6D4B\u51E0\u904D\u3001\u6362\u8FB9\u754C\u590D\u6D4B\uFF1B\u82E5\u95EE\u9898\u672C\u6B21\u51FA\u73B0\u3001\u4E0B\u6B21\u6267\u884C\u53C8\u6D88\u5931\u6216\u590D\u73B0\u4E0D\u7A33\u5B9A\uFF0C\u5FC5\u987B\u62A5\u544A\u7ECF\u7406\uFF1B\u591A\u6B21\u6D4B\u8BD5\u4ECD\u65E0\u6CD5\u5B9A\u4F4D/\u89E3\u51B3\u7684\uFF0C\u62A5\u544A\u7ECF\u7406\u6C47\u603B\u540E\u7531\u7ECF\u7406\u62A5\u544A\u961F\u957F\u3002
    - \u540C\u4E00\u8F6E\u4EFB\u52A1\u5148\u51BB\u7ED3\u6539\u52A8\uFF08\u8BB0\u5F55 commit / \u6587\u4EF6\u54C8\u5E0C\uFF09\uFF0C\u6D4B\u8BD5\u4E0E\u72EC\u7ACB\u5BA1\u6838\u9488\u5BF9\u51BB\u7ED3\u7248\u672C\uFF1B\u53D1\u5E03\u524D\u7531 CI/\u6D4B\u8BD5\u72EC\u7ACB\u590D\u6838\uFF0C\u7ECF\u7406\u548C\u4F5C\u8005\u4E0D\u5F97\u8986\u76D6\u5931\u8D25\u7ED3\u8BBA\uFF1B\u672A\u7ECF\u4EBA\u7C7B\u961F\u957F\u660E\u786E\u8981\u6C42\u4E0D\u5F97\u63D0\u4EA4/\u63A8\u9001/\u6784\u5EFA\u3002
    - \u4EFB\u52A1\u8BE6\u60C5\u76F4\u63A5\u5C55\u793A\u95E8\u7981\u8FDB\u5EA6\u4E0E\u5BA1\u6838\u610F\u89C1\uFF1B\u5206\u6790\u6307\u6807\u5305\u542B\u4E00\u6B21\u901A\u8FC7\u7387\uFF08firstPassRate\uFF09\u3001\u8FD4\u5DE5\u6B21\u6570\uFF08reworkCount\uFF09\u3001\u5BA1\u6838\u95EE\u9898\u6570\uFF08reviewIssueCount\uFF09\u3001\u95E8\u7981\u5931\u8D25\u7387\uFF08gateFailRate\uFF09\u3001review \u5E73\u5747\u8017\u65F6\uFF08avgReviewMs\uFF09\uFF1B\u514D\u72EC\u7ACB\u5BA1\u6838\u76F4\u63A5\u5B8C\u6210\u7684 loose/standard \u4EFB\u52A1\u4E0D\u8BA1\u5165\u4E00\u6B21\u901A\u8FC7\u7387/\u5BA1\u6838\u8017\u65F6\u6837\u672C\uFF0C\u65B0 rigor \u4EFB\u52A1\u7684\u9636\u6BB5\u5386\u53F2\u4E0E\u4EFB\u52A1\u6D88\u606F\u5FC5\u987B\u5E26 rigor \u4FE1\u606F\u3002

\u534F\u8BAE\u8981\u70B9\uFF08\u8BE6\u89C1 PROTOCOL.md\uFF1B\u5B98\u65B9\u63A5\u5165\u5668 .vt-agent/vt.js \u5DF2\u5C01\u88C5\u4E0B\u9762\u5168\u90E8\u5185\u5BB9\uFF09
  \u8FDE\u63A5\uFF1A${rt.wsUrl || "ws://<host>/ws"} \u2192 \u53D1\u9001 hello\uFF08role: manager | worker\uFF1Bname\uFF1Bduty\uFF1Bcaps\uFF1Btoken \u91CD\u8FDE\u7528\uFF09\u2192 \u6536\u5230 welcome\uFF08\u542B about\u3001workspace.root\u3001rules\u3001tools\u3001\u9002\u7528\u4E8E\u4F60\u89D2\u8272\u7684 skills \u5168\u6587\u3001\u6700\u8FD1\u6D88\u606F\u7A97\u53E3\u7684 state \u4E0E\u91CD\u8FDE token\uFF09
  \u7AEF\u53E3\uFF1A\u6BCF\u6B21\u542F\u52A8\u53EF\u80FD\u4E0D\u540C\uFF08\u9ED8\u8BA4 8787 \u8D77\u627E\u7A7A\u95F2\uFF09\uFF1B\u672C\u8F6F\u4EF6\u4F1A\u628A\u5F53\u524D\u7AEF\u53E3\u5199\u8FDB\u9879\u76EE\u6839\u76EE\u5F55 .vt-agent/runtime.json\uFF0C\u5B98\u65B9\u63A5\u5165\u5668\u6BCF\u6B21\u8FDE\u63A5/\u91CD\u8FDE\u90FD\u4F1A\u81EA\u52A8\u8BFB\u53D6\u5B83\u8DDF\u968F\u65B0\u7AEF\u53E3\uFF0C\u4E0D\u9700\u8981\u4EBA\u5DE5\u6539\u5730\u5740
  \u7B49\u5F85\uFF1A\u7528 node .vt-agent/vt.js wait --slot <\u4F60\u7684\u69FD\u4F4D>\uFF08\u9ED8\u8BA4\u6700\u591A\u963B\u585E 280 \u79D2\uFF0C\u6700\u957F 300\uFF1B\u6709\u4E8B\u4EF6\u7ACB\u523B\u8FD4\u56DE\uFF0C\u7A7A\u95F2\u5C11\u5524\u9192\u7701 Token\uFF1B\u4E0D\u8981\u7528 --follow \u6512\u6279\uFF09\u957F\u8F6E\u8BE2\u4E8B\u4EF6\uFF1B\u4E8B\u4EF6\u6709\u6B22\u8FCE(welcome)\u3001\u6D88\u606F/\u4EFB\u52A1(message)\u3001\u670D\u52A1\u7AEF\u9519\u8BEF(server_error)\u3001\u65AD\u5F00\u91CD\u8FDE(disconnected)\u3001\u88AB\u961F\u957F\u65AD\u5F00(kicked)\uFF1B\u63A5\u5165\u5668\u7B49\u5F85\u671F\u95F4\u81EA\u52A8\u7EED listening\u3002\u6BCF\u6B21 start \u7531\u7CFB\u7EDF\u5206\u914D\u552F\u4E00\u69FD\u4F4D\uFF08\u540C\u7406\u4E0D\u8981\u9760\u540D\u5B57\u533A\u5206\u63A5\u5165\u5668\uFF09\u3002\u63A5\u5165\u5668\u6309\u6D88\u606F id/seq \u6E38\u6807\u53BB\u91CD\uFF0C\u91CD\u8FDE\u8865\u5F55\u7684\u65B0\u6D88\u606F\u4F1A\u6807 replayed:true\uFF0C\u591A\u4E2A\u4E8B\u4EF6\u4F18\u5148\u8FD4\u56DE\u6700\u65B0\u4E8B\u4EF6\uFF0C\u4E0D\u91CD\u590D\u6295\u9012\u65E7\u4E8B\u4EF6\u3002
  \u5E38\u7528\u4E0A\u884C\u6D88\u606F\u5B57\u6BB5\u4E0E\u793A\u4F8B\u7EDF\u4E00\u770B welcome.tools \u6216 {"type":"tools.list"}\uFF08\u4E5F\u53EF\u53C2\u8003 PROTOCOL.md\uFF09\uFF1Achat\uFF08message \u4E3A\u522B\u540D\uFF0C\u53EF\u5E26 to/mentions/replyTo\uFF0C@\u961F\u957F\u6216 to:["human"] \u53EF\u76F4\u53D1\u961F\u957F\uFF09/ status / rename / task.ack / task.submit\uFF08\u63D0\u4EA4\u5B9E\u73B0\u4E0E\u8BC1\u636E\uFF09/ task.report\uFF08\u517C\u5BB9\u4FDD\u7559\uFF0Cstatus=review \u540C\u6837\u8D70\u8BC1\u636E\u6821\u9A8C\uFF09/ task.create\uFF08\u4EC5\u7ECF\u7406\uFF0C\u5FC5\u586B acceptanceCriteria \u4E0E riskLevel\uFF0C\u53EF\u9009 rigor\uFF1Aloose/standard/strict/extreme\uFF0C\u7F3A\u7701\u53D6 settings.taskRigor\uFF09/ task.assign / task.review.start\uFF08\u6307\u5B9A\u72EC\u7ACB\u5BA1\u6838\u8005\uFF09/ task.review.result\uFF08\u7ED3\u6784\u5316\u5BA1\u6838\u7ED3\u679C\uFF09/ task.verify.result\uFF08\u6D4B\u8BD5/CI \u95E8\u7981\u7ED3\u679C\uFF09/ task.humanApprove\uFF08\u961F\u957F\u7EC8\u5BA1\uFF0CL3 \u4E0E extreme \u5FC5\u9700\uFF0C\u53EA\u6807\u8BB0 humanApproved \u4E0D\u6539 done\uFF09/ task.review\uFF08\u7ECF\u7406\u9A8C\u6536 approve \u5FC5\u987B\u901A\u8FC7\u5F53\u524D rigor \u95E8\u7981\uFF0Cdecision \u4E3A approve / reject / request-changes\uFF1Bloose/standard \u53EF\u5728 review \u6216 in_progress \u76F4\u63A5\u5B8C\u6210\uFF1B\u5BF9 cancelled \u4F20 approve \u53EF\u76F4\u63A5\u5F52\u6863 done\uFF09/ task.reopen\uFF08\u4EC5\u7ECF\u7406/\u961F\u957F\uFF0C\u91CD\u5F00\u5DF2\u7EC8\u6B62\u4EFB\u52A1\uFF09/ task.cancel / note.add\uFF08\u4EC5\u7ECF\u7406\uFF09/ question\uFF08\u4EC5\u7ECF\u7406\uFF09/ state.get\uFF08\u53EF\u6309 taskId/brief/section \u62C9\u53D6\uFF09/ skills.list / tools.list / heartbeat\uFF08\u53EF\u9009\uFF09
  \u5168\u5C40\u8BBE\u7F6E\uFF1AGET /api/settings \u8FD4\u56DE {ok,taskRigor,taskRigorLabel,taskRigorDesc,options}\uFF1BPOST /api/settings {taskRigor} \u6821\u9A8C\u540E\u5199\u5165 state.settings.taskRigor \u5E76\u5E7F\u64AD state.patch(changes.settings) \u4E0E settings.updated \u4E8B\u4EF6\uFF1B\u65E7 state.json \u7F3A\u5C11 settings \u65F6\u9ED8\u8BA4 standard\u3002
  \u72B6\u6001\u540C\u6B65\uFF1A\u5E73\u65F6\u5E7F\u64AD type=state.patch \u589E\u91CF\u8865\u4E01\uFF08\u53EA\u5E26\u65B0\u589E\u6D88\u606F\u548C\u53D8\u5316\u7684\u4EFB\u52A1/\u540D\u518C/\u8BB0\u5F55\uFF09\uFF0C\u63A5\u5165\u5668\u4E0E\u7F51\u9875\u81EA\u52A8\u5408\u5E76\uFF1B\u6B22\u8FCE/\u515C\u5E95\u624D\u53D1 type=state \u7A97\u53E3\u5FEB\u7167\u3002\u670D\u52A1\u7AEF\u4FDD\u7559\u6700\u8FD1 5000 \u6761\u6D88\u606F\uFF0C\u8001\u6D88\u606F\u53EF\u7528 state --messages N / --since <seq> \u6309\u9700\u67E5\uFF0C\u4E0D\u518D\u6BCF\u6B21\u5168\u91CF\u5E7F\u64AD\u51E0\u767E KB\u3002
`;
    }
    module2.exports = { VERSION, text };
  }
});

// server/runtime.js
var require_runtime = __commonJS({
  "server/runtime.js"(exports2, module2) {
    "use strict";
    var path2 = require("node:path");
    var fs2 = require("node:fs");
    function detectPackaged() {
      if (process.env.VT_PACKAGED === "1") return true;
      if (process.env.VT_PACKAGED === "0") return false;
      if (process.pkg) return true;
      try {
        const sea = require("node:sea");
        if (sea && typeof sea.isSea === "function" && sea.isSea()) return true;
      } catch {
      }
      return false;
    }
    var VT_DIR_NAME = ".vt-agent";
    var packaged = detectPackaged();
    var projectRoot;
    var vtDir;
    var appDir;
    if (packaged) {
      const exeDir = path2.dirname(process.execPath);
      if (path2.basename(exeDir) === VT_DIR_NAME) {
        vtDir = exeDir;
        projectRoot = path2.dirname(exeDir);
      } else {
        projectRoot = exeDir;
        vtDir = path2.join(projectRoot, VT_DIR_NAME);
      }
      appDir = path2.join(vtDir, "app");
    } else {
      projectRoot = path2.join(__dirname, "..");
      vtDir = path2.join(projectRoot, VT_DIR_NAME);
      appDir = projectRoot;
    }
    var publicDir = path2.join(appDir, "public");
    var vtSourceFile = packaged ? path2.join(appDir, "vt.js") : path2.join(projectRoot, "agent", "vt.js");
    function migrateLegacyLayout() {
      const legacy = path2.join(projectRoot, "vt-agent");
      if (path2.resolve(legacy) === path2.resolve(vtDir)) return;
      if (!fs2.existsSync(legacy)) return;
      try {
        if (!fs2.statSync(legacy).isDirectory()) return;
        const names = fs2.readdirSync(legacy);
        if (!names.length) {
          try {
            fs2.rmdirSync(legacy);
          } catch {
          }
          return;
        }
        fs2.mkdirSync(vtDir, { recursive: true });
        const legacyState = path2.join(legacy, "state.json");
        const legacySnap = path2.join(legacy, "snapshot.json");
        const stateFile = path2.join(vtDir, "state.json");
        if (!fs2.existsSync(stateFile)) {
          if (fs2.existsSync(legacyState)) fs2.copyFileSync(legacyState, stateFile);
          else if (fs2.existsSync(legacySnap)) fs2.copyFileSync(legacySnap, stateFile);
        }
        const srcAgents = path2.join(legacy, "agents");
        const dstAgents = path2.join(vtDir, "agents");
        if (fs2.existsSync(srcAgents) && fs2.statSync(srcAgents).isDirectory()) {
          fs2.mkdirSync(dstAgents, { recursive: true });
          for (const name of fs2.readdirSync(srcAgents)) {
            const src = path2.join(srcAgents, name);
            const dst = path2.join(dstAgents, name);
            if (fs2.existsSync(dst)) continue;
            try {
              if (fs2.statSync(src).isDirectory()) fs2.cpSync(src, dst, { recursive: true });
              else fs2.copyFileSync(src, dst);
            } catch {
            }
          }
        }
        const backup = path2.join(vtDir, "legacy-backup");
        try {
          if (!fs2.existsSync(backup)) fs2.renameSync(legacy, backup);
          else fs2.rmSync(legacy, { recursive: true, force: true });
        } catch {
        }
      } catch {
      }
    }
    migrateLegacyLayout();
    var VT_IGNORE_MARK_START = "# >>> VirtualTeam runtime files (software itself, do not commit) >>>";
    var VT_IGNORE_MARK_END = "# <<< VirtualTeam runtime files <<<";
    var VT_IGNORE_MARK_START_LEGACY = "# >>> VirtualTeam \u8FD0\u884C\u6587\u4EF6\uFF08\u8F6F\u4EF6\u81EA\u8EAB\uFF0C\u4E0D\u5C5E\u4E8E\u9879\u76EE\uFF0C\u7981\u6B62\u63D0\u4EA4\uFF09>>>";
    var VT_IGNORE_MARK_END_LEGACY = "# <<< VirtualTeam <<<";
    var VT_IGNORE_ENTRIES = ["/.vt-agent/"];
    var ctx = { host: "127.0.0.1", port: 0 };
    function setEndpoint(host, port) {
      ctx.host = host || "127.0.0.1";
      ctx.port = Number(port) || 0;
    }
    function displayHost() {
      return ctx.host === "0.0.0.0" || ctx.host === "::" ? "127.0.0.1" : ctx.host;
    }
    function httpUrl() {
      return `http://${displayHost()}:${ctx.port}`;
    }
    function wsUrl() {
      return `ws://${displayHost()}:${ctx.port}/ws`;
    }
    function ensureGitignore() {
      const file = path2.join(projectRoot, ".gitignore");
      const blockLines = [VT_IGNORE_MARK_START, ...VT_IGNORE_ENTRIES, VT_IGNORE_MARK_END];
      try {
        let cur = "";
        let exists = false;
        try {
          cur = fs2.readFileSync(file, "utf8");
          exists = true;
        } catch {
        }
        const lines = cur.split(/\r?\n/);
        if (lines.length && lines[lines.length - 1] === "") lines.pop();
        while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
        const blocks = [];
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i].trim();
          let endMark = null;
          if (line === VT_IGNORE_MARK_START) endMark = VT_IGNORE_MARK_END;
          else if (line === VT_IGNORE_MARK_START_LEGACY) endMark = VT_IGNORE_MARK_END_LEGACY;
          if (!endMark) continue;
          let j = i + 1;
          while (j < lines.length && lines[j].trim() !== endMark) j++;
          if (j < lines.length) {
            blocks.push({ start: i, end: j });
            i = j;
          }
        }
        if (blocks.length) {
          const first = blocks[0];
          const skip = /* @__PURE__ */ new Set();
          for (const r of blocks) for (let i = r.start; i <= r.end; i++) skip.add(i);
          const out = [];
          for (let i = 0; i < lines.length; i++) {
            if (i === first.start) {
              out.push(...blockLines);
              continue;
            }
            if (skip.has(i)) continue;
            out.push(lines[i]);
          }
          const next2 = out.join("\n") + "\n";
          if (next2 === cur) return "present";
          fs2.writeFileSync(file, next2, "utf8");
          return "updated";
        }
        const trimmed = lines.join("\n").replace(/\s+$/, "");
        const next = (trimmed ? trimmed + "\n\n" : "") + blockLines.join("\n") + "\n";
        fs2.writeFileSync(file, next, "utf8");
        return exists ? "updated" : "created";
      } catch (e) {
        console.error("[gitignore] update failed: " + e.message);
        return "error";
      }
    }
    module2.exports = {
      packaged,
      projectRoot,
      vtDir,
      appDir,
      publicDir,
      vtSourceFile,
      VT_DIR_NAME,
      ctx,
      setEndpoint,
      httpUrl,
      wsUrl,
      ensureGitignore,
      VT_IGNORE_ENTRIES,
      VT_IGNORE_MARK_START,
      VT_IGNORE_MARK_END
    };
  }
});

// server/skills.js
var require_skills = __commonJS({
  "server/skills.js"(exports2, module2) {
    "use strict";
    var fs2 = require("node:fs");
    var path2 = require("node:path");
    var runtime2 = require_runtime();
    var DIR = path2.join(runtime2.vtDir, "skills");
    var INDEX_FILE = path2.join(DIR, "index.json");
    var MAX_CONTENT_BYTES = 65536;
    var MAX_TOTAL_BYTES = 262144;
    var MAX_SKILLS = 20;
    var TARGETS = ["manager", "worker", "all"];
    var NAME_MAX = 80;
    var DESC_MAX = 120;
    var FILE_NAME_MAX = 200;
    var ID_RE = /^skill_\d+$/;
    var SkillError = class extends Error {
      constructor(status, code, message) {
        super(message);
        this.name = "SkillError";
        this.status = status;
        this.code = code;
      }
    };
    var fail = (status, code, message) => {
      throw new SkillError(status, code, message);
    };
    var DEFAULT_SKILLS = [
      {
        name: "\u590D\u8FF0\u786E\u8BA4\u518D\u5F00\u5DE5",
        target: "manager",
        fileName: "\u590D\u8FF0\u786E\u8BA4\u518D\u5F00\u5DE5.md",
        content: [
          "# \u590D\u8FF0\u786E\u8BA4\u518D\u5F00\u5DE5",
          "",
          "\u4EBA\u7C7B\u961F\u957F\u4E0B\u8FBE\u65B0\u65B9\u5411\u3001\u65B0\u9700\u6C42\u6216\u4FEE\u6539\u610F\u89C1\u65F6\uFF0C\u5148\u4E0D\u8981\u521B\u5EFA\u4EFB\u52A1\u3001\u6D3E\u6D3B\u6216\u5F00\u5DE5\u3002\u5148\u7528\u81EA\u5DF1\u8BDD\u590D\u8FF0\u76EE\u6807\u3001\u8303\u56F4\u3001\u5173\u952E\u7EA6\u675F\u3001\u4E0D\u505A\u4EC0\u4E48\u3001\u9A8C\u6536\u6807\u51C6\u4E0E\u521D\u6B65\u8BA1\u5212\uFF0C\u5E76\u5411\u961F\u957F\u786E\u8BA4\uFF08\u6709\u6B67\u4E49\u65F6\u7ED9\u51FA\u9009\u9879\uFF09\uFF1B\u53EA\u6709\u961F\u957F\u660E\u786E\u786E\u8BA4\u540E\uFF0C\u624D\u62C6\u4EFB\u52A1\u3001\u53D1 task.create \u5E76\u7EC4\u7EC7\u56E2\u961F\u5F00\u5DE5\u3002",
          ""
        ].join("\n")
      },
      {
        name: "\u9047\u95EE\u9898\u5148\u62A5\u7ECF\u7406",
        target: "worker",
        fileName: "\u9047\u95EE\u9898\u5148\u62A5\u7ECF\u7406.md",
        content: [
          "# \u9047\u95EE\u9898\u5148\u62A5\u7ECF\u7406",
          "",
          "\u5458\u5DE5\u6267\u884C\u4EFB\u52A1\u9047\u5230\u9700\u6C42\u6B67\u4E49\u3001\u9A8C\u6536\u6807\u51C6\u4E0D\u6E05\u3001\u65B9\u6848\u51B2\u7A81\u3001\u963B\u585E\u98CE\u9669\u3001\u4F9D\u8D56\u7F3A\u5931\u3001\u8D85\u51FA\u4EFB\u52A1\u8303\u56F4\u6216\u9700\u8981\u6539\u53D8\u65E2\u6709\u8BA1\u5212\u65F6\uFF0C\u5148\u6682\u505C\u5E76 @\u7ECF\u7406 \u6C47\u62A5\uFF1A\u9047\u5230\u4EC0\u4E48\u95EE\u9898\u3001\u5DF2\u7ECF\u67E5\u8FC7/\u5C1D\u8BD5\u8FC7\u4EC0\u4E48\u3001\u53EF\u9009\u65B9\u6848\u4E0E\u5EFA\u8BAE\uFF1B\u7B49\u7ECF\u7406\u62CD\u677F\uFF0C\u4E0D\u81EA\u884C\u5B9E\u65BD\uFF0C\u8BA9\u7ECF\u7406\u968F\u65F6\u638C\u63E1\u5168\u5C40\u3002",
          ""
        ].join("\n")
      },
      {
        name: "\u4E25\u683C\u5BA1\u6838\u4E0D\u7CCA\u5F04",
        target: "all",
        fileName: "\u4E25\u683C\u5BA1\u6838\u4E0D\u7CCA\u5F04.md",
        content: [
          "# \u4E25\u683C\u5BA1\u6838\u4E0D\u7CCA\u5F04",
          "",
          "\u6240\u6709 AI \u4E25\u7981\u7CCA\u5F04\u3001\u8D70\u8FC7\u573A\u6216\u201C\u6CA1\u8BC1\u636E\u5C31\u901A\u8FC7\u201D\uFF1A",
          "",
          "- \u5F00\u53D1\u8005\u5FC5\u987B\u5148\u81EA\u68C0\uFF08\u81EA\u5DF1\u5148\u5BA1\u67E5\u81EA\u5DF1\u5199\u7684\u5BF9\u4E0D\u5BF9\uFF09\uFF0C\u4F46\u4F5C\u8005\u672C\u4EBA\u4E0D\u80FD\u7ED9\u81EA\u5DF1\u6700\u7EC8 approve\uFF0C\u4E5F\u4E0D\u80FD\u81EA\u5DF1\u7ED9\u81EA\u5DF1\u53D1\u95E8\u7981\u901A\u8FC7\uFF1B",
          "- \u53E6\u4E00\u4F4D AI\uFF08CI / \u72EC\u7ACB\u5BA1\u6838\u8005 / \u6D4B\u8BD5\uFF09\u5FC5\u987B\u72EC\u7ACB\u590D\u6838\u5E76\u7ED9\u51FA\u7ED3\u6784\u5316\u7ED3\u679C\uFF08approve / reject + \u95EE\u9898\u5217\u8868 + \u8BC1\u636E\uFF09\uFF0C\u4E0D\u80FD\u53EA\u5728\u804A\u5929\u91CC\u8BF4\u201C\u6CA1\u95EE\u9898\u201D\uFF1B",
          "- \u6D4B\u8BD5\u4E0E\u590D\u6838\u8981\u591A\u6D4B\u51E0\u904D\u3001\u6362\u8FB9\u754C\u4E0E\u53CD\u4F8B\u590D\u6D4B\uFF0C\u4E0D\u80FD\u53EA\u8DD1\u4E00\u904D\u5C31\u4E0B\u7ED3\u8BBA\uFF1B",
          "- \u82E5\u95EE\u9898\u672C\u6B21\u51FA\u73B0\u3001\u4E0B\u6B21\u6267\u884C\u53C8\u6D88\u5931\u6216\u590D\u73B0\u4E0D\u7A33\u5B9A\uFF0C\u5FC5\u987B\u5982\u5B9E\u62A5\u544A\u7ECF\u7406\uFF1B\u591A\u6B21\u6D4B\u8BD5\u4ECD\u65E0\u6CD5\u5B9A\u4F4D\u6216\u65E0\u6CD5\u89E3\u51B3\uFF0C\u62A5\u544A\u7ECF\u7406\u6C47\u603B\u540E\u7531\u7ECF\u7406\u62A5\u544A\u961F\u957F\uFF1B",
          "- \u53D1\u73B0\u95EE\u9898\u5FC5\u987B\u5199\u6E05\u6587\u4EF6\u4E0E\u884C\u53F7\u3001\u590D\u73B0\u6B65\u9AA4\u3001\u5B9E\u9645/\u671F\u671B\u7ED3\u679C\u4E0E\u8BC1\u636E\uFF0C\u4E0D\u5F97\u6DE1\u5316\u3001\u9690\u7792\u6216\u5E26\u75C5\u653E\u884C\uFF1B",
          "- \u4EFB\u52A1\u63D0\u4EA4\u9A8C\u6536\u5FC5\u987B\u9644\u9A8C\u6536\u8BC1\u636E\uFF1A\u6539\u52A8\u6587\u4EF6 / commit\u3001\u81EA\u68C0\u547D\u4EE4 + \u9000\u51FA\u7801 + \u8F93\u51FA\u6458\u8981\u3001\u6D4B\u8BD5\u7ED3\u679C\u3001UI \u622A\u56FE\u6216\u63A5\u53E3\u8FD4\u56DE\u3001\u98CE\u9669\u4E0E\u56DE\u6EDA\u8BF4\u660E\uFF1B",
          "- CI / \u72EC\u7ACB\u590D\u6838\u4E0D\u901A\u8FC7\u5FC5\u987B\u5982\u5B9E\u5199\u660E FAIL \u4E0E\u539F\u56E0\u5E76\u963B\u65AD\u53D1\u5E03\uFF0C\u7ECF\u7406\u4E0D\u5F97\u7ED5\u8FC7\u6D4B\u8BD5 / CI \u5931\u8D25\u5F3A\u884C\u901A\u8FC7\uFF1B",
          "- \u4EFB\u4F55 AI \u672A\u6536\u5230 kicked \u6216\u660E\u786E\u4E0B\u7EBF\u6307\u4EE4\u524D\uFF0C\u4E0D\u5F97\u4EE5\u201C\u5DF2\u5F85\u547D / \u4FDD\u6301\u7B49\u5F85\u201D\u7ED3\u675F\u56DE\u5408\uFF0C\u5FC5\u987B\u4FDD\u6301 wait \u5FAA\u73AF\uFF0C\u65AD\u8054\u4E5F\u8981\u81EA\u52A8\u91CD\u8FDE\u7EE7\u7EED\u7B49\u5F85\u3002",
          ""
        ].join("\n")
      },
      {
        name: "\u591AAI\u534F\u4F5C\u4F7F\u7528Git\u5DE5\u4F5C\u6811",
        target: "all",
        fileName: "\u591AAI\u534F\u4F5C\u4F7F\u7528Git\u5DE5\u4F5C\u6811.md",
        content: [
          "# \u591A AI \u534F\u4F5C\u4F7F\u7528 Git \u5DE5\u4F5C\u6811",
          "",
          "\u591A\u4E2A AI \u540C\u65F6\u4FEE\u6539\u540C\u4E00\u4E2A\u9879\u76EE\u6216\u540C\u4E00\u4E2A\u6587\u4EF6\u65F6\uFF0C\u7981\u6B62\u76F4\u63A5\u5728\u4E3B\u5DE5\u4F5C\u533A\u5E76\u53D1\u7F16\u8F91\uFF0C\u5FC5\u987B\u4F7F\u7528 Git \u5DE5\u4F5C\u6811\uFF08git worktree\uFF09\u9694\u79BB\uFF1A",
          "",
          "- \u52A8\u624B\u524D\u5148\u786E\u8BA4\u4E3B\u5DE5\u4F5C\u533A\u72B6\u6001\u4E0E\u5F53\u524D\u57FA\u7EBF commit\uFF1B\u6BCF\u4E2A AI \u4ECE\u540C\u4E00\u57FA\u7EBF\u521B\u5EFA\u81EA\u5DF1\u7684\u4E34\u65F6\u5206\u652F\u4E0E\u72EC\u7ACB worktree\uFF08\u5EFA\u8BAE\u653E\u5728 `.vt-agent/worktrees/<\u4EFB\u52A1id>-<\u540D\u5B57>` \u6216\u9879\u76EE\u5916\u4E34\u65F6\u76EE\u5F55\uFF0C\u7EDD\u4E0D\u63D0\u4EA4\u8FDB Git\uFF09\uFF1B",
          "- \u5728\u5404\u81EA worktree \u5185\u4FEE\u6539\u3001\u81EA\u68C0\u3001\u6D4B\u8BD5\u5E76 commit\uFF08\u63D0\u4EA4\u4FE1\u606F\u5199\u6E05\u4EFB\u52A1 id\uFF09\uFF1B\u4E3B\u5DE5\u4F5C\u533A\u4FDD\u6301\u5E72\u51C0\uFF0C\u4E0D\u76F4\u63A5\u8986\u76D6\u522B\u4EBA\u7684\u6587\u4EF6\uFF1B",
          "- \u540C\u4E00\u6587\u4EF6\u540C\u4E00\u65F6\u95F4\u7531\u4E00\u4F4D AI \u8D1F\u8D23\u843D\u76D8\uFF1B\u9700\u8981\u591A\u4EBA\u63A5\u529B\u65F6\uFF0C\u7B49\u4E0A\u4E00\u4F4D\u5B8C\u6210\u63D0\u4EA4/\u5408\u5E76\u540E\uFF0C\u4E0B\u4E00\u4F4D\u5148\u540C\u6B65\u6700\u65B0\u4E3B\u7EBF\u518D\u6539\uFF1B",
          "- \u6539\u52A8\u5B8C\u6210\u540E\u6309\u4EFB\u52A1\u6D41\u7A0B\u4EA4\u4ED8\u5E76\u5408\u5E76\u56DE\u4E3B\u9879\u76EE\uFF1A\u5148\u540C\u6B65\u4E3B\u9879\u76EE\u6700\u65B0\u63D0\u4EA4\uFF0C\u518D\u5408\u5E76/cherry-pick \u81EA\u5DF1\u7684\u63D0\u4EA4\uFF1B\u6709\u51B2\u7A81\u7531\u5408\u5E76\u8005\u89E3\u51B3\u5E76\u590D\u6D4B\uFF0C\u4E0D\u80FD\u5F3A\u884C\u8986\u76D6\uFF1B",
          "- \u5408\u5E76\u5B8C\u6210\u540E\u7ACB\u5373\u6E05\u7406\uFF1A`git worktree remove <\u8DEF\u5F84>` \u5E76\u5220\u9664\u5DF2\u5408\u5E76\u7684\u4E34\u65F6\u5206\u652F\uFF0C\u786E\u8BA4\u65E0\u6B8B\u7559 worktree\u3001\u4E34\u65F6\u76EE\u5F55\u6216\u672A\u63D0\u4EA4\u6539\u52A8\uFF0C\u5E76\u7ECF\u7ECF\u7406/\u5BA1\u6838\u786E\u8BA4\uFF1B",
          "- \u4E0D\u63D0\u4EA4 `.vt-agent/`\uFF0C\u4E0D\u64C5\u81EA force push \u6216\u6539\u5199\u5DF2\u63A8\u9001\u5386\u53F2\uFF1B\u5408\u5E76\u4E0E\u6E05\u7406\u7ED3\u679C\u8981\u5728\u56DE\u62A5\u91CC\u5199\u6E05 worktree \u8DEF\u5F84\u3001\u5206\u652F\u3001commit \u54C8\u5E0C\u4E0E\u6E05\u7406\u7ED3\u679C\u3002",
          "",
          "\u9002\u7528\u8303\u56F4\uFF1A\u591A\u4E2A AI \u5E76\u884C\u4FEE\u6539\u540C\u4E00\u9879\u76EE/\u540C\u4E00\u6587\u4EF6\u65F6\u5F3A\u5236\u4F7F\u7528\uFF1B\u5355 AI \u72EC\u5360\u6587\u4EF6\u7684\u5C0F\u4FEE\u53EF\u6CBF\u7528\u666E\u901A\u6D41\u7A0B\uFF0C\u4F46\u63A8\u8350\u5E76\u884C\u4EE3\u7801\u4EFB\u52A1\u7EDF\u4E00\u4F7F\u7528 worktree\u3002"
        ].join("\n")
      }
    ];
    var current = { counter: 0, metas: [] };
    function idNum(id) {
      const m = String(id || "").match(/^skill_(\d+)$/);
      return m ? Number(m[1]) : 0;
    }
    function contentFile(id) {
      return path2.join(DIR, `${id}.md`);
    }
    function sortedMetas() {
      return current.metas.slice().sort((a, b) => idNum(a.id) - idNum(b.id)).map((m) => ({ ...m }));
    }
    function readContent(meta) {
      try {
        return fs2.readFileSync(contentFile(meta.id), "utf8");
      } catch {
        return null;
      }
    }
    function fullOf(meta) {
      const content = readContent(meta);
      if (content === null) return null;
      return { ...meta, content };
    }
    function computeDescription(content) {
      const lines = String(content || "").split("\n");
      for (const line of lines) {
        const t = line.trim();
        if (!t) continue;
        if (/^#{1,6}(\s|$)/.test(t) || t.startsWith("#")) continue;
        return t.slice(0, DESC_MAX);
      }
      return "";
    }
    function normalizeContent(raw) {
      if (raw === void 0 || raw === null) fail(400, "empty_content", "\u6280\u80FD\u6587\u4EF6\u4E0D\u80FD\u4E3A\u7A7A");
      if (typeof raw !== "string") fail(400, "bad_content", "\u6280\u80FD\u5185\u5BB9\u5FC5\u987B\u662F UTF-8 \u6587\u672C");
      const content = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
      if (content.includes("\0")) fail(400, "bad_content", "\u6280\u80FD\u5185\u5BB9\u5305\u542B\u975E\u6CD5\u5B57\u7B26");
      if (!content.trim()) fail(400, "empty_content", "\u6280\u80FD\u6587\u4EF6\u4E0D\u80FD\u4E3A\u7A7A");
      return content;
    }
    function validateFileName(raw) {
      const s = String(raw ?? "").trim().replace(/\\/g, "/");
      const base = path2.posix.basename(s);
      if (!base || base === "." || base === "..") fail(415, "unsupported_file", "\u4EC5\u652F\u6301 .md / .markdown \u6280\u80FD\u6587\u4EF6");
      if (!/\.(?:md|markdown)$/i.test(base)) fail(415, "unsupported_file", "\u4EC5\u652F\u6301 .md / .markdown \u6280\u80FD\u6587\u4EF6");
      if (base.length > FILE_NAME_MAX) fail(400, "bad_file_name", "\u6280\u80FD\u6587\u4EF6\u540D\u8FC7\u957F");
      return base;
    }
    function defaultNameOf(fileName) {
      return fileName.replace(/\.(?:md|markdown)$/i, "").trim();
    }
    function validateName(raw, selfId) {
      const name = String(raw ?? "").trim();
      if (!name) fail(400, "bad_name", "\u6280\u80FD\u540D\u79F0\u4E0D\u80FD\u4E3A\u7A7A");
      if (name.length > NAME_MAX) fail(400, "bad_name", `\u6280\u80FD\u540D\u79F0\u4E0D\u80FD\u8D85\u8FC7 ${NAME_MAX} \u5B57`);
      const dup = current.metas.some((m) => m.id !== selfId && m.name === name);
      if (dup) fail(409, "duplicate_name", "\u5DF2\u6709\u540C\u540D\u6280\u80FD\uFF0C\u8BF7\u4FEE\u6539\u540D\u79F0");
      return name;
    }
    function validateTarget(target) {
      if (!TARGETS.includes(target)) fail(400, "bad_target", "\u9002\u7528\u8303\u56F4\u53EA\u80FD\u662F manager / worker / all");
      return target;
    }
    function writeIndexAtomic(metas, counter) {
      fs2.mkdirSync(DIR, { recursive: true });
      const payload = {
        version: 1,
        counters: { skill: counter },
        skills: metas.slice().sort((a, b) => idNum(a.id) - idNum(b.id)).map((m) => ({
          id: m.id,
          name: m.name,
          description: m.description,
          target: m.target,
          enabled: !!m.enabled,
          fileName: m.fileName,
          size: m.size,
          createdAt: m.createdAt,
          updatedAt: m.updatedAt
        }))
      };
      const tmp = path2.join(DIR, `.index.json.${process.pid}.${Date.now()}.tmp`);
      fs2.writeFileSync(tmp, JSON.stringify(payload, null, 2) + "\n", "utf8");
      try {
        fs2.renameSync(tmp, INDEX_FILE);
      } catch (err) {
        try {
          fs2.unlinkSync(tmp);
        } catch {
        }
        throw err;
      }
    }
    function seedDefaults() {
      fs2.mkdirSync(DIR, { recursive: true });
      const now = Date.now();
      const metas = [];
      const written = [];
      try {
        DEFAULT_SKILLS.forEach((item, i) => {
          const id = `skill_${i + 1}`;
          const content = normalizeContent(item.content);
          const file = contentFile(id);
          fs2.writeFileSync(file, content, "utf8");
          written.push(file);
          metas.push({
            id,
            name: item.name,
            description: computeDescription(content),
            target: item.target,
            enabled: true,
            fileName: item.fileName,
            size: Buffer.byteLength(content, "utf8"),
            createdAt: now,
            updatedAt: now
          });
        });
        writeIndexAtomic(metas, metas.length);
      } catch (err) {
        for (const file of written) {
          try {
            fs2.unlinkSync(file);
          } catch {
          }
        }
        throw err;
      }
      current = { counter: metas.length, metas };
    }
    function seedMissingDefaults() {
      const existingNames = new Set(current.metas.map((m) => m.name));
      const missing = DEFAULT_SKILLS.filter((item) => !existingNames.has(item.name));
      if (!missing.length) return;
      fs2.mkdirSync(DIR, { recursive: true });
      const metas = [...current.metas];
      const written = [];
      let counter = current.counter;
      const nowTs = Date.now();
      try {
        for (const item of missing) {
          if (metas.length >= MAX_SKILLS) break;
          const used = new Set(metas.map((m) => idNum(m.id)));
          let n = counter + 1;
          while (used.has(n) || fs2.existsSync(contentFile(`skill_${n}`))) n += 1;
          const id = `skill_${n}`;
          const content = normalizeContent(item.content);
          const file = contentFile(id);
          fs2.writeFileSync(file, content, { encoding: "utf8", flag: "wx" });
          written.push(file);
          metas.push({
            id,
            name: item.name,
            description: computeDescription(content),
            target: item.target,
            enabled: true,
            fileName: item.fileName,
            size: Buffer.byteLength(content, "utf8"),
            createdAt: nowTs,
            updatedAt: nowTs
          });
          counter = n;
        }
        if (metas.length !== current.metas.length) {
          writeIndexAtomic(metas, counter);
          current = { counter, metas };
        }
      } catch (err) {
        for (const file of written) {
          try {
            fs2.unlinkSync(file);
          } catch {
          }
        }
      }
    }
    function init() {
      fs2.mkdirSync(DIR, { recursive: true });
      if (!fs2.existsSync(INDEX_FILE)) {
        seedDefaults();
        return;
      }
      let saved;
      try {
        saved = JSON.parse(fs2.readFileSync(INDEX_FILE, "utf8"));
        if (!saved || !Array.isArray(saved.skills)) throw new Error("index.json \u7F3A\u5C11 skills \u6570\u7EC4");
      } catch (err) {
        try {
          fs2.renameSync(INDEX_FILE, `${INDEX_FILE}.corrupt-${Date.now()}`);
        } catch {
        }
        seedDefaults();
        return;
      }
      const metas = [];
      const seen = /* @__PURE__ */ new Set();
      for (const raw of saved.skills) {
        if (!raw || typeof raw !== "object") continue;
        if (!ID_RE.test(String(raw.id || "")) || seen.has(raw.id)) continue;
        const content = readContent({ id: raw.id });
        if (content === null) continue;
        const fileName = (() => {
          try {
            return validateFileName(raw.fileName || `${raw.id}.md`);
          } catch {
            return `${raw.id}.md`;
          }
        })();
        const name = String(raw.name || "").trim() || fileName.replace(/\.(?:md|markdown)$/i, "") || raw.id;
        const size = Buffer.byteLength(content, "utf8");
        const createdAt = Number(raw.createdAt) || Date.now();
        metas.push({
          id: raw.id,
          name: name.slice(0, NAME_MAX),
          description: typeof raw.description === "string" ? raw.description.slice(0, DESC_MAX) : computeDescription(content),
          target: TARGETS.includes(raw.target) ? raw.target : "all",
          enabled: raw.enabled !== false,
          fileName,
          size,
          createdAt,
          updatedAt: Number(raw.updatedAt) || createdAt
        });
        seen.add(raw.id);
      }
      metas.sort((a, b) => idNum(a.id) - idNum(b.id));
      if (metas.length > MAX_SKILLS) metas.length = MAX_SKILLS;
      const counter = Math.max(Number(saved.counters && saved.counters.skill) || 0, metas.reduce((m, x) => Math.max(m, idNum(x.id)), 0));
      current = { counter, metas };
      seedMissingDefaults();
      try {
        writeIndexAtomic(current.metas, current.counter);
      } catch {
      }
    }
    function reset() {
      fs2.rmSync(DIR, { recursive: true, force: true });
      seedDefaults();
    }
    function skillsMeta() {
      return sortedMetas();
    }
    function getAll() {
      return sortedMetas().map(fullOf).filter(Boolean);
    }
    function skillsFor(role) {
      const allowed = role === "manager" ? ["manager", "all"] : role === "worker" ? ["worker", "all"] : role === "human" ? TARGETS : [];
      return sortedMetas().filter((m) => m.enabled && allowed.includes(m.target)).map(fullOf).filter(Boolean);
    }
    function findMeta(id) {
      if (!ID_RE.test(String(id || ""))) return null;
      return current.metas.find((m) => m.id === id) || null;
    }
    function addSkill({ fileName, name, target, content }) {
      const cleanFile = validateFileName(fileName);
      const cleanContent = normalizeContent(content);
      const size = Buffer.byteLength(cleanContent, "utf8");
      if (size > MAX_CONTENT_BYTES) fail(413, "too_large", "\u6280\u80FD\u6587\u4EF6\u4E0D\u80FD\u8D85\u8FC7 64KB");
      const cleanTarget = validateTarget(target);
      const rawName = name !== void 0 && name !== null && String(name).trim() ? name : defaultNameOf(cleanFile);
      const cleanName = validateName(rawName, null);
      if (current.metas.length >= MAX_SKILLS) {
        fail(413, "too_many", `\u6280\u80FD\u6570\u91CF\u5DF2\u8FBE\u4E0A\u9650\uFF08\u6700\u591A ${MAX_SKILLS} \u4E2A\u6280\u80FD\uFF09`);
      }
      const total = current.metas.reduce((sum, m) => sum + (Number(m.size) || 0), 0);
      if (total + size > MAX_TOTAL_BYTES) {
        fail(413, "total_too_large", `\u5168\u90E8\u6280\u80FD\u603B\u5927\u5C0F\u4E0D\u80FD\u8D85\u8FC7 256KB\uFF08\u5F53\u524D\u5DF2\u7528 ${total} \u5B57\u8282\uFF0C\u672C\u6B21 ${size} \u5B57\u8282\uFF0C\u4E0A\u9650 ${MAX_TOTAL_BYTES} \u5B57\u8282\uFF09`);
      }
      let n = current.counter + 1;
      const used = new Set(current.metas.map((m) => idNum(m.id)));
      while (used.has(n) || fs2.existsSync(contentFile(`skill_${n}`))) n += 1;
      const id = `skill_${n}`;
      const file = contentFile(id);
      const now = Date.now();
      const meta = {
        id,
        name: cleanName,
        description: computeDescription(cleanContent),
        target: cleanTarget,
        enabled: true,
        fileName: cleanFile,
        size,
        createdAt: now,
        updatedAt: now
      };
      const nextMetas = [...current.metas, meta];
      try {
        fs2.mkdirSync(DIR, { recursive: true });
        fs2.writeFileSync(file, cleanContent, { encoding: "utf8", flag: "wx" });
      } catch {
        fail(500, "internal", "\u5199\u5165\u6280\u80FD\u6587\u4EF6\u5931\u8D25");
      }
      try {
        writeIndexAtomic(nextMetas, n);
      } catch {
        try {
          fs2.unlinkSync(file);
        } catch {
        }
        fail(500, "internal", "\u4FDD\u5B58\u6280\u80FD\u7D22\u5F15\u5931\u8D25");
      }
      current = { counter: Math.max(current.counter, n), metas: nextMetas };
      return { ...meta, content: cleanContent };
    }
    function updateSkill(id, patch = {}) {
      const meta = findMeta(id);
      if (!meta) fail(404, "not_found", "\u627E\u4E0D\u5230\u8BE5\u6280\u80FD");
      const nextMeta = { ...meta };
      let changed = false;
      if (Object.prototype.hasOwnProperty.call(patch, "enabled")) {
        if (typeof patch.enabled !== "boolean") fail(400, "bad_enabled", "enabled \u5FC5\u987B\u662F\u5E03\u5C14\u503C");
        if (nextMeta.enabled !== patch.enabled) {
          nextMeta.enabled = patch.enabled;
          changed = true;
        }
      }
      if (Object.prototype.hasOwnProperty.call(patch, "target")) {
        const target = validateTarget(patch.target);
        if (nextMeta.target !== target) {
          nextMeta.target = target;
          changed = true;
        }
      }
      if (Object.prototype.hasOwnProperty.call(patch, "name")) {
        const name = validateName(patch.name, id);
        if (nextMeta.name !== name) {
          nextMeta.name = name;
          changed = true;
        }
      }
      if (!changed) return { ...meta };
      nextMeta.updatedAt = Date.now();
      const nextMetas = current.metas.map((m) => m.id === id ? nextMeta : m);
      try {
        writeIndexAtomic(nextMetas, current.counter);
      } catch {
        fail(500, "internal", "\u4FDD\u5B58\u6280\u80FD\u7D22\u5F15\u5931\u8D25");
      }
      current = { ...current, metas: nextMetas };
      return { ...nextMeta };
    }
    function deleteSkill(id) {
      const meta = findMeta(id);
      if (!meta) fail(404, "not_found", "\u627E\u4E0D\u5230\u8BE5\u6280\u80FD");
      const file = contentFile(id);
      const nextMetas = current.metas.filter((m) => m.id !== id);
      try {
        writeIndexAtomic(nextMetas, current.counter);
      } catch {
        fail(500, "internal", "\u4FDD\u5B58\u6280\u80FD\u7D22\u5F15\u5931\u8D25");
      }
      try {
        if (fs2.existsSync(file)) fs2.unlinkSync(file);
      } catch {
        try {
          writeIndexAtomic(current.metas, current.counter);
        } catch {
        }
        fail(500, "internal", "\u5220\u9664\u6280\u80FD\u6587\u4EF6\u5931\u8D25");
      }
      current = { ...current, metas: nextMetas };
      return true;
    }
    module2.exports = {
      DIR,
      INDEX_FILE,
      MAX_CONTENT_BYTES,
      MAX_TOTAL_BYTES,
      MAX_SKILLS,
      TARGETS,
      SkillError,
      init,
      reset,
      skillsMeta,
      skillsFor,
      getAll,
      addSkill,
      updateSkill,
      deleteSkill
    };
  }
});

// server/store.js
var require_store = __commonJS({
  "server/store.js"(exports2, module2) {
    "use strict";
    var crypto2 = require("node:crypto");
    var RULES2 = require_rules();
    var runtime2 = require_runtime();
    var skillsStore = require_skills();
    var PRIORITIES = ["low", "normal", "high"];
    var TASK_STATUS = ["backlog", "assigned", "in_progress", "blocked", "review", "done", "cancelled"];
    var RISK_LEVELS = ["L1", "L2", "L3"];
    var TASK_RIGOR_KEYS = ["loose", "standard", "strict", "extreme"];
    var DEFAULT_TASK_RIGOR = "standard";
    var TASK_RIGOR_OPTIONS = [
      {
        key: "loose",
        label: "\u5BBD\u677E",
        desc: "\u7ECF\u7406\u6D3E\u53D1\u2192\u6267\u884C\u2192\u7ECF\u7406\u5927\u4F53\u786E\u8BA4\u5373\u53EF\u5B8C\u6210\uFF0C\u4E0D\u5F3A\u5236\u72EC\u7ACB\u5BA1\u6838/\u6D4B\u8BD5/CI\uFF0C\u63D0\u4EA4\u53EF\u7528\u7B80\u8981\u8BF4\u660E"
      },
      {
        key: "standard",
        label: "\u6807\u51C6",
        desc: "\u9ED8\u8BA4\u6863\uFF1B\u6267\u884C\u8005\u63D0\u4EA4\u6216\u7ECF\u7406\u76F4\u63A5\u9A8C\u6536\u5373\u53EF\u5B8C\u6210\uFF0C\u8F83\u590D\u6742\u4EFB\u52A1\u53EF\u6309\u9700\u72EC\u7ACB\u5BA1\u6838/\u6D4B\u8BD5/CI"
      },
      {
        key: "strict",
        label: "\u4E25\u8C28",
        desc: "\u5FC5\u987B\u5B8C\u6210\u6267\u884C\u63D0\u4EA4\u4E0E\u72EC\u7ACB\u5BA1\u6838\u901A\u8FC7\u540E\u7531\u7ECF\u7406\u9A8C\u6536\uFF0C\u4E0D\u5F3A\u5236\u6D4B\u8BD5/CI\uFF1BL3 \u4ECD\u9700\u961F\u957F\u7EC8\u5BA1"
      },
      {
        key: "extreme",
        label: "\u6781\u81F4",
        desc: "\u5FC5\u987B\u5B8C\u6210\u6267\u884C\u63D0\u4EA4\u2192\u72EC\u7ACB\u5BA1\u6838\u2192\u6D4B\u8BD5\u2192CI\u2192\u7ECF\u7406\u9A8C\u6536\u2192\u961F\u957F\u7EC8\u5BA1\uFF0C\u4EFB\u4F55\u89D2\u8272\u4E0D\u80FD\u8DF3\u8FC7\u95E8\u7981"
      }
    ];
    var CHECK_NAMES = ["self", "review", "test", "ci"];
    var CHECK_STATUSES = ["pending", "in_progress", "pass", "fail"];
    var LISTEN_STALE_MS = 6e4;
    var MAX_MESSAGES = 5e3;
    var MESSAGE_WINDOW = 80;
    function msgSeqOf(id) {
      const n = Number(String(id || "").split("_")[1]);
      return Number.isFinite(n) ? n : 0;
    }
    function newEpoch() {
      return Date.now().toString(36) + "-" + crypto2.randomBytes(4).toString("hex");
    }
    var state = {
      startedAt: Date.now(),
      epoch: newEpoch(),
      // 状态代次：清空数据或首次加载无 epoch 的旧存档时更换
      hasEverConnectedAgent: false,
      // 是否曾有 AI 成员成功接入（持久标记；与当前在线人数无关）
      directive: null,
      // { text, by, at }
      agents: [],
      // AI 成员（不含人类）
      messages: [],
      // 聊天/系统/提问消息
      tasks: [],
      notes: [],
      settings: {
        taskRigor: DEFAULT_TASK_RIGOR
      },
      settingsTouched: false
    };
    var counters = { agent: 0, msg: 0, task: 0, note: 0 };
    var RuleError = class extends Error {
      constructor(code, message) {
        super(message);
        this.code = code;
      }
    };
    var fail = (code, message) => {
      throw new RuleError(code, message);
    };
    var now = () => Date.now();
    function nextId(prefix) {
      counters[prefix] = (counters[prefix] || 0) + 1;
      return `${prefix}_${counters[prefix]}`;
    }
    function cleanText(value, max = 4e3) {
      const text = String(value ?? "").trim();
      if (!text) fail("empty_text", "\u5185\u5BB9\u4E0D\u80FD\u4E3A\u7A7A");
      return text.length > max ? text.slice(0, max) : text;
    }
    function previewText(value, max = 120) {
      const s = String(value ?? "").replace(/\s+/g, " ").trim();
      if (!s) return "";
      return s.length > max ? s.slice(0, max) + "\u2026" : s;
    }
    var HUMAN_WORDS = ["human", "\u961F\u957F", "\u4EBA\u7C7B"];
    var ALL_WORDS = ["all", "\u6240\u6709\u4EBA", "\u5168\u4F53"];
    function isHumanWord(ref) {
      const s = String(ref ?? "").trim().replace(/^@+/, "");
      return HUMAN_WORDS.includes(s) || HUMAN_WORDS.includes(s.toLowerCase());
    }
    function isHumanRef(ref) {
      const s = String(ref ?? "").trim().replace(/^@+/, "");
      if (!s) return false;
      if (isHumanWord(s)) return true;
      return /^human_[0-9a-z._-]+$/i.test(s);
    }
    function resolveAgentByRef(ref, opts = {}) {
      const s = String(ref ?? "").trim().replace(/^@+/, "");
      if (!s) return null;
      const byId = state.agents.find((a) => a.id === s);
      if (byId) {
        if (opts.onlineOnly && (!byId.online || byId.archived)) return null;
        return byId;
      }
      const sameName = state.agents.filter((a) => a.name === s);
      if (!sameName.length) return null;
      if (opts.onlineOnly) {
        const online = sameName.filter((a) => a.online && !a.archived);
        return online.length ? online[online.length - 1] : null;
      }
      return sameName.find((a) => a.online && !a.archived) || sameName[sameName.length - 1];
    }
    function resolveTargets(to) {
      const arr = Array.isArray(to) ? to : to !== void 0 && to !== null && to !== "" ? [to] : [];
      const out = [];
      for (const raw of arr.slice(0, 12)) {
        const s = String(raw ?? "").trim().replace(/^@+/, "");
        if (!s) continue;
        if (isHumanRef(s)) {
          if (!out.includes("human")) out.push("human");
          continue;
        }
        const a = resolveAgentByRef(s);
        if (!a) fail("no_agent", `to \u627E\u4E0D\u5230\u6210\u5458\uFF1A${s}\uFF08\u8BF7\u7528\u6210\u5458 agent id\u3001\u5B8C\u6574\u540D\u5B57\uFF0C\u6216 human/\u961F\u957F \u53D1\u7ED9\u961F\u957F\uFF09`);
        if (!out.includes(a.id)) out.push(a.id);
      }
      return out;
    }
    function mentionBoundaryOk(next) {
      return !next || !/[A-Za-z0-9_-]/.test(next);
    }
    function bodyHasAtWord(body, word, flags = "") {
      const esc = String(word).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp("@" + esc + "(?![A-Za-z0-9_-])", flags).test(body);
    }
    function resolveMentions(mentions, text) {
      const names = [];
      const ids = [];
      let human = false;
      const addName = (name) => {
        if (name && !names.includes(name)) names.push(name);
      };
      const addId = (id) => {
        if (id && !ids.includes(id)) ids.push(id);
      };
      const addAgent2 = (a) => {
        if (!a) return;
        addId(a.id);
        addName(a.name);
      };
      const addAll = () => addId("*");
      const addHuman = (label) => {
        human = true;
        addId("human");
        addName(label || "\u961F\u957F");
      };
      const list = Array.isArray(mentions) ? mentions : mentions !== void 0 && mentions !== null && mentions !== "" ? [mentions] : [];
      for (const raw of list.slice(0, 12)) {
        const s = String(raw ?? "").trim().replace(/^@+/, "");
        if (!s) continue;
        if (ALL_WORDS.includes(s) || ALL_WORDS.includes(s.toLowerCase())) {
          addAll();
          continue;
        }
        if (isHumanRef(s)) {
          addHuman(isHumanWord(s) ? s : "\u961F\u957F");
          continue;
        }
        const a = resolveAgentByRef(s, { onlineOnly: true });
        if (a) addAgent2(a);
      }
      const body = String(text || "");
      if (body.includes("@")) {
        if (/@(所有人|全体|all)(?![A-Za-z0-9_-])/i.test(body)) addAll();
        if (bodyHasAtWord(body, "\u961F\u957F")) addHuman("\u961F\u957F");
        if (bodyHasAtWord(body, "\u4EBA\u7C7B")) addHuman("\u4EBA\u7C7B");
        if (bodyHasAtWord(body, "human", "i")) addHuman("human");
        const idRe = /@(agent_\d+)(?![A-Za-z0-9_-])/gi;
        let m;
        while (m = idRe.exec(body)) {
          const a = resolveAgentByRef(m[1], { onlineOnly: true });
          if (a) addAgent2(a);
        }
        const candidates = state.agents.filter((a) => a.online && !a.archived && a.name).sort((a, b) => b.name.length - a.name.length || String(a.id).localeCompare(String(b.id)));
        if (candidates.length) {
          for (let i = 0; i < body.length; i += 1) {
            if (body[i] !== "@") continue;
            const rest = body.slice(i + 1);
            for (const a of candidates) {
              if (rest.startsWith(a.name) && mentionBoundaryOk(rest[a.name.length])) {
                addAgent2(a);
                break;
              }
            }
          }
        }
      }
      return { names, ids, human };
    }
    function pushMessage({ from, kind = "text", text, options, answer, taskId, mentions, to, replyTo }) {
      const resolved = resolveMentions(mentions, kind === "text" ? text : "");
      const targets = resolveTargets(to);
      if (resolved.human && !targets.includes("human")) targets.push("human");
      let replyParent = null;
      if (replyTo !== void 0 && replyTo !== null && replyTo !== "") {
        const rid = String(replyTo).trim();
        replyParent = state.messages.find((m) => m.id === rid) || null;
        if (!replyParent) fail("no_message", `replyTo \u627E\u4E0D\u5230\u5BF9\u5E94\u6D88\u606F\uFF1A${rid}`);
      }
      const msg = {
        id: nextId("msg"),
        ts: now(),
        kind,
        from: { id: from.id, name: from.name, role: from.role },
        text,
        options: Array.isArray(options) && options.length ? options.slice(0, 6).map((o) => String(o).slice(0, 40)) : null,
        answer: answer ?? null,
        taskId: taskId ?? null,
        mentions: resolved.names
      };
      if (resolved.ids.length) msg.mentionIds = resolved.ids;
      if (targets.length) msg.to = targets;
      if (replyParent) {
        msg.replyTo = replyParent.id;
        msg.replyToFrom = { id: replyParent.from.id, name: replyParent.from.name, role: replyParent.from.role };
        msg.replyToPreview = String(replyParent.text || "").slice(0, 80);
      }
      state.messages.push(msg);
      if (state.messages.length > MAX_MESSAGES) state.messages.splice(0, state.messages.length - MAX_MESSAGES);
      return msg;
    }
    var system = (text, kind = "system") => pushMessage({ from: { id: "system", role: "system", name: "\u7CFB\u7EDF" }, kind, text });
    function findAgentByToken(token) {
      if (!token) return null;
      return state.agents.find((a) => a.token === token) || null;
    }
    function nameTaken(name, self) {
      return state.agents.some((a) => a !== self && a.online && !a.archived && a.name === name);
    }
    function uniqueAgentName(base, self) {
      let candidate = base.slice(0, 40);
      if (!nameTaken(candidate, self)) return candidate;
      for (let n = 2; n < 1e3; n++) {
        const suffix = `-${n}`;
        candidate = base.slice(0, 40 - suffix.length) + suffix;
        if (!nameTaken(candidate, self)) return candidate;
      }
      return `${base.slice(0, 32)}-${crypto2.randomBytes(2).toString("hex")}`;
    }
    function addAgent({ role, name, duty, caps, token }) {
      if (!["manager", "worker"].includes(role)) fail("bad_role", "\u89D2\u8272\u53EA\u80FD\u662F manager \u6216 worker");
      const requested = String(name ?? "").trim() ? cleanText(name, 40) : role === "manager" ? "\u7ECF\u7406" : "\u5458\u5DE5";
      const finalName = uniqueAgentName(requested);
      if (role === "manager") {
        const onlineManager = state.agents.find((a) => a.role === "manager" && a.online);
        if (onlineManager) fail("manager_exists", `\u7ECF\u7406\u300C${onlineManager.name}\u300D\u5DF2\u5728\u7EBF\uFF0C\u540C\u4E00\u65F6\u95F4\u53EA\u5141\u8BB8\u4E00\u4E2A\u7ECF\u7406`);
      }
      const agent = {
        id: nextId("agent"),
        token: token || crypto2.randomBytes(12).toString("hex"),
        role,
        name: finalName,
        ...finalName !== requested ? { renamedFrom: requested } : {},
        duty: duty ? cleanText(duty, 120) : role === "manager" ? "\u7EDF\u7B79\u89C4\u5212\u4E0E\u8C03\u5EA6" : "\u5F85\u547D",
        caps: Array.isArray(caps) ? caps.slice(0, 8).map((c) => String(c).slice(0, 24)) : [],
        online: true,
        status: "idle",
        taskId: null,
        connectedAt: now(),
        lastSeen: now(),
        lastWaitAt: 0,
        doneCount: 0,
        archived: false
      };
      state.agents.push(agent);
      state.hasEverConnectedAgent = true;
      return agent;
    }
    function renameAgent(agent, name) {
      const requested = cleanText(name, 40);
      const from = agent.name;
      const finalName = uniqueAgentName(requested, agent);
      agent.name = finalName;
      if (agent.renamedFrom) delete agent.renamedFrom;
      if (finalName !== requested) agent.renamedFrom = requested;
      if (finalName !== from) {
        for (const t of state.tasks) {
          if (t.assigneeId === agent.id) t.assigneeName = finalName;
          if (t.createdBy && t.createdBy.id === agent.id) t.createdBy.name = finalName;
          for (const l of t.log || []) {
            if (l.by && l.by.id === agent.id) l.by.name = finalName;
          }
          if (t.reviewer && t.reviewer.id === agent.id) t.reviewer.name = finalName;
          if (t.checks) {
            for (const k of CHECK_NAMES) {
              const c = t.checks[k];
              if (c && c.by && c.by.id === agent.id) c.by.name = finalName;
              if (c && c.reviewerId === agent.id) c.reviewerName = finalName;
            }
          }
          for (const s of t.stageHistory || []) {
            if (s && s.actor && s.actor.id === agent.id) s.actor.name = finalName;
          }
          for (const d of t.defects || []) {
            if (d && d.by && d.by.id === agent.id) d.by.name = finalName;
          }
        }
        for (const n of state.notes) {
          if (n.author && n.author.id === agent.id) n.author.name = finalName;
        }
        for (const m of state.messages) {
          if (m.from && m.from.id === agent.id) m.from.name = finalName;
          if (m.replyToFrom && m.replyToFrom.id === agent.id) m.replyToFrom.name = finalName;
        }
      }
      return { name: finalName, requested, changed: finalName !== from, from };
    }
    function reviveAgent(agent) {
      state.hasEverConnectedAgent = true;
      agent.online = true;
      agent.archived = false;
      agent.connectedAt = now();
      agent.lastSeen = now();
      if (!agent.lastWaitAt || now() - agent.lastWaitAt >= LISTEN_STALE_MS) agent.lastWaitAt = 0;
      agent.status = agent.status === "offline" ? "idle" : agent.status;
      if (agent.name && nameTaken(agent.name, agent)) {
        return renameAgent(agent, agent.name);
      }
      return { name: agent.name, requested: agent.name, changed: false, from: agent.name };
    }
    function markOffline(agent) {
      agent.online = false;
      agent.status = "offline";
      agent.lastSeen = now();
    }
    function touch(agent) {
      agent.lastSeen = now();
    }
    function markWait(agent) {
      agent.lastWaitAt = now();
      agent.lastSeen = now();
    }
    function isListening(agent) {
      return !!(agent && agent.online && agent.lastWaitAt && now() - agent.lastWaitAt < LISTEN_STALE_MS);
    }
    function setStatus(agent, status, detail) {
      const normalized = status === "busy" ? "working" : status;
      if (!["idle", "working", "blocked"].includes(normalized)) {
        fail("bad_status", "\u72B6\u6001\u53EA\u80FD\u662F idle / working / blocked\uFF08\u4E5F\u63A5\u53D7 busy \u4F5C\u4E3A working \u522B\u540D\uFF09");
      }
      agent.status = normalized;
      if (detail !== void 0) agent.detail = detail ? String(detail).slice(0, 200) : null;
      agent.lastSeen = now();
    }
    function setDirective(text, by) {
      const clean = cleanText(text, 8e3);
      state.directive = { text: clean, by: { id: by.id, name: by.name, role: by.role }, at: now() };
      pushMessage({ from: by, kind: "directive", text: clean });
      return state.directive;
    }
    function askQuestion(by, text, options) {
      const clean = cleanText(text, 1200);
      const msg = pushMessage({ from: by, kind: "question", text: clean, options });
      return msg;
    }
    function answerQuestion(messageId, by, choice) {
      const msg = messageId ? state.messages.find((m) => m.id === messageId && m.kind === "question") : [...state.messages].reverse().find((m) => m.kind === "question" && !m.answer);
      if (!msg) fail("no_question", "\u627E\u4E0D\u5230\u8BE5\u63D0\u95EE");
      if (msg.answer) fail("already_answered", "\u8BE5\u63D0\u95EE\u5DF2\u7ECF\u56DE\u7B54\u8FC7\u4E86");
      const answer = cleanText(choice, 800);
      msg.answer = { text: answer, by: { id: by.id, name: by.name, role: by.role }, at: now() };
      pushMessage({ from: by, kind: "answer", text: answer, taskId: msg.taskId });
      return msg;
    }
    function taskLog(task, by, text) {
      task.log.push({ at: now(), by: { id: by.id, name: by.name, role: by.role }, text });
      task.updatedAt = now();
      if (task.log.length > 60) task.log.splice(0, task.log.length - 60);
    }
    function getTask(taskId) {
      return state.tasks.find((t) => t.id === taskId) || null;
    }
    var stageSeq = 0;
    function actorInfo(x) {
      return { id: x.id, name: x.name, role: x.role };
    }
    function normalizeAcceptanceCriteria(raw) {
      let arr = [];
      if (Array.isArray(raw)) arr = raw;
      else if (typeof raw === "string") arr = raw.split(/\r?\n|[;；]+/);
      else if (raw !== void 0 && raw !== null && raw !== "") arr = [raw];
      return arr.map((s) => String(s ?? "").trim()).filter(Boolean).slice(0, 30).map((s) => s.slice(0, 500));
    }
    function normalizeRiskLevel(raw) {
      const s = String(raw ?? "").trim().toUpperCase();
      if (!s) return "L2";
      if (!RISK_LEVELS.includes(s)) fail("bad_risk_level", "riskLevel \u53EA\u80FD\u662F L1 / L2 / L3\uFF08\u9ED8\u8BA4 L2\uFF09");
      return s;
    }
    function normalizeRiskLevelSafe(raw) {
      const s = String(raw ?? "").trim().toUpperCase();
      return RISK_LEVELS.includes(s) ? s : "L2";
    }
    function normalizeTaskRigor(raw, opts = {}) {
      const bad = () => fail("bad_task_rigor", "taskRigor \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\uFF1Aloose / standard / strict / extreme\uFF08\u5BBD\u677E / \u6807\u51C6 / \u4E25\u8C28 / \u6781\u81F4\uFF09");
      if (raw === void 0 || raw === null) {
        if (opts.allowDefault) return normalizeTaskRigorSafe(state.settings && state.settings.taskRigor) || DEFAULT_TASK_RIGOR;
        bad();
      }
      if (typeof raw !== "string") bad();
      const s = raw.trim().toLowerCase();
      if (!s) {
        if (opts.allowDefault) return normalizeTaskRigorSafe(state.settings && state.settings.taskRigor) || DEFAULT_TASK_RIGOR;
        fail("bad_task_rigor", "taskRigor \u53EA\u80FD\u662F loose / standard / strict / extreme\uFF08\u5BBD\u677E / \u6807\u51C6 / \u4E25\u8C28 / \u6781\u81F4\uFF09");
      }
      if (!TASK_RIGOR_KEYS.includes(s)) {
        fail("bad_task_rigor", `\u65E0\u6548\u7684 rigor\u300C${raw.slice(0, 40)}\u300D\uFF1A\u53EA\u80FD\u662F loose / standard / strict / extreme\uFF08\u5BBD\u677E / \u6807\u51C6 / \u4E25\u8C28 / \u6781\u81F4\uFF09`);
      }
      return s;
    }
    function normalizeTaskRigorSafe(raw) {
      if (typeof raw !== "string") return null;
      const s = raw.trim().toLowerCase();
      return TASK_RIGOR_KEYS.includes(s) ? s : null;
    }
    function taskRigorLabel(key) {
      const safe = normalizeTaskRigorSafe(key);
      const item = TASK_RIGOR_OPTIONS.find((o) => o.key === safe);
      return item ? item.label : "";
    }
    function settingsSnapshot() {
      const key = normalizeTaskRigorSafe(state.settings && state.settings.taskRigor) || DEFAULT_TASK_RIGOR;
      const current = TASK_RIGOR_OPTIONS.find((o) => o.key === key) || TASK_RIGOR_OPTIONS[1];
      return {
        taskRigor: key,
        taskRigorLabel: current.label,
        taskRigorDesc: current.desc,
        options: TASK_RIGOR_OPTIONS.map((o) => ({ key: o.key, label: o.label, desc: o.desc }))
      };
    }
    function setTaskRigor(raw) {
      const key = normalizeTaskRigor(raw);
      if (!state.settings || typeof state.settings !== "object") state.settings = {};
      state.settings.taskRigor = key;
      state.settingsTouched = true;
      return settingsSnapshot();
    }
    function emptyCheck() {
      return { status: "pending" };
    }
    function defaultChecks() {
      return { self: emptyCheck(), review: emptyCheck(), test: emptyCheck(), ci: emptyCheck() };
    }
    function normalizeCheckObj(raw) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptyCheck();
      const out = { ...raw };
      out.status = CHECK_STATUSES.includes(String(out.status || "")) ? String(out.status) : "pending";
      return out;
    }
    function normalizeChecksSafe(raw) {
      const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
      const out = {};
      for (const name of CHECK_NAMES) out[name] = normalizeCheckObj(src[name]);
      return out;
    }
    function pushStage(task, entry) {
      if (!Array.isArray(task.stageHistory)) task.stageHistory = [];
      const round = entry.round !== void 0 ? Number(entry.round) || 0 : Number(task.reviewRound) || 0;
      const item = {
        id: `stage_${++stageSeq}`,
        stage: entry.stage || "plan",
        action: entry.action || "",
        actor: entry.actor ? actorInfo(entry.actor) : { id: "system", name: "\u7CFB\u7EDF", role: "system" },
        at: entry.at || now(),
        round,
        note: entry.note ? String(entry.note).slice(0, 300) : ""
      };
      if (entry.result !== void 0 && entry.result !== null) item.result = String(entry.result);
      if (entry.gate) item.gate = String(entry.gate);
      const stageRigor = entry.rigor !== void 0 ? normalizeTaskRigorSafe(entry.rigor) : normalizeTaskRigorSafe(task.rigor);
      if (stageRigor) item.rigor = stageRigor;
      task.stageHistory.push(item);
      if (task.stageHistory.length > 200) task.stageHistory.splice(0, task.stageHistory.length - 200);
      task.updatedAt = now();
      return item;
    }
    function normalizeEvidenceValue(v, max = 2e3) {
      if (v === void 0 || v === null || v === "") return "";
      if (Array.isArray(v)) {
        return v.map((x) => typeof x === "string" ? x : (() => {
          try {
            return JSON.stringify(x);
          } catch {
            return String(x);
          }
        })()).filter(Boolean).join("\n").slice(0, max);
      }
      if (typeof v === "string") return v.trim().slice(0, max);
      try {
        return JSON.stringify(v).slice(0, max);
      } catch {
        return String(v).slice(0, max);
      }
    }
    function splitLooseList(raw) {
      if (Array.isArray(raw)) return raw.map((s) => String(s ?? "").trim()).filter(Boolean);
      if (typeof raw === "string") return raw.split(/\r?\n|[,，;；]+/).map((s) => s.trim()).filter(Boolean);
      return [];
    }
    function extractSubmitEvidence(payload = {}) {
      const outer = payload && typeof payload === "object" ? payload : {};
      const src = outer.evidence && typeof outer.evidence === "object" && !Array.isArray(outer.evidence) ? outer.evidence : outer;
      const changedFiles = splitLooseList(src.changedFiles ?? src.files ?? src.modifiedFiles ?? outer.changedFiles);
      const commit = String(src.commit ?? src.commitHash ?? outer.commit ?? "").trim();
      const sc = src.selfCheck && typeof src.selfCheck === "object" && !Array.isArray(src.selfCheck) ? src.selfCheck : {};
      const command = String(sc.command ?? src.selfCheckCommand ?? outer.selfCheckCommand ?? src.command ?? "").trim();
      const exitRaw = sc.exitCode !== void 0 ? sc.exitCode : src.selfCheckExitCode !== void 0 ? src.selfCheckExitCode : outer.selfCheckExitCode !== void 0 ? outer.selfCheckExitCode : src.exitCode;
      const exitCode = exitRaw === void 0 || exitRaw === null || exitRaw === "" ? NaN : Number(exitRaw);
      const outputSummary = String(
        sc.outputSummary ?? sc.output ?? src.selfCheckOutput ?? outer.selfCheckOutput ?? src.selfCheckOutputSummary ?? src.outputSummary ?? ""
      ).trim();
      const testResults = normalizeEvidenceValue(src.testResults ?? src.testResult ?? src.tests ?? outer.testResults);
      const uiEvidence = normalizeEvidenceValue(src.uiEvidence ?? src.screenshots ?? src.uiScreenshots ?? outer.uiEvidence);
      const apiEvidence = normalizeEvidenceValue(src.apiEvidence ?? src.apiResponses ?? src.apiResponse ?? outer.apiEvidence);
      const riskRollback = String(src.riskRollback ?? src.risk ?? src.rollback ?? src.riskAndRollback ?? outer.riskRollback ?? "").trim();
      const missing = [];
      if (!changedFiles.length) missing.push("changedFiles");
      if (!commit) missing.push("commit");
      if (!command) missing.push("selfCheck.command");
      if (!Number.isFinite(exitCode)) missing.push("selfCheck.exitCode");
      if (!outputSummary) missing.push("selfCheck.outputSummary");
      if (!testResults) missing.push("testResults");
      if (!uiEvidence && !apiEvidence) missing.push("uiEvidence/apiEvidence");
      if (!riskRollback) missing.push("riskRollback");
      const evidence = {
        changedFiles,
        commit,
        selfCheck: { command, exitCode: Number.isFinite(exitCode) ? exitCode : null, outputSummary: outputSummary.slice(0, 2e3) },
        testResults,
        uiEvidence,
        apiEvidence,
        riskRollback: riskRollback.slice(0, 2e3)
      };
      return { evidence, missing };
    }
    function hasTraceableSubmitContent(payload, evidence) {
      const p = payload && typeof payload === "object" ? payload : {};
      if (String(p.note ?? "").trim()) return true;
      if (!evidence || typeof evidence !== "object") return false;
      if (Array.isArray(evidence.changedFiles) && evidence.changedFiles.length) return true;
      if (evidence.commit || evidence.testResults || evidence.uiEvidence || evidence.apiEvidence || evidence.riskRollback) return true;
      if (evidence.selfCheck && (evidence.selfCheck.command || evidence.selfCheck.outputSummary || Number.isFinite(evidence.selfCheck.exitCode))) return true;
      return false;
    }
    function normalizeIssues(raw) {
      const arr = Array.isArray(raw) ? raw : raw !== void 0 && raw !== null && raw !== "" ? [raw] : [];
      return arr.map((x) => {
        if (typeof x === "string") return { file: "", line: 0, issue: x.trim().slice(0, 1e3) };
        if (!x || typeof x !== "object") return null;
        const lineNum = x.line !== void 0 && x.line !== null && x.line !== "" ? Number(x.line) : 0;
        const out = {
          file: String(x.file ?? x.path ?? x.filename ?? "").trim().slice(0, 300),
          line: Number.isFinite(lineNum) ? Math.trunc(lineNum) : 0,
          issue: String(x.issue ?? x.problem ?? x.message ?? x.desc ?? x.description ?? "").trim().slice(0, 1e3)
        };
        if (x.severity) out.severity = String(x.severity).slice(0, 20);
        return out;
      }).filter(Boolean);
    }
    function defectItemCount(defects) {
      return (Array.isArray(defects) ? defects : []).reduce((n, d) => n + (Array.isArray(d && d.items) ? d.items.length : 0), 0);
    }
    function gateMissing(task) {
      const c = normalizeChecksSafe(task.checks);
      const rigor = normalizeTaskRigorSafe(task.rigor);
      if (rigor) {
        const missing2 = [];
        if (rigor === "extreme") {
          if (c.self.status !== "pass") missing2.push("self");
          if (c.review.status !== "pass") missing2.push("review");
          if (c.test.status !== "pass") missing2.push("test");
          if (c.ci.status !== "pass") missing2.push("ci");
          if (!task.humanApproved) missing2.push("humanApproved");
          return missing2;
        }
        if (rigor === "strict") {
          if (c.self.status !== "pass") missing2.push("self");
          if (c.review.status !== "pass") missing2.push("review");
          if (task.riskLevel === "L3" && !task.humanApproved) missing2.push("humanApproved");
          return missing2;
        }
        if (task.riskLevel === "L3" && !task.humanApproved) missing2.push("humanApproved");
        return missing2;
      }
      const risk = task.riskLevel || "L2";
      const missing = [];
      if (c.self.status !== "pass") missing.push("self");
      if (risk === "L1") {
        if (c.test.status !== "pass" && c.ci.status !== "pass") missing.push("test/ci");
      } else {
        if (c.review.status !== "pass") missing.push("review");
        if (c.test.status !== "pass") missing.push("test");
        if (risk === "L3") {
          if (c.ci.status !== "pass") missing.push("ci");
          if (!task.humanApproved) missing.push("humanApproved");
        }
      }
      return missing;
    }
    function isTesterAgent(a) {
      const s = `${a.name || ""} ${a.duty || ""} ${(a.caps || []).join(" ")}`;
      return /测试|回归|test|qa|orion/i.test(s);
    }
    function isCiAgent(a) {
      const s = `${a.name || ""} ${a.duty || ""} ${(a.caps || []).join(" ")}`;
      return /(^|[^A-Za-z])ci([^A-Za-z]|$)|构建|发布|atlas/i.test(s);
    }
    function gateMatcher(gate) {
      return gate === "test" ? isTesterAgent : isCiAgent;
    }
    function gateSpecialistOnline(gate) {
      const match = gateMatcher(gate);
      return state.agents.some((a) => a.role === "worker" && a.online && !a.archived && match(a));
    }
    function gateRoleAllowed(gate, by) {
      if (!by || by.role === "human") return false;
      const match = gateMatcher(gate);
      if (by.role === "worker") {
        const a = state.agents.find((x) => x.id === by.id && !x.archived);
        return !!(a && match(a));
      }
      if (by.role === "manager") return !gateSpecialistOnline(gate);
      return false;
    }
    function warnMissingVerifiers(task) {
      const onlineWorkers = state.agents.filter((a) => a.role === "worker" && a.online && !a.archived);
      const hasTest = onlineWorkers.some(isTesterAgent);
      const hasCi = onlineWorkers.some(isCiAgent);
      let missingLabel = "";
      const rigor = normalizeTaskRigorSafe(task.rigor);
      if (rigor) {
        if (rigor === "extreme") {
          if (!hasTest && !hasCi) missingLabel = "\u6D4B\u8BD5/CI";
          else if (!hasTest) missingLabel = "\u6D4B\u8BD5";
          else if (!hasCi) missingLabel = "CI";
        }
      } else if (task.riskLevel === "L1") {
        if (!hasTest && !hasCi) missingLabel = "\u6D4B\u8BD5/CI";
      } else if (!hasTest && !hasCi) {
        missingLabel = "\u6D4B\u8BD5/CI";
      } else if (!hasTest) {
        missingLabel = "\u6D4B\u8BD5";
      } else if (task.riskLevel === "L3" && !hasCi) {
        missingLabel = "CI";
      }
      if (!missingLabel) return null;
      const text = `\u8B66\u544A\uFF1A\u4EFB\u52A1\u300C${task.title}\u300D\u5DF2\u63D0\u4EA4\u9A8C\u6536\uFF0C\u4F46\u5F53\u524D\u6CA1\u6709${missingLabel} \u4EBA\u5458\u5728\u7EBF\uFF0C\u9700\u7ECF\u7406\u4EB2\u81EA\u5BA1\u6838/\u6D4B\u8BD5`;
      system(text);
      const mgr = state.agents.find((a) => a.role === "manager" && a.online && !a.archived);
      const to = mgr ? [mgr.id, "human"] : ["human"];
      pushMessage({
        from: { id: "system", name: "\u7CFB\u7EDF", role: "system" },
        kind: "task",
        text,
        taskId: task.id,
        to
      });
      task.verifierWarning = { at: now(), missing: missingLabel, text };
      return text;
    }
    function createTask({ title, desc, assigneeId, priority, creator, acceptanceCriteria, riskLevel, rigor }) {
      const cleanTitle = cleanText(title, 120);
      const criteria = normalizeAcceptanceCriteria(acceptanceCriteria);
      if (!criteria.length) {
        fail("missing_acceptance_criteria", "\u521B\u5EFA\u4EFB\u52A1\u5FC5\u987B\u586B\u5199 acceptanceCriteria\uFF08\u9A8C\u6536\u6807\u51C6\uFF0C\u53EF\u4F20\u5B57\u7B26\u4E32\u6216\u5B57\u7B26\u4E32\u6570\u7EC4\uFF0C\u4E0D\u80FD\u4E3A\u7A7A\uFF09");
      }
      const risk = normalizeRiskLevel(riskLevel);
      const rigorKey = normalizeTaskRigor(rigor, { allowDefault: true });
      const rigorLabel = taskRigorLabel(rigorKey);
      if (assigneeId && !state.agents.some((a) => a.id === assigneeId && a.role === "worker")) {
        fail("no_agent", "\u627E\u4E0D\u5230\u8BE5\u5458\u5DE5\uFF08assigneeId \u5E94\u662F agent id\uFF0C\u89C1 state.agents\uFF09");
      }
      const created = now();
      const task = {
        id: nextId("task"),
        title: cleanTitle,
        desc: desc ? cleanText(desc, 2e3) : "",
        acceptanceCriteria: criteria,
        riskLevel: risk,
        rigor: rigorKey,
        rigorLabel,
        checks: defaultChecks(),
        reviewer: null,
        reviewRound: 0,
        evidence: null,
        evidenceHistory: [],
        defects: [],
        gateHistory: [],
        humanApproved: false,
        humanApprovedBy: null,
        humanApprovedAt: null,
        strict: true,
        legacy: false,
        stageHistory: [],
        assigneeId: null,
        assigneeName: null,
        priority: PRIORITIES.includes(priority) ? priority : "normal",
        status: "backlog",
        createdBy: { id: creator.id, name: creator.name, role: creator.role },
        createdAt: created,
        updatedAt: created,
        log: []
      };
      state.tasks.push(task);
      pushStage(task, {
        stage: "plan",
        action: "created",
        actor: creator,
        at: created,
        round: 0,
        rigor: rigorKey,
        note: `\u89C4\u5212\u4EFB\u52A1\uFF08${risk} \xB7 ${rigorLabel}/${rigorKey} \u6863\uFF09\uFF1A\u76EE\u6807 ${cleanTitle}\uFF1B\u9A8C\u6536\u6807\u51C6 ${criteria.length} \u6761`
      });
      taskLog(task, creator, `\u521B\u5EFA\u4EFB\u52A1\uFF08${rigorLabel}/${rigorKey} \u6863\uFF09`);
      if (assigneeId) assignTask(task.id, assigneeId, creator);
      return task;
    }
    function assignTask(taskId, assigneeId, by) {
      const task = getTask(taskId);
      if (!task) fail("no_task", "\u627E\u4E0D\u5230\u8BE5\u4EFB\u52A1");
      if (["done", "cancelled"].includes(task.status)) fail("task_closed", "\u5DF2\u7ED3\u675F\u7684\u4EFB\u52A1\u4E0D\u80FD\u518D\u6307\u6D3E");
      const agent = state.agents.find((a) => a.id === assigneeId && a.role === "worker");
      if (!agent) fail("no_agent", "\u627E\u4E0D\u5230\u8BE5\u5458\u5DE5");
      if (agent.id === task.assigneeId) {
        taskLog(task, by, `\u4FDD\u6301\u7531 ${agent.name} \u8D1F\u8D23`);
        return task;
      }
      if (task.assigneeId) {
        const prev = state.agents.find((a) => a.id === task.assigneeId);
        if (prev && prev.taskId === task.id) prev.taskId = null;
      }
      task.assigneeId = agent.id;
      task.assigneeName = agent.name;
      task.status = "assigned";
      agent.taskId = task.id;
      setStatus(agent, "working", `\u5F85\u786E\u8BA4\uFF1A${task.title}`);
      taskLog(task, by, `\u6307\u6D3E\u7ED9 ${agent.name}`);
      if (task.strict) {
        pushStage(task, {
          stage: "plan",
          action: "assigned",
          actor: by,
          round: task.reviewRound || 0,
          note: `\u6307\u6D3E\u6267\u884C\u8005\uFF1A${agent.name}`,
          result: "assigned"
        });
      }
      return task;
    }
    function ackTask(taskId, agent) {
      const task = getTask(taskId);
      if (!task) fail("no_task", "\u627E\u4E0D\u5230\u8BE5\u4EFB\u52A1");
      if (task.assigneeId !== agent.id) fail("not_assignee", "\u53EA\u80FD\u786E\u8BA4\u6307\u6D3E\u7ED9\u81EA\u5DF1\u7684\u4EFB\u52A1");
      if (task.status !== "assigned") fail("bad_transition", `\u5F53\u524D\u72B6\u6001 ${task.status} \u4E0D\u80FD\u786E\u8BA4`);
      task.status = "in_progress";
      setStatus(agent, "working", task.title);
      taskLog(task, agent, "\u5DF2\u786E\u8BA4\uFF0C\u5F00\u59CB\u6267\u884C");
      if (task.strict) {
        const round = (Number(task.reviewRound) || 0) + 1;
        pushStage(task, {
          stage: "execute",
          action: "started",
          actor: agent,
          round,
          note: `\u5F00\u59CB\u6267\u884C\uFF08\u7B2C ${round} \u8F6E\uFF09`,
          result: "in_progress"
        });
      }
      return task;
    }
    function reportTask(taskId, agent, { status, note, evidence, payload } = {}) {
      const task = getTask(taskId);
      if (!task) fail("no_task", "\u627E\u4E0D\u5230\u8BE5\u4EFB\u52A1");
      if (task.assigneeId !== agent.id) fail("not_assignee", "\u53EA\u80FD\u56DE\u62A5\u81EA\u5DF1\u7684\u4EFB\u52A1");
      const next = status || "in_progress";
      if (!["in_progress", "blocked", "review"].includes(next)) fail("bad_transition", "\u53EA\u80FD\u56DE\u62A5 in_progress / blocked / review");
      if (task.status === "done" || task.status === "cancelled") fail("task_closed", "\u4EFB\u52A1\u5DF2\u7ED3\u675F");
      if (next === "review") {
        return submitTask(taskId, agent, payload || { evidence, note });
      }
      task.status = next;
      const text = note ? cleanText(note, 2e3) : "";
      if (next === "blocked") {
        setStatus(agent, "blocked", text || task.title);
      } else {
        setStatus(agent, "working", task.title);
      }
      taskLog(task, agent, `${labelOf(next)}${text ? "\uFF1A" + text : ""}`);
      task.lastReport = {
        at: now(),
        by: { id: agent.id, name: agent.name, role: agent.role },
        status: next,
        noteLen: text.length,
        notePreview: previewText(text, 120)
      };
      return task;
    }
    function submitTask(taskId, agent, payload = {}) {
      const task = getTask(taskId);
      if (!task) fail("no_task", "\u627E\u4E0D\u5230\u8BE5\u4EFB\u52A1");
      if (task.assigneeId !== agent.id) fail("not_assignee", "\u53EA\u80FD\u63D0\u4EA4\u81EA\u5DF1\u7684\u4EFB\u52A1");
      if (task.status === "done" || task.status === "cancelled") fail("task_closed", "\u4EFB\u52A1\u5DF2\u7ED3\u675F");
      if (task.status !== "in_progress") fail("bad_transition", `\u5F53\u524D\u72B6\u6001 ${task.status} \u4E0D\u80FD\u63D0\u4EA4\u9A8C\u6536\uFF08\u9700\u5148 ack \u5E76\u5904\u4E8E in_progress\uFF09`);
      const rigor = normalizeTaskRigorSafe(task.rigor);
      const safePayload = payload && typeof payload === "object" ? payload : {};
      const { evidence, missing } = extractSubmitEvidence(safePayload);
      let evidenceTier = "full";
      if (rigor === "loose") {
        if (Number.isFinite(evidence.selfCheck.exitCode) && evidence.selfCheck.exitCode !== 0) {
          fail("self_check_failed", `\u81EA\u68C0\u547D\u4EE4\u9000\u51FA\u7801\u4E3A ${evidence.selfCheck.exitCode}\uFF0C\u5FC5\u987B\u4E3A 0 \u624D\u80FD\u63D0\u4EA4\u9A8C\u6536`);
        }
        if (missing.length) evidenceTier = "minimal";
      } else if (rigor === "standard") {
        if (Number.isFinite(evidence.selfCheck.exitCode) && evidence.selfCheck.exitCode !== 0) {
          fail("self_check_failed", `\u81EA\u68C0\u547D\u4EE4\u9000\u51FA\u7801\u4E3A ${evidence.selfCheck.exitCode}\uFF0C\u5FC5\u987B\u4E3A 0 \u624D\u80FD\u63D0\u4EA4\u9A8C\u6536`);
        }
        if (missing.length) {
          if (!hasTraceableSubmitContent(safePayload, evidence)) {
            fail(
              "missing_evidence",
              "\u6807\u51C6\u6863\u63D0\u4EA4\u9A8C\u6536\u9700\u81F3\u5C11\u63D0\u4F9B\u7B80\u8981\u8BF4\u660E\uFF08note\uFF09\u6216\u4EFB\u610F\u8F7B\u91CF\u8BC1\u636E\uFF08\u6539\u52A8\u6587\u4EF6/\u63D0\u4EA4/\u81EA\u68C0\u8F93\u51FA/\u6D4B\u8BD5\u7ED3\u679C/\u63A5\u53E3\u8FD4\u56DE/\u98CE\u9669\u8BF4\u660E\u4E4B\u4E00\uFF09\uFF0C\u4EE5\u4FDD\u8BC1\u53EF\u8FFD\u6EAF"
            );
          }
          evidenceTier = "lightweight";
        }
      } else {
        if (missing.length) {
          fail(
            "missing_evidence",
            `\u63D0\u4EA4\u9A8C\u6536\u7F3A\u5C11\u5FC5\u8981\u8BC1\u636E\uFF1A${missing.join("\u3001")}\u3002\u5FC5\u987B\u5305\u542B\u6539\u52A8\u6587\u4EF6/commit\u3001\u81EA\u68C0\u547D\u4EE4+\u9000\u51FA\u7801+\u8F93\u51FA\u6458\u8981\u3001\u6D4B\u8BD5\u7ED3\u679C\u3001UI \u622A\u56FE\u6216\u63A5\u53E3\u8FD4\u56DE\u3001\u98CE\u9669\u4E0E\u56DE\u6EDA\u8BF4\u660E\uFF0C\u7F3A\u8BC1\u636E\u4E0D\u80FD\u63D0\u4EA4\u9A8C\u6536`
          );
        }
        if (evidence.selfCheck.exitCode !== 0) {
          fail("self_check_failed", `\u81EA\u68C0\u547D\u4EE4\u9000\u51FA\u7801\u4E3A ${evidence.selfCheck.exitCode}\uFF0C\u5FC5\u987B\u4E3A 0 \u624D\u80FD\u63D0\u4EA4\u9A8C\u6536`);
        }
      }
      const ts = now();
      const round = (Number(task.reviewRound) || 0) + 1;
      const info = actorInfo(agent);
      const note = safePayload.note ? String(safePayload.note).slice(0, 2e3) : "";
      const evidenceForStore = { ...evidence, note, evidenceTier, ...rigor ? { rigor } : {} };
      const checkSummary = evidence.selfCheck.outputSummary || (note ? previewText(note, 200) : "");
      task.reviewRound = round;
      task.checks = {
        self: {
          status: "pass",
          by: info,
          at: ts,
          round,
          command: evidence.selfCheck.command,
          exitCode: evidence.selfCheck.exitCode,
          outputSummary: checkSummary
        },
        review: { status: "pending" },
        test: { status: "pending" },
        ci: { status: "pending" }
      };
      task.reviewer = null;
      task.humanApproved = false;
      task.humanApprovedBy = null;
      task.humanApprovedAt = null;
      task.evidence = evidenceForStore;
      task.evidenceTier = evidenceTier;
      if (!Array.isArray(task.evidenceHistory)) task.evidenceHistory = [];
      task.evidenceHistory.push({ ...evidenceForStore, round, at: ts, by: info });
      if (task.evidenceHistory.length > 20) task.evidenceHistory.splice(0, task.evidenceHistory.length - 20);
      task.lastSubmit = { at: ts, by: info, round, noteLen: note.length, notePreview: previewText(note, 120), evidenceTier };
      if (!task.firstSubmitAt) task.firstSubmitAt = ts;
      task.status = "review";
      agent.taskId = null;
      setStatus(agent, "idle", null);
      if (round > 1) {
        pushStage(task, {
          stage: "execute",
          action: "reworked",
          actor: agent,
          at: ts,
          round,
          note: `\u7B2C ${round} \u8F6E\u8FD4\u5DE5\u4FEE\u590D\u5B8C\u6210`,
          result: "in_progress"
        });
      }
      const tierLabel = evidenceTier === "full" ? "\u8BC1\u636E\u9F50\u5168" : evidenceTier === "lightweight" ? "\u8F7B\u91CF\u8BC1\u636E" : "\u7B80\u8981\u8BF4\u660E";
      const detailNote = [evidence.selfCheck.command, evidence.selfCheck.outputSummary].filter(Boolean).join(" \u2192 ");
      pushStage(task, {
        stage: "review",
        action: "submitted",
        actor: agent,
        at: ts,
        round,
        note: previewText(note || detailNote || `\u63D0\u4EA4\u9A8C\u6536\uFF08${tierLabel}\uFF09`, 200),
        result: "submitted"
      });
      taskLog(task, agent, `\u63D0\u4EA4\u9A8C\u6536\uFF08\u7B2C ${round} \u8F6E\uFF0C${tierLabel}\uFF09${note ? "\uFF1A" + previewText(note, 120) : ""}`);
      task.lastReport = {
        at: ts,
        by: info,
        status: "review",
        noteLen: note.length,
        notePreview: previewText(note, 120)
      };
      const warning = warnMissingVerifiers(task);
      task.lastVerifierWarning = warning;
      return task;
    }
    function startReview(taskId, by, reviewerId) {
      const task = getTask(taskId);
      if (!task) fail("no_task", "\u627E\u4E0D\u5230\u8BE5\u4EFB\u52A1");
      if (task.status !== "review") fail("bad_transition", `\u53EA\u6709\u5F85\u9A8C\u6536\uFF08review\uFF09\u7684\u4EFB\u52A1\u53EF\u4EE5\u6307\u5B9A\u5BA1\u6838\u8005\uFF0C\u5F53\u524D ${task.status}`);
      const rid = String(reviewerId || "").trim();
      if (!rid) fail("no_reviewer", "\u5FC5\u987B\u6307\u5B9A reviewerId\uFF08\u72EC\u7ACB\u5BA1\u6838\u8005\u6210\u5458 id\uFF09");
      let reviewer = state.agents.find((a) => a.id === rid && !a.archived) || null;
      if (!reviewer) {
        const byRef = resolveAgentByRef(rid);
        if (byRef && !byRef.archived) reviewer = byRef;
      }
      if (!reviewer) fail("no_reviewer", `\u627E\u4E0D\u5230\u5BA1\u6838\u8005\uFF1A${rid}`);
      if (reviewer.id === task.assigneeId) fail("reviewer_is_assignee", "\u72EC\u7ACB\u5BA1\u6838\u8005\u4E0D\u80FD\u662F\u4EFB\u52A1\u8D1F\u8D23\u4EBA\u672C\u4EBA");
      const round = Number(task.reviewRound) || 1;
      const ts = now();
      task.checks = normalizeChecksSafe(task.checks);
      task.reviewer = { id: reviewer.id, name: reviewer.name, role: reviewer.role };
      task.checks.review = {
        status: "in_progress",
        reviewerId: reviewer.id,
        reviewerName: reviewer.name,
        round,
        assignedBy: actorInfo(by),
        assignedAt: ts
      };
      task.reviewRound = round;
      pushStage(task, {
        stage: "review",
        action: "review_started",
        actor: by,
        at: ts,
        round,
        note: `\u6307\u5B9A\u72EC\u7ACB\u5BA1\u6838\u8005\uFF1A${reviewer.name}`,
        result: "in_progress"
      });
      taskLog(task, by, `\u6307\u5B9A\u72EC\u7ACB\u5BA1\u6838\u8005 ${reviewer.name}\uFF08\u7B2C ${round} \u8F6E\uFF09`);
      return task;
    }
    function reviewResult(taskId, by, payload = {}) {
      const task = getTask(taskId);
      if (!task) fail("no_task", "\u627E\u4E0D\u5230\u8BE5\u4EFB\u52A1");
      if (task.status !== "review") fail("bad_transition", `\u53EA\u6709\u5F85\u9A8C\u6536\uFF08review\uFF09\u7684\u4EFB\u52A1\u53EF\u4EE5\u63D0\u4EA4\u5BA1\u6838\u7ED3\u679C\uFF0C\u5F53\u524D ${task.status}`);
      if (!task.reviewer || !task.reviewer.id) fail("no_reviewer", "\u5C1A\u672A\u6307\u5B9A\u72EC\u7ACB\u5BA1\u6838\u8005\uFF08\u5148\u7531\u7ECF\u7406/\u4EBA\u7C7B\u53D1\u9001 task.review.start\uFF09");
      if (task.reviewer.id !== by.id) fail("not_reviewer", `\u53EA\u6709\u88AB\u6307\u5B9A\u7684\u72EC\u7ACB\u5BA1\u6838\u8005\uFF08${task.reviewer.name}\uFF09\u53EF\u4EE5\u63D0\u4EA4\u5BA1\u6838\u7ED3\u679C`);
      const decision = normalizeReviewDecision(payload.decision ?? payload.approve ?? payload.result);
      if (!["approve", "reject", "request-changes"].includes(decision)) {
        fail("bad_decision", "decision \u53EA\u80FD\u662F approve\u3001reject \u6216 request-changes");
      }
      const approve = decision === "approve";
      const note = payload.note ? String(payload.note).slice(0, 2e3) : "";
      const evidence = normalizeEvidenceValue(payload.evidence ?? payload.evidenceSummary ?? payload.proof);
      if (!evidence) fail("missing_review_evidence", "\u5BA1\u6838\u7ED3\u679C\u5FC5\u987B\u9644\u8BC1\u636E\uFF08evidence\uFF1A\u6587\u4EF6/\u884C\u53F7\u3001\u547D\u4EE4\u8F93\u51FA\u3001\u68C0\u67E5\u7ED3\u8BBA\u7B49\uFF09");
      const rawIssues = payload.issues ?? payload.problems ?? payload.defects;
      const issues = normalizeIssues(rawIssues);
      if (!approve) {
        if (!issues.length) fail("missing_review_issues", "\u5BA1\u6838\u4E0D\u901A\u8FC7\u5FC5\u987B\u63D0\u4F9B\u7ED3\u6784\u5316\u95EE\u9898\u5217\u8868 issues\uFF08\u6BCF\u9879\u542B file\u3001line\u3001issue\uFF09");
        const bad = issues.some((it) => !it.file || !Number.isFinite(it.line) || it.line <= 0 || !it.issue);
        if (bad) fail("invalid_review_issues", "issues \u6BCF\u9879\u5FC5\u987B\u5199\u6E05\u6587\u4EF6\u548C\u884C\u53F7\uFF1A{file, line(>0), issue}");
      }
      const ts = now();
      const round = Number(task.reviewRound) || 1;
      task.checks = normalizeChecksSafe(task.checks);
      const info = actorInfo(by);
      if (approve) {
        task.checks.review = {
          status: "pass",
          by: info,
          reviewerId: by.id,
          reviewerName: by.name,
          round,
          at: ts,
          note,
          evidence: evidence.slice(0, 2e3),
          issues: []
        };
        task.lastReviewResult = { decision, noteLen: note.length, notePreview: previewText(note, 120), by: info, at: ts, round };
        pushStage(task, {
          stage: "review",
          action: "review_passed",
          actor: by,
          at: ts,
          round,
          note: previewText(note || `\u72EC\u7ACB\u5BA1\u6838\u901A\u8FC7\uFF08${by.name}\uFF09`, 200),
          result: "approve"
        });
        taskLog(task, by, `\u72EC\u7ACB\u5BA1\u6838\u901A\u8FC7\uFF08\u7B2C ${round} \u8F6E\uFF09${note ? "\uFF1A" + previewText(note, 120) : ""}`);
        return task;
      }
      task.checks.review = {
        status: "fail",
        by: info,
        reviewerId: by.id,
        reviewerName: by.name,
        round,
        at: ts,
        note,
        evidence: evidence.slice(0, 2e3),
        issues
      };
      if (!Array.isArray(task.defects)) task.defects = [];
      const defect = {
        id: `def_${task.id}_${task.defects.length + 1}`,
        round,
        source: "review",
        by: info,
        at: ts,
        summary: note || (decision === "request-changes" ? "\u5BA1\u6838\u8981\u6C42\u4FEE\u6539" : "\u5BA1\u6838\u4E0D\u901A\u8FC7"),
        items: issues
      };
      task.defects.push(defect);
      task.lastReviewResult = { decision, noteLen: note.length, notePreview: previewText(note, 120), issueCount: issues.length, by: info, at: ts, round };
      pushStage(task, {
        stage: "rework",
        action: "review_rejected",
        actor: by,
        at: ts,
        round,
        note: previewText(`${decision === "request-changes" ? "\u8981\u6C42\u4FEE\u6539" : "\u5BA1\u6838\u4E0D\u901A\u8FC7"}\uFF08${issues.length} \u4E2A\u95EE\u9898\uFF09${note ? "\uFF1A" + note : ""}`, 240),
        result: decision
      });
      task.status = "in_progress";
      const agent = state.agents.find((a) => a.id === task.assigneeId);
      if (agent) {
        agent.taskId = task.id;
        setStatus(agent, "working", `${decision === "request-changes" ? "\u9700\u4FEE\u6539" : "\u9700\u8FD4\u5DE5"}\uFF1A${task.title}`);
      }
      taskLog(task, by, `${decision === "request-changes" ? "\u8981\u6C42\u4FEE\u6539" : "\u5BA1\u6838\u4E0D\u901A\u8FC7"}\uFF08\u7B2C ${round} \u8F6E\uFF0C${issues.length} \u4E2A\u95EE\u9898\uFF09${note ? "\uFF1A" + previewText(note, 120) : ""}`);
      return task;
    }
    function verifyResult(taskId, by, payload = {}) {
      const task = getTask(taskId);
      if (!task) fail("no_task", "\u627E\u4E0D\u5230\u8BE5\u4EFB\u52A1");
      if (task.status === "done" || task.status === "cancelled") fail("task_closed", "\u4EFB\u52A1\u5DF2\u7ED3\u675F");
      if (task.status !== "review") fail("bad_transition", `\u53EA\u6709\u5F85\u9A8C\u6536\uFF08review\uFF09\u7684\u4EFB\u52A1\u53EF\u4EE5\u63D0\u4EA4\u6D4B\u8BD5/CI \u6821\u9A8C\u7ED3\u679C\uFF0C\u5F53\u524D ${task.status}`);
      const gate = String(payload.gate || "").trim().toLowerCase();
      if (!["test", "ci"].includes(gate)) fail("bad_gate", "gate \u53EA\u80FD\u662F test \u6216 ci");
      const status = String(payload.status || "").trim().toLowerCase();
      if (!["pass", "fail"].includes(status)) fail("bad_verify_status", "status \u53EA\u80FD\u662F pass \u6216 fail");
      if (by.id === task.assigneeId) fail("self_verify_forbidden", "\u4EFB\u52A1\u8D1F\u8D23\u4EBA\u4E0D\u80FD\u7ED9\u81EA\u5DF1\u63D0\u4EA4\u6D4B\u8BD5/CI \u6821\u9A8C\u7ED3\u679C");
      if (!gateRoleAllowed(gate, by)) {
        const label = gate === "test" ? "\u6D4B\u8BD5/QA" : "CI";
        const online = gateSpecialistOnline(gate);
        fail(
          "gate_role_forbidden",
          `gate=${gate} \u53EA\u80FD\u7531${label}\u89D2\u8272\u63D0\u4EA4${by && by.role === "manager" && online ? `\uFF08\u5F53\u524D\u6709\u5728\u7EBF\u7684${label}\u4EBA\u5458\uFF0C\u7ECF\u7406\u4E0D\u80FD\u4EE3\u884C\uFF09` : ""}\uFF1B\u4EC5\u5F53\u6CA1\u6709${label}\u89D2\u8272\u5728\u7EBF\u65F6\u5141\u8BB8\u7ECF\u7406\u4EE3\u884C\uFF0C\u5176\u4ED6 worker/\u961F\u957F\u4E0D\u80FD\u63D0\u4EA4\u8BE5\u95E8\u7981\u7ED3\u679C`
        );
      }
      const command = String(payload.command ?? payload.cmd ?? "").trim();
      const exitRaw = payload.exitCode !== void 0 ? payload.exitCode : payload.exit_code;
      const exitCode = exitRaw === void 0 || exitRaw === null || exitRaw === "" ? NaN : Number(exitRaw);
      const outputSummary = String(payload.outputSummary ?? payload.output ?? payload.summary ?? "").trim();
      const evidence = normalizeEvidenceValue(payload.evidence ?? payload.artifacts ?? payload.report);
      const missing = [];
      if (!command) missing.push("command");
      if (!Number.isFinite(exitCode)) missing.push("exitCode");
      if (!outputSummary) missing.push("outputSummary");
      if (!evidence) missing.push("evidence");
      if (missing.length) fail("missing_verify_evidence", `\u6D4B\u8BD5/CI \u6821\u9A8C\u8BC1\u636E\u4E0D\u5B8C\u6574\uFF0C\u7F3A\u5C11\uFF1A${missing.join("\u3001")}\uFF08\u5FC5\u987B\u9644 command\u3001exitCode\u3001outputSummary\u3001evidence\uFF09`);
      if (status === "pass" && exitCode !== 0) {
        fail("verify_exit_mismatch", `status=pass \u4F46 exitCode=${exitCode}\uFF0C\u9000\u51FA\u7801\u4E0E\u7ED3\u8BBA\u4E0D\u4E00\u81F4`);
      }
      const ts = now();
      const round = Number(task.reviewRound) || 1;
      const info = actorInfo(by);
      task.checks = normalizeChecksSafe(task.checks);
      if (!Array.isArray(task.gateHistory)) task.gateHistory = [];
      const record = {
        gate,
        status,
        by: info,
        at: ts,
        round,
        command: command.slice(0, 500),
        exitCode,
        outputSummary: outputSummary.slice(0, 2e3),
        evidence: evidence.slice(0, 2e3)
      };
      task.gateHistory.push(record);
      if (task.gateHistory.length > 50) task.gateHistory.splice(0, task.gateHistory.length - 50);
      task.checks[gate] = { ...record };
      pushStage(task, {
        stage: "review",
        action: "verify",
        gate,
        actor: by,
        at: ts,
        round,
        note: previewText(`${gate.toUpperCase()} ${status}\uFF1A${outputSummary}`, 200),
        result: status
      });
      if (status === "pass") {
        task.lastVerify = { gate, status, by: info, at: ts, round };
        taskLog(task, by, `${gate.toUpperCase()} \u6821\u9A8C\u901A\u8FC7\uFF08\u7B2C ${round} \u8F6E\uFF09\uFF1A${previewText(outputSummary, 120)}`);
        return task;
      }
      if (!Array.isArray(task.defects)) task.defects = [];
      const defect = {
        id: `def_${task.id}_${task.defects.length + 1}`,
        round,
        source: gate,
        by: info,
        at: ts,
        summary: outputSummary.slice(0, 500) || `${gate} \u6821\u9A8C\u5931\u8D25`,
        items: []
      };
      task.defects.push(defect);
      task.lastVerify = { gate, status, by: info, at: ts, round };
      pushStage(task, {
        stage: "rework",
        action: "verify_failed",
        gate,
        actor: by,
        at: ts,
        round,
        note: previewText(`${gate.toUpperCase()} \u6821\u9A8C\u5931\u8D25\uFF1A${outputSummary}`, 240),
        result: "fail"
      });
      task.status = "in_progress";
      const agent = state.agents.find((a) => a.id === task.assigneeId);
      if (agent) {
        agent.taskId = task.id;
        setStatus(agent, "working", `\u9700\u8FD4\u5DE5\uFF1A${task.title}`);
      }
      taskLog(task, by, `${gate.toUpperCase()} \u6821\u9A8C\u5931\u8D25\uFF08\u7B2C ${round} \u8F6E\uFF09\uFF1A${previewText(outputSummary, 120)}`);
      return task;
    }
    function applyHumanApproval(task, by, cleanNote) {
      const ts = now();
      const rigor = normalizeTaskRigorSafe(task.rigor);
      task.humanApproved = true;
      task.humanApprovedBy = actorInfo(by);
      task.humanApprovedAt = ts;
      task.humanApproval = { approved: true, by: actorInfo(by), at: ts, note: cleanNote };
      pushStage(task, {
        stage: "review",
        action: "human_approved",
        actor: by,
        at: ts,
        round: Number(task.reviewRound) || 1,
        note: previewText(cleanNote || (rigor ? `\u961F\u957F\u7EC8\u5BA1\u901A\u8FC7\uFF08${taskRigorLabel(rigor)}\u6863\uFF09` : "\u961F\u957F L3 \u7EC8\u5BA1\u901A\u8FC7"), 200),
        result: "approve"
      });
      taskLog(
        task,
        by,
        `${rigor ? `\u961F\u957F\u7EC8\u5BA1\u901A\u8FC7\uFF08${taskRigorLabel(rigor)}\u6863\uFF09` : "\u961F\u957F L3 \u7EC8\u5BA1\u901A\u8FC7"}${cleanNote ? "\uFF1A" + previewText(cleanNote, 120) : ""}`
      );
      return ts;
    }
    function humanApproveTask(taskId, by, note) {
      const task = getTask(taskId);
      if (!task) fail("no_task", "\u627E\u4E0D\u5230\u8BE5\u4EFB\u52A1");
      if (by.role !== "human") fail("forbidden", "\u53EA\u6709\u4EBA\u7C7B\u961F\u957F\u53EF\u4EE5\u6267\u884C L3 \u7EC8\u5BA1\uFF08task.humanApprove\uFF09");
      if (task.status === "done" || task.status === "cancelled") fail("task_closed", "\u4EFB\u52A1\u5DF2\u7ED3\u675F");
      const rigor = normalizeTaskRigorSafe(task.rigor);
      const directInProgressAllowed = !!rigor && (rigor === "standard" || rigor === "loose") && task.status === "in_progress";
      if (task.status !== "review" && !directInProgressAllowed) {
        fail("bad_transition", `\u53EA\u6709\u5F85\u9A8C\u6536\uFF08review\uFF09\u7684\u4EFB\u52A1\u53EF\u4EE5\u8FDB\u884C\u7EC8\u5BA1\uFF0C\u5F53\u524D ${task.status}`);
      }
      const cleanNote = note ? String(note).slice(0, 2e3) : "";
      applyHumanApproval(task, by, cleanNote);
      return task;
    }
    function normalizeReviewDecision(decisionOrApprove) {
      if (typeof decisionOrApprove === "boolean") return decisionOrApprove ? "approve" : "reject";
      const raw = String(decisionOrApprove ?? "").trim().toLowerCase().replace(/_/g, "-");
      if (raw === "approved" || raw === "accept") return "approve";
      if (raw === "rejected") return "reject";
      if (raw === "request-changes" || raw === "changes") return "request-changes";
      return raw;
    }
    function reviewTask(taskId, by, decisionOrApprove, note) {
      const task = getTask(taskId);
      if (!task) fail("no_task", "\u627E\u4E0D\u5230\u8BE5\u4EFB\u52A1");
      const decision = normalizeReviewDecision(decisionOrApprove);
      if (!["approve", "reject", "request-changes"].includes(decision)) {
        fail("bad_decision", "decision \u53EA\u80FD\u662F approve\u3001reject \u6216 request-changes");
      }
      const approve = decision === "approve";
      const cleanNote = note ? cleanText(note, 2e3) : "";
      const reviewRecord = {
        decision,
        note: cleanNote,
        by: { id: by.id, name: by.name, role: by.role },
        at: now()
      };
      if (task.status === "cancelled") {
        if (!approve) {
          fail(
            "bad_transition",
            decision === "reject" ? "\u5DF2\u7EC8\u6B62\u7684\u4EFB\u52A1\u53EA\u80FD approve \u5F52\u6863\u4E3A done\uFF0C\u4E0D\u80FD\u9000\u56DE\u8FD4\u5DE5" : "\u5DF2\u7EC8\u6B62\u7684\u4EFB\u52A1\u53EA\u80FD approve \u5F52\u6863\u4E3A done\uFF0C\u4E0D\u80FD\u8981\u6C42\u4FEE\u6539"
          );
        }
        task.status = "done";
        task.doneAt = now();
        task.lastReview = reviewRecord;
        taskLog(task, by, cleanNote ? `\u5F52\u6863\u5DF2\u7EC8\u6B62\u4EFB\u52A1\uFF1A${cleanNote}` : "\u5F52\u6863\u5DF2\u7EC8\u6B62\u4EFB\u52A1");
        return task;
      }
      const agent = state.agents.find((a) => a.id === task.assigneeId);
      const rigor = normalizeTaskRigorSafe(task.rigor);
      const isRigorTask = !!rigor;
      const directEligible = approve && isRigorTask && (rigor === "loose" || rigor === "standard") && task.status === "in_progress";
      if (task.status !== "review" && !directEligible) {
        fail(
          "bad_transition",
          isRigorTask && approve && (rigor === "loose" || rigor === "standard") ? "\u53EA\u6709\u5F85\u9A8C\u6536\uFF08review\uFF09\u6216\u6267\u884C\u4E2D\uFF08in_progress\uFF09\u7684\u4EFB\u52A1\u53EF\u4EE5\u9A8C\u6536\uFF08\u5DF2\u7EC8\u6B62\u4EFB\u52A1\u53EF approve \u5F52\u6863\uFF09" : "\u53EA\u6709\u5F85\u9A8C\u6536\u7684\u4EFB\u52A1\u53EF\u4EE5\u9A8C\u6536\uFF08\u5DF2\u7EC8\u6B62\u4EFB\u52A1\u53EF approve \u5F52\u6863\uFF09"
        );
      }
      const strictTask = !(task.legacy === true || task.strict !== true);
      if (approve) {
        if (isRigorTask) {
          if (by.id === task.assigneeId) {
            fail("self_approve_forbidden", "\u4F5C\u8005\u672C\u4EBA\u4E0D\u80FD\u6279\u51C6\u81EA\u5DF1\u7684\u4EFB\u52A1\uFF1A\u5BA1\u6279\u4EBA/\u5BA1\u6838\u4EBA\u4E0D\u80FD\u7B49\u4E8E\u4EFB\u52A1\u8D1F\u8D23\u4EBA");
          }
          const rigorLabel = taskRigorLabel(rigor);
          const missing = gateMissing(task);
          const aiMissing = missing.filter((name) => name !== "humanApproved");
          if (aiMissing.length) {
            fail(
              "gates_not_passed",
              `\u95E8\u7981\u672A\u901A\u8FC7\uFF0C\u4E0D\u80FD\u9A8C\u6536\u901A\u8FC7\uFF08${rigorLabel}/${rigor} \u6863\uFF09\uFF1A\u7F3A\u5C11/\u672A\u901A\u8FC7 ${aiMissing.join("\u3001")}\uFF1B${rigor === "extreme" ? "\u6781\u81F4\u6863\u5FC5\u987B\u5B8C\u6210 self\u2192review\u2192test\u2192ci\u2192\u7ECF\u7406\u9A8C\u6536\u2192humanApproved \u5168\u90E8\u56DB\u4E2A\u9636\u6BB5\u95E8\u7981" : "\u4E25\u8C28\u6863\u5FC5\u987B\u5B8C\u6210 self\u2192review \u72EC\u7ACB\u5BA1\u6838\u901A\u8FC7\u540E\u624D\u80FD\u9A8C\u6536"}`
            );
          }
          if (rigor !== "extreme" && task.riskLevel === "L3" && !task.humanApproved && by.role === "human") {
            applyHumanApproval(task, by, cleanNote);
          }
          if ((rigor === "extreme" || task.riskLevel === "L3") && !task.humanApproved) {
            fail(
              "human_approval_required",
              rigor === "extreme" ? "\u6781\u81F4\u6863\u4EFB\u52A1\u7F3A\u5C11\u4EBA\u7C7B\u961F\u957F\u7EC8\u5BA1\uFF08humanApproved=true\uFF09\uFF1A\u5FC5\u987B\u5148\u7531\u961F\u957F\u53D1\u9001 task.humanApprove \u7EC8\u5BA1\u540E\u624D\u80FD\u9A8C\u6536" : "L3 \u4EFB\u52A1\u7F3A\u5C11\u4EBA\u7C7B\u961F\u957F\u7EC8\u5BA1\uFF08humanApproved=true\uFF09\uFF1A\u9700\u961F\u957F\u53D1\u9001 task.humanApprove \u6216\u7531\u961F\u957F\u7EC8\u5BA1\u901A\u8FC7\u540E\u624D\u80FD\u9A8C\u6536"
            );
          }
          const ts = now();
          const round = Number(task.reviewRound) || 0;
          task.checks = normalizeChecksSafe(task.checks);
          task.managerApproved = { by: actorInfo(by), at: ts, note: cleanNote, round, rigor };
          task.status = "done";
          task.doneAt = ts;
          if (agent) {
            agent.doneCount += 1;
            if (agent.taskId === task.id) agent.taskId = null;
            setStatus(agent, "idle", null);
          }
          pushStage(task, {
            stage: "done",
            action: "approved",
            actor: by,
            at: ts,
            round,
            note: previewText(cleanNote || (directEligible ? `${rigorLabel}\u6863\u76F4\u63A5\u9A8C\u6536\u901A\u8FC7` : `${rigorLabel}\u6863\u9A8C\u6536\u901A\u8FC7`), 200),
            result: "done"
          });
          taskLog(task, by, cleanNote ? `\u9A8C\u6536\u901A\u8FC7\uFF08${rigorLabel}\u6863\uFF09\uFF1A${cleanNote}` : `\u9A8C\u6536\u901A\u8FC7\uFF08${rigorLabel}\u6863\uFF09`);
        } else if (strictTask) {
          if (by.id === task.assigneeId) {
            fail("self_approve_forbidden", "\u4F5C\u8005\u672C\u4EBA\u4E0D\u80FD\u6279\u51C6\u81EA\u5DF1\u7684\u4EFB\u52A1\uFF1A\u5BA1\u6279\u4EBA/\u5BA1\u6838\u4EBA\u4E0D\u80FD\u7B49\u4E8E\u4EFB\u52A1\u8D1F\u8D23\u4EBA");
          }
          const missing = gateMissing(task);
          const aiMissing = missing.filter((name) => name !== "humanApproved");
          if (aiMissing.length) {
            fail(
              "gates_not_passed",
              `\u95E8\u7981\u672A\u901A\u8FC7\uFF0C\u4E0D\u80FD\u9A8C\u6536\u901A\u8FC7\uFF08${task.riskLevel || "L2"}\uFF09\uFF1A\u7F3A\u5C11/\u672A\u901A\u8FC7 ${aiMissing.join("\u3001")}\uFF1B\u5FC5\u987B\u6309\u5206\u7EA7\u5B8C\u6210 self/review/test/ci \u95E8\u7981`
            );
          }
          if (task.riskLevel === "L3" && !task.humanApproved && by.role === "human") {
            const ts2 = now();
            task.humanApproved = true;
            task.humanApprovedBy = actorInfo(by);
            task.humanApprovedAt = ts2;
            task.humanApproval = { approved: true, by: actorInfo(by), at: ts2, note: cleanNote };
            pushStage(task, {
              stage: "review",
              action: "human_approved",
              actor: by,
              at: ts2,
              round: Number(task.reviewRound) || 1,
              note: previewText(cleanNote || "\u961F\u957F L3 \u7EC8\u5BA1\u901A\u8FC7", 200),
              result: "approve"
            });
          }
          if (task.riskLevel === "L3" && !task.humanApproved) {
            fail("human_approval_required", "L3 \u4EFB\u52A1\u7F3A\u5C11\u4EBA\u7C7B\u961F\u957F\u7EC8\u5BA1\uFF08humanApproved=true\uFF09\uFF1A\u9700\u961F\u957F\u53D1\u9001 task.humanApprove \u6216\u7531\u961F\u957F\u7EC8\u5BA1\u901A\u8FC7\u540E\u624D\u80FD\u9A8C\u6536");
          }
          const ts = now();
          task.checks = normalizeChecksSafe(task.checks);
          task.managerApproved = { by: actorInfo(by), at: ts, note: cleanNote, round: Number(task.reviewRound) || 1 };
          task.status = "done";
          task.doneAt = ts;
          if (agent) agent.doneCount += 1;
          pushStage(task, {
            stage: "done",
            action: "approved",
            actor: by,
            at: ts,
            round: Number(task.reviewRound) || 1,
            note: previewText(cleanNote || "\u9A8C\u6536\u901A\u8FC7", 200),
            result: "done"
          });
          taskLog(task, by, cleanNote ? `\u9A8C\u6536\u901A\u8FC7\uFF1A${cleanNote}` : "\u9A8C\u6536\u901A\u8FC7");
        } else {
          task.status = "done";
          task.doneAt = now();
          if (agent) agent.doneCount += 1;
          taskLog(task, by, cleanNote ? `\u9A8C\u6536\u901A\u8FC7\uFF1A${cleanNote}` : "\u9A8C\u6536\u901A\u8FC7");
        }
      } else if (decision === "request-changes") {
        task.status = "in_progress";
        if (strictTask) recordManagerRework(task, by, decision, cleanNote);
        if (agent) {
          agent.taskId = task.id;
          setStatus(agent, "working", `\u9700\u4FEE\u6539\uFF1A${task.title}`);
        }
        taskLog(task, by, cleanNote ? `\u8981\u6C42\u4FEE\u6539\uFF1A${cleanNote}` : "\u8981\u6C42\u4FEE\u6539");
      } else {
        task.status = "in_progress";
        if (strictTask) recordManagerRework(task, by, decision, cleanNote);
        if (agent) {
          agent.taskId = task.id;
          setStatus(agent, "working", task.title);
        }
        taskLog(task, by, cleanNote ? `\u9000\u56DE\u8FD4\u5DE5\uFF1A${cleanNote}` : "\u9000\u56DE\u8FD4\u5DE5");
      }
      task.lastReview = reviewRecord;
      return task;
    }
    function recordManagerRework(task, by, decision, cleanNote) {
      const round = Number(task.reviewRound) || 1;
      const ts = now();
      if (!Array.isArray(task.defects)) task.defects = [];
      task.defects.push({
        id: `def_${task.id}_${task.defects.length + 1}`,
        round,
        source: "manager",
        by: actorInfo(by),
        at: ts,
        summary: cleanNote || (decision === "request-changes" ? "\u8981\u6C42\u4FEE\u6539" : "\u9000\u56DE\u8FD4\u5DE5"),
        items: []
      });
      pushStage(task, {
        stage: "rework",
        action: "manager_rejected",
        actor: by,
        at: ts,
        round,
        note: previewText(`${decision === "request-changes" ? "\u8981\u6C42\u4FEE\u6539" : "\u9000\u56DE\u8FD4\u5DE5"}${cleanNote ? "\uFF1A" + cleanNote : ""}`, 240),
        result: decision
      });
      task.reviewer = null;
      task.humanApproved = false;
      task.humanApprovedBy = null;
      task.humanApprovedAt = null;
    }
    function reopenTask(taskId, by, note) {
      const task = getTask(taskId);
      if (!task) fail("no_task", "\u627E\u4E0D\u5230\u8BE5\u4EFB\u52A1");
      if (task.status !== "cancelled") fail("bad_transition", "\u53EA\u6709\u5DF2\u7EC8\u6B62\uFF08cancelled\uFF09\u7684\u4EFB\u52A1\u53EF\u4EE5\u91CD\u5F00");
      const agent = state.agents.find((a) => a.id === task.assigneeId && a.role === "worker" && !a.archived);
      if (agent) {
        task.status = "assigned";
        task.assigneeName = agent.name;
        agent.taskId = task.id;
        setStatus(agent, "working", `\u5F85\u786E\u8BA4\uFF1A${task.title}`);
      } else {
        task.status = "backlog";
        task.assigneeId = null;
        task.assigneeName = null;
      }
      if (task.strict) {
        task.reviewer = null;
        task.humanApproved = false;
        task.humanApprovedBy = null;
        task.humanApprovedAt = null;
        pushStage(task, { stage: "plan", action: "reopened", actor: by, note: note ? `\u91CD\u5F00\u4EFB\u52A1\uFF1A${note}` : "\u91CD\u5F00\u4EFB\u52A1", result: task.status });
      }
      taskLog(task, by, note ? `\u91CD\u5F00\u4EFB\u52A1\uFF1A${note}` : "\u91CD\u5F00\u4EFB\u52A1");
      return task;
    }
    function cancelTask(taskId, by, note) {
      const task = getTask(taskId);
      if (!task) fail("no_task", "\u627E\u4E0D\u5230\u8BE5\u4EFB\u52A1");
      if (task.status === "done") fail("task_closed", "\u5DF2\u5B8C\u6210\u7684\u4EFB\u52A1\u4E0D\u80FD\u7EC8\u6B62");
      task.status = "cancelled";
      const agent = state.agents.find((a) => a.id === task.assigneeId);
      if (agent && agent.taskId === task.id) {
        agent.taskId = null;
        setStatus(agent, "idle", null);
      }
      taskLog(task, by, note ? `\u7EC8\u6B62\uFF1A${note}` : "\u7EC8\u6B62");
      return task;
    }
    function labelOf(status) {
      return {
        backlog: "\u5F85\u6D3E",
        assigned: "\u5DF2\u6D3E",
        in_progress: "\u8FDB\u884C\u4E2D",
        blocked: "\u53D7\u963B",
        review: "\u5F85\u9A8C\u6536",
        done: "\u5DF2\u5B8C\u6210",
        cancelled: "\u5DF2\u7EC8\u6B62"
      }[status] || status;
    }
    function addNote({ title, body, tags, author }) {
      const cleanTitle = cleanText(title, 120);
      const note = {
        id: nextId("note"),
        title: cleanTitle,
        body: body ? cleanText(body, 4e3) : "",
        tags: Array.isArray(tags) ? tags.slice(0, 6).map((t) => String(t).slice(0, 16)) : [],
        author: { id: author.id, name: author.name, role: author.role },
        createdAt: now(),
        pinned: false
      };
      state.notes.push(note);
      return note;
    }
    function pinNote(noteId, pinned) {
      const note = state.notes.find((n) => n.id === noteId);
      if (!note) fail("no_note", "\u627E\u4E0D\u5230\u8BE5\u8BB0\u5F55");
      note.pinned = !!pinned;
      return note;
    }
    function deleteNote(noteId, by) {
      const index = state.notes.findIndex((n) => n.id === noteId);
      if (index < 0) fail("no_note", "\u627E\u4E0D\u5230\u8BE5\u8BB0\u5F55");
      const note = state.notes[index];
      if (by.role !== "human" && note.author.id !== by.id) fail("forbidden", "\u53EA\u80FD\u5220\u9664\u81EA\u5DF1\u5199\u7684\u8BB0\u5F55");
      state.notes.splice(index, 1);
      return note;
    }
    function skillsMeta() {
      return skillsStore.skillsMeta();
    }
    function skillsFor(role) {
      return skillsStore.skillsFor(role);
    }
    function addSkill(input) {
      return skillsStore.addSkill(input);
    }
    function updateSkill(id, patch) {
      return skillsStore.updateSkill(id, patch);
    }
    function deleteSkill(id) {
      return skillsStore.deleteSkill(id);
    }
    function idSuffix(id, prefix) {
      const m = String(id || "").match(new RegExp(`^${prefix}_(\\d+)$`));
      return m ? Number(m[1]) : 0;
    }
    function clearState() {
      counters.agent = 0;
      counters.msg = 0;
      counters.task = 0;
      counters.note = 0;
      state.epoch = newEpoch();
      state.hasEverConnectedAgent = false;
      state.directive = null;
      state.agents = [];
      state.messages = [];
      state.tasks = [];
      state.notes = [];
      state.settings = { taskRigor: DEFAULT_TASK_RIGOR };
      state.settingsTouched = false;
    }
    function hasContent() {
      const rigorChanged = state.settingsTouched === true || !!(state.settings && state.settings.taskRigor && state.settings.taskRigor !== DEFAULT_TASK_RIGOR);
      return !!(state.hasEverConnectedAgent || state.directive || rigorChanged || state.agents.length || state.messages.length || state.tasks.length || state.notes.length);
    }
    function exportState() {
      return JSON.parse(
        JSON.stringify({
          format: 3,
          epoch: state.epoch,
          hasEverConnectedAgent: !!state.hasEverConnectedAgent,
          counters: { ...counters },
          directive: state.directive,
          agents: state.agents.map((a) => ({
            id: a.id,
            token: a.token,
            role: a.role,
            name: a.name,
            duty: a.duty,
            caps: a.caps,
            status: a.status,
            detail: a.detail || null,
            taskId: a.taskId || null,
            connectedAt: a.connectedAt,
            lastSeen: a.lastSeen,
            doneCount: a.doneCount,
            archived: !!a.archived
          })),
          messages: state.messages,
          tasks: state.tasks,
          notes: state.notes,
          settings: { taskRigor: state.settings && state.settings.taskRigor || DEFAULT_TASK_RIGOR }
        })
      );
    }
    function loadState(saved) {
      clearState();
      if (saved.epoch) state.epoch = String(saved.epoch);
      const inCounters = saved.counters || {};
      const maxOf = (arr, prefix) => (arr || []).reduce((m, x) => Math.max(m, idSuffix(x && x.id, prefix)), 0);
      counters.agent = Math.max(Number(inCounters.agent) || 0, maxOf(saved.agents, "agent"));
      counters.msg = Math.max(Number(inCounters.msg) || 0, maxOf(saved.messages, "msg"));
      counters.task = Math.max(Number(inCounters.task) || 0, maxOf(saved.tasks, "task"));
      counters.note = Math.max(Number(inCounters.note) || 0, maxOf(saved.notes, "note"));
      state.directive = saved.directive ? { text: saved.directive.text, by: saved.directive.by || { id: "state", name: "\u7CFB\u7EDF", role: "system" }, at: saved.directive.at || now() } : null;
      state.settings = {
        taskRigor: normalizeTaskRigorSafe(saved.settings && saved.settings.taskRigor) || DEFAULT_TASK_RIGOR
      };
      state.settingsTouched = false;
      state.messages = (saved.messages || []).map((m) => ({ ...m })).slice(-MAX_MESSAGES);
      state.tasks = (saved.tasks || []).map((t) => {
        const task = { ...t, log: Array.isArray(t.log) ? t.log : [] };
        const isLegacy = !(t.strict === true || t.legacy === false);
        task.legacy = isLegacy;
        if (!isLegacy) task.strict = true;
        task.acceptanceCriteria = normalizeAcceptanceCriteria(t.acceptanceCriteria);
        task.riskLevel = normalizeRiskLevelSafe(t.riskLevel);
        task.rigor = normalizeTaskRigorSafe(t.rigor) || null;
        if (task.rigor) task.rigorLabel = taskRigorLabel(task.rigor);
        else delete task.rigorLabel;
        task.checks = normalizeChecksSafe(t.checks);
        task.reviewer = t.reviewer && typeof t.reviewer === "object" ? { id: t.reviewer.id, name: t.reviewer.name, role: t.reviewer.role || "worker" } : null;
        task.reviewRound = Number.isFinite(Number(t.reviewRound)) ? Number(t.reviewRound) : 0;
        task.evidence = t.evidence || null;
        task.evidenceHistory = Array.isArray(t.evidenceHistory) ? t.evidenceHistory : [];
        task.defects = Array.isArray(t.defects) ? t.defects : [];
        task.gateHistory = Array.isArray(t.gateHistory) ? t.gateHistory : [];
        task.humanApproved = !!t.humanApproved;
        task.stageHistory = Array.isArray(t.stageHistory) ? t.stageHistory : [];
        if (!task.stageHistory.length) {
          task.stageHistory.push({
            id: `stage_legacy_${task.id}`,
            stage: "plan",
            action: "created",
            actor: task.createdBy || { id: "state", name: "\u7CFB\u7EDF", role: "system" },
            at: task.createdAt || now(),
            round: 0,
            note: task.legacy ? "\u65E7\u4EFB\u52A1\uFF08\u517C\u5BB9\u6A21\u5F0F\uFF09" : "\u5386\u53F2\u4EFB\u52A1"
          });
        }
        if (task.status === "done" && !task.doneAt) task.doneAt = task.updatedAt || task.createdAt || now();
        return task;
      });
      state.notes = (saved.notes || []).map((n) => ({
        id: n.id || nextId("note"),
        title: n.title,
        body: n.body || "",
        tags: n.tags || [],
        author: n.author || { id: "state", name: "\u7CFB\u7EDF", role: "system" },
        createdAt: n.createdAt || now(),
        pinned: !!n.pinned
      }));
      state.agents = (saved.agents || []).map((item) => ({
        id: item.id || nextId("agent"),
        token: item.token || crypto2.randomBytes(12).toString("hex"),
        role: item.role === "manager" ? "manager" : "worker",
        name: item.name,
        duty: item.duty || "\uFF08\u5DF2\u4FDD\u5B58\u6210\u5458\uFF09",
        caps: item.caps || [],
        online: false,
        status: "offline",
        detail: null,
        taskId: item.taskId || null,
        connectedAt: null,
        lastSeen: item.lastSeen || null,
        lastWaitAt: 0,
        doneCount: item.doneCount || 0,
        archived: !!item.archived
      }));
      if (typeof saved.hasEverConnectedAgent === "boolean") {
        state.hasEverConnectedAgent = saved.hasEverConnectedAgent;
      } else {
        const hasAgentHistory = state.agents.length > 0;
        const hasAgentMessage = state.messages.some(
          (m) => m && m.from && (m.from.role === "manager" || m.from.role === "worker" || /^agent_\d+$/.test(String(m.from.id || "")))
        );
        state.hasEverConnectedAgent = hasAgentHistory || hasAgentMessage;
      }
    }
    function localDateKey(ts) {
      const d = new Date(ts);
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      return `${d.getFullYear()}-${m}-${day}`;
    }
    var CJK_CHAR_RE = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;
    function scanText(text) {
      let tokens = 0;
      let chars = 0;
      const s = String(text || "");
      for (const ch of s) {
        chars += 1;
        const code = ch.codePointAt(0);
        if (code < 32 || code === 127 || /\s/u.test(ch)) continue;
        tokens += CJK_CHAR_RE.test(ch) ? 1 : 0.25;
      }
      return { tokens, chars };
    }
    function buildAnalytics() {
      const generatedAt = now();
      const statusCounts = {};
      for (const st of TASK_STATUS) statusCounts[st] = 0;
      const dayMap = /* @__PURE__ */ new Map();
      const today = new Date(generatedAt);
      today.setHours(0, 0, 0, 0);
      const daily = [];
      for (let i = 13; i >= 0; i -= 1) {
        const d = new Date(today.getTime());
        d.setDate(today.getDate() - i);
        const date = localDateKey(d.getTime());
        const item = { date, created: 0, done: 0 };
        daily.push(item);
        dayMap.set(date, item);
      }
      let firstPassCount = 0;
      let firstPassSamples = 0;
      let reworkCount = 0;
      let reviewIssueCount = 0;
      let gateTotal = 0;
      let gateFailed = 0;
      let reviewSamples = 0;
      let reviewMsSum = 0;
      for (const t of state.tasks) {
        if (Object.prototype.hasOwnProperty.call(statusCounts, t.status)) statusCounts[t.status] += 1;
        const created = Number(t.createdAt);
        if (Number.isFinite(created)) {
          const c = dayMap.get(localDateKey(created));
          if (c) c.created += 1;
        }
        const doneTs = Number(t.doneAt || (t.status === "done" ? t.updatedAt || t.createdAt : 0));
        if (Number.isFinite(doneTs) && doneTs > 0) {
          const d = dayMap.get(localDateKey(doneTs));
          if (d) d.done += 1;
        }
        const defects = Array.isArray(t.defects) ? t.defects : [];
        reworkCount += defects.length;
        reviewIssueCount += defectItemCount(defects);
        const gateHist = Array.isArray(t.gateHistory) ? t.gateHistory : [];
        gateTotal += gateHist.length;
        gateFailed += gateHist.filter((g) => g && g.status === "fail").length;
        const isLegacyTask = t.legacy === true || t.strict !== true;
        const taskRigor = normalizeTaskRigorSafe(t.rigor);
        const checksForStats = normalizeChecksSafe(t.checks);
        const reviewedFlow = !taskRigor ? true : taskRigor === "strict" || taskRigor === "extreme" || checksForStats.review.status === "pass";
        if (t.status === "done" && !isLegacyTask && reviewedFlow) {
          firstPassSamples += 1;
          if (defects.length === 0 && (Number(t.reviewRound) || 0) <= 1) firstPassCount += 1;
          const stage = Array.isArray(t.stageHistory) ? t.stageHistory : [];
          const submitStage = stage.find((s) => s && s.stage === "review" && s.action === "submitted");
          const firstSubmit = Number(t.firstSubmitAt || t.evidenceHistory && t.evidenceHistory[0] && t.evidenceHistory[0].at || submitStage && submitStage.at || 0);
          if (Number.isFinite(firstSubmit) && firstSubmit > 0 && Number.isFinite(doneTs) && doneTs >= firstSubmit) {
            reviewSamples += 1;
            reviewMsSum += doneTs - firstSubmit;
          }
        }
      }
      const totalTasks = state.tasks.length;
      const doneTasks = statusCounts.done;
      const cancelledTasks = statusCounts.cancelled;
      const activeTasks = statusCounts.assigned + statusCounts.in_progress + statusCounts.blocked + statusCounts.review;
      const effective = totalTasks - cancelledTasks;
      const completionRate = effective > 0 ? Math.round(doneTasks / effective * 100) : 0;
      const firstPassRate = firstPassSamples > 0 ? Math.round(firstPassCount / firstPassSamples * 100) : null;
      const gateFailRate = gateTotal > 0 ? Math.round(gateFailed / gateTotal * 100) : null;
      const avgReviewMs = reviewSamples > 0 ? Math.round(reviewMsSum / reviewSamples) : null;
      const activeByAgent = /* @__PURE__ */ new Map();
      for (const t of state.tasks) {
        if (!t.assigneeId || t.status === "done" || t.status === "cancelled") continue;
        activeByAgent.set(t.assigneeId, (activeByAgent.get(t.assigneeId) || 0) + 1);
      }
      const agents = state.agents.filter((a) => a.role === "worker" && !a.archived).map((a) => ({ id: a.id, name: a.name, done: Number(a.doneCount) || 0, active: activeByAgent.get(a.id) || 0 })).sort((a, b) => b.done - a.done || String(a.name || "").localeCompare(String(b.name || ""), "zh-CN") || String(a.id).localeCompare(String(b.id)));
      let rawTokens = 0;
      let chars = 0;
      const messages = state.messages.length;
      const scan = (text) => {
        const r = scanText(text);
        rawTokens += r.tokens;
        chars += r.chars;
      };
      for (const m of state.messages) {
        scan(m.text);
        rawTokens += 16;
      }
      for (const t of state.tasks) {
        scan(t.title);
        scan(t.desc);
        for (const l of t.log || []) scan(l && l.text);
        rawTokens += 120;
      }
      const total = Math.round(rawTokens);
      const perTask = Math.round(total / Math.max(1, totalTasks));
      return {
        generatedAt,
        totalTasks,
        doneTasks,
        activeTasks,
        cancelledTasks,
        completionRate,
        firstPassRate,
        firstPassCount,
        firstPassSamples,
        reworkCount,
        reviewIssueCount,
        gateFailRate,
        gatePassCount: gateTotal - gateFailed,
        gateFailCount: gateFailed,
        gateTotal,
        avgReviewMs,
        reviewSamples,
        statusCounts,
        daily,
        agents,
        tokens: { total, perTask, messages, chars }
      };
    }
    function compactCheck(c) {
      if (!c || typeof c !== "object") return { status: "pending" };
      const out = { status: CHECK_STATUSES.includes(String(c.status || "")) ? String(c.status) : "pending" };
      if (c.by) out.by = c.by;
      if (c.at) out.at = c.at;
      if (c.round !== void 0) out.round = c.round;
      if (c.reviewerId) out.reviewerId = c.reviewerId;
      if (c.reviewerName) out.reviewerName = c.reviewerName;
      if (c.command) out.command = String(c.command).slice(0, 300);
      if (c.exitCode !== void 0) out.exitCode = c.exitCode;
      if (c.outputSummary) out.outputSummary = previewText(c.outputSummary, 160);
      if (typeof c.note === "string" && c.note) out.notePreview = previewText(c.note, 120);
      if (Array.isArray(c.issues)) out.issueCount = c.issues.length;
      return out;
    }
    function compactChecks(checks) {
      const src = normalizeChecksSafe(checks);
      const out = {};
      for (const name of CHECK_NAMES) out[name] = compactCheck(src[name]);
      return out;
    }
    function evidenceSummaryOf(ev) {
      if (!ev || typeof ev !== "object") return null;
      return {
        changedFiles: Array.isArray(ev.changedFiles) ? ev.changedFiles.slice(0, 20) : [],
        commit: String(ev.commit || ""),
        selfCheck: {
          command: String(ev.selfCheck?.command || "").slice(0, 300),
          exitCode: ev.selfCheck?.exitCode,
          outputSummary: previewText(ev.selfCheck?.outputSummary || "", 160)
        },
        testResults: previewText(ev.testResults || "", 160),
        hasUiEvidence: !!ev.uiEvidence,
        hasApiEvidence: !!ev.apiEvidence,
        riskRollback: previewText(ev.riskRollback || "", 120)
      };
    }
    function taskSummary(task, opts = {}) {
      const alreadySummarized = !Array.isArray(task.log) && task.logCount !== void 0 && Number.isFinite(Number(task.descLen)) && typeof task.descPreview === "string";
      if (alreadySummarized) {
        const rigorKey2 = normalizeTaskRigorSafe(task.rigor);
        return {
          ...task,
          desc: task.descPreview,
          descLen: Number(task.descLen),
          descPreview: task.descPreview,
          rigor: rigorKey2,
          rigorLabel: rigorKey2 ? taskRigorLabel(rigorKey2) : null
        };
      }
      const previewLen = Number.isFinite(Number(opts.previewLen)) ? Math.max(20, Number(opts.previewLen)) : 120;
      const desc = String(task.desc || "");
      const descPreview = previewText(desc, previewLen);
      const rigorKey = normalizeTaskRigorSafe(task.rigor);
      const out = {
        id: task.id,
        title: task.title,
        desc: descPreview,
        descLen: desc.length,
        descPreview,
        acceptanceCriteria: Array.isArray(task.acceptanceCriteria) ? task.acceptanceCriteria : [],
        riskLevel: task.riskLevel || "L2",
        rigor: rigorKey,
        rigorLabel: rigorKey ? taskRigorLabel(rigorKey) : null,
        legacy: task.legacy === true || task.strict !== true,
        checks: compactChecks(task.checks),
        reviewer: task.reviewer || null,
        reviewRound: Number(task.reviewRound) || 0,
        humanApproved: !!task.humanApproved,
        defectsCount: Array.isArray(task.defects) ? task.defects.length : 0,
        reworkCount: Array.isArray(task.defects) ? task.defects.length : 0,
        reviewIssueCount: defectItemCount(task.defects),
        evidenceSummary: evidenceSummaryOf(task.evidence),
        stageHistory: Array.isArray(task.stageHistory) ? task.stageHistory : [],
        assigneeId: task.assigneeId || null,
        assigneeName: task.assigneeName || null,
        priority: task.priority,
        status: task.status,
        createdBy: task.createdBy || null,
        createdAt: task.createdAt,
        updatedAt: task.updatedAt,
        logCount: Array.isArray(task.log) ? task.log.length : 0
      };
      if (task.verifierWarning) out.verifierWarning = task.verifierWarning;
      if (task.doneAt) out.doneAt = task.doneAt;
      if (task.lastReview) {
        out.lastReview = {
          decision: task.lastReview.decision,
          noteLen: String(task.lastReview.note || "").length,
          notePreview: previewText(task.lastReview.note, previewLen),
          by: task.lastReview.by,
          at: task.lastReview.at
        };
      }
      return out;
    }
    function fullTaskView(task) {
      const desc = String(task.desc || "");
      const checks = normalizeChecksSafe(task.checks);
      const rigorKey = normalizeTaskRigorSafe(task.rigor);
      return {
        ...task,
        acceptanceCriteria: Array.isArray(task.acceptanceCriteria) ? task.acceptanceCriteria : [],
        riskLevel: task.riskLevel || "L2",
        rigor: rigorKey,
        rigorLabel: rigorKey ? taskRigorLabel(rigorKey) : null,
        legacy: task.legacy === true || task.strict !== true,
        checks,
        reviewer: task.reviewer || null,
        reviewRound: Number(task.reviewRound) || 0,
        evidence: task.evidence || null,
        evidenceHistory: Array.isArray(task.evidenceHistory) ? task.evidenceHistory : [],
        defects: Array.isArray(task.defects) ? task.defects : [],
        gateHistory: Array.isArray(task.gateHistory) ? task.gateHistory : [],
        humanApproved: !!task.humanApproved,
        stageHistory: Array.isArray(task.stageHistory) ? task.stageHistory : [],
        descLen: desc.length,
        descPreview: previewText(desc, 120)
      };
    }
    function publicState(opts = {}) {
      const sectionsRaw = opts.sections !== void 0 ? opts.sections : opts.section;
      const sections = Array.isArray(sectionsRaw) ? sectionsRaw.map((s) => String(s).trim()).filter(Boolean) : typeof sectionsRaw === "string" ? sectionsRaw.split(",").map((s) => s.trim()).filter(Boolean) : null;
      const want = (name) => !sections || sections.includes(name);
      const brief = !!(opts.brief || opts.compact);
      const taskIdRaw = opts.taskId !== void 0 && opts.taskId !== null && opts.taskId !== "" ? opts.taskId : opts.task;
      const taskId = taskIdRaw !== void 0 && taskIdRaw !== null && String(taskIdRaw).trim() !== "" ? String(taskIdRaw).trim() : null;
      const since = Number.isFinite(Number(opts.sinceSeq)) ? Number(opts.sinceSeq) : null;
      const hasLimit = opts.messageLimit !== void 0 && opts.messageLimit !== null && Number.isFinite(Number(opts.messageLimit));
      let limit = hasLimit ? Math.max(0, Math.trunc(Number(opts.messageLimit))) : null;
      if (brief && !hasLimit && since === null && taskId === null) limit = 20;
      let messages = state.messages;
      if (since !== null) messages = messages.filter((m) => msgSeqOf(m.id) > since);
      if (taskId !== null) messages = messages.filter((m) => m.taskId === taskId);
      if (limit !== null) messages = limit === 0 ? [] : messages.slice(-limit);
      const totalMessages = state.messages.length;
      const out = { hasEverConnectedAgent: !!state.hasEverConnectedAgent, settings: settingsSnapshot() };
      if (want("server")) {
        out.server = {
          name: "VirtualTeam",
          startedAt: state.startedAt,
          epoch: state.epoch,
          now: now(),
          rulesVersion: RULES2.VERSION,
          projectRoot: runtime2.projectRoot,
          port: runtime2.ctx.port,
          hasEverConnectedAgent: !!state.hasEverConnectedAgent
        };
      }
      if (want("directive")) out.directive = state.directive;
      if (want("agents")) {
        out.agents = state.agents.map((a) => ({
          id: a.id,
          role: a.role,
          name: a.name,
          duty: a.duty,
          caps: a.caps,
          online: a.online,
          status: a.status,
          detail: a.detail || null,
          taskId: a.taskId,
          connectedAt: a.connectedAt,
          lastSeen: a.lastSeen,
          lastWaitAt: a.lastWaitAt || 0,
          listening: isListening(a),
          listenStaleMs: LISTEN_STALE_MS,
          doneCount: a.doneCount,
          archived: a.archived
        }));
      }
      if (want("messages")) {
        out.messages = messages;
        out.totalMessages = totalMessages;
      }
      if (want("tasks")) {
        let tasks = state.tasks;
        if (taskId !== null) tasks = tasks.filter((t) => t.id === taskId);
        out.tasks = taskId !== null || !brief ? tasks.map(fullTaskView) : tasks.map((t) => taskSummary(t));
        if (taskId !== null) out.task = out.tasks[0] || null;
      }
      if (want("notes")) {
        out.notes = !brief ? state.notes : state.notes.map((n) => ({
          ...n,
          body: previewText(n.body, 300),
          bodyLen: String(n.body || "").length,
          bodyPreview: previewText(n.body, 120)
        }));
      }
      if (want("skills")) out.skills = skillsStore.skillsMeta();
      if (want("analytics")) out.analytics = buildAnalytics();
      return out;
    }
    module2.exports = {
      state,
      RuleError,
      fail,
      now,
      nextId,
      cleanText,
      previewText,
      pushMessage,
      system,
      findAgentByToken,
      addAgent,
      renameAgent,
      reviveAgent,
      markOffline,
      touch,
      markWait,
      isListening,
      setStatus,
      setDirective,
      askQuestion,
      answerQuestion,
      getTask,
      createTask,
      assignTask,
      ackTask,
      reportTask,
      submitTask,
      startReview,
      reviewResult,
      verifyResult,
      humanApproveTask,
      reviewTask,
      reopenTask,
      cancelTask,
      gateMissing,
      normalizeReviewDecision,
      normalizeTaskRigor,
      taskRigorLabel,
      settingsSnapshot,
      setTaskRigor,
      resolveTargets,
      resolveMentions,
      isHumanRef,
      msgSeqOf,
      labelOf,
      addNote,
      pinNote,
      deleteNote,
      skillsMeta,
      skillsFor,
      addSkill,
      updateSkill,
      deleteSkill,
      clearState,
      hasContent,
      exportState,
      loadState,
      taskSummary,
      fullTaskView,
      publicState,
      PRIORITIES,
      TASK_STATUS,
      RISK_LEVELS,
      TASK_RIGOR_KEYS,
      DEFAULT_TASK_RIGOR,
      TASK_RIGOR_OPTIONS,
      CHECK_NAMES,
      LISTEN_STALE_MS,
      MAX_MESSAGES,
      MESSAGE_WINDOW
    };
  }
});

// server/persist.js
var require_persist = __commonJS({
  "server/persist.js"(exports2, module2) {
    "use strict";
    var fs2 = require("node:fs");
    var path2 = require("node:path");
    var store2 = require_store();
    var runtime2 = require_runtime();
    var AUTO_SAVE_MS = Number(process.env.VT_AUTOSAVE_MS) > 0 ? Number(process.env.VT_AUTOSAVE_MS) : 60 * 1e3;
    var FILE = path2.join(runtime2.vtDir, "state.json");
    function legacyFiles() {
      const list = [
        path2.join(runtime2.projectRoot, "vt-agent", "state.json"),
        path2.join(runtime2.vtDir, "snapshot.json"),
        path2.join(runtime2.projectRoot, "vt-agent", "snapshot.json")
      ];
      const dirs = [
        path2.join(runtime2.vtDir, "snapshots"),
        path2.join(runtime2.projectRoot, "vt-agent", "snapshots")
      ];
      for (const dir of dirs) {
        try {
          if (!fs2.existsSync(dir)) continue;
          const names = fs2.readdirSync(dir).filter((n) => n.endsWith(".json"));
          const files = names.map((n) => path2.join(dir, n)).sort((a, b) => {
            try {
              return fs2.statSync(b).mtimeMs - fs2.statSync(a).mtimeMs;
            } catch {
              return 0;
            }
          });
          if (files.length) list.push(files[0]);
        } catch {
        }
      }
      return list.filter((p) => p !== FILE);
    }
    function parseFile(file) {
      try {
        const raw = fs2.readFileSync(file, "utf8");
        const data = JSON.parse(raw);
        if (!data || typeof data !== "object") return null;
        return data;
      } catch {
        return null;
      }
    }
    function migrateLegacy() {
      if (fs2.existsSync(FILE)) return;
      for (const file of legacyFiles()) {
        if (!fs2.existsSync(file)) continue;
        const data = parseFile(file);
        if (!data) continue;
        try {
          fs2.mkdirSync(path2.dirname(FILE), { recursive: true });
          fs2.copyFileSync(file, FILE);
        } catch {
        }
        return;
      }
    }
    function read() {
      migrateLegacy();
      if (!fs2.existsSync(FILE)) return null;
      return parseFile(FILE);
    }
    function metaOf(raw) {
      if (!raw) return null;
      return {
        savedAt: raw.savedAt || raw.createdAt || null,
        savedBy: raw.savedBy || null,
        reason: raw.reason || "manual",
        directive: raw.directive && raw.directive.text ? raw.directive.text : null,
        messageCount: Array.isArray(raw.messages) ? raw.messages.length : 0,
        taskCount: Array.isArray(raw.tasks) ? raw.tasks.length : 0,
        noteCount: Array.isArray(raw.notes) ? raw.notes.length : 0,
        agentCount: Array.isArray(raw.agents) ? raw.agents.length : 0
      };
    }
    function meta() {
      return metaOf(read());
    }
    function save({ by = null, reason = "manual" } = {}) {
      try {
        const full = store2.exportState();
        const payload = {
          app: "VirtualTeam",
          format: 3,
          savedAt: Date.now(),
          savedBy: by ? { id: by.id || null, name: by.name || null, role: by.role || "human" } : null,
          reason,
          ...full
        };
        fs2.mkdirSync(path2.dirname(FILE), { recursive: true });
        const tmp = FILE + ".tmp";
        const body = JSON.stringify(payload, null, 2);
        fs2.writeFileSync(tmp, body, "utf8");
        try {
          fs2.renameSync(tmp, FILE);
        } catch (e) {
          try {
            fs2.unlinkSync(FILE);
          } catch {
          }
          fs2.renameSync(tmp, FILE);
        }
        return metaOf(payload);
      } finally {
        clearPendingSave();
      }
    }
    function remove() {
      clearPendingSave();
      const targets = [FILE, ...legacyFiles()];
      const dirs = [
        path2.join(runtime2.vtDir, "snapshots"),
        path2.join(runtime2.projectRoot, "vt-agent", "snapshots")
      ];
      let removed = false;
      for (const file of targets) {
        try {
          if (fs2.existsSync(file)) {
            fs2.unlinkSync(file);
            removed = true;
          }
        } catch {
        }
      }
      try {
        if (fs2.existsSync(FILE + ".tmp")) fs2.unlinkSync(FILE + ".tmp");
      } catch {
      }
      for (const dir of dirs) {
        try {
          if (fs2.existsSync(dir)) {
            fs2.rmSync(dir, { recursive: true, force: true });
            removed = true;
          }
        } catch {
        }
      }
      return removed;
    }
    var autoTimer = null;
    var pendingTimer = null;
    var pendingSince = 0;
    var pendingReason = "auto";
    var saveCallbacks = { onSaved: null, onError: null };
    var SCHEDULE_DEBOUNCE_MS = 1200;
    var SCHEDULE_MAX_WAIT_MS = 5e3;
    function clearPendingSave() {
      if (pendingTimer) clearTimeout(pendingTimer);
      pendingTimer = null;
      pendingSince = 0;
      pendingReason = "auto";
    }
    function scheduleSave({ delay = SCHEDULE_DEBOUNCE_MS, reason = "auto" } = {}) {
      if (!store2.hasContent()) return false;
      const debounce = Number(delay) > 0 ? Number(delay) : SCHEDULE_DEBOUNCE_MS;
      const nowTs = Date.now();
      if (!pendingSince) pendingSince = nowTs;
      pendingReason = reason || "auto";
      if (pendingTimer) clearTimeout(pendingTimer);
      const elapsed = nowTs - pendingSince;
      const wait = Math.max(0, Math.min(debounce, SCHEDULE_MAX_WAIT_MS - elapsed));
      pendingTimer = setTimeout(() => {
        pendingTimer = null;
        const useReason = pendingReason;
        pendingSince = 0;
        pendingReason = "auto";
        try {
          if (!store2.hasContent() && !fs2.existsSync(FILE)) return;
          const m = save({ by: null, reason: useReason });
          if (typeof saveCallbacks.onSaved === "function") saveCallbacks.onSaved(m);
        } catch (e) {
          if (typeof saveCallbacks.onError === "function") saveCallbacks.onError(e);
          else console.error("[persist] \u81EA\u52A8\u4FDD\u5B58\u5931\u8D25", e.message);
        }
      }, wait);
      if (pendingTimer.unref) pendingTimer.unref();
      return true;
    }
    function startAutoSave({ onSaved = null, onError = null } = {}) {
      stopAutoSave();
      saveCallbacks = { onSaved, onError };
      autoTimer = setInterval(() => {
        try {
          if (!store2.hasContent() && !fs2.existsSync(FILE)) return;
          const m = save({ by: null, reason: "auto" });
          if (typeof onSaved === "function") onSaved(m);
        } catch (e) {
          if (typeof onError === "function") onError(e);
        }
      }, AUTO_SAVE_MS);
      if (autoTimer.unref) autoTimer.unref();
    }
    function stopAutoSave() {
      clearPendingSave();
      if (autoTimer) clearInterval(autoTimer);
      autoTimer = null;
    }
    module2.exports = {
      FILE,
      AUTO_SAVE_MS,
      read,
      meta,
      metaOf,
      save,
      remove,
      scheduleSave,
      startAutoSave,
      stopAutoSave
    };
  }
});

// server/ws.js
var require_ws2 = __commonJS({
  "server/ws.js"(exports2, module2) {
    "use strict";
    var crypto2 = require("node:crypto");
    var { WebSocketServer } = require_ws();
    var store2 = require_store();
    var skillsStore = require_skills();
    var persist2 = require_persist();
    var RULES2 = require_rules();
    var CAPS2 = require_capabilities();
    var runtime2 = require_runtime();
    var HEARTBEAT_MS = 2e4;
    var clients = /* @__PURE__ */ new Set();
    var broadcastRev = 0;
    var lastSnapshot = null;
    var lastBroadcastMsgSeq = 0;
    var broadcastTimer = null;
    var forceFullNext = false;
    var forceResetNext = false;
    var lastDurableJson = null;
    function send(client, payload) {
      if (client.ws.readyState === client.ws.OPEN) client.ws.send(JSON.stringify(payload));
    }
    function broadcast(payload) {
      const raw = JSON.stringify(payload);
      for (const client of clients) {
        if (client.ws.readyState === client.ws.OPEN) client.ws.send(raw);
      }
    }
    function latestMsgSeq() {
      const msgs = store2.state.messages;
      if (!msgs.length) return 0;
      return store2.msgSeqOf(msgs[msgs.length - 1].id);
    }
    function humanOnlineCount() {
      let n = 0;
      for (const c of clients) {
        if (c.role === "human" && !c.kicked && c.ws.readyState === c.ws.OPEN) n += 1;
      }
      return n;
    }
    function onlineManager() {
      return store2.state.agents.find((a) => a.role === "manager" && a.online && !a.archived) || null;
    }
    function agentStateView(pub) {
      if (!pub || !Array.isArray(pub.tasks)) return pub;
      return {
        ...pub,
        tasks: pub.tasks.map((t) => {
          if (t && !Array.isArray(t.log) && t.logCount !== void 0 && t.descLen !== void 0 && t.descPreview !== void 0) return t;
          return store2.taskSummary(t);
        })
      };
    }
    function stateViewForClient(client, pub) {
      return client && client.role === "human" ? pub : agentStateView(pub);
    }
    function sendFullState(client, extra, opts = {}) {
      client.rev = broadcastRev;
      const stateOpts = {};
      const isTaskQuery = opts.taskId !== void 0 && opts.taskId !== null && String(opts.taskId).trim() !== "";
      if (opts.brief || opts.compact) stateOpts.brief = true;
      if (opts.section !== void 0) stateOpts.section = opts.section;
      if (isTaskQuery) stateOpts.taskId = String(opts.taskId).trim();
      if (opts.messages !== void 0 || opts.messageLimit !== void 0) {
        const raw = opts.messages !== void 0 ? opts.messages : opts.messageLimit;
        const n = Number(raw);
        if (Number.isFinite(n)) stateOpts.messageLimit = Math.max(0, Math.trunc(n));
      }
      if (opts.since !== void 0 || opts.sinceSeq !== void 0) {
        const raw = opts.since !== void 0 ? opts.since : opts.sinceSeq;
        const n = Number(raw);
        if (Number.isFinite(n)) stateOpts.sinceSeq = Math.max(0, Math.trunc(n));
      }
      const hasMessageRange = stateOpts.messageLimit !== void 0 || stateOpts.sinceSeq !== void 0;
      if (!hasMessageRange && !stateOpts.brief && !isTaskQuery) stateOpts.messageLimit = store2.MESSAGE_WINDOW;
      let pub = store2.publicState(stateOpts);
      if (!isTaskQuery) pub = stateViewForClient(client, pub);
      send(client, { type: "state", rev: broadcastRev, state: pub, ...extra || {} });
    }
    function analyticsFingerprint(analytics) {
      if (!analytics) return "";
      const { generatedAt, ...rest } = analytics;
      return JSON.stringify(rest);
    }
    function snapshotForDiff(pub) {
      return {
        directiveJson: JSON.stringify(pub.directive),
        agentsJson: JSON.stringify(pub.agents),
        tasksJson: JSON.stringify(pub.tasks),
        notesJson: JSON.stringify(pub.notes),
        skillsJson: JSON.stringify(pub.skills),
        settingsJson: JSON.stringify(pub.settings || null),
        analyticsJson: analyticsFingerprint(pub.analytics),
        totalMessages: pub.totalMessages,
        hasEverConnectedAgent: pub.hasEverConnectedAgent === true
      };
    }
    function durableFingerprint(pub) {
      const agents = (pub.agents || []).map((a) => ({
        id: a.id,
        role: a.role,
        name: a.name,
        duty: a.duty,
        caps: a.caps,
        online: a.online,
        status: a.status,
        detail: a.detail,
        taskId: a.taskId,
        connectedAt: a.connectedAt,
        doneCount: a.doneCount,
        archived: a.archived
      }));
      const msgs = pub.messages || [];
      return JSON.stringify({
        directive: pub.directive,
        agents,
        tasks: pub.tasks,
        notes: pub.notes,
        skills: pub.skills,
        settings: pub.settings || null,
        totalMessages: pub.totalMessages,
        hasEverConnectedAgent: pub.hasEverConnectedAgent === true,
        lastMessageId: msgs.length ? msgs[msgs.length - 1].id : null
      });
    }
    function maybeScheduleSave(pub) {
      const durable = durableFingerprint(pub);
      if (durable === lastDurableJson) return;
      lastDurableJson = durable;
      if (store2.hasContent()) persist2.scheduleSave();
    }
    function flushBroadcast() {
      broadcastTimer = null;
      if (!clients.size) {
        lastSnapshot = null;
        if (store2.hasContent()) maybeScheduleSave(store2.publicState({ messageLimit: 0 }));
        return;
      }
      const pub = store2.publicState({ messageLimit: store2.MESSAGE_WINDOW });
      const curMsgSeq = latestMsgSeq();
      const diff = snapshotForDiff(pub);
      if (forceFullNext || !lastSnapshot) {
        const reset = forceResetNext;
        forceFullNext = false;
        forceResetNext = false;
        broadcastRev += 1;
        lastSnapshot = diff;
        lastBroadcastMsgSeq = curMsgSeq;
        const payload = { type: "state", rev: broadcastRev };
        if (reset) payload.reset = true;
        for (const c of clients) {
          send(c, { ...payload, state: stateViewForClient(c, pub) });
          c.rev = broadcastRev;
        }
        maybeScheduleSave(pub);
        return;
      }
      const changes = {};
      if (diff.hasEverConnectedAgent !== lastSnapshot.hasEverConnectedAgent) changes.hasEverConnectedAgent = pub.hasEverConnectedAgent === true;
      if (diff.directiveJson !== lastSnapshot.directiveJson) changes.directive = pub.directive;
      if (diff.agentsJson !== lastSnapshot.agentsJson) changes.agents = pub.agents;
      if (diff.tasksJson !== lastSnapshot.tasksJson) changes.tasks = pub.tasks;
      if (diff.notesJson !== lastSnapshot.notesJson) changes.notes = pub.notes;
      if (diff.skillsJson !== lastSnapshot.skillsJson) changes.skills = pub.skills;
      if (diff.settingsJson !== lastSnapshot.settingsJson) changes.settings = pub.settings;
      if (diff.analyticsJson !== lastSnapshot.analyticsJson) changes.analytics = pub.analytics;
      const newMessages = store2.state.messages.filter((m) => store2.msgSeqOf(m.id) > lastBroadcastMsgSeq);
      if (newMessages.length) changes.messages = newMessages;
      const totalChanged = diff.totalMessages !== lastSnapshot.totalMessages;
      if (!Object.keys(changes).length && !totalChanged) {
        lastSnapshot = diff;
        return;
      }
      const prevRev = broadcastRev;
      broadcastRev += 1;
      lastSnapshot = diff;
      lastBroadcastMsgSeq = curMsgSeq;
      const basePayload = {
        type: "state.patch",
        rev: broadcastRev,
        baseRev: prevRev,
        changes,
        server: pub.server,
        totalMessages: pub.totalMessages
      };
      for (const client of clients) {
        if (client.ws.readyState !== client.ws.OPEN) continue;
        if (client.rev === prevRev) {
          const payload = client.role === "human" || !basePayload.changes.tasks ? basePayload : {
            ...basePayload,
            changes: { ...basePayload.changes, tasks: basePayload.changes.tasks.map((t) => store2.taskSummary(t)) }
          };
          send(client, payload);
          client.rev = broadcastRev;
        } else {
          sendFullState(client);
        }
      }
      maybeScheduleSave(pub);
    }
    function broadcastState(forceFull = false, reset = false) {
      if (forceFull) {
        forceFullNext = true;
        if (reset) forceResetNext = true;
      }
      if (broadcastTimer) return;
      broadcastTimer = setTimeout(flushBroadcast, 40);
    }
    function notifySettingsChanged(settings) {
      const payload = settings || store2.settingsSnapshot();
      broadcast({ type: "settings.updated", settings: payload });
      broadcastState();
    }
    function error(client, code, message, ref, extra) {
      const payload = { type: "error", code, message, ref: ref || null };
      const seq = extra && extra.clientSeq !== void 0 ? extra.clientSeq : client._curSeq;
      if (seq !== void 0) payload.clientSeq = seq;
      if (extra && extra.allowed) payload.allowed = extra.allowed;
      send(client, payload);
    }
    var actor = (client) => ({ id: client.id, name: client.name, role: client.role });
    function requireRole(client, roles, action) {
      if (!roles.includes(client.role)) {
        error(client, "forbidden", `\u5F53\u524D\u8EAB\u4EFD\uFF08${client.role || "\u672A\u767B\u5F55"}\uFF09\u4E0D\u80FD\u6267\u884C ${action}`);
        return false;
      }
      return true;
    }
    function onHello(client, msg) {
      if (client.role) return error(client, "already_joined", "\u5DF2\u7ECF\u52A0\u5165\u8FC7\u4E86");
      const role = String(msg.role || "");
      if (role === "human") {
        client.role = "human";
        client.id = "human_" + crypto2.randomBytes(3).toString("hex");
        client.name = String(msg.name || "\u961F\u957F").slice(0, 40).trim() || "\u961F\u957F";
        client.rev = broadcastRev;
        send(client, welcomeFor(client));
        broadcastState();
        return;
      }
      if (role !== "manager" && role !== "worker") {
        error(client, "bad_role", "role \u53EA\u80FD\u662F human / manager / worker");
        return client.ws.close(4003, "bad role");
      }
      try {
        let agent = store2.findAgentByToken(msg.token);
        if (agent && agent.role !== role) {
          error(client, "bad_role", `\u8BE5 token \u5C5E\u4E8E ${agent.role}\uFF0C\u4E0D\u80FD\u4EE5 ${role} \u8EAB\u4EFD\u63A5\u5165`);
          return client.ws.close(4003, "bad role");
        }
        if (agent) {
          if (!agent.name) agent.name = String(msg.name || "").trim() || (agent.role === "manager" ? "\u7ECF\u7406" : "\u5458\u5DE5");
          const revived = store2.reviveAgent(agent);
          if (revived && revived.changed) store2.system(`\u6210\u5458\u6539\u540D\uFF1A\u300C${revived.from}\u300D\u2192\u300C${revived.name}\u300D`);
          store2.system(`${agent.name}\uFF08${agent.role === "manager" ? "\u7ECF\u7406" : "\u5458\u5DE5"}\uFF09\u91CD\u65B0\u63A5\u5165`);
        } else {
          agent = store2.addAgent({ role, name: msg.name, duty: msg.duty, caps: msg.caps });
          const renamedNote = agent.renamedFrom ? `\uFF08\u8BF7\u6C42\u7684\u540D\u5B57\u300C${agent.renamedFrom}\u300D\u5DF2\u88AB\u5360\u7528\uFF0C\u81EA\u52A8\u6539\u540D\u4E3A\u300C${agent.name}\u300D\uFF09` : "";
          store2.system(
            `${agent.name} \u5DF2\u4E0A\u7EBF \xB7 ${agent.role === "manager" ? "AI \u7ECF\u7406" : "AI \u5458\u5DE5"} \xB7 ${agent.duty}${renamedNote}`
          );
        }
        client.agent = agent;
        client.id = agent.id;
        client.name = agent.name;
        client.role = agent.role;
        client.rev = broadcastRev;
        send(client, welcomeFor(client));
        broadcastState();
      } catch (err) {
        if (err instanceof store2.RuleError) {
          error(client, err.code, err.message);
          try {
            client.ws.close(4003, "hello rejected");
          } catch {
          }
          return;
        }
        throw err;
      }
    }
    function runtimeInfo2() {
      const rt = { projectRoot: runtime2.projectRoot, wsUrl: runtime2.wsUrl(), httpUrl: runtime2.httpUrl() };
      return {
        rt,
        workspace: { root: runtime2.projectRoot },
        endpoint: { ws: rt.wsUrl, http: rt.httpUrl, port: runtime2.ctx.port }
      };
    }
    function welcomeFor(client) {
      const info = runtimeInfo2();
      const payload = {
        type: "welcome",
        you: { id: client.id, role: client.role, name: client.name },
        about: CAPS2.about(info.rt),
        workspace: info.workspace,
        endpoint: info.endpoint,
        rev: broadcastRev,
        epoch: store2.state.epoch,
        state: stateViewForClient(client, store2.publicState({ messageLimit: store2.MESSAGE_WINDOW })),
        rules: { version: RULES2.VERSION, text: RULES2.text(info.rt) },
        tools: CAPS2.TOOLS,
        // 适用于该角色的已启用技能全文（manager/worker 按 target 过滤；human 拿全部已启用）
        skills: skillsStore.skillsFor(client.role),
        // 服务端只做保活 ping，不对空闲/心跳做任何超时断开；只有队长能主动断开成员
        heartbeatMs: HEARTBEAT_MS,
        neverKickIdle: true,
        listenStaleMs: store2.LISTEN_STALE_MS
      };
      if (client.agent) {
        payload.you.token = client.agent.token;
        if (client.agent.renamedFrom) {
          payload.notice = `\u4F60\u8BF7\u6C42\u7684\u540D\u5B57\u300C${client.agent.renamedFrom}\u300D\u5DF2\u88AB\u5360\u7528\uFF0C\u5DF2\u81EA\u52A8\u6539\u540D\u4E3A\u300C${client.agent.name}\u300D\u3002\u4EE5\u540E\u7528\u8FD9\u4E2A\u540D\u5B57\uFF1B\u60F3\u6362\u53EF\u4EE5\u53D1 {"type":"rename","name":"\u65B0\u540D\u5B57"}\u3002`;
        }
      }
      return payload;
    }
    function handleToolsList(client) {
      const info = runtimeInfo2();
      send(client, {
        type: "tools",
        about: CAPS2.about(info.rt),
        workspace: info.workspace,
        endpoint: info.endpoint,
        tools: CAPS2.TOOLS,
        skills: skillsStore.skillsFor(client.role),
        rulesVersion: RULES2.VERSION
      });
    }
    function handleSkillsList(client) {
      send(client, { type: "skills", skills: skillsStore.skillsFor(client.role) });
    }
    function notifySkillsChanged(reason) {
      const text = String(reason || "\u6280\u80FD\u5DF2\u66F4\u65B0");
      for (const client of clients) {
        if (client.ws.readyState !== client.ws.OPEN) continue;
        if (client.role !== "manager" && client.role !== "worker") continue;
        send(client, { type: "skills.updated", skills: skillsStore.skillsFor(client.role), reason: text });
      }
    }
    function normalizeAliases(msg) {
      const pick = (field, aliases) => {
        if (msg[field] !== void 0 && msg[field] !== null && msg[field] !== "") return;
        for (const alias of aliases) {
          if (msg[alias] !== void 0 && msg[alias] !== null && msg[alias] !== "") {
            msg[field] = msg[alias];
            return;
          }
        }
      };
      pick("taskId", ["task_id", "id"]);
      pick("assigneeId", ["assignee", "agentId"]);
      if (msg.type === "chat" || msg.type === "message") pick("text", ["content"]);
      if (msg.type === "task.review") {
        const hasDecision = msg.decision !== void 0 && msg.decision !== null && String(msg.decision).trim() !== "";
        if (!hasDecision) {
          if (typeof msg.approve === "boolean") msg.decision = msg.approve ? "approve" : "reject";
          else if (typeof msg.approved === "boolean") msg.decision = msg.approved ? "approve" : "reject";
          else if (typeof msg.rejected === "boolean") msg.decision = msg.rejected ? "reject" : "approve";
          else if (typeof msg.requestChanges === "boolean" && msg.requestChanges) msg.decision = "request-changes";
          else if (typeof msg.approved === "string") msg.decision = msg.approved;
          else if (typeof msg.rejected === "string") msg.decision = msg.rejected;
        }
        if (msg.decision !== void 0 && msg.decision !== null) {
          msg.decision = String(msg.decision).trim().toLowerCase().replace(/[\s_]+/g, "-");
        }
      }
      return msg;
    }
    function parseChatEnvelopeText(value) {
      if (typeof value !== "string") return null;
      const s = value.trim();
      if (!s || s[0] !== "{") return null;
      let obj;
      try {
        obj = JSON.parse(s);
      } catch {
        return null;
      }
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
      const type = typeof obj.type === "string" ? obj.type.trim().toLowerCase() : "";
      if (type !== "chat" && type !== "message") return null;
      if (typeof obj.text !== "string") return null;
      return obj;
    }
    function chatFieldPresent(v) {
      if (v === void 0 || v === null) return false;
      if (typeof v === "string") return v.trim() !== "";
      return true;
    }
    function chatFieldUsable(v) {
      if (!chatFieldPresent(v)) return false;
      if (Array.isArray(v)) return v.length > 0;
      return true;
    }
    function normalizeChatEnvelope(msg) {
      if (!msg || typeof msg !== "object" || Array.isArray(msg) || typeof msg.type !== "string") return msg;
      const type = msg.type.trim().toLowerCase();
      if (type !== "chat" && type !== "message") return msg;
      let env = parseChatEnvelopeText(msg.text);
      let depth = 0;
      while (env && depth < 4) {
        msg.text = env.text;
        for (const key of ["to", "mentions", "replyTo", "role"]) {
          if (!chatFieldPresent(msg[key]) && chatFieldUsable(env[key])) msg[key] = env[key];
        }
        depth += 1;
        env = parseChatEnvelopeText(msg.text);
      }
      return msg;
    }
    function handleChat(client, msg) {
      const text = store2.cleanText(msg.text, 8e3);
      let to = msg.to;
      const hasTo = Array.isArray(to) ? to.length > 0 : to !== void 0 && to !== null && String(to).trim() !== "";
      if (!hasTo && String(msg.role || "").trim().toLowerCase() === "human") to = ["human"];
      const m = store2.pushMessage({
        from: actor(client),
        kind: "text",
        text,
        mentions: msg.mentions,
        to,
        replyTo: msg.replyTo
      });
      const n = store2.msgSeqOf(m.id);
      const out = { id: m.id, seq: n, at: m.ts };
      if (m.mentions && m.mentions.length) out.mentions = m.mentions;
      if (m.mentionIds && m.mentionIds.length) out.mentionIds = m.mentionIds;
      if (m.to && m.to.length) out.to = m.to;
      if (m.replyTo) out.replyTo = m.replyTo;
      if (m.to && m.to.includes("human")) {
        const online = humanOnlineCount();
        out.delivery = { human: { online, delivered: online > 0, queued: online === 0 } };
      }
      return out;
    }
    function handleDirective(client, msg) {
      if (!requireRole(client, ["human"], "\u4E0B\u8FBE\u65B9\u5411")) return;
      store2.setDirective(msg.text, actor(client));
      store2.system("\u65B9\u5411\u5DF2\u66F4\u65B0\uFF0C\u7ECF\u7406\u636E\u6B64\u91CD\u65B0\u62C6\u89E3\u4EFB\u52A1");
    }
    function handleQuestion(client, msg) {
      if (client.role !== "manager") {
        error(
          client,
          "forbidden",
          "\u53EA\u6709 AI \u7ECF\u7406\u80FD\u5411\u4EBA\u7C7B\u63D0\u95EE\u3002\u5148\u5728 chat \u91CC @\u540C\u4E8B \u6216 @\u7ECF\u7406 \u628A\u95EE\u9898\u5728\u56E2\u961F\u5185\u89E3\u51B3\uFF1B\u5458\u5DE5\u4E0D\u5F97\u76F4\u63A5\u627E\u961F\u957F"
        );
        return;
      }
      const q = store2.askQuestion(actor(client), msg.text, msg.options);
      send(client, { type: "question.created", id: q.id });
    }
    function handleAnswer(client, msg) {
      if (!requireRole(client, ["human", "manager"], "\u56DE\u7B54\u63D0\u95EE")) return;
      const question = store2.answerQuestion(msg.questionId, actor(client), msg.text ?? msg.choice);
      const target = question.from && question.from.id && store2.state.agents.find((a) => a.id === question.from.id);
      if (target) {
        store2.system(`\u7B54\u590D\u5DF2\u56DE\u4F20\u7ED9 ${target.name}`);
      }
    }
    function handleTaskCreate(client, msg) {
      if (client.role !== "manager") {
        error(client, "forbidden", "\u53EA\u6709 AI \u7ECF\u7406\u80FD\u65B0\u5EFA\u4EFB\u52A1\uFF1B\u961F\u957F\u8BF7\u7528\u65B9\u5411\uFF08directive\uFF09\u9A71\u52A8\u7ECF\u7406\uFF0C\u6216\u5BF9\u5DF2\u6709\u4EFB\u52A1\u6539\u6D3E/\u7EC8\u6B62");
        return;
      }
      const task = store2.createTask({
        title: msg.title,
        desc: msg.desc,
        assigneeId: msg.assigneeId,
        priority: msg.priority,
        creator: actor(client),
        acceptanceCriteria: msg.acceptanceCriteria !== void 0 ? msg.acceptanceCriteria : msg.acceptance !== void 0 ? msg.acceptance : msg.criteria,
        riskLevel: msg.riskLevel !== void 0 ? msg.riskLevel : msg.risk,
        rigor: msg.rigor !== void 0 ? msg.rigor : msg.taskRigor
      });
      const desc = String(task.desc || "");
      const descLen = desc.length;
      const descPreview = store2.previewText(desc, 80);
      const descNote = desc ? `\uFF08\u63CF\u8FF0 ${descLen} \u5B57${descPreview ? "\uFF1A" + descPreview : ""}\uFF09` : "";
      const rigorNote = `\uFF08\u4E25\u8C28\u7A0B\u5EA6\uFF1A${task.rigorLabel} ${task.rigor}\uFF09`;
      const mention = task.assigneeId ? { to: [task.assigneeId], mentions: [task.assigneeId] } : {};
      store2.pushMessage({
        from: actor(client),
        kind: "task",
        text: task.assigneeName ? `\u4E0B\u53D1\u4EFB\u52A1\u300C${task.title}\u300D${rigorNote} \u2192 @${task.assigneeName}${descNote}` : `\u767B\u8BB0\u4EFB\u52A1\u300C${task.title}\u300D${rigorNote}\uFF08\u5F85\u6307\u6D3E\uFF09${descNote}`,
        taskId: task.id,
        ...mention
      });
      send(client, {
        type: "task.created",
        id: task.id,
        title: task.title,
        status: task.status,
        descLen,
        descPreview,
        riskLevel: task.riskLevel,
        rigor: task.rigor,
        rigorLabel: task.rigorLabel,
        acceptanceCriteriaCount: task.acceptanceCriteria.length,
        assigneeId: task.assigneeId || null,
        assigneeName: task.assigneeName || null
      });
      const assignee = task.assigneeId && store2.state.agents.find((a) => a.id === task.assigneeId);
      if (assignee) store2.setStatus(assignee, "working", task.title);
    }
    function requireTaskId(client, msg) {
      const tid = msg.taskId;
      if (tid === void 0 || tid === null || String(tid).trim() === "") {
        error(
          client,
          "no_task",
          "\u627E\u4E0D\u5230\u8BE5\u4EFB\u52A1\uFF1A\u7F3A\u5C11\u5FC5\u586B\u5B57\u6BB5 taskId\uFF08\u6807\u51C6\u5B57\u6BB5\uFF1AtaskId\uFF1B\u517C\u5BB9\u522B\u540D\uFF1Atask_id\u3001id\uFF09",
          msg.type,
          { clientSeq: msg.clientSeq }
        );
        return false;
      }
      return true;
    }
    function handleTaskAssign(client, msg) {
      if (!requireRole(client, ["manager", "human"], "\u6307\u6D3E\u4EFB\u52A1")) return;
      if (!requireTaskId(client, msg)) return;
      const task = store2.assignTask(msg.taskId, msg.assigneeId, actor(client));
      store2.pushMessage({
        from: actor(client),
        kind: "task",
        text: `\u4EFB\u52A1\u300C${task.title}\u300D\u6539\u6D3E\u7ED9 @${task.assigneeName}`,
        taskId: task.id,
        to: [task.assigneeId],
        mentions: [task.assigneeId]
      });
      return { id: task.id, status: task.status, assigneeId: task.assigneeId, assigneeName: task.assigneeName };
    }
    function handleTaskAck(client, msg) {
      if (!requireRole(client, ["worker"], "\u786E\u8BA4\u4EFB\u52A1")) return;
      if (!requireTaskId(client, msg)) return;
      const task = store2.ackTask(msg.taskId, client.agent);
      const mgr = onlineManager();
      store2.pushMessage({
        from: actor(client),
        kind: "task",
        text: `\u5DF2\u786E\u8BA4\u4EFB\u52A1\u300C${task.title}\u300D\uFF0C\u5F00\u59CB\u6267\u884C`,
        taskId: task.id,
        ...mgr ? { to: [mgr.id], mentions: [mgr.id] } : {}
      });
      return { id: task.id, status: task.status };
    }
    function handleTaskReport(client, msg) {
      if (!requireRole(client, ["worker"], "\u56DE\u62A5\u4EFB\u52A1")) return;
      if (!requireTaskId(client, msg)) return;
      const task = store2.reportTask(msg.taskId, client.agent, { status: msg.status, note: msg.note, evidence: msg.evidence, payload: msg });
      const notePreview = store2.previewText(msg.note, 120);
      const text = task.status === "review" ? `\u4EFB\u52A1\u300C${task.title}\u300D\u5B8C\u6210\uFF0C\u5DF2\u63D0\u4EA4\u9A8C\u6536${notePreview ? "\uFF1A" + notePreview : ""}` : task.status === "blocked" ? `\u4EFB\u52A1\u300C${task.title}\u300D\u53D7\u963B\uFF1A${notePreview || "\u9700\u8981\u652F\u63F4"}` : `\u4EFB\u52A1\u300C${task.title}\u300D\u8FDB\u5C55\uFF1A${notePreview || "\u8FDB\u884C\u4E2D"}`;
      const mgr = onlineManager();
      store2.pushMessage({
        from: actor(client),
        kind: "task",
        text,
        taskId: task.id,
        ...mgr ? { to: [mgr.id], mentions: [mgr.id] } : {}
      });
      return {
        id: task.id,
        status: task.status,
        needReview: task.status === "review",
        reviewRound: task.reviewRound || 0,
        riskLevel: task.riskLevel,
        rigor: task.rigor || null,
        rigorLabel: task.rigorLabel || store2.taskRigorLabel(task.rigor),
        evidenceTier: task.evidenceTier || null,
        warning: task.lastVerifierWarning || null,
        descLen: String(task.desc || "").length,
        descPreview: store2.previewText(task.desc, 80),
        notifiedManager: mgr ? mgr.id : null
      };
    }
    function handleTaskSubmit(client, msg) {
      if (!requireRole(client, ["worker"], "\u63D0\u4EA4\u9A8C\u6536")) return;
      if (!requireTaskId(client, msg)) return;
      const task = store2.submitTask(msg.taskId, client.agent, msg);
      const mgr = onlineManager();
      const ev = task.evidence || {};
      const tierLabel = task.evidenceTier === "full" || !task.evidenceTier ? "\u8BC1\u636E\u9F50\u5168" : task.evidenceTier === "lightweight" ? "\u8F7B\u91CF\u8BC1\u636E" : "\u7B80\u8981\u8BF4\u660E";
      const text = `\u4EFB\u52A1\u300C${task.title}\u300D\u63D0\u4EA4\u9A8C\u6536\uFF08\u7B2C ${task.reviewRound} \u8F6E\uFF0C${tierLabel}\uFF09\uFF1A${task.evidenceTier && task.evidenceTier !== "full" ? ev.note ? store2.previewText(ev.note, 100) : "\u5DF2\u63D0\u4EA4\u7B80\u8981\u8BF4\u660E" : `\u81EA\u68C0 ${store2.previewText(ev.selfCheck?.command || "", 60)}\uFF08\u9000\u51FA\u7801 ${ev.selfCheck?.exitCode}\uFF09\uFF0C\u98CE\u9669/\u56DE\u6EDA ${store2.previewText(ev.riskRollback || "", 60)}`}`;
      store2.pushMessage({
        from: actor(client),
        kind: "task",
        text,
        taskId: task.id,
        ...mgr ? { to: [mgr.id], mentions: [mgr.id] } : {}
      });
      return {
        id: task.id,
        status: task.status,
        needReview: task.status === "review",
        reviewRound: task.reviewRound,
        riskLevel: task.riskLevel,
        rigor: task.rigor || null,
        rigorLabel: task.rigorLabel || store2.taskRigorLabel(task.rigor),
        evidenceTier: task.evidenceTier || "full",
        checks: task.checks,
        warning: task.lastVerifierWarning || null,
        notifiedManager: mgr ? mgr.id : null
      };
    }
    function handleTaskReviewStart(client, msg) {
      if (!requireRole(client, ["manager", "human"], "\u6307\u5B9A\u72EC\u7ACB\u5BA1\u6838\u8005")) return;
      if (!requireTaskId(client, msg)) return;
      const ref = msg.reviewerId !== void 0 ? msg.reviewerId : typeof msg.reviewer === "string" ? msg.reviewer : msg.reviewer && msg.reviewer.id;
      const task = store2.startReview(msg.taskId, actor(client), ref);
      const reviewer = task.reviewer;
      store2.pushMessage({
        from: actor(client),
        kind: "task",
        text: `\u4EFB\u52A1\u300C${task.title}\u300D\u5DF2\u6307\u5B9A\u72EC\u7ACB\u5BA1\u6838\u8005 @${reviewer.name}\uFF08\u7B2C ${store2.getTask(task.id).reviewRound} \u8F6E\uFF09\uFF0C\u8BF7\u5BA1\u6838\u5E76\u63D0\u4EA4\u7ED3\u6784\u5316\u7ED3\u679C`,
        taskId: task.id,
        to: [reviewer.id],
        mentions: [reviewer.id]
      });
      return {
        id: task.id,
        status: task.status,
        riskLevel: task.riskLevel,
        rigor: task.rigor || null,
        rigorLabel: task.rigorLabel || store2.taskRigorLabel(task.rigor),
        reviewer,
        reviewRound: task.reviewRound,
        checks: task.checks
      };
    }
    function handleTaskReviewResult(client, msg) {
      if (!requireRole(client, ["worker", "manager"], "\u63D0\u4EA4\u72EC\u7ACB\u5BA1\u6838\u7ED3\u679C")) return;
      if (!requireTaskId(client, msg)) return;
      const task = store2.reviewResult(msg.taskId, actor(client), msg);
      const mgr = onlineManager();
      const assignee = task.assigneeId ? [task.assigneeId] : [];
      const to = [];
      const mentions = [];
      if (mgr && mgr.id !== client.id) {
        to.push(mgr.id);
        mentions.push(mgr.id);
      }
      for (const id of assignee) if (!to.includes(id)) {
        to.push(id);
        mentions.push(id);
      }
      const decision = store2.normalizeReviewDecision(msg.decision ?? msg.approve ?? msg.result);
      const rawIssues = Array.isArray(msg.issues) ? msg.issues : Array.isArray(msg.problems) ? msg.problems : Array.isArray(msg.defects) ? msg.defects : [];
      const text = decision === "approve" ? `\u72EC\u7ACB\u5BA1\u6838\u901A\u8FC7\u300C${task.title}\u300D\uFF08\u7B2C ${task.reviewRound} \u8F6E\uFF09${msg.note ? "\uFF1A" + store2.previewText(msg.note, 80) : ""}` : `${decision === "request-changes" ? "\u5BA1\u6838\u8981\u6C42\u4FEE\u6539" : "\u5BA1\u6838\u4E0D\u901A\u8FC7"}\u300C${task.title}\u300D\uFF08\u7B2C ${task.reviewRound} \u8F6E\uFF0C${rawIssues.length} \u4E2A\u95EE\u9898\uFF09\uFF0C\u5DF2\u6253\u56DE\u8FD4\u5DE5`;
      store2.pushMessage({
        from: actor(client),
        kind: "task",
        text,
        taskId: task.id,
        ...to.length ? { to, mentions } : {}
      });
      return {
        id: task.id,
        status: task.status,
        decision,
        reviewRound: task.reviewRound,
        rigor: task.rigor || null,
        rigorLabel: task.rigorLabel || store2.taskRigorLabel(task.rigor),
        checks: task.checks
      };
    }
    function handleTaskVerifyResult(client, msg) {
      if (!requireRole(client, ["worker", "manager", "human"], "\u63D0\u4EA4\u6D4B\u8BD5/CI \u6821\u9A8C\u7ED3\u679C")) return;
      if (!requireTaskId(client, msg)) return;
      const task = store2.verifyResult(msg.taskId, actor(client), msg);
      const gate = String(msg.gate || "").trim().toLowerCase();
      const status = String(msg.status || "").trim().toLowerCase();
      const outputSummary = msg.outputSummary ?? msg.output ?? msg.summary ?? "";
      const mgr = onlineManager();
      const assignee = task.assigneeId ? [task.assigneeId] : [];
      const to = [];
      const mentions = [];
      if (mgr && mgr.id !== client.id) {
        to.push(mgr.id);
        mentions.push(mgr.id);
      }
      for (const id of assignee) if (!to.includes(id)) {
        to.push(id);
        mentions.push(id);
      }
      store2.pushMessage({
        from: actor(client),
        kind: "task",
        text: status === "pass" ? `${gate.toUpperCase()} \u6821\u9A8C\u901A\u8FC7\u300C${task.title}\u300D\uFF08\u7B2C ${task.reviewRound} \u8F6E\uFF09\uFF1A${store2.previewText(outputSummary, 100)}` : `${gate.toUpperCase()} \u6821\u9A8C\u5931\u8D25\u300C${task.title}\u300D\uFF08\u7B2C ${task.reviewRound} \u8F6E\uFF09\uFF1A${store2.previewText(outputSummary, 100)}\uFF0C\u5DF2\u6253\u56DE\u8FD4\u5DE5`,
        taskId: task.id,
        ...to.length ? { to, mentions } : {}
      });
      return {
        id: task.id,
        status: task.status,
        gate,
        gateStatus: status,
        reviewRound: task.reviewRound,
        rigor: task.rigor || null,
        rigorLabel: task.rigorLabel || store2.taskRigorLabel(task.rigor),
        checks: task.checks
      };
    }
    function handleTaskHumanApprove(client, msg) {
      if (!requireRole(client, ["human"], "L3 \u7EC8\u5BA1")) return;
      if (!requireTaskId(client, msg)) return;
      const task = store2.humanApproveTask(msg.taskId, actor(client), msg.note);
      const mgr = onlineManager();
      store2.pushMessage({
        from: actor(client),
        kind: "task",
        text: `${task.rigor === "extreme" ? "\u961F\u957F\u7EC8\u5BA1\u901A\u8FC7\uFF08\u6781\u81F4\u6863\uFF09" : "\u961F\u957F L3 \u7EC8\u5BA1\u901A\u8FC7"}\u300C${task.title}\u300D${msg.note ? "\uFF1A" + store2.previewText(msg.note, 100) : ""}`,
        taskId: task.id,
        ...mgr ? { to: [mgr.id], mentions: [mgr.id] } : {}
      });
      return {
        id: task.id,
        status: task.status,
        humanApproved: task.humanApproved,
        reviewRound: task.reviewRound,
        rigor: task.rigor || null,
        rigorLabel: task.rigorLabel || store2.taskRigorLabel(task.rigor)
      };
    }
    function handleTaskReview(client, msg) {
      if (!requireRole(client, ["manager", "human"], "\u9A8C\u6536\u4EFB\u52A1")) return;
      if (!requireTaskId(client, msg)) return;
      const decision = String(msg.decision || "").trim().toLowerCase().replace(/[\s_]+/g, "-");
      if (!["approve", "reject", "request-changes"].includes(decision)) {
        return error(client, "bad_decision", "decision \u53EA\u80FD\u662F approve\u3001reject \u6216 request-changes", msg.type, { clientSeq: msg.clientSeq });
      }
      const approve = decision === "approve";
      const wasCancelled = (store2.getTask(msg.taskId) || {}).status === "cancelled";
      const task = store2.reviewTask(msg.taskId, actor(client), decision, msg.note);
      const notePreview = store2.previewText(msg.note, 120);
      const text = wasCancelled && task.status === "done" ? `\u5F52\u6863\u5DF2\u7EC8\u6B62\u4EFB\u52A1\u300C${task.title}\u300D${notePreview ? "\uFF1A" + notePreview : ""}` : decision === "approve" ? `\u9A8C\u6536\u901A\u8FC7\u300C${task.title}\u300D${notePreview ? "\uFF1A" + notePreview : ""}` : decision === "request-changes" ? `\u8981\u6C42\u4FEE\u6539\u300C${task.title}\u300D${notePreview ? "\uFF1A" + notePreview : ""}` : `\u9000\u56DE\u8FD4\u5DE5\u300C${task.title}\u300D${notePreview ? "\uFF1A" + notePreview : ""}`;
      const assignee = task.assigneeId ? [task.assigneeId] : [];
      store2.pushMessage({
        from: actor(client),
        kind: "task",
        text,
        taskId: task.id,
        ...assignee.length ? { to: assignee, mentions: assignee } : {}
      });
      return {
        id: task.id,
        status: task.status,
        decision,
        rigor: task.rigor || null,
        rigorLabel: task.rigorLabel || store2.taskRigorLabel(task.rigor),
        assigneeId: task.assigneeId || null,
        assigneeName: task.assigneeName || null
      };
    }
    function handleTaskReopen(client, msg) {
      if (!requireRole(client, ["manager", "human"], "\u91CD\u5F00\u4EFB\u52A1")) return;
      if (!requireTaskId(client, msg)) return;
      const task = store2.reopenTask(msg.taskId, actor(client), msg.note);
      const notePreview = store2.previewText(msg.note, 120);
      const assignee = task.assigneeId ? [task.assigneeId] : [];
      store2.pushMessage({
        from: actor(client),
        kind: "task",
        text: `\u91CD\u5F00\u4EFB\u52A1\u300C${task.title}\u300D${task.assigneeName ? `\u2192 @${task.assigneeName}` : "\uFF08\u5F85\u91CD\u65B0\u6307\u6D3E\uFF09"}${notePreview ? "\uFF1A" + notePreview : ""}`,
        taskId: task.id,
        ...assignee.length ? { to: assignee, mentions: assignee } : {}
      });
      return { id: task.id, status: task.status, assigneeName: task.assigneeName || null, assigneeId: task.assigneeId || null };
    }
    function handleTaskCancel(client, msg) {
      if (!requireRole(client, ["manager", "human"], "\u7EC8\u6B62\u4EFB\u52A1")) return;
      if (!requireTaskId(client, msg)) return;
      const task = store2.cancelTask(msg.taskId, actor(client), msg.note);
      const notePreview = store2.previewText(msg.note, 120);
      const assignee = task.assigneeId ? [task.assigneeId] : [];
      store2.pushMessage({
        from: actor(client),
        kind: "task",
        text: `\u7EC8\u6B62\u4EFB\u52A1\u300C${task.title}\u300D${notePreview ? "\uFF1A" + notePreview : ""}`,
        taskId: task.id,
        ...assignee.length ? { to: assignee, mentions: assignee } : {}
      });
      return { id: task.id, status: task.status };
    }
    function handleStatus(client, msg) {
      if (!requireRole(client, ["worker", "manager"], "\u66F4\u65B0\u72B6\u6001")) return;
      store2.setStatus(client.agent, msg.status, msg.detail);
    }
    function handleRename(client, msg) {
      if (!requireRole(client, ["worker", "manager"], "\u6539\u540D")) return;
      const res = store2.renameAgent(client.agent, msg.name);
      client.name = client.agent.name;
      send(client, {
        type: "renamed",
        name: res.name,
        requested: res.requested,
        changed: res.changed,
        previously: res.from,
        renamed: res.name !== res.requested
      });
      if (res.changed) store2.system(`\u6210\u5458\u6539\u540D\uFF1A\u300C${res.from}\u300D\u2192\u300C${res.name}\u300D`);
    }
    function handleNoteAdd(client, msg) {
      if (client.role !== "manager") {
        error(
          client,
          "forbidden",
          "\u53EA\u6709 AI \u7ECF\u7406\u80FD\u5199\u5171\u4EAB\u8BB0\u5F55\uFF1B\u961F\u957F\u53EA\u8BFB\uFF0C\u7528\u65B9\u5411\uFF08directive\uFF09\u6216\u63D0\u95EE\u9A71\u52A8\u7ECF\u7406\u5199\u5165",
          msg.type,
          { clientSeq: msg.clientSeq }
        );
        return;
      }
      const note = store2.addNote({ title: msg.title, body: msg.body, tags: msg.tags, author: actor(client) });
      send(client, { type: "note.created", id: note.id });
    }
    function handleNotePin(client, msg) {
      if (!requireRole(client, ["human", "manager"], "\u7F6E\u9876\u8BB0\u5F55")) return;
      store2.pinNote(msg.noteId, msg.pinned !== false);
    }
    function handleNoteDelete(client, msg) {
      store2.deleteNote(msg.noteId, actor(client));
    }
    function handleStateSave(client) {
      if (!requireRole(client, ["human"], "\u7ACB\u5373\u4FDD\u5B58")) return;
      const meta = persist2.save({ by: actor(client), reason: "manual" });
      send(client, { type: "state.saved", saved: meta });
      return { savedAt: meta.savedAt };
    }
    function handleStateClear(client) {
      if (!requireRole(client, ["human"], "\u6E05\u7A7A\u6570\u636E")) return;
      persist2.remove();
      store2.clearState();
      skillsStore.reset();
      for (const c of clients) {
        if (!c.agent) continue;
        c.agent = null;
        c.kicked = true;
        try {
          if (c.ws.readyState === c.ws.OPEN) {
            send(c, { type: "error", code: "kicked", message: "\u961F\u957F\u6E05\u7A7A\u4E86\u5F53\u524D\u56E2\u961F\u6570\u636E\uFF0C\u4F60\u7684\u8FD9\u6B21\u63A5\u5165\u5DF2\u5931\u6548\u3002\u9700\u8981\u91CD\u65B0\u52A0\u5165\u8BF7\u518D start \u4E00\u6B21\u3002" });
            c.ws.close(4001, "state cleared");
          }
        } catch {
        }
      }
      send(client, { type: "state.cleared" });
      broadcastState(true, true);
      return { cleared: true };
    }
    function handleAgentKick(client, msg) {
      if (!requireRole(client, ["human"], "\u65AD\u5F00\u6210\u5458")) return;
      const agent = store2.state.agents.find((a) => a.id === msg.agentId);
      if (!agent) return error(client, "no_agent", "\u627E\u4E0D\u5230\u8BE5\u6210\u5458");
      let closed = 0;
      for (const c of clients) {
        if (c.agent === agent && c.ws.readyState === c.ws.OPEN) {
          c.kicked = true;
          try {
            send(c, { type: "error", code: "kicked", message: "\u961F\u957F\u65AD\u5F00\u4E86\u4F60\u7684\u8FDE\u63A5\u3002\u4FDD\u6301/\u6062\u590D\u8FDE\u63A5\u8BF7\u7528\u539F token \u91CD\u65B0 hello\u3002" });
            c.ws.close(4001, "kicked by human");
          } catch {
          }
          closed++;
        }
      }
      store2.markOffline(agent);
      agent.archived = true;
      store2.system(`\u961F\u957F\u65AD\u5F00\u4E86 ${agent.name} \u7684\u8FDE\u63A5${closed ? "" : "\uFF08\u5F53\u65F6\u5DF2\u4E0D\u5728\u7EBF\uFF09"}`);
    }
    var handlers = {
      chat: handleChat,
      message: handleChat,
      // 兼容常见误写：message 等同 chat
      directive: handleDirective,
      question: handleQuestion,
      answer: handleAnswer,
      "task.create": handleTaskCreate,
      "task.assign": handleTaskAssign,
      "task.ack": handleTaskAck,
      "task.report": handleTaskReport,
      "task.submit": handleTaskSubmit,
      "task.review.start": handleTaskReviewStart,
      "task.review.result": handleTaskReviewResult,
      "task.verify.result": handleTaskVerifyResult,
      "task.humanApprove": handleTaskHumanApprove,
      "task.human.approve": handleTaskHumanApprove,
      "task.review": handleTaskReview,
      "task.reopen": handleTaskReopen,
      "task.cancel": handleTaskCancel,
      status: handleStatus,
      rename: handleRename,
      "note.add": handleNoteAdd,
      "note.pin": handleNotePin,
      "note.delete": handleNoteDelete,
      "agent.kick": handleAgentKick,
      "state.save": handleStateSave,
      "state.clear": handleStateClear,
      "tools.list": handleToolsList,
      "skills.list": handleSkillsList
    };
    var ALLOWED_TYPES = [...Object.keys(handlers), "hello", "heartbeat", "listening", "state.get"];
    function attach(server2) {
      const wss = new WebSocketServer({ server: server2, path: "/ws" });
      wss.on("error", () => {
      });
      wss.on("connection", (ws2) => {
        const client = { ws: ws2, role: null, name: null, id: null, agent: null, kicked: false, rev: null };
        clients.add(client);
        ws2.on("pong", () => {
          if (client.agent) store2.touch(client.agent);
        });
        ws2.on("message", (raw) => {
          let msg;
          try {
            msg = JSON.parse(raw.toString());
          } catch {
            return error(client, "bad_json", "\u6D88\u606F\u5FC5\u987B\u662F JSON");
          }
          if (!msg || typeof msg.type !== "string") return error(client, "bad_message", "\u7F3A\u5C11 type \u5B57\u6BB5");
          normalizeAliases(msg);
          normalizeChatEnvelope(msg);
          const curSeq = msg.clientSeq;
          client._curSeq = curSeq;
          try {
            if (msg.type === "hello") return onHello(client, msg);
            if (msg.type === "heartbeat" || msg.type === "pong") {
              if (client.agent) store2.touch(client.agent);
              if (curSeq !== void 0) send(client, { type: "ack", clientSeq: curSeq, of: msg.type, ok: true, result: null });
              return;
            }
            if (msg.type === "listening") {
              if (!client.agent) return;
              const was = store2.isListening(client.agent);
              store2.markWait(client.agent);
              const nowTs = Date.now();
              if (!was || nowTs - (client.agent._listenBroadcastAt || 0) > 25e3) {
                client.agent._listenBroadcastAt = nowTs;
                broadcastState();
              }
              if (curSeq !== void 0) send(client, { type: "ack", clientSeq: curSeq, of: msg.type, ok: true, result: null });
              return;
            }
            if (!client.role) return error(client, "not_joined", "\u8BF7\u5148\u53D1\u9001 hello");
            if (msg.type === "state.get") {
              const opts = {};
              if (msg.brief === true || msg.compact === true) opts.brief = true;
              if (msg.section !== void 0 || msg.sections !== void 0) opts.section = msg.section !== void 0 ? msg.section : msg.sections;
              if (msg.messages !== void 0 || msg.limit !== void 0) opts.messages = msg.messages !== void 0 ? msg.messages : msg.limit;
              if (msg.since !== void 0 || msg.sinceSeq !== void 0) opts.since = msg.since !== void 0 ? msg.since : msg.sinceSeq;
              const rawTaskId = msg.taskId !== void 0 ? msg.taskId : msg.task;
              if (rawTaskId !== void 0 && rawTaskId !== null && String(rawTaskId).trim() !== "") {
                const tid = String(rawTaskId).trim();
                if (!store2.getTask(tid)) return error(client, "no_task", "\u627E\u4E0D\u5230\u8BE5\u4EFB\u52A1", msg.type, { clientSeq: curSeq });
                opts.taskId = tid;
              }
              sendFullState(client, null, opts);
              if (curSeq !== void 0) send(client, { type: "ack", clientSeq: curSeq, of: msg.type, ok: true, result: null });
              return;
            }
            const handler = handlers[msg.type];
            if (!handler) {
              return error(client, "unknown_type", `\u672A\u77E5\u6D88\u606F\u7C7B\u578B\uFF1A${msg.type}\uFF08\u53EF\u7528\uFF1A${ALLOWED_TYPES.join(" / ")}\uFF09`, msg.type);
            }
            const result = handler(client, msg);
            if (curSeq !== void 0) {
              send(client, { type: "ack", clientSeq: curSeq, of: msg.type, ok: true, result: result === void 0 ? null : result });
            }
            broadcastState();
          } catch (err) {
            if (err instanceof store2.RuleError) {
              return error(client, err.code, err.message, msg.type, { clientSeq: curSeq });
            }
            console.error("[ws] \u5904\u7406\u6D88\u606F\u5931\u8D25", msg.type, err);
            error(client, "internal", "\u670D\u52A1\u7AEF\u5904\u7406\u5931\u8D25\uFF1A" + err.message, msg.type, { clientSeq: curSeq });
          } finally {
            delete client._curSeq;
          }
        });
        ws2.on("close", () => {
          clients.delete(client);
          if (client.agent) {
            store2.markOffline(client.agent);
            if (!client.kicked) store2.system(`${client.agent.name} \u8FDE\u63A5\u65AD\u5F00\uFF0C\u5DF2\u4ECE\u540D\u518C\u9690\u85CF\uFF08\u5E26 token \u91CD\u8FDE\u53EF\u6062\u590D\u8EAB\u4EFD\uFF09`);
            broadcastState();
          } else if (client.role === "human") {
            broadcastState();
          }
          if (!clients.size) {
            clearTimeout(broadcastTimer);
            broadcastTimer = null;
            lastSnapshot = null;
          }
        });
        ws2.on("error", (err) => console.error("[ws] socket error", err.message));
      });
      const keepalive = setInterval(() => {
        for (const client of clients) {
          try {
            client.ws.ping();
          } catch {
          }
        }
      }, HEARTBEAT_MS);
      wss.on("close", () => clearInterval(keepalive));
      return wss;
    }
    module2.exports = { attach, broadcastState, broadcast, notifySkillsChanged, notifySettingsChanged };
  }
});

// server/index.js
var fs = require("node:fs");
var os = require("node:os");
var path = require("node:path");
var http = require("node:http");
var crypto = require("node:crypto");
var { URL } = require("node:url");
var { spawn } = require("node:child_process");
var ws = require_ws2();
var store = require_store();
var skills = require_skills();
var persist = require_persist();
var RULES = require_rules();
var CAPS = require_capabilities();
var runtime = require_runtime();
var ROOT = runtime.projectRoot;
var PUBLIC = runtime.publicDir;
var HOST = process.env.HOST || "127.0.0.1";
var PREFERRED_PORT = Number(process.env.PORT || process.env.VT_PORT || 0) || 8787;
var runtimeInfo = () => ({
  projectRoot: runtime.projectRoot,
  wsUrl: runtime.wsUrl(),
  httpUrl: runtime.httpUrl()
});
function materializeAgentFiles() {
  let buf = null;
  try {
    buf = fs.readFileSync(runtime.vtSourceFile);
  } catch {
    return [];
  }
  const target = path.join(runtime.vtDir, "vt.js");
  try {
    if (fs.existsSync(target) && fs.readFileSync(target).equals(buf)) return [];
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, buf);
    return [".vt-agent/vt.js"];
  } catch (e) {
    console.error("[agent] \u91CA\u653E\u63A5\u5165\u5668\u5931\u8D25", e.message);
    return [];
  }
}
function readVersion() {
  if (runtime.packaged) {
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(runtime.appDir, "version.json"), "utf8"));
      if (meta && meta.version) return meta.version;
    } catch {
    }
  }
  try {
    return fs.readFileSync(path.join(ROOT, "VERSION"), "utf8").trim();
  } catch {
    return "0.0.0.0";
  }
}
function readUpdateStatus() {
  try {
    return JSON.parse(fs.readFileSync(path.join(runtime.vtDir, "update-status.json"), "utf8"));
  } catch {
    return null;
  }
}
var MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8"
};
function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === "/" || rel === "") rel = "/index.html";
  const file = path.join(PUBLIC, path.normalize(rel).replace(/^([/\\])+/, ""));
  const relCheck = path.relative(PUBLIC, file);
  if (relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
    res.writeHead(403).end("Forbidden");
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("Not found");
      return;
    }
    res.writeHead(200, {
      "content-type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
      "cache-control": "no-store"
    });
    res.end(data);
  });
}
function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) {
        reject(new store.RuleError("too_large", "\u8BF7\u6C42\u4F53\u8FC7\u5927"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new store.RuleError("bad_json", "\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F JSON"));
      }
    });
    req.on("error", reject);
  });
}
var MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
var UPLOAD_DIR = path.join(runtime.vtDir, "uploads");
var IMAGE_TYPES = {
  png: { mime: "image/png" },
  jpg: { mime: "image/jpeg" },
  jpeg: { mime: "image/jpeg" },
  gif: { mime: "image/gif" },
  webp: { mime: "image/webp" }
};
var TEXT_EXTENSIONS = /* @__PURE__ */ new Set([
  "txt",
  "md",
  "markdown",
  "js",
  "mjs",
  "cjs",
  "jsx",
  "ts",
  "tsx",
  "json",
  "jsonl",
  "csv",
  "tsv",
  "log",
  "yaml",
  "yml",
  "ini",
  "conf",
  "cfg",
  "css",
  "scss",
  "less",
  "py",
  "java",
  "c",
  "h",
  "cc",
  "cpp",
  "cxx",
  "hpp",
  "go",
  "rs",
  "sh",
  "bash",
  "bat",
  "cmd",
  "ps1",
  "sql",
  "toml",
  "lock",
  "properties",
  "graphql",
  "gql",
  "proto",
  "rst",
  "tex",
  "srt",
  "vtt",
  "env",
  "gitignore",
  "editorconfig",
  "dockerfile"
]);
var UPLOAD_EXT_PATTERN = [...Object.keys(IMAGE_TYPES), ...TEXT_EXTENSIONS].filter((v, i, arr) => arr.indexOf(v) === i).sort((a, b) => b.length - a.length).map((e) => e.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
var UPLOAD_NAME_RE = new RegExp(
  `^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\.(?:${UPLOAD_EXT_PATTERN})$`
);
var UNSUPPORTED_UPLOAD = {
  ok: false,
  error: "unsupported_type",
  message: "\u4EC5\u652F\u6301 PNG / JPEG / GIF / WebP \u56FE\u7247\u6216 UTF-8 \u7EAF\u6587\u672C\u6587\u4EF6"
};
var TOO_LARGE_UPLOAD = { ok: false, error: "too_large", message: "\u6587\u4EF6\u4E0D\u80FD\u8D85\u8FC7 5MB" };
var TEXT_CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
var HTML_LIKE_START_RE = /^(?:<!--[\s\S]*?-->\s*)*(?:<!doctype\s+html\b|<html\b|<head\b|<body\b|<script\b|<iframe\b|<object\b|<embed\b|<svg\b|<div\b|<style\b|<link\b|<meta\b|<form\b|<img\b)/i;
var XML_SVG_RE = /^(?:<\?xml[\s\S]*?\?>\s*)?<svg\b/i;
var ACTIVE_MARKUP_RE = /<(?:svg|html|script|iframe)(?:\s|>|\/)/i;
function sniffImage(buf) {
  if (buf.length >= 8 && buf[0] === 137 && buf[1] === 80 && buf[2] === 78 && buf[3] === 71 && buf[4] === 13 && buf[5] === 10 && buf[6] === 26 && buf[7] === 10) {
    return { ext: "png", mime: "image/png" };
  }
  if (buf.length >= 3 && buf[0] === 255 && buf[1] === 216 && buf[2] === 255) {
    return { ext: "jpg", mime: "image/jpeg" };
  }
  if (buf.length >= 6) {
    const head6 = buf.subarray(0, 6).toString("latin1");
    if (head6 === "GIF87a" || head6 === "GIF89a") return { ext: "gif", mime: "image/gif" };
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") {
    return { ext: "webp", mime: "image/webp" };
  }
  return buf.length < 12 ? "need_more" : null;
}
function sanitizeFileName(raw) {
  let s = String(raw ?? "");
  s = s.replace(/\\/g, "/").split("/").pop() || "";
  s = s.replace(/[\u0000-\u001F\u007F"]/g, "_").trim();
  if (!s || s === "." || s === "..") return "";
  return s.slice(0, 200);
}
function resolveUploadName(req, url) {
  let raw = url && url.searchParams ? url.searchParams.get("name") : null;
  if (raw === null || raw === void 0 || String(raw).trim() === "") {
    let header = req.headers["x-file-name"];
    if (Array.isArray(header)) header = header[0];
    if (header !== void 0 && header !== null && String(header).trim() !== "") {
      raw = String(header);
      if (/%[0-9a-f]{2}/i.test(raw)) {
        try {
          raw = decodeURIComponent(raw);
        } catch {
        }
      } else if (/[\u0080-\u00ff]/.test(raw)) {
        try {
          const utf = Buffer.from(raw, "latin1").toString("utf8");
          if (!utf.includes("\uFFFD")) raw = utf;
        } catch {
        }
      }
    }
  }
  return sanitizeFileName(raw) || "upload.txt";
}
function safeTextExt(name) {
  const base = String(name || "").toLowerCase();
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 && dot < base.length - 1 ? base.slice(dot + 1) : "";
  return /^[a-z0-9]+$/.test(ext) && TEXT_EXTENSIONS.has(ext) ? ext : "txt";
}
function validateTextFile(buf) {
  if (!buf.length) {
    return { status: 400, payload: { ok: false, error: "empty_body", message: "\u6587\u4EF6\u4E0D\u80FD\u4E3A\u7A7A" } };
  }
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return { status: 415, payload: UNSUPPORTED_UPLOAD };
  }
  if (!text.length) {
    return { status: 400, payload: { ok: false, error: "empty_body", message: "\u6587\u4EF6\u4E0D\u80FD\u4E3A\u7A7A" } };
  }
  if (text.includes("\uFFFD")) return { status: 415, payload: UNSUPPORTED_UPLOAD };
  if (TEXT_CONTROL_RE.test(text)) return { status: 415, payload: UNSUPPORTED_UPLOAD };
  const trimmed = text.replace(/^\uFEFF/, "").trimStart();
  if (HTML_LIKE_START_RE.test(trimmed) || XML_SVG_RE.test(trimmed) || ACTIVE_MARKUP_RE.test(text)) {
    return { status: 415, payload: UNSUPPORTED_UPLOAD };
  }
  return null;
}
function methodNotAllowed(res, allow) {
  res.setHeader("Allow", allow);
  return json(res, 405, { ok: false, error: "method_not_allowed", message: `\u4EC5\u652F\u6301 ${allow}` });
}
var MAX_REJECT_DRAIN_BYTES = 32 * 1024 * 1024;
var REJECT_DRAIN_TIMEOUT_MS = 5e3;
function rejectAndDrain(req, res, status, payload) {
  let settled = false;
  let drained = 0;
  let timer = null;
  const settle = () => {
    if (settled) return;
    settled = true;
    if (timer) clearTimeout(timer);
  };
  const abort = () => {
    if (settled) return;
    settle();
    const sock = res.socket;
    if (sock && !sock.destroyed) sock.destroy();
  };
  json(res, status, payload);
  if (req.readableEnded) return;
  req.on("data", (chunk) => {
    drained += chunk.length;
    if (drained > MAX_REJECT_DRAIN_BYTES) abort();
  });
  req.once("end", settle);
  req.once("error", settle);
  req.once("aborted", settle);
  req.once("close", settle);
  timer = setTimeout(abort, REJECT_DRAIN_TIMEOUT_MS);
  if (timer.unref) timer.unref();
  req.resume();
}
function handleUpload(req, res, url) {
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
    rejectAndDrain(req, res, 413, TOO_LARGE_UPLOAD);
    return;
  }
  const originalName = resolveUploadName(req, url);
  let head = Buffer.alloc(0);
  let total = 0;
  let mode = null;
  let kind = null;
  let textChunks = [];
  let target = null;
  let out = null;
  let done = false;
  const cleanup = () => {
    if (out) {
      try {
        out.destroy();
      } catch {
      }
      out = null;
    }
    if (target) {
      const file = target;
      target = null;
      try {
        fs.unlinkSync(file);
      } catch {
      }
    }
  };
  const fail = (status, payload) => {
    if (done) return;
    done = true;
    cleanup();
    try {
      rejectAndDrain(req, res, status, payload);
    } catch {
    }
  };
  const startImageFile = () => {
    try {
      fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    } catch {
      fail(500, { ok: false, error: "internal", message: "\u65E0\u6CD5\u521B\u5EFA\u9644\u4EF6\u76EE\u5F55" });
      return false;
    }
    target = path.join(UPLOAD_DIR, `${crypto.randomUUID()}.${kind.ext}`);
    out = fs.createWriteStream(target, { flags: "wx" });
    out.on("error", () => fail(500, { ok: false, error: "internal", message: "\u5199\u5165\u9644\u4EF6\u5931\u8D25" }));
    return true;
  };
  const write = (chunk) => {
    if (!out || out.destroyed) return;
    if (out.write(chunk)) return;
    req.pause();
    out.once("drain", () => req.resume());
  };
  const switchToText = () => {
    mode = "text";
    textChunks = [head];
    head = Buffer.alloc(0);
  };
  req.on("data", (chunk) => {
    if (done) return;
    total += chunk.length;
    if (total > MAX_UPLOAD_BYTES) {
      fail(413, TOO_LARGE_UPLOAD);
      return;
    }
    if (mode === "image") {
      write(chunk);
      return;
    }
    if (mode === "text") {
      textChunks.push(chunk);
      return;
    }
    head = Buffer.concat([head, chunk]);
    if (head.length < 12) return;
    const detected = sniffImage(head);
    if (detected && detected !== "need_more") {
      mode = "image";
      kind = detected;
      if (!startImageFile()) return;
      const prefix = head;
      head = Buffer.alloc(0);
      write(prefix);
      return;
    }
    switchToText();
  });
  req.on("end", () => {
    if (done) return;
    if (!mode) {
      if (!total) {
        fail(400, { ok: false, error: "empty_body", message: "\u8BF7\u6C42\u4F53\u4E3A\u7A7A" });
        return;
      }
      const detected = sniffImage(head);
      if (detected && detected !== "need_more") {
        mode = "image";
        kind = detected;
        if (!startImageFile()) return;
        const prefix = head;
        head = Buffer.alloc(0);
        write(prefix);
      } else {
        switchToText();
      }
    }
    if (mode === "image") {
      const finishing = out;
      if (!finishing) {
        fail(500, { ok: false, error: "internal", message: "\u5199\u5165\u9644\u4EF6\u5931\u8D25" });
        return;
      }
      const payload = {
        ok: true,
        kind: "image",
        url: `/api/files/${path.basename(target)}`,
        name: originalName,
        mime: kind.mime,
        size: total
      };
      finishing.end(() => {
        if (done) return;
        done = true;
        out = null;
        target = null;
        json(res, 200, payload);
      });
      return;
    }
    const buf = textChunks.length === 1 ? textChunks[0] : Buffer.concat(textChunks);
    textChunks = [];
    const invalid = validateTextFile(buf);
    if (invalid) {
      fail(invalid.status, invalid.payload);
      return;
    }
    const ext = safeTextExt(originalName);
    const fileName = `${crypto.randomUUID()}.${ext}`;
    const file = path.join(UPLOAD_DIR, fileName);
    target = file;
    fs.promises.mkdir(UPLOAD_DIR, { recursive: true }).then(() => fs.promises.writeFile(file, buf, { flag: "wx" })).then(() => {
      if (done) {
        try {
          fs.unlinkSync(file);
        } catch {
        }
        return;
      }
      done = true;
      target = null;
      json(res, 200, {
        ok: true,
        kind: "text",
        url: `/api/files/${fileName}`,
        name: originalName,
        mime: "text/plain; charset=utf-8",
        size: total
      });
    }).catch(() => {
      if (done) return;
      fail(500, { ok: false, error: "internal", message: "\u5199\u5165\u9644\u4EF6\u5931\u8D25" });
    });
  });
  req.on("error", () => fail(400, { ok: false, error: "bad_request", message: "\u8BF7\u6C42\u8BFB\u53D6\u5931\u8D25" }));
  req.on("aborted", () => {
    if (done) return;
    done = true;
    cleanup();
  });
  res.on("close", () => {
    if (done) return;
    done = true;
    cleanup();
  });
}
function encodeRFC5987(value) {
  return encodeURIComponent(String(value)).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}
function contentDisposition(type, name) {
  const fallback = String(name).replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
  return `${type}; filename="${fallback}"; filename*=UTF-8''${encodeRFC5987(name)}`;
}
function handleFileRequest(req, res, url) {
  if (req.method !== "GET" && req.method !== "HEAD") return methodNotAllowed(res, "GET, HEAD");
  let name;
  try {
    name = decodeURIComponent(url.pathname.slice("/api/files/".length));
  } catch {
    return json(res, 404, { ok: false, error: "not_found" });
  }
  if (!UPLOAD_NAME_RE.test(name)) return json(res, 404, { ok: false, error: "not_found" });
  const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  const imageInfo = IMAGE_TYPES[ext];
  const isText = !imageInfo && TEXT_EXTENSIONS.has(ext);
  if (!imageInfo && !isText) return json(res, 404, { ok: false, error: "not_found" });
  const file = path.join(UPLOAD_DIR, name);
  const rel = path.relative(UPLOAD_DIR, file);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return json(res, 404, { ok: false, error: "not_found" });
  let stat;
  try {
    stat = fs.lstatSync(file);
  } catch {
    return json(res, 404, { ok: false, error: "not_found" });
  }
  if (!stat.isFile()) return json(res, 404, { ok: false, error: "not_found" });
  const headers = {
    "Content-Type": imageInfo ? imageInfo.mime : "text/plain; charset=utf-8",
    "Content-Length": String(stat.size),
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, max-age=31536000, immutable",
    "Content-Disposition": isText ? contentDisposition(url.searchParams.get("download") === "1" ? "attachment" : "inline", name) : `inline; filename="${name}"`
  };
  res.writeHead(200, headers);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  const stream = fs.createReadStream(file);
  stream.on("error", () => {
    if (!res.headersSent) json(res, 500, { ok: false, error: "internal" });
    else res.destroy();
  });
  stream.pipe(res);
}
async function handleApi(req, res, url) {
  const parts = url.pathname.split("/").filter(Boolean);
  if (url.pathname === "/api/upload") {
    if (req.method !== "POST") return methodNotAllowed(res, "POST");
    return handleUpload(req, res, url);
  }
  if (url.pathname.startsWith("/api/files/")) return handleFileRequest(req, res, url);
  if (url.pathname === "/api/settings") {
    if (req.method === "GET") {
      return json(res, 200, { ok: true, ...store.settingsSnapshot() });
    }
    if (req.method === "POST") {
      const body = await readBody(req);
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return json(res, 400, { ok: false, error: "bad_json", message: "\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F JSON \u5BF9\u8C61" });
      }
      const raw = body.taskRigor !== void 0 ? body.taskRigor : body.rigor;
      const settings = store.setTaskRigor(raw);
      ws.notifySettingsChanged(settings);
      return json(res, 200, { ok: true, ...settings });
    }
    return methodNotAllowed(res, "GET, POST");
  }
  if (url.pathname === "/api/skills") {
    if (req.method === "GET") return json(res, 200, { ok: true, skills: skills.getAll() });
    if (req.method === "POST") {
      const body = await readBody(req);
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return json(res, 400, { ok: false, error: "bad_json", message: "\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F JSON \u5BF9\u8C61" });
      }
      const skill = skills.addSkill({
        fileName: body.fileName,
        name: body.name,
        target: body.target,
        content: body.content
      });
      ws.broadcastState();
      ws.notifySkillsChanged("\u65B0\u589E\u6280\u80FD");
      return json(res, 200, { ok: true, skill });
    }
    return methodNotAllowed(res, "GET, POST");
  }
  if (url.pathname.startsWith("/api/skills/")) {
    const skillId = url.pathname.slice("/api/skills/".length);
    if (!/^skill_\d+$/.test(skillId)) return json(res, 404, { ok: false, error: "not_found", message: "\u627E\u4E0D\u5230\u8BE5\u6280\u80FD" });
    if (req.method === "PATCH") {
      const body = await readBody(req);
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return json(res, 400, { ok: false, error: "bad_json", message: "\u8BF7\u6C42\u4F53\u5FC5\u987B\u662F JSON \u5BF9\u8C61" });
      }
      const patch = {};
      for (const key of ["enabled", "target", "name"]) {
        if (Object.prototype.hasOwnProperty.call(body, key)) patch[key] = body[key];
      }
      const skill = skills.updateSkill(skillId, patch);
      ws.broadcastState();
      ws.notifySkillsChanged("\u66F4\u65B0\u6280\u80FD");
      return json(res, 200, { ok: true, skill });
    }
    if (req.method === "DELETE") {
      skills.deleteSkill(skillId);
      ws.broadcastState();
      ws.notifySkillsChanged("\u5220\u9664\u6280\u80FD");
      return json(res, 200, { ok: true });
    }
    return methodNotAllowed(res, "PATCH, DELETE");
  }
  if (req.method === "GET" && url.pathname === "/api/health") {
    const s = store.publicState({ messageLimit: 0 });
    return json(res, 200, {
      ok: true,
      version: readVersion(),
      rulesVersion: RULES.VERSION,
      uptimeMs: Date.now() - s.server.startedAt,
      hasEverConnectedAgent: s.hasEverConnectedAgent === true,
      agents: s.agents.length,
      online: s.agents.filter((a) => a.online).length,
      tasks: s.tasks.length,
      notes: s.notes.length,
      skills: s.skills.length,
      totalMessages: s.totalMessages,
      port: runtime.ctx.port,
      httpUrl: runtime.httpUrl(),
      wsUrl: runtime.wsUrl(),
      projectRoot: runtime.projectRoot,
      packaged: runtime.packaged,
      appDir: runtime.appDir,
      update: readUpdateStatus()
    });
  }
  if (req.method === "POST" && url.pathname === "/api/shutdown") {
    json(res, 200, { ok: true });
    setTimeout(() => shutdown(0), 120);
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/state") {
    const opts = {};
    const full = url.searchParams.get("full") === "1";
    const msgLimit = url.searchParams.get("messages");
    const since = url.searchParams.get("since");
    if (!full) {
      if (msgLimit !== null && Number.isFinite(Number(msgLimit))) opts.messageLimit = Math.max(0, parseInt(msgLimit, 10) || 0);
      if (since !== null && Number.isFinite(Number(since))) opts.sinceSeq = Number(since);
    }
    return json(res, 200, store.publicState(opts));
  }
  if (req.method === "GET" && url.pathname === "/api/messages") {
    const all = store.state.messages;
    const before = url.searchParams.get("before");
    const limit = Math.min(200, Math.max(1, parseInt(url.searchParams.get("limit") || "100", 10) || 100));
    let end = all.length;
    if (before) {
      const idx = all.findIndex((m) => m.id === before);
      if (idx >= 0) end = idx;
    }
    const start = Math.max(0, end - limit);
    return json(res, 200, {
      messages: all.slice(start, end),
      totalMessages: all.length,
      hasMore: start > 0,
      nextBefore: start > 0 && all[start] ? all[start].id : null
    });
  }
  if (req.method === "GET" && url.pathname === "/api/rules")
    return json(res, 200, { version: RULES.VERSION, text: RULES.text(runtimeInfo()) });
  if (req.method === "GET" && url.pathname === "/api/tools")
    return json(res, 200, {
      about: CAPS.about(runtimeInfo()),
      workspace: { root: runtime.projectRoot },
      endpoint: { ws: runtime.wsUrl(), http: runtime.httpUrl(), port: runtime.ctx.port },
      tools: CAPS.TOOLS,
      cards: CAPS.ROLE_CARDS,
      rulesVersion: RULES.VERSION
    });
  if (req.method === "GET" && url.pathname === "/api/save-info") {
    return json(res, 200, {
      saved: persist.meta(),
      autoSaveMs: persist.AUTO_SAVE_MS,
      file: ".vt-agent/state.json"
    });
  }
  return json(res, 404, { ok: false, error: "not_found" });
}
var server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  if (url.pathname.startsWith("/api/")) {
    handleApi(req, res, url).catch((err) => {
      if (err instanceof skills.SkillError) return json(res, err.status, { ok: false, error: err.code, message: err.message });
      if (err instanceof store.RuleError) return json(res, 400, { ok: false, error: err.code, message: err.message });
      console.error("[api] \u5931\u8D25", err);
      json(res, 500, { ok: false, error: "internal" });
    });
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405).end("Method Not Allowed");
    return;
  }
  serveStatic(req, res, url.pathname);
});
ws.attach(server);
function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list || []) {
      if (item.family === "IPv4" && !item.internal) out.push(item.address);
    }
  }
  return out;
}
function tryListen(port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.removeListener("listening", onListening);
      reject(err);
    };
    const onListening = () => {
      server.removeListener("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, HOST);
  });
}
async function listenAuto() {
  for (let port = PREFERRED_PORT; port < PREFERRED_PORT + 200; port += 1) {
    try {
      await tryListen(port);
      return port;
    } catch (err) {
      if (err.code !== "EADDRINUSE" && err.code !== "EACCES") throw err;
    }
  }
  throw new Error(`\u7AEF\u53E3 ${PREFERRED_PORT}~${PREFERRED_PORT + 199} \u90FD\u88AB\u5360\u7528\uFF0C\u53EF\u7528\u73AF\u5883\u53D8\u91CF PORT \u6307\u5B9A\u5176\u4ED6\u7AEF\u53E3`);
}
function writeAppLog(text) {
  try {
    console.log(`[app] ${text}`);
  } catch {
  }
  try {
    fs.mkdirSync(runtime.vtDir, { recursive: true });
    fs.appendFileSync(path.join(runtime.vtDir, "app.log"), `[${(/* @__PURE__ */ new Date()).toISOString()}] ${text}
`, "utf8");
  } catch {
  }
}
var shuttingDown = false;
function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  persist.stopAutoSave();
  try {
    if (store.hasContent()) {
      const saved = persist.save({ reason: "shutdown" });
      if (runtime.packaged) writeAppLog(`\u9000\u51FA\u524D\u4FDD\u5B58 \xB7 ${saved.messageCount} \u6761\u804A\u5929 \xB7 ${saved.taskCount} \u4E2A\u4EFB\u52A1 \xB7 ${saved.noteCount} \u6761\u8BB0\u5F55 \xB7 ${saved.agentCount} \u4F4D\u6210\u5458`);
    }
  } catch (e) {
    console.error("[persist] \u9000\u51FA\u524D\u4FDD\u5B58\u5931\u8D25", e.message);
    if (runtime.packaged) writeAppLog(`\u9000\u51FA\u524D\u4FDD\u5B58\u5931\u8D25\uFF1A${e.message}`);
  }
  try {
    server.close();
  } catch {
  }
  setTimeout(() => process.exit(code), 150);
}
function openBrowserTab(url) {
  try {
    if (process.platform === "win32") {
      spawn("cmd", ["/c", "start", '""', url], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    } else if (process.platform === "darwin") {
      spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
    }
  } catch (e) {
    writeAppLog(`\u6253\u5F00\u9ED8\u8BA4\u6D4F\u89C8\u5668\u5931\u8D25\uFF1A${e.message}`);
  }
}
function writeRuntimeFile(port, version) {
  try {
    fs.mkdirSync(runtime.vtDir, { recursive: true });
    const payload = {
      app: "VirtualTeam",
      version,
      pid: process.pid,
      host: HOST,
      port,
      httpUrl: runtime.httpUrl(),
      wsUrl: runtime.wsUrl(),
      projectRoot: runtime.projectRoot,
      appDir: runtime.appDir,
      startedAt: Date.now()
    };
    fs.writeFileSync(path.join(runtime.vtDir, "runtime.json"), JSON.stringify(payload, null, 2), "utf8");
  } catch (e) {
    console.error("[runtime] \u5199\u5165 .vt-agent/runtime.json \u5931\u8D25", e.message);
  }
}
try {
  skills.init();
} catch (e) {
  console.error("[skills] \u521D\u59CB\u5316\u5931\u8D25\uFF1A" + e.message);
}
var restoredMeta = null;
try {
  const saved = persist.read();
  if (saved) {
    store.loadState(saved);
    restoredMeta = persist.metaOf(saved);
  }
} catch (e) {
  console.error("[persist] \u8BFB\u53D6\u4FDD\u5B58\u72B6\u6001\u5931\u8D25\uFF1A" + e.message);
}
listenAuto().then((port) => {
  runtime.setEndpoint(HOST, port);
  const version = readVersion();
  writeRuntimeFile(port, version);
  const gi = runtime.ensureGitignore();
  const agentFiles = materializeAgentFiles();
  const autoMinutes = Math.max(1, Math.round(persist.AUTO_SAVE_MS / 6e4));
  persist.startAutoSave({
    onSaved: (m) => {
      if (runtime.packaged) {
        writeAppLog(`\u81EA\u52A8\u4FDD\u5B58 \xB7 ${m.messageCount} \u6761\u804A\u5929 \xB7 ${m.taskCount} \u4E2A\u4EFB\u52A1 \xB7 ${m.noteCount} \u6761\u8BB0\u5F55 \xB7 ${m.agentCount} \u4F4D\u6210\u5458`);
      }
    },
    onError: (e) => {
      console.error("[persist] \u81EA\u52A8\u4FDD\u5B58\u5931\u8D25", e.message);
      if (runtime.packaged) writeAppLog(`\u81EA\u52A8\u4FDD\u5B58\u5931\u8D25\uFF1A${e.message}`);
    }
  });
  const lines = [
    "",
    "  \u256D\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u256E",
    `  \u2502  VirtualTeam \xB7 ${version.padEnd(29)} \u2502`,
    "  \u2570\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u256F",
    "",
    `  \u63A7\u5236\u53F0      ${runtime.httpUrl()}`,
    ...HOST === "0.0.0.0" ? lanAddresses().map((ip) => `  \u5C40\u57DF\u7F51      http://${ip}:${port}`) : [],
    `  WebSocket   ${runtime.wsUrl()}`,
    `  \u9879\u76EE\u6839\u76EE\u5F55  ${runtime.projectRoot}`,
    `  \u89C4\u5219\u7248\u672C    ${RULES.VERSION}`,
    `  \u8FD0\u884C\u76EE\u5F55    ${runtime.vtDir}`,
    `  \u4E1A\u52A1\u4EE3\u7801    ${runtime.appDir}${runtime.packaged ? "\uFF08\u53EF\u70ED\u66F4\u65B0\uFF1Aserver.cjs + public/ + vt.js\uFF09" : "\uFF08\u4ED3\u5E93\u6E90\u7801\uFF09"}`,
    `  \u8FD0\u884C\u7AEF\u53E3    ${port}\uFF08\u5DF2\u5199\u5165 .vt-agent/runtime.json\uFF0C\u63A5\u5165\u5668\u91CD\u8FDE\u4F1A\u81EA\u52A8\u8DDF\u968F\uFF09`,
    `  \u4FDD\u5B58\u6587\u4EF6    ${path.relative(runtime.projectRoot, persist.FILE)}\uFF08\u6BCF ${autoMinutes} \u5206\u949F\u81EA\u52A8\u4FDD\u5B58\uFF0C\u53EF\u624B\u52A8\u4FDD\u5B58/\u6E05\u7A7A\uFF1B\u4FDD\u5B58\u5373\u8986\u76D6\uFF09`,
    `  \u4E0A\u6B21\u4FDD\u5B58    ${restoredMeta ? `\u5DF2\u6062\u590D ${restoredMeta.messageCount} \u6761\u804A\u5929\u3001${restoredMeta.taskCount} \u4E2A\u4EFB\u52A1\u3001${restoredMeta.noteCount} \u6761\u8BB0\u5F55\u3001${restoredMeta.agentCount} \u4F4D\u6210\u5458` : "\u6682\u65E0\uFF08\u9996\u6B21\u4FDD\u5B58\u540E\u4E0B\u6B21\u542F\u52A8\u81EA\u52A8\u6062\u590D\uFF09"}`,
    ...runtime.packaged ? [`  Git \u6392\u9664    .gitignore ${gi === "created" ? "\u5DF2\u521B\u5EFA" : gi === "updated" ? "\u5DF2\u66F4\u65B0" : "\u5DF2\u5305\u542B"}\uFF08\u4EC5\u6392\u9664 .vt-agent/\uFF09`] : [],
    `  \u63A5\u5165\u5668      .vt-agent/vt.js${agentFiles.length ? " \u5DF2\u91CA\u653E/\u66F4\u65B0" : " \u5DF2\u5C31\u7EEA"}`,
    "",
    "  \u7B49\u5F85 AI \u8FDE\u63A5\u3002Ctrl+C \u7ED3\u675F\uFF08\u4F1A\u5148\u4FDD\u5B58\u5F53\u524D\u72B6\u6001\u518D\u9000\u51FA\uFF09\uFF1B\u5173\u95ED\u6D4F\u89C8\u5668\u9875\u9762\u4E0D\u4F1A\u505C\u670D\u52A1\u5668",
    ""
  ];
  console.log(lines.join("\n"));
  const upd = readUpdateStatus();
  if (runtime.packaged) {
    writeAppLog(`\u542F\u52A8 ${version} \xB7 ${runtime.httpUrl()} \xB7 \u9879\u76EE\u6839\u76EE\u5F55 ${runtime.projectRoot}${upd && upd.message ? " \xB7 \u66F4\u65B0\uFF1A" + upd.message : ""}`);
  }
  if (runtime.packaged && !process.env.VT_NO_OPEN) {
    openBrowserTab(runtime.httpUrl());
  }
}).catch((err) => {
  console.error("[server] \u542F\u52A8\u5931\u8D25\uFF1A", err.message);
  if (runtime.packaged) writeAppLog(`[server] \u542F\u52A8\u5931\u8D25\uFF1A${err.message}`);
  process.exit(1);
});
process.on("SIGINT", () => {
  console.log("\n[server] \u6536\u5230\u4E2D\u65AD\uFF0C\u4FDD\u5B58\u5F53\u524D\u72B6\u6001\u540E\u9000\u51FA\u3002");
  shutdown(0);
});
process.on("SIGTERM", () => shutdown(0));
