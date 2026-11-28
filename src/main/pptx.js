// pptx.js — 无依赖解析 .pptx 的「幻灯片顺序 / 标题 / 备注」
'use strict';

const fs = require('fs');
const zlib = require('zlib');
const path = require('path');

/* ---------------- 最小 ZIP 读取 ---------------- */

function readZip(buf) {
  let eocd = -1;
  const floor = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= floor; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是有效的 pptx/zip 文件');

  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const entries = new Map();

  for (let i = 0; i < count; i++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const cmtLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    entries.set(name, { method, compSize, localOff });
    off += 46 + nameLen + extraLen + cmtLen;
  }

  return {
    names: () => Array.from(entries.keys()),
    has: (n) => entries.has(n),
    read(n) {
      const e = entries.get(n);
      if (!e) return null;
      const lo = e.localOff;
      if (lo + 30 > buf.length) return null;
      const nameLen = buf.readUInt16LE(lo + 26);
      const extraLen = buf.readUInt16LE(lo + 28);
      const start = lo + 30 + nameLen + extraLen;
      const data = buf.subarray(start, start + e.compSize);
      if (e.method === 0) return data;
      if (e.method === 8) return zlib.inflateRawSync(data);
      return null;
    },
    text(n) {
      const b = this.read(n);
      return b ? b.toString('utf8') : '';
    }
  };
}

/* ---------------- XML 取字 ---------------- */

function unescapeXml(s) {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function runs(frag) {
  const out = [];
  const re = /<a:br\b[^>]*\/>|<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g;
  let m;
  while ((m = re.exec(frag))) out.push(m[1] === undefined ? '\n' : unescapeXml(m[1]));
  return out;
}

function paragraphs(xml) {
  const out = [];
  const re = /<a:p\b[\s\S]*?<\/a:p>/g;
  let m;
  while ((m = re.exec(xml))) {
    const line = runs(m[0]).join('').replace(/\u000b/g, '\n');
    out.push(line);
  }
  return out;
}

function shapes(xml) {
  return xml.match(/<p:sp\b[\s\S]*?<\/p:sp>/g) || [];
}

function phType(shapeXml) {
  const m = shapeXml.match(/<p:ph\b[^>]*\btype="([^"]+)"/);
  return m ? m[1] : null;
}

function shapeText(shapeXml) {
  return paragraphs(shapeXml).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** 取备注正文：优先 body 占位符，退化为全部文字（过滤纯页码） */
function notesText(notesXml) {
  const body = shapes(notesXml).filter((s) => phType(s) === 'body');
  let text = body.map(shapeText).filter(Boolean).join('\n\n').trim();
  if (text) return text;

  const all = paragraphs(notesXml)
    .map((l) => l.trim())
    .filter((l) => l && !/^\d{1,4}$/.test(l));
  return all.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function slideTitle(slideXml) {
  const titled = shapes(slideXml).filter((s) => {
    const t = phType(s);
    return t === 'title' || t === 'ctrTitle';
  });
  let t = titled.map(shapeText).filter(Boolean).join(' ').trim();
  if (t) return t;
  // 退化：取最大字号的第一段
  const m = slideXml.match(/sz="(\d{3,4})"[\s\S]{0,400}?<a:t\b[^>]*>([\s\S]*?)<\/a:t>/);
  return m ? unescapeXml(m[2]).trim() : '';
}

/* ---------------- 关系件 ---------------- */

function relsMap(relsXml) {
  const map = new Map();
  const re = /<Relationship\b[^>]*\bId="([^"]+)"[^>]*\bTarget="([^"]+)"[^>]*\/?>/g;
  let m;
  while ((m = re.exec(relsXml))) map.set(m[1], m[2]);
  return map;
}

function notesRelOfSlide(relsXml) {
  const re = /<Relationship\b[^>]*>/g;
  let m;
  while ((m = re.exec(relsXml))) {
    const tag = m[0];
    if (/\/notesSlide"/.test(tag)) {
      const t = tag.match(/Target="([^"]+)"/);
      if (t) return t[1];
    }
  }
  return null;
}

function normPath(base, target) {
  const p = target.replace(/^\.\//, '');
  return path.posix.normalize(path.posix.join(path.posix.dirname(base), p));
}

/* ---------------- 主解析 ---------------- */

function parsePptx(file) {
  const buf = fs.readFileSync(file);
  const zip = readZip(buf);
  const names = zip.names();

  // 放映顺序：presentation.xml 的 sldIdLst → rels
  const order = [];
  try {
    const pres = zip.text('ppt/presentation.xml');
    const presRels = relsMap(zip.text('ppt/_rels/presentation.xml.rels'));
    const lst = pres.match(/<p:sldIdLst\b[\s\S]*?<\/p:sldIdLst>/);
    if (lst) {
      const re = /<p:sldId\b[^>]*\br:id="([^"]+)"/g;
      let m;
      while ((m = re.exec(lst[0]))) {
        const target = presRels.get(m[1]);
        if (target) {
          const p = normPath('ppt/presentation.xml', target);
          if (zip.has(p)) order.push(p);
        }
      }
    }
  } catch (e) { /* 退化到按编号 */ }

  if (!order.length) {
    names
      .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
      .sort((a, b) => +a.match(/slide(\d+)\.xml/)[1] - +b.match(/slide(\d+)\.xml/)[1])
      .forEach((n) => order.push(n));
  }

  const slides = order.map((slidePath, i) => {
    const slideXml = zip.text(slidePath);
    const relsPath = slidePath.replace(/slides\/([^/]+)$/, 'slides/_rels/$1.rels');
    const relsXml = zip.text(relsPath);
    const rel = notesRelOfSlide(relsXml);
    let notes = '';
    if (rel) {
      const notesPath = normPath(slidePath, rel);
      if (zip.has(notesPath)) notes = notesText(zip.text(notesPath));
    }
    return { no: i + 1, title: slideTitle(slideXml), notes };
  });

  return {
    type: 'pptx',
    path: file,
    name: path.basename(file),
    slides,
    withNotes: slides.filter((s) => s.notes).length
  };
}

module.exports = { parsePptx };
