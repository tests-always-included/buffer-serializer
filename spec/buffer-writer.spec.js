"use strict";

const assert = require("node:assert/strict");
const { beforeEach, describe, it } = require("node:test");

describe("BufferWriter", () => {
    var BufferWriter;

    beforeEach(() => {
        BufferWriter = require("../lib/buffer-writer")();
    });
    it("makes an object", () => {
        assert.doesNotThrow(() => {
            new BufferWriter();
        });
    });
    [
        "buffer",
        "double",
        "size",
        "string",
        "toBuffer",
        "uint8",
        "uint16",
        "uint32"
    ].forEach((methodName) => {
        it("exposes the method " + methodName, () => {
            var bw;

            bw = new BufferWriter();
            assert.equal(typeof bw[methodName], "function");
        });
    });
    it("writes a buffer", () => {
        var buff, bw;

        bw = new BufferWriter();
        bw.buffer(Buffer.from("abc"));
        bw.buffer(Buffer.from("defghi"));
        buff = bw.toBuffer();
        assert.ok(buff instanceof Buffer);
        assert.deepEqual(buff.toString("binary"), "abcdefghi");
    });
    it("writes a double", () => {
        var buff, bw;

        bw = new BufferWriter();
        bw.double(0.000030525028705596924);
        bw.double(156842099844.51764);
        buff = bw.toBuffer();
        assert.ok(buff instanceof Buffer);
        assert.deepEqual(buff.toString("hex").toUpperCase(), "3F000100000000004242424242424242");
    });
    it("encodes sizes as different lengths", () => {
        var buff, bw;

        bw = new BufferWriter();
        bw.size(1);
        bw.size(128);  // Lowest number for the next size
        bw.size(16384);  // Lowest number for the next size
        buff = bw.toBuffer();
        assert.ok(buff instanceof Buffer);
        assert.deepEqual(buff.toString("hex").toUpperCase(), "018080C0004000");
    });
    it("errors if the size is negative", () => {
        var bw;

        bw = new BufferWriter();
        assert.throws(() => {
            bw.size(-1);
        });
    });
    it("errors if the size is too large", () => {
        var bw;

        bw = new BufferWriter();
        assert.throws(() => {
            bw.size(0x20000000);
        });
    });
    it("writes strings", () => {
        var buff, bw;

        bw = new BufferWriter();
        bw.string("abcd");
        bw.string("ef");
        buff = bw.toBuffer();
        assert.ok(buff instanceof Buffer);
        assert.equal(buff.toString("binary"), "abcdef");
    });
    it("writes integers", () => {
        var buff, bw;

        bw = new BufferWriter();
        bw.uint8(0x01);
        bw.uint16(0x2345);
        bw.uint32(0x6789ABCD);
        buff = bw.toBuffer();
        assert.ok(buff instanceof Buffer);
        assert.equal(buff.toString("hex").toUpperCase(), "0123456789ABCD");
    });
});
