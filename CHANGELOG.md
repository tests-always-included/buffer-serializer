Changelog
=========

2026-12-24 - 2.1.0
------------------

* Added the `maxKeys` option, which limits how many keys one object, `Map`, `Set` or sparse array may have. It is off by default. Use it when you read data from others: `new BufferSerializer({ maxKeys: 1000 })`.
* Security: an array with a large `length` no longer reserves memory for its empty slots. A few hundred bytes could crash Node.js. Data with more properties after the `length` of an array, which this library never writes, throws an error.
* The README has better advice for untrusted data. It promised too much about memory.


2026-12-23 - 2.0.0
------------------

Everything written by earlier versions can still be read. The new types use new type codes (`M`, `S`, `j`, `J`, `V`). Earlier versions throw an error for those, so update every reader before writing with this version.

* **Breaking:** things nested more than 1,000 levels deep throw a `RangeError`, both when writing and when reading. Change the limit with `new BufferSerializer({ maxDepth: 5000 })`.
* **Breaking:** `Map`, `Set`, `ArrayBuffer`, `DataView` and typed arrays are preserved. Before, they turned into plain objects and most of them lost their contents. Custom handlers for these types still work and are used first.
* Added support for `BigInt`, which threw an error.


2026-12-23 - 1.3.0
------------------

Everything written by earlier versions can still be read, and values that earlier versions handled correctly are written as the same bytes. Text beyond Latin-1 and dates outside 1970-2106 use new type codes (`U`, `r`, `e`). Earlier versions throw an error for those, so update every reader before writing with this version.

* Security: a `__proto__` property in the data no longer sets the prototype of the result. It becomes a normal property.
* Security: strings, Buffers and custom object names that claim to be longer than the data now throw an error instead of returning less data. `bufferReader.string()` and `bufferReader.buffer()` do the same in custom handlers.
* Property names in the data must be strings or numbers.
* Fixed text with characters above `0xFF`, which was silently damaged. This includes property names and `RegExp` patterns.
* Fixed dates before 1970 and after 2106, which threw an error, and invalid dates, which became 1970.
* Fixed `RegExp` flags `s`, `u`, `y`, `d` and `v`, negative zero, empty slots at the end of arrays, and property names that look like numbers beyond 2^53. All of these were lost or changed.
* `register()` throws when the name could not be read back later.
* Removed the development files from the npm package.


2023-02-27 - 1.2.0
------------------

* Replaced `new Buffer()` with `Buffer.from()` and `Buffer.alloc()`.


2016-12-13 - 1.1.0
------------------

* Changed to use a class instead of a single plain object.  This helps facilitate testing where you may want several serializers with different configurations in your project.


2016-05-05 - 1.0.2
------------------

* Added tests for custom handlers and errors.
* Fixed broken parts for custom handlers.


2016-05-05 - 1.0.1
------------------

* Change serializer to use `O` for objects instead of `o`.
* Update some documentation because of code review.


2016-05-04 - 1.0.0
------------------

* Initial release.
