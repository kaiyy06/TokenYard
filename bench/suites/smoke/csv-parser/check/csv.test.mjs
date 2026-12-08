import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCsv } from "../src/csv.mjs";

test("simple rows still work", () => {
  assert.deepEqual(parseCsv("a,b\n1,2\n"), [["a", "b"], ["1", "2"]]);
  assert.deepEqual(parseCsv("a;b\n1;2", { delimiter: ";" }), [["a", "b"], ["1", "2"]]);
});

test("quoted fields keep commas, quotes and line breaks", () => {
  const text = 'name,note\r\n"Smith, Jo","said ""hi"""\r\n"Lee","line one\nline two"\r\n';
  assert.deepEqual(parseCsv(text), [
    ["name", "note"],
    ["Smith, Jo", 'said "hi"'],
    ["Lee", "line one\nline two"],
  ]);
});

test("empty fields and a missing final newline", () => {
  assert.deepEqual(parseCsv('a,,c\n"",x,'), [["a", "", "c"], ["", "x", ""]]);
});

test("header mode", () => {
  assert.deepEqual(parseCsv('id,label\r\n1,"a, b"\r\n2,c', { header: true }), [
    { id: "1", label: "a, b" },
    { id: "2", label: "c" },
  ]);
});
