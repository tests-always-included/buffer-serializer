Buffer Serializer
=================

Convert JavaScript values into a compact `Buffer` and back again. It works like JSON, without a schema, and also handles dates, regular expressions, Buffers, typed arrays, `Map`, `Set`, `BigInt`, sparse arrays and your own classes.

[![npm version][npm-badge]][npm-link]
[![Test][test-badge]][test-link]


Usage
-----

    npm install buffer-serializer

```js
const BufferSerializer = require("buffer-serializer");
const serializer = new BufferSerializer();

const buffer = serializer.toBuffer({
    key: "value",
    number: 123.456,
    date: new Date(),
    buffer: Buffer.from("abc")
});

console.log(buffer.toString("hex"));
console.log(serializer.fromBuffer(buffer));
```

There are no dependencies. It is tested on the supported versions of Node.js and works with version 16 and newer.


What Is Supported
-----------------

* `null`, booleans, numbers (including `-0`, `NaN` and infinity), `BigInt`, strings
* Arrays, including sparse arrays and arrays with extra properties
* Plain objects
* `Map` and `Set`
* `ArrayBuffer`, `DataView` and typed arrays, such as `Uint8Array`
* `Buffer`, `Date` and `RegExp` (without `lastIndex`)
* Objects with a [custom handler](#custom-objects)

Some things need care:

* `undefined`, functions and symbols throw an error, even when they are inside an object or array.
* Every other object is saved as a plain object with its own enumerable properties. A `WeakMap` or a `Promise` turns into `{}`, unless you register a handler.
* An object that is referenced twice is written twice.
* Things nested more than 1,000 levels deep throw a `RangeError`. So do circular references. The limit [can be changed](#new-bufferserializeroptions).


Untrusted Data
--------------

`fromBuffer()` throws an error when the data is truncated or malformed. The data can only create the types listed above and objects from the handlers you registered. Before you accept data from others, keep in mind:

* Limit the size of the buffer, to less than you would for JSON. Results can use more than 3,000 times as much memory as the data, so 1 MB may be enough to crash Node.js.
* Check the result. The data may have any shape, use any property name (`__proto__` becomes a normal property) and hold a slow `RegExp` or an array with a huge `length`.
* Creating a large `RegExp` is slow too, before you can check it: up to several minutes for a pattern of 1 MB. Only the size of the buffer limits this.
* Limit the size more strictly if a `Map` or `Set` may have numbers or `BigInt` values as keys. Someone can choose them so that Node.js needs seconds for a few hundred kilobytes. This is also true for `new Set(JSON.parse(text))`. The [`maxKeys`](#new-bufferserializeroptions) option helps: use the largest number of keys that you expect in one object. The time still grows with the size of the buffer. Your own handlers must check the size of what they read before they make a `Map` or `Set` from it.
* Keep the limit for nesting. With a much higher one, the data can use up the call stack, which also throws a `RangeError`.


Custom Objects
--------------

Register a handler to teach the serializer about a class. Handlers are only used for objects that are not arrays, and they are checked before the built-in types.

```js
serializer.register(
    // Name that is stored in the buffer. Shorter is smaller.
    "URL",

    // Return true if this handler should be used.
    (value) => value instanceof URL,

    // Write the object.
    (value, bufferWriter) => {
        serializer.toBufferInternal(value.href, bufferWriter);
    },

    // Read exactly what was written and return the object.
    (bufferReader) => new URL(serializer.fromBufferInternal(bufferReader))
);

const copy = serializer.fromBuffer(serializer.toBuffer(new URL("https://example.com/")));
console.log(copy.host); // example.com
```


API
---

### `new BufferSerializer([options])`

Creates a serializer. Each one has its own set of custom handlers.

* `maxDepth`: how many arrays, objects, maps, sets and custom objects may be inside of each other, when writing and when reading. The default is 1000. Use `Infinity` for no limit.
* `maxKeys`: how many keys one object, `Map` or `Set` may have, when writing and when reading. More throw a `RangeError`. There is no limit by default. It also limits arrays that have empty slots or extra properties: each item and property counts, and empty slots at the end count as one more. Other arrays are not limited. Each object is counted on its own, so also limit the size of the buffer.

### `serializer.toBuffer(value)`

Returns a `Buffer`. Throws an `Error` when the value can not be serialized.

### `serializer.fromBuffer(buffer, [offset = 0])`

Returns the value. Data after the end of the value is ignored. Throws an `Error` when the data is not valid or needs a handler that is not registered.

A `Buffer` in the result shares memory with the buffer you passed. Copy it with `Buffer.from()` if you change either one.

### `serializer.register(name, checkFn, toBufferFn, fromBufferFn)`

Adds a [custom handler](#custom-objects). The name is limited to characters up to `0xFF`.

### `serializer.toBufferInternal(value, bufferWriter)`

Writes a value inside a custom handler.

### `serializer.fromBufferInternal(bufferReader)`

Reads a value inside a custom handler.

### `bufferWriter` and `bufferReader`

For smaller results, handlers can write bytes directly. Both objects have these methods. The writer takes a value and the reader returns it.

* `uint8`, `uint16`, `uint32`, `double`: fixed size numbers, big-endian.
* `size`: a whole number from 0 to 2^29 - 2, stored in 1, 2 or 4 bytes.
* `buffer`, `string`: raw bytes. The length is not stored, so write it first with `size`. The reader needs the length: `bufferReader.string(bufferReader.size())`. Strings are limited to characters up to `0xFF`; use `toBufferInternal()` for other text.


Format
------

A buffer starts with the version, `0x00`, followed by one value. Each value is a type code (one ASCII character) and its data. Numbers are big-endian.

| Code | Type | Data |
|------|------|------|
| `n` `t` `f` | `null`, `true`, `false` | |
| `+` `p` `P` | Positive integer | 8, 16 or 32 bits |
| `-` `i` `I` | Negative integer, `-0` | Absolute value in 8, 16 or 32 bits |
| `d` | Any other number | 64-bit double |
| `s` | String | size, one byte per character (Latin-1) |
| `U` | String with other characters | size in bytes, UTF-16LE |
| `a` | Array | values, `!` |
| `A` | Array, sparse or with extra properties | (property, value) pairs, `!` |
| `O` | Object | (property, value) pairs, `!` |
| `B` | `Buffer` | size, bytes |
| `T` | `Date` in whole seconds | 32 bits, Unix time |
| `D` | `Date` with milliseconds | 32 bits, Unix time; 16 bits, milliseconds |
| `e` | `Date` outside 1970-2106 or invalid | 64-bit double, milliseconds |
| `M` | `Map` | (key, value) pairs, `!` |
| `S` | `Set` | values, `!` |
| `j` `J` | Positive, negative `BigInt` | size, absolute value |
| `V` | `ArrayBuffer`, `DataView` or typed array | 8 bits, kind; size in bytes, bytes |
| `R` | `RegExp` | size, pattern (Latin-1); 8 bits, flags |
| `r` | `RegExp` with other characters | pattern as a string value; 8 bits, flags |
| `Z` | Custom object | size, name (Latin-1); whatever the handler wrote |

Properties are values as well: a string or a number. The flags, starting with the lowest bit, are `g`, `i`, `m`, `s`, `u`, `y`, `d` and `v`.

The bytes of a typed array are little-endian, unlike everything else. The kinds are, starting with 0: `ArrayBuffer`, `DataView`, `Int8Array`, `Uint8Array`, `Uint8ClampedArray`, `Int16Array`, `Uint16Array`, `Int32Array`, `Uint32Array`, `BigInt64Array`, `BigUint64Array`, `Float16Array`, `Float32Array` and `Float64Array`.

A size uses as few bytes as possible:

| Size | Bits |
|------|------|
| 0 - 126 | `0xxxxxxx` |
| 127 - 16,382 | `10xxxxxx xxxxxxxx` |
| 16,383 - 536,870,910 | `110xxxxx xxxxxxxx xxxxxxxx xxxxxxxx` |

Codes `U`, `r` and `e` were added in 1.3.0, and `M`, `S`, `j`, `J` and `V` in 2.0.0. Earlier versions throw an error when they read them.


License
-------

[MIT](LICENSE.md)


[npm-badge]: https://img.shields.io/npm/v/buffer-serializer.svg
[npm-link]: https://www.npmjs.com/package/buffer-serializer
[test-badge]: https://github.com/tests-always-included/buffer-serializer/actions/workflows/test.yml/badge.svg
[test-link]: https://github.com/tests-always-included/buffer-serializer/actions/workflows/test.yml
