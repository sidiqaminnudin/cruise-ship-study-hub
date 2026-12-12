/* =========================================================
   Zero-Dependency DOCX, PDF & TXT Text Extractors (Node zlib)
   ========================================================= */
const zlib = require('zlib');

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function extractTextFromDocxBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 64) return '';
  let offset = 0;
  const xmlParts = [];
  while (offset + 30 < buf.length) {
    if (buf.readUInt32LE(offset) !== 0x04034b50) { offset++; continue; }
    const bitFlag = buf.readUInt16LE(offset + 6);
    const method = buf.readUInt16LE(offset + 8);
    const compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    if (dataStart > buf.length) break;
    const entryName = buf.subarray(nameStart, nameStart + nameLen).toString('utf8');
    let dataEnd = dataStart + compSize;
    if ((bitFlag & 0x08) && compSize === 0) {
      const nextSig = buf.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), dataStart + 1);
      const centralSig = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), dataStart + 1);
      dataEnd = nextSig !== -1 ? nextSig : (centralSig !== -1 ? centralSig : buf.length);
    }
    if (/^word\/(document|header\d*|footer\d*)\.xml$/i.test(entryName) && dataEnd <= buf.length) {
      try {
        const raw = buf.subarray(dataStart, dataEnd);
        const xmlBuf = method === 0 ? raw : (method === 8 ? zlib.inflateRawSync(raw) : null);
        if (xmlBuf) {
          const text = decodeXmlEntities(
            xmlBuf.toString('utf8')
              .replace(/<\/w:p>/gi, '\n').replace(/<\/w:tr>/gi, '\n')
              .replace(/<w:tab\b[^>]*\/>/gi, '  ').replace(/<w:br\b[^>]*\/>/gi, '\n')
              .replace(/<[^>]+>/g, '')
          );
          if (entryName.toLowerCase() === 'word/document.xml') xmlParts.unshift(text);
          else xmlParts.push(text);
        }
      } catch {}
    }
    offset = Math.max(dataStart + 1, dataEnd);
  }
  return xmlParts.join('\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function decodePdfLiteral(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && i + 1 < s.length) {
      const nx = s[++i];
      if (nx === 'n') out += '\n';
      else if (nx === 'r' || nx === 't') out += ' ';
      else if (/[0-7]/.test(nx)) {
        let oct = nx;
        while (oct.length < 3 && i + 1 < s.length && /[0-7]/.test(s[i + 1])) oct += s[++i];
        out += String.fromCharCode(parseInt(oct, 8));
      } else out += nx;
    } else out += ch;
  }
  return out;
}

function decodePdfHex(hex) {
  const clean = hex.replace(/\s+/g, '');
  if (!clean) return '';
  const buf = Buffer.from(clean.length % 2 ? clean + '0' : clean, 'hex');
  if (buf.length >= 2 && ((buf[0] === 0xfe && buf[1] === 0xff) || buf.includes(0x00))) {
    let u = '';
    for (let i = (buf[0] === 0xfe && buf[1] === 0xff) ? 2 : 0; i + 1 < buf.length; i += 2) {
      const code = buf.readUInt16BE(i);
      if (code >= 32 || code === 10) u += String.fromCharCode(code);
    }
    return u;
  }
  return buf.toString('latin1');
}

function extractTextFromPdfBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 32) return '';
  const raw = buf.toString('latin1');
  const chunks = [];
  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m;
  while ((m = streamRe.exec(raw)) !== null) {
    const body = Buffer.from(m[1], 'latin1');
    let content = '';
    try { content = zlib.inflateSync(body).toString('latin1'); }
    catch { try { content = zlib.inflateRawSync(body).toString('latin1'); } catch { content = m[1]; } }
    if (!/\bBT\b/.test(content)) continue;
    const btRe = /\bBT\b([\s\S]*?)\bET\b/g;
    let bm;
    while ((bm = btRe.exec(content)) !== null) {
      const parts = [];
      const tokenRe = /\[((?:[^\]\\]|\\.)*)\]\s*TJ|\(((?:[^()\\]|\\.)*)\)\s*(?:Tj|'|")|<([0-9A-Fa-f\s]+)>\s*Tj|\b(T\*|Td|TD)\b/g;
      let tm;
      while ((tm = tokenRe.exec(bm[1])) !== null) {
        if (tm[1] !== undefined) {
          const subRe = /\(((?:[^()\\]|\\.)*)\)|<([0-9A-Fa-f\s]+)>|(-?\d+(?:\.\d+)?)/g;
          let sm, p = '';
          while ((sm = subRe.exec(tm[1])) !== null) {
            if (sm[1] !== undefined) p += decodePdfLiteral(sm[1]);
            else if (sm[2] !== undefined) p += decodePdfHex(sm[2]);
            else if (Number(sm[3]) < -180) p += ' ';
          }
          if (p) parts.push(p);
        } else if (tm[2] !== undefined) parts.push(decodePdfLiteral(tm[2]));
        else if (tm[3] !== undefined) parts.push(decodePdfHex(tm[3]));
        else if (tm[4] !== undefined) parts.push('\n');
      }
      const joined = parts.join('').replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\u024F]/g, ' ');
      if (/[A-Za-z]{2,}/.test(joined)) chunks.push(joined);
    }
  }
  return chunks.join('\n').replace(/[ \t]{2,}/g, ' ').replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function extractTextFromFileBuffer(buf, fileName = '', mimeType = '') {
  const lower = `${fileName} ${mimeType}`.toLowerCase();
  if (lower.includes('.docx') || lower.includes('wordprocessingml')) return extractTextFromDocxBuffer(buf);
  if (lower.includes('.pdf') || lower.includes('application/pdf')) return extractTextFromPdfBuffer(buf);
  if (lower.includes('.txt') || lower.includes('text/plain')) return Buffer.isBuffer(buf) ? buf.toString('utf8').trim() : '';
  return '';
}

module.exports = { extractTextFromDocxBuffer, extractTextFromPdfBuffer, extractTextFromFileBuffer };
