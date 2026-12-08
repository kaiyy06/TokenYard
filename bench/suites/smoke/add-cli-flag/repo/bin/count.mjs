#!/usr/bin/env node
import { readFileSync } from "node:fs";

const file = process.argv[2];
if (!file) {
  console.error("usage: count.mjs <file>");
  process.exit(2);
}

const text = readFileSync(file, "utf8");
const lines = text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
const words = text.split(/\s+/).filter(Boolean).length;
console.log(`lines: ${lines}`);
console.log(`words: ${words}`);
