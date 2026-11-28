// doc.js — 独立文稿解析：按 `---` 分段（一页一段），否则整篇
'use strict';

const fs = require('fs');
const path = require('path');

function parseDoc(file) {
  const raw = fs.readFileSync(file, 'utf8')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n');

  const segments = raw
    .split(/\n[ \t]*---[ \t]*\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    type: 'doc',
    path: file,
    name: path.basename(file),
    segments,
    raw: raw.trim(),
    split: segments.length > 1
  };
}

module.exports = { parseDoc };
