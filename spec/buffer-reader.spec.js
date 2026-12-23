"use strict";

const assert = require("node:assert/strict");
const { beforeEach, describe, it } = require("node:test");

describe("BufferReader", () => {
    var BufferReader;

    beforeEach(() => {
        BufferReader = require("../lib/buffer-reader")();
    });
    it("exports a class", () => {
        assert.equal(typeof BufferReader, "function");
    });
    [
        "buffer",
        "double",
        "peek",
        "size",
        "skip",
        "string",
        "uint8",
        "uint16",
        "uint32"
    ].forEach((methodName) => {
        it("exposes the method: " + methodName, () => {
            var br;

            assert.doesNotThrow(() => {
                br = new BufferReader(Buffer.alloc(1), 0);
            });
            assert.equal(typeof br[methodName], "function");
        });
    });
    it("reads a buffer", () => {
        var br, buff;

        br = new BufferReader(Buffer.from("abcdefg"), 3);
        buff = br.buffer(2);
        assert.equal(buff.length, 2);
        assert.equal(buff.toString("binary"), "de");
        buff = br.buffer(1);
        assert.equal(buff.length, 1);
        assert.equal(buff.toString("binary"), "f");
    });
    it("reads a double", () => {
        var br, buff;

        buff = Buffer.alloc(16);
        buff.fill(0x42);
        buff[0] = 0x3F;
        buff[1] = 0;
        buff[2] = 1;
        buff[3] = 0;
        buff[4] = 0;
        buff[5] = 0;
        buff[6] = 0;
        buff[7] = 0;
        br = new BufferReader(buff, 0);
        assert.equal(br.double(), 0.000030525028705596924);
        assert.equal(br.double(), 156842099844.51764);
    });
    it("peeks and skips", () => {
        var br;

        br = new BufferReader(Buffer.from("abcd"), 2);
        assert.equal(br.peek(), "c".charCodeAt(0));

        // Pointer does not advance with this method
        assert.equal(br.peek(), "c".charCodeAt(0));

        // Advance pointer
        br.skip();
        assert.equal(br.peek(), "d".charCodeAt(0));

        // Advance pointer beyond end
        br.skip();
        assert.throws(() => {
            br.peek()
        });
    });
    it("reads different sized sizes", () => {
        var br, buff;

        buff = Buffer.alloc(7);
        buff[0] = 0x01;  // 1 byte
        buff[1] = 0x80;
        buff[2] = 0x02;  // 2 bytes
        buff[3] = 0xC0;
        buff[4] = 0x00;
        buff[5] = 0x00;
        buff[6] = 0x04;  // 4 bytes
        br = new BufferReader(buff, 0);
        assert.equal(br.size(), 1);
        assert.equal(br.size(), 2);
        assert.equal(br.size(), 4);
    });
    it("reads a string", () => {
        var br;

        br = new BufferReader(Buffer.from("abcdefghijklm"), 4);
        assert.equal(br.string(5), "efghi");
        assert.equal(br.string(3), "jkl");
    });
    it("reads different sized integers", () => {
        var br, buff;

        buff = Buffer.alloc(7);
        buff[0] = 0x01;  // 1 byte
        buff[1] = 0x80;
        buff[2] = 0x02;  // 2 bytes
        buff[3] = 0xC0;
        buff[4] = 0x00;
        buff[5] = 0x00;
        buff[6] = 0x04;  // 4 bytes
        br = new BufferReader(buff, 0);
        assert.equal(br.uint8(), 1);
        assert.equal(br.uint16(), 0x8002);
        assert.equal(br.uint32(), 0xC0000004);
    });
});
