"use strict";

/**
 * Serializer - turn things into Buffers
 */

/**
 * @typedef {Object} BufferSerializer~helper
 * @property {Function} checkFn Determines if a value is of this type
 * @property {Function} fromBufferFn
 * @property {string} name Name as it appears in the serialized buffer
 * @property {Function} toBufferFn
 */

module.exports = function (BufferReader, BufferWriter) {
    var binaryTypes, defaultMaxDepth, littleEndian, regExpFlags, wideCharacters;

    // Position in this list is the number that is saved. Only add to the end.
    // Float16Array does not exist in older versions of Node.js.
    binaryTypes = [
        "ArrayBuffer",
        "DataView",
        "Int8Array",
        "Uint8Array",
        "Uint8ClampedArray",
        "Int16Array",
        "Uint16Array",
        "Int32Array",
        "Uint32Array",
        "BigInt64Array",
        "BigUint64Array",
        "Float16Array",
        "Float32Array",
        "Float64Array"
    ];

    defaultMaxDepth = 1000;

    // Typed arrays use the byte order of the computer.
    littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

    // Position in this string is the bit used in the flags bitmask.
    regExpFlags = "gimsuydv";

    // Matches anything that can not be saved as a single byte.
    wideCharacters = /[^\x00-\xFF]/;


    /**
     * Read a property name and its value, then assign it.
     *
     * Plain assignment of `__proto__` would let the data choose the
     * prototype of the result, so that one is defined as a property.
     *
     * @param {BufferSerializer} serializer
     * @param {BufferReader} buffReader
     * @param {(Array|Object)} target
     * @throws {Error} when the property name is not a string nor number
     * @throws {Error} when more properties follow the length of an array
     */
    function fromBufferInternalProperty(serializer, buffReader, target) {
        var key, value;

        key = serializer.fromBufferInternal(buffReader);

        if (typeof key !== "string" && typeof key !== "number") {
            throw new Error("Invalid property name");
        }

        value = serializer.fromBufferInternal(buffReader);

        if (key === "__proto__") {
            Object.defineProperty(target, key, {
                configurable: true,
                enumerable: true,
                value: value,
                writable: true
            });
        } else if (key === "length" && Array.isArray(target)) {
            setLength(target, value);

            // It is always saved as the last one. Changing the length again
            // and again would be slow.
            if (buffReader.peek() !== 0x21) {
                throw new Error("Invalid array");
            }
        } else {
            target[key] = value;
        }
    }


    /**
     * Set the length of an array without reserving memory for the empty
     * slots. V8 does that for lengths up to 2^25, which is 256 MB, but not
     * for an array that had the largest length before.
     *
     * @param {Array} target
     * @param {*} length
     * @throws {Error} when it is not a number
     * @throws {RangeError} when it is not a valid length
     */
    function setLength(target, length) {
        // Converting other values, such as nested arrays, can take minutes.
        if (typeof length !== "number") {
            throw new Error("Invalid array");
        }

        // This makes the array slower to use, so not for a few empty slots.
        if (length > target.length * 2 + 16 && length <= 0xFFFFFFFF) {
            target.length = 0xFFFFFFFF;
        }

        target.length = length;
    }


    /**
     * Goes one level deeper. The level is kept on the reader or writer so
     * that it includes the levels made by custom handlers.
     *
     * @param {BufferSerializer} serializer
     * @param {(BufferReader|BufferWriter)} stream
     * @throws {RangeError} when nested too deeply
     */
    function enter(serializer, stream) {
        if (stream.depth >= serializer.maxDepth) {
            throw new RangeError("Nested more than " + serializer.maxDepth + " levels deep");
        }

        stream.depth += 1;
    }


    /**
     * Checks how many keys one thing has. Looking up keys that were chosen
     * to be slow takes time that grows with the square of their number.
     *
     * @param {BufferSerializer} serializer
     * @param {number} count
     * @throws {RangeError} when there are too many
     */
    function checkKeys(serializer, count) {
        if (count > serializer.maxKeys) {
            throw new RangeError("More than " + serializer.maxKeys + " keys");
        }
    }


    /**
     * Get a limit from the options.
     *
     * @param {Object} [options]
     * @param {string} name
     * @param {number} defaultValue
     * @return {number}
     * @throws {Error} when it is not a whole number nor Infinity
     */
    function getLimit(options, name, defaultValue) {
        var limit;

        limit = options && options[name] !== undefined ? options[name] : defaultValue;

        if (!(limit === Infinity || (Number.isInteger(limit) && limit >= 0))) {
            throw new Error("Invalid " + name + ": " + String(limit));
        }

        return limit;
    }


    /**
     * Changes the bytes of a typed array between the byte order of the
     * computer and little-endian, which is what is saved.
     *
     * @param {Buffer} bytes Changed in place
     * @param {number} [elementSize]
     */
    function fixByteOrder(bytes, elementSize) {
        if (!littleEndian && elementSize > 1) {
            bytes["swap" + elementSize * 8]();
        }
    }


    /**
     * Converts a buffer to a dense array.  This is a list of values
     * and is terminated by "!".
     *
     * @param {BufferSerializer} serializer
     * @param {BufferReader} buffReader
     * @return {Array}
     */
    function fromBufferInternalArrayDense(serializer, buffReader) {
        var result;

        result = [];

        // Read until "!"
        while (buffReader.peek() !== 0x21) {
            result.push(serializer.fromBufferInternal(buffReader));
        }

        // Consume the "!"
        buffReader.skip();

        return result;
    }


    /**
     * Converts a buffer to a sparse array.  This is a list of keys and
     * values, terminated by "!".
     *
     * @param {BufferSerializer} serializer
     * @param {BufferReader} buffReader
     * @return {Array}
     */
    function fromBufferInternalArraySparse(serializer, buffReader) {
        var count, result;

        count = 0;
        result = [];

        // Read until "!"
        while (buffReader.peek() !== 0x21) {
            count += 1;
            checkKeys(serializer, count);
            fromBufferInternalProperty(serializer, buffReader, result);
        }

        // Consume the "!"
        buffReader.skip();

        return result;
    }


    /**
     * Read something that contains other values.
     *
     * @param {BufferSerializer} serializer
     * @param {number} code
     * @param {BufferReader} buffReader
     * @return {*}
     */
    function fromBufferInternalNested(serializer, code, buffReader) {
        switch (code) {
        case 0x41: // A = Array object, sparse
            return fromBufferInternalArraySparse(serializer, buffReader);

        case 0x4D: // M = Map
            return fromBufferInternalObjectMap(serializer, buffReader);

        case 0x53: // S = Set
            return fromBufferInternalObjectSet(serializer, buffReader);

        case 0x5A: // Z = custom object
            return fromBufferInternalObjectHelper(serializer, buffReader);

        case 0x61: // a = Array, dense
            return fromBufferInternalArrayDense(serializer, buffReader);

        default: // O = object, generic
            return fromBufferInternalObjectGeneric(serializer, buffReader);
        }
    }


    /**
     * Convert a buffer into a BigInt.  This is saved as the bytes of the
     * absolute value.
     *
     * @param {BufferReader} buffReader
     * @return {bigint}
     */
    function fromBufferInternalBigInt(buffReader) {
        return BigInt("0x0" + buffReader.buffer(buffReader.size()).toString("hex"));
    }


    /**
     * Convert a buffer into an ArrayBuffer, a typed array or a DataView.
     * Copies the bytes, because typed arrays need them to be aligned.
     *
     * @param {BufferReader} buffReader
     * @return {(ArrayBuffer|Object)}
     * @throws {Error} when the type is not known or the size does not fit
     */
    function fromBufferInternalObjectBinary(buffReader) {
        var bytes, elementSize, name, source, Type, typeCode;

        typeCode = buffReader.uint8();
        name = binaryTypes[typeCode];
        Type = globalThis[name];

        if (!name || !Type) {
            throw new Error("Unsupported binary type: " + (name || typeCode));
        }

        source = buffReader.buffer(buffReader.size());
        elementSize = Type.BYTES_PER_ELEMENT || 1;

        if (source.length % elementSize) {
            throw new Error("Invalid size for " + name + ": " + source.length);
        }

        bytes = Buffer.from(new ArrayBuffer(source.length));
        source.copy(bytes);
        fixByteOrder(bytes, elementSize);

        return name === "ArrayBuffer" ? bytes.buffer : new Type(bytes.buffer);
    }


    /**
     * Convert a buffer into a Date with milliseconds.
     *
     * @param {BufferReader} buffReader
     * @return {Date}
     */
    function fromBufferInternalObjectDateD(buffReader) {
        var date, seconds;

        date = new Date();
        seconds = buffReader.uint32() * 1000;
        date.setTime(seconds + buffReader.uint16());

        return date;
    }


    /**
     * Convert a buffer into a Date without milliseconds.
     *
     * @param {BufferReader} buffReader
     * @return {Date}
     */
    function fromBufferInternalObjectDateT(buffReader) {
        var date;

        date = new Date();
        date.setTime(buffReader.uint32() * 1000);

        return date;
    }


    /**
     * Convert a buffer into an object.  The buffer will have property
     * names and values, repeating, until "!".
     *
     * @param {BufferSerializer} serializer
     * @param {BufferReader} buffReader
     * @return {Object}
     */
    function fromBufferInternalObjectGeneric(serializer, buffReader) {
        var count, result;

        count = 0;
        result = {};

        // Continue until "!"
        while (buffReader.peek() !== 0x21) {
            count += 1;
            checkKeys(serializer, count);
            fromBufferInternalProperty(serializer, buffReader, result);
        }

        // Consume the "!"
        buffReader.skip();

        return result;
    }


    /**
     * Convert a buffer into a custom registered helper object.
     *
     * @param {BufferSerializer} serializer
     * @param {BufferReader} buffReader
     * @return {*}
     * @throws {Error} can not find helper to decode the object.
     */
    function fromBufferInternalObjectHelper(serializer, buffReader) {
        var i, name;

        name = buffReader.string(buffReader.size());

        for (i = 0; i < serializer.helpers.length; i += 1) {
            if (serializer.helpers[i].name == name) {
                return serializer.helpers[i].fromBufferFn(buffReader);
            }
        }

        throw new Error("Serialized data uses custom helper but it is not defined: " + name);
    }


    /**
     * Convert a buffer into a Map.  This is a list of keys and values,
     * terminated by "!".
     *
     * @param {BufferSerializer} serializer
     * @param {BufferReader} buffReader
     * @return {Map}
     */
    function fromBufferInternalObjectMap(serializer, buffReader) {
        var count, key, result;

        count = 0;
        result = new Map();

        // Read until "!"
        while (buffReader.peek() !== 0x21) {
            count += 1;
            checkKeys(serializer, count);
            key = serializer.fromBufferInternal(buffReader);
            result.set(key, serializer.fromBufferInternal(buffReader));
        }

        // Consume the "!"
        buffReader.skip();

        return result;
    }


    /**
     * Convert a buffer into a Set.  This is a list of values, terminated
     * by "!".
     *
     * @param {BufferSerializer} serializer
     * @param {BufferReader} buffReader
     * @return {Set}
     */
    function fromBufferInternalObjectSet(serializer, buffReader) {
        var count, result;

        count = 0;
        result = new Set();

        // Read until "!"
        while (buffReader.peek() !== 0x21) {
            count += 1;
            checkKeys(serializer, count);
            result.add(serializer.fromBufferInternal(buffReader));
        }

        // Consume the "!"
        buffReader.skip();

        return result;
    }


    /**
     * Convert a buffer into a RegExp.  The flags are stored as bit flags
     * after the pattern.
     *
     * @param {string} pattern
     * @param {BufferReader} buffReader
     * @return {RegExp}
     */
    function fromBufferInternalObjectRegExp(pattern, buffReader) {
        var flags, i, patternFlags;

        flags = buffReader.uint8();
        patternFlags = "";

        for (i = 0; i < regExpFlags.length; i += 1) {
            if (flags & (1 << i)) {
                patternFlags += regExpFlags.charAt(i);
            }
        }

        return new RegExp(pattern, patternFlags);
    }


    /**
     * Read a string that is stored as UTF-16LE.
     *
     * @param {BufferReader} buffReader
     * @return {string}
     * @throws {Error} when the size is not a whole number of characters
     */
    function fromBufferInternalStringWide(buffReader) {
        var size;

        size = buffReader.size();

        if (size % 2) {
            throw new Error("Invalid string size: " + size);
        }

        return buffReader.buffer(size).toString("utf16le");
    }


    /**
     * Read the serialized string that holds a RegExp pattern.  Refuses
     * every other type before decoding it, because converting one to a
     * string can be slow and use a lot of memory (huge sparse arrays).
     *
     * @param {BufferReader} buffReader
     * @return {string}
     * @throws {Error} when the pattern is not a string
     */
    function fromBufferInternalPattern(buffReader) {
        switch (buffReader.uint8()) {
        case 0x55: // U = string, UTF-16LE
            return fromBufferInternalStringWide(buffReader);

        case 0x73: // s = string
            return buffReader.string(buffReader.size());
        }

        throw new Error("Invalid RegExp pattern");
    }


    /**
     * Convert an Array into a buffer.  Detects if the array is dense.
     * If dense, use "a" and encode just the values.  If sparse, encode
     * as "A" and encode each key/value.
     *
     * @param {BufferSerializer} serializer
     * @param {Array} thing
     * @param {BufferWriter} buffWriter
     */
    function toBufferInternalArray(serializer, thing, buffWriter) {
        var i, keys, undefCount;

        keys = Object.keys(thing);

        // Quick check for additional properties
        if (keys.length == thing.length) {
            // Check if any values are undefined
            undefCount = 0;

            for (i = 0; i < thing.length; i += 1) {
                if (thing[i] === undefined) {
                    undefCount += 1;
                    i = thing.length;
                }
            }

            if (undefCount == 0) {
                buffWriter.string("a")

                for (i = 0; i < thing.length; i += 1) {
                    serializer.toBufferInternal(thing[i], buffWriter);
                }

                buffWriter.string("!");

                return;
            }
        }

        // sparse array or additional properties
        checkKeys(serializer, keys.length);
        buffWriter.string("A");

        for (i = 0; i < keys.length; i += 1) {
            toBufferInternalKey(serializer, keys[i], buffWriter);
            serializer.toBufferInternal(thing[keys[i]], buffWriter);
        }

        // Empty slots at the end are only known by the length.
        if (thing.length && !Object.prototype.hasOwnProperty.call(thing, thing.length - 1)) {
            checkKeys(serializer, keys.length + 1);
            toBufferInternalKey(serializer, "length", buffWriter);
            serializer.toBufferInternal(thing.length, buffWriter);
        }

        buffWriter.string("!");
    }


    /**
     * Write a BigInt to the buffer.  Uses "j" for positive and "J" for
     * negative numbers.
     *
     * @param {bigint} thing
     * @param {BufferWriter} buffWriter
     */
    function toBufferInternalBigInt(thing, buffWriter) {
        var bytes, hex, negative;

        negative = thing < 0;
        hex = (negative ? -thing : thing).toString(16);
        bytes = Buffer.from(hex.length % 2 ? "0" + hex : hex, "hex");
        buffWriter.uint8(negative ? 0x4A : 0x6A); // J or j
        buffWriter.size(bytes.length);
        buffWriter.buffer(bytes);
    }


    /**
     * Write a boolean to the buffer.
     *
     * @param {boolean} thing
     * @param {BufferWriter} buffWriter
     */
    function toBufferInternalBoolean(thing, buffWriter) {
        if (thing) {
            buffWriter.uint8(0x74); // t
        } else {
            buffWriter.uint8(0x66); // f
        }
    }


    /**
     * Write a key to the buffer.  Keys may be strings or numbers (as in
     * the case of sparse arrays).  Since objects change all properties to
     * strings internally, we can encode ones that look like numbers into
     * just plain numbers, saving bytes.  Numbers that are too large to
     * convert back to the same string are left alone.
     *
     * @param {BufferSerializer} serializer
     * @param {string} thing
     * @param {BufferWriter} buffWriter
     */
    function toBufferInternalKey(serializer, thing, buffWriter) {
        if (/^(0|[1-9][0-9]*)$/.test(thing) && String(+thing) === thing) {
            thing = +thing;
        }

        return serializer.toBufferInternal(thing, buffWriter);
    }


    /**
     * Write a number to a buffer.  Tries to be smart about it and detects
     * all of the following, using the specified prefix:
     *
     *   - negative 8-bit integer, also used for negative zero
     *   i negative 16-bit integer
     *   I negative 32-bit integer
     *   + positive 8-bit integer
     *   p positive 16-bit integer
     *   P positive 32-bit integer
     *   d double
     *
     * @param {number} thing
     * @param {BufferWriter} buffWriter
     */
    function toBufferInternalNumber(thing, buffWriter) {
        var abs;

        if (Math.floor(thing) == thing) {
            // an integer
            if (thing < 0 || Object.is(thing, -0)) {
                // negative integer
                abs = Math.abs(thing);

                if (abs <= 0xFF) {
                    buffWriter.uint8(0x2D); // -
                    buffWriter.uint8(abs);

                    return;
                }

                if (abs <= 0xFFFF) {
                    buffWriter.uint8(0x69);  // i
                    buffWriter.uint16(abs);

                    return;
                }

                if (abs <= 0xFFFFFFFF) {
                    buffWriter.uint8(0x49);  // I
                    buffWriter.uint32(abs);

                    return;
                }
            } else {
                // positive integer
                if (thing <= 0xFF) {
                    buffWriter.uint8(0x2B); // +
                    buffWriter.uint8(thing);

                    return;
                }

                if (thing <= 0xFFFF) {
                    buffWriter.uint8(0x70); // p
                    buffWriter.uint16(thing);

                    return;
                }

                if (thing <= 0xFFFFFFFF) {
                    buffWriter.uint8(0x50); // P
                    buffWriter.uint32(thing);

                    return;
                }
            }
        }

        // Either this is not an integer or it is outside of a 32-bit integer.
        // Store as a double.
        buffWriter.uint8(0x64); // d
        buffWriter.double(thing);
    }


    /**
     * Write an object to a buffer.  This does the detection of object
     * type and chooses the appropriate encoder, passing off the real
     * encoding work to another toBufferInternalObject* function.
     *
     * @param {BufferSerializer} serializer
     * @param {Object} thing
     * @param {BufferWriter} buffWriter
     * @return {Buffer}
     */
    function toBufferInternalObject(serializer, thing, buffWriter) {
        var helper, i, isArray;

        isArray = Array.isArray(thing);

        for (i = 0; i < serializer.helpers.length; i += 1) {
            helper = serializer.helpers[i];

            if (!isArray && helper.checkFn(thing)) {
                enter(serializer, buffWriter);

                try {
                    buffWriter.uint8(0x5A); // Z
                    buffWriter.size(helper.name.length);
                    buffWriter.string(helper.name);
                    helper.toBufferFn(thing, buffWriter);
                } finally {
                    buffWriter.depth -= 1;
                }

                return;
            }
        }

        if (thing instanceof Buffer) {
            return toBufferInternalObjectBuffer(thing, buffWriter);
        }

        if (thing instanceof Date) {
            return toBufferInternalObjectDate(thing, buffWriter);
        }

        if (thing instanceof RegExp) {
            return toBufferInternalObjectRegExp(thing, buffWriter);
        }

        if (thing instanceof ArrayBuffer || ArrayBuffer.isView(thing)) {
            return toBufferInternalObjectBinary(thing, buffWriter);
        }

        enter(serializer, buffWriter);

        try {
            if (isArray) {
                toBufferInternalArray(serializer, thing, buffWriter);
            } else if (thing instanceof Map) {
                toBufferInternalObjectMap(serializer, thing, buffWriter);
            } else if (thing instanceof Set) {
                toBufferInternalObjectSet(serializer, thing, buffWriter);
            } else {
                toBufferInternalObjectGeneric(serializer, thing, buffWriter);
            }
        } finally {
            buffWriter.depth -= 1;
        }
    }


    /**
     * Writes an ArrayBuffer, a typed array or a DataView to the buffer.
     *
     * @param {(ArrayBuffer|Object)} thing
     * @param {BufferWriter} buffWriter
     * @throws {Error} when the type is not known
     */
    function toBufferInternalObjectBinary(thing, buffWriter) {
        var bytes, name, typeCode;

        // This is the name of the built-in class, even for a subclass.
        if (thing instanceof ArrayBuffer) {
            name = "ArrayBuffer";
            bytes = Buffer.from(thing);
        } else {
            name = thing instanceof DataView ? "DataView" : thing[Symbol.toStringTag];
            bytes = Buffer.from(thing.buffer, thing.byteOffset, thing.byteLength);
        }

        typeCode = binaryTypes.indexOf(name);

        if (typeCode === -1) {
            throw new Error("Invalid type: " + name);
        }

        // Copy, so later changes do not matter and the original is not
        // changed by fixing the byte order.
        bytes = Buffer.from(bytes);
        fixByteOrder(bytes, thing.BYTES_PER_ELEMENT);
        buffWriter.uint8(0x56); // V
        buffWriter.uint8(typeCode);
        buffWriter.size(bytes.length);
        buffWriter.buffer(bytes);
    }


    /**
     * Writes a Buffer object to the buffer.
     *
     * @param {Buffer} thing
     * @param {BufferWriter} buffWriter
     */
    function toBufferInternalObjectBuffer(thing, buffWriter) {
        buffWriter.uint8(0x42); // B
        buffWriter.size(thing.length);
        buffWriter.buffer(thing);
    }


    /**
     * Writes a Date object to the buffer.  Attempts to be smart and
     * decides to use "D" if there are milliseconds and "T" if there
     * are not.  Dates that do not fit (before 1970, after early 2106 or
     * invalid) are saved with "e" as a double.
     *
     * @param {Date} thing
     * @param {BufferWriter} buffWriter
     */
    function toBufferInternalObjectDate(thing, buffWriter) {
        var ms, seconds, time;

        time = thing.getTime();
        ms = time % 1000;
        seconds = Math.floor(time / 1000);

        if (!(seconds >= 0 && seconds <= 0xFFFFFFFF)) {
            buffWriter.uint8(0x65); // e
            buffWriter.double(time);
        } else if (ms) {
            buffWriter.uint8(0x44); // D
            buffWriter.uint32(seconds);
            buffWriter.uint16(ms);
        } else {
            buffWriter.uint8(0x54); // T
            buffWriter.uint32(seconds);
        }
    }


    /**
     * Writes a plain object to the buffer.  Writes keys and values,
     * then "!" to signify the end.
     *
     * @param {BufferSerializer} serializer
     * @param {Buffer} thing
     * @param {BufferWriter} buffWriter
     */
    function toBufferInternalObjectGeneric(serializer, thing, buffWriter) {
        var i, keys;

        keys = Object.keys(thing);
        checkKeys(serializer, keys.length);
        buffWriter.string("O");

        for (i = 0; i < keys.length; i += 1) {
            toBufferInternalKey(serializer, keys[i], buffWriter);
            serializer.toBufferInternal(thing[keys[i]], buffWriter);
        }

        buffWriter.string("!");
    }


    /**
     * Writes a Map to the buffer.  Writes keys and values, then "!" to
     * signify the end.
     *
     * @param {BufferSerializer} serializer
     * @param {Map} thing
     * @param {BufferWriter} buffWriter
     */
    function toBufferInternalObjectMap(serializer, thing, buffWriter) {
        var count;

        count = 0;
        buffWriter.string("M");

        for (const entry of thing) {
            count += 1;
            checkKeys(serializer, count);
            serializer.toBufferInternal(entry[0], buffWriter);
            serializer.toBufferInternal(entry[1], buffWriter);
        }

        buffWriter.string("!");
    }


    /**
     * Writes a Set to the buffer.  Writes the values, then "!" to signify
     * the end.
     *
     * @param {BufferSerializer} serializer
     * @param {Set} thing
     * @param {BufferWriter} buffWriter
     */
    function toBufferInternalObjectSet(serializer, thing, buffWriter) {
        var count;

        count = 0;
        buffWriter.string("S");

        for (const value of thing) {
            count += 1;
            checkKeys(serializer, count);
            serializer.toBufferInternal(value, buffWriter);
        }

        buffWriter.string("!");
    }


    /**
     * Writes a RegExp object to the buffer.  Stores the pattern as a
     * string and the modifiers as bit flags.
     *
     * @param {Buffer} thing
     * @param {BufferWriter} buffWriter
     */
    function toBufferInternalObjectRegExp(thing, buffWriter) {
        var flags, i;

        if (wideCharacters.test(thing.source)) {
            buffWriter.uint8(0x72); // r
            toBufferInternalString(thing.source, buffWriter);
        } else {
            buffWriter.uint8(0x52); // R
            buffWriter.size(thing.source.length);
            buffWriter.string(thing.source);
        }

        flags = 0;

        for (i = 0; i < regExpFlags.length; i += 1) {
            if (thing.flags.indexOf(regExpFlags.charAt(i)) !== -1) {
                flags += 1 << i;
            }
        }

        buffWriter.uint8(flags);
    }


    /**
     * Writes a string to the buffer.  Uses one byte per character when
     * possible, otherwise UTF-16LE, which preserves every string exactly.
     *
     * @param {string} thing
     * @param {BufferWriter} buffWriter
     */
    function toBufferInternalString(thing, buffWriter) {
        if (wideCharacters.test(thing)) {
            buffWriter.uint8(0x55); // U
            buffWriter.size(thing.length * 2);
            buffWriter.buffer(Buffer.from(thing, "utf16le"));

            return;
        }

        buffWriter.uint8(0x73); // s
        buffWriter.size(thing.length);
        buffWriter.string(thing);
    }

    class BufferSerializer {
        /**
         * Creates a new buffer serializer instance.
         *
         * @param {Object} [options]
         * @param {number} [options.maxDepth=1000] How deep things may be
         * nested when reading and writing. Use Infinity for no limit.
         * @param {number} [options.maxKeys=Infinity] How many keys one
         * object, map, set or sparse array may have when reading and writing.
         * @throws {Error} when a limit is not a whole number nor Infinity
         */
        constructor(options) {
            this.helpers = [];
            this.maxDepth = getLimit(options, "maxDepth", defaultMaxDepth);
            this.maxKeys = getLimit(options, "maxKeys", Infinity);
        }


        /**
         * Deserialize a buffer.  Double checks the version before calling
         * the fromBufferInternal* methods.
         *
         * @param {Buffer} buff
         * @param {number} [offset=0]
         * @return {*}
         * @throws {Error} invalid version stored in the buffer
         */
        fromBuffer(buff, offset) {
            var buffReader;

            offset = offset || 0;

            // Only version 0 is supported
            if (buff[offset] !== 0x00) {
                throw new Error("Invalid version identifier");
            }

            buffReader = new BufferReader(buff, offset + 1);

            return this.fromBufferInternal(buffReader);
        }


        /**
         * Deserialize a buffer after the version checks were performed.
         * Reads the stored type code (single byte).  From there it either
         * decodes the information directly or else it passes control to
         * another function.
         *
         * @param {BufferReader} buffReader
         * @return {*}
         * @throws {Error} invalid type code
         */
        fromBufferInternal(buffReader) {
            var code;

            code = buffReader.uint8();

            switch (code) {
            // 0x21 is a marker for ending objects and arrays

            case 0x2B: // + = positive 8-bit integer
                return buffReader.uint8();

            case 0x2D: // - = negative 8-bit integer
                return - buffReader.uint8();

            case 0x42: // B = Buffer object
                return buffReader.buffer(buffReader.size());

            case 0x44: // D = Date object with milliseconds
                return fromBufferInternalObjectDateD(buffReader);

            case 0x49: // I = negative 32-bit integer
                return - buffReader.uint32();

            case 0x4A: // J = negative BigInt
                return - fromBufferInternalBigInt(buffReader);

            case 0x50: // P = positive 32-bit integer
                return buffReader.uint32();

            case 0x52: // R = RegExp
                return fromBufferInternalObjectRegExp(buffReader.string(buffReader.size()), buffReader);

            case 0x54: // T = Date object without milliseconds
                return fromBufferInternalObjectDateT(buffReader);

            case 0x55: // U = string, UTF-16LE
                return fromBufferInternalStringWide(buffReader);

            case 0x56: // V = ArrayBuffer, typed array or DataView
                return fromBufferInternalObjectBinary(buffReader);

            case 0x41: // A = Array object, sparse
            case 0x4D: // M = Map
            case 0x4F: // O = object, generic
            case 0x53: // S = Set
            case 0x5A: // Z = custom object
            case 0x61: // a = Array, dense
                enter(this, buffReader);

                try {
                    return fromBufferInternalNested(this, code, buffReader);
                } finally {
                    buffReader.depth -= 1;
                }

            case 0x64: // d = 8-byte double
                return buffReader.double();

            case 0x65: // e = Date object as a double
                return new Date(buffReader.double());

            case 0x66: // f = false
                return false;

            case 0x69: // i = negative 16-bit integer
                return - buffReader.uint16();

            case 0x6A: // j = positive BigInt
                return fromBufferInternalBigInt(buffReader);

            case 0x6e: // n = null
                return null;

            case 0x70: // p = positive 16-bit integer
                return buffReader.uint16();

            case 0x72: // r = RegExp, pattern is a serialized string
                return fromBufferInternalObjectRegExp(fromBufferInternalPattern(buffReader), buffReader);

            case 0x73: // s = string
                return buffReader.string(buffReader.size());

            case 0x74: // t = true
                return true;
            }

            throw new Error("Unable to deserialize string, unknown code: " + code);
        }


        /**
         * Register a custom object type for serialization.
         *
         * @param {string} name Shorter names mean smaller serialized buffers.
         *   Limited to characters up to 0xFF.
         * @param {Function(obj)} checkFn Returns true if obj is the one you want.
         * @param {Function(obj,BufferWriter)} toBufferFn Write to the BufferWriter
         * @param {Function(BufferReader)} fromBufferFn Change buffer back to object
         * @throws {Error} when the name can not be saved and read back
         */
        register(name, checkFn, toBufferFn, fromBufferFn) {
            if (typeof name !== "string" || wideCharacters.test(name)) {
                throw new Error("Invalid name for a custom helper");
            }

            this.helpers.push({
                checkFn: checkFn,
                fromBufferFn: fromBufferFn,
                name: name,
                toBufferFn: toBufferFn
            });
        }


        /**
         * Convert something to a buffer.  Creates the new BufferWriter and
         * kicks off the internal functions.
         *
         * @param {*} thing
         * @return {Buffer}
         */
        toBuffer(thing) {
            var buffWriter;

            buffWriter = new BufferWriter();
            buffWriter.uint8(0);
            this.toBufferInternal(thing, buffWriter);

            return buffWriter.toBuffer();
        }


        /**
         * Convert something to a buffer, writing it using the passed
         * BufferWriter instance.
         *
         * @param {*} thing
         * @param {BufferWriter} buffWriter
         * @throws {Error} when encountering an invalid type
         */
        toBufferInternal(thing, buffWriter) {
            var type;

            type = typeof thing;

            if (type === "object") {
                if (!thing) {
                    // thing is a null
                    return buffWriter.uint8(0x6e); // n
                }

                return toBufferInternalObject(this, thing, buffWriter);
            }

            if (type === "string") {
                // Does not need the serializer
                return toBufferInternalString(thing, buffWriter);
            }

            if (type === "number") {
                // Does not need the serializer
                return toBufferInternalNumber(thing, buffWriter);
            }

            if (type === "boolean") {
                // Does not need the serializer
                return toBufferInternalBoolean(thing, buffWriter);
            }

            if (type === "bigint") {
                // Does not need the serializer
                return toBufferInternalBigInt(thing, buffWriter);
            }

            throw new Error("Invalid type: " + type)
        }
    }

    return BufferSerializer;
}
