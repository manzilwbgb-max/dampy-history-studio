// Print-wrap PDF staleness guards and streaming binary workspace backup/restore (DAMPY_BIN_BACKUP_V1).
// Uses bounded 384 KiB slices and pure-JS streaming CRC-32 / SHA-256 so large projects never call
// file.arrayBuffer() on the whole archive or require monolithic Base64 copies.
(function (root) {
  'use strict';

  const SCHEMA = 'DAMPY_BIN_BACKUP_V1';
  const VERSION = 1;
  const WORKSPACE_KIND = 'dampy-workspace-binary-backup';
  const MANIFEST_PATH = '00_MANIFEST.json';
  const WORKSPACE_PATH = 'workspace.json';
  const CHUNK_BYTES = 384 * 1024;
  const MAX_WRAP_BYTES = 45 * 1024 * 1024;
  const MAX_ARCHIVE_BYTES = 384 * 1024 * 1024;
  const MAX_JSON_BYTES = 24 * 1024 * 1024;
  const MAX_MANIFEST_BYTES = 1024 * 1024;
  const MAX_CD_BYTES = 4 * 1024 * 1024;
  const MAX_ENTRIES = 450;
  const MAX_ZIP32 = 0xFFFFFF00;

  const UTF8_ENC = new TextEncoder();
  const UTF8_DEC = new TextDecoder('utf-8', { fatal: true });

  const CRC_TABLE = (() => {
    const tbl = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      tbl[i] = c >>> 0;
    }
    return tbl;
  })();

  function createCrc32() {
    let crc = 0xFFFFFFFF;
    return {
      update(bytes) {
        for (let i = 0; i < bytes.length; i++) {
          crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
        }
      },
      digest() {
        return (crc ^ 0xFFFFFFFF) >>> 0;
      }
    };
  }

  function hex32(val) {
    return (val >>> 0).toString(16).padStart(8, '0');
  }

  // Compact FIPS 180-4 streaming SHA-256 so large blobs hash in O(1) memory with cancel checks.
  const SHA_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]);

  function createSha256() {
    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const block = new Uint8Array(64);
    const w = new Uint32Array(64);
    let blockLen = 0;
    let totalBytes = 0;

    function compress(buf, off) {
      for (let i = 0; i < 16; i++) {
        const j = off + i * 4;
        w[i] = ((buf[j] << 24) | (buf[j + 1] << 16) | (buf[j + 2] << 8) | buf[j + 3]) >>> 0;
      }
      for (let i = 16; i < 64; i++) {
        const x = w[i - 15], y = w[i - 2];
        const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
        const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const ch = (e & f) ^ ((~e) & g);
        const t1 = (h + S1 + ch + SHA_K[i] + w[i]) >>> 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }

    return {
      update(bytes) {
        let pos = 0;
        totalBytes += bytes.length;
        if (blockLen > 0) {
          const take = Math.min(64 - blockLen, bytes.length);
          block.set(bytes.subarray(0, take), blockLen);
          blockLen += take;
          pos += take;
          if (blockLen === 64) {
            compress(block, 0);
            blockLen = 0;
          }
        }
        while (pos + 64 <= bytes.length) {
          compress(bytes, pos);
          pos += 64;
        }
        if (pos < bytes.length) {
          block.set(bytes.subarray(pos), 0);
          blockLen = bytes.length - pos;
        }
      },
      digestHex() {
        const bitLen = totalBytes * 8;
        const hi = Math.floor(bitLen / 0x100000000) >>> 0;
        const lo = bitLen >>> 0;
        block[blockLen++] = 0x80;
        if (blockLen > 56) {
          block.fill(0, blockLen, 64);
          compress(block, 0);
          blockLen = 0;
        }
        block.fill(0, blockLen, 56);
        const dv = new DataView(block.buffer, block.byteOffset, 64);
        dv.setUint32(56, hi, false);
        dv.setUint32(60, lo, false);
        compress(block, 0);
        return [h0, h1, h2, h3, h4, h5, h6, h7].map(hex32).join('');
      }
    };
  }

  function sha256Bytes(bytes) {
    const h = createSha256();
    h.update(bytes);
    return h.digestHex();
  }

  function sha256Utf8(text) {
    return sha256Bytes(UTF8_ENC.encode(String(text || '')));
  }

  function abortError(msg) {
    const e = new Error(msg || 'Operation cancelled.');
    e.name = 'AbortError';
    return e;
  }

  function checkAbort(signal, msg) {
    if (signal && signal.aborted) throw abortError(msg);
  }

  function safeEntryPath(name) {
    if (typeof name !== 'string' || !name || name.length > 240) return false;
    if (name.startsWith('/') || name.endsWith('/') || /[\\:\x00-\x1f\x7f]/.test(name)) return false;
    const parts = name.split('/');
    for (const seg of parts) {
      if (!seg || seg === '.' || seg === '..') return false;
    }
    return true;
  }

  function isPdfEnvelope(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length < 64) return false;
    // Require %PDF- at offset 0 and %%EOF near EOF.
    if (bytes[0] !== 0x25 || bytes[1] !== 0x50 || bytes[2] !== 0x44 || bytes[3] !== 0x46 || bytes[4] !== 0x2D) return false;
    const tailStart = Math.max(0, bytes.length - 2048);
    let tail = '';
    for (let i = tailStart; i < bytes.length; i++) tail += String.fromCharCode(bytes[i]);
    return tail.includes('%%EOF');
  }

  function computeWrapContext(p, manuscriptSha256) {
    const rawPages = Number(p && p.pages);
    const pages = Number.isFinite(rawPages) && rawPages > 0 ? Math.ceil(rawPages / 2) * 2 : 0;
    return {
      manuscriptSha256: String(manuscriptSha256 || ''),
      rawPages: Number.isFinite(rawPages) ? rawPages : 0,
      pages,
      trimW: Number(p && p.trimW) || 6,
      trimH: Number(p && p.trimH) || 9,
      interior: String((p && p.interior) || ''),
      editionLayout: String((p && p.editionLayout) || 'standard'),
      hcW: Number(p && p.hcW) || 0,
      hcH: Number(p && p.hcH) || 0
    };
  }

  function evaluateWrapStaleness(kind, wrap, ctx) {
    if (!wrap || typeof wrap !== 'object') return { stale: false, reasons: [] };
    const reasons = [];
    if (!ctx || typeof ctx !== 'object') return { stale: true, reasons: ['print settings unavailable'] };
    if (typeof wrap.manuscriptSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(wrap.manuscriptSha256)) {
      reasons.push('missing manuscript checksum');
    } else if (wrap.manuscriptSha256 !== ctx.manuscriptSha256) {
      reasons.push('manuscript changed');
    }
    const wPages = Number(wrap.pages);
    const wRaw = Number(wrap.rawPages);
    const wBoundRaw = Number(wrap.boundRawPages);
    if (!Number.isFinite(wPages) || wPages <= 0) {
      reasons.push('missing page count');
    } else if (Number.isFinite(wBoundRaw) && wBoundRaw > 0) {
      if (wBoundRaw !== ctx.rawPages) {
        reasons.push('page count changed (' + wBoundRaw + ' \u2192 ' + ctx.rawPages + ')');
      }
    } else if (wPages !== ctx.pages || (Number.isFinite(wRaw) && wRaw !== ctx.rawPages)) {
      const fromP = Number.isFinite(wRaw) && wRaw > 0 ? wRaw : wPages;
      const toP = ctx.rawPages > 0 ? ctx.rawPages : ctx.pages;
      reasons.push('page count changed (' + fromP + ' \u2192 ' + toP + ')');
    }
    if (Math.abs(Number(wrap.trimW) - ctx.trimW) > 1e-4 || Math.abs(Number(wrap.trimH) - ctx.trimH) > 1e-4) {
      reasons.push('trim size changed');
    }
    if (String(wrap.interior || '') !== ctx.interior) {
      reasons.push('interior paper changed (' + (wrap.interior || 'unknown') + ' \u2192 ' + (ctx.interior || 'unknown') + ')');
    }
    if (String(wrap.editionLayout || 'standard') !== ctx.editionLayout) {
      reasons.push('edition layout changed (' + (wrap.editionLayout || 'standard') + ' \u2192 ' + ctx.editionLayout + ')');
    }
    if (kind === 'hardcover') {
      if (Math.abs(Number(wrap.hcW) - ctx.hcW) > 1e-4 || Math.abs(Number(wrap.hcH) - ctx.hcH) > 1e-4) {
        reasons.push('hardcover dimensions changed (' + Number(wrap.hcW || 0).toFixed(3) + '\u00d7' + Number(wrap.hcH || 0).toFixed(3) + ' \u2192 ' + Number(ctx.hcW || 0).toFixed(3) + '\u00d7' + Number(ctx.hcH || 0).toFixed(3) + ' in)');
      }
    }
    return { stale: reasons.length > 0, reasons };
  }

  function concatU8(parts) {
    const total = parts.reduce((n, p) => n + p.length, 0);
    const out = new Uint8Array(total);
    let pos = 0;
    for (const p of parts) { out.set(p, pos); pos += p.length; }
    return out;
  }

  function readSlice(blob, start, end) {
    return blob.slice(start, end).arrayBuffer().then(buf => new Uint8Array(buf));
  }

  // Buffered writer emitting slices strictly <= chunkBytes so DampyAndroid.appendFile stays bounded.
  function createChunkedWriter(onWriteChunk, chunkBytes, signal) {
    let pending = new Uint8Array(0);
    let written = 0;
    async function emit(data) {
      if (!data.length) return;
      checkAbort(signal, 'Backup cancelled.');
      let pos = 0;
      if (pending.length > 0) {
        const take = Math.min(chunkBytes - pending.length, data.length);
        const merged = new Uint8Array(pending.length + take);
        merged.set(pending, 0);
        merged.set(data.subarray(0, take), pending.length);
        pending = merged;
        pos += take;
        if (pending.length === chunkBytes) {
          await onWriteChunk(pending);
          written += pending.length;
          pending = new Uint8Array(0);
        }
      }
      while (pos + chunkBytes <= data.length) {
        checkAbort(signal, 'Backup cancelled.');
        const slice = data.subarray(pos, pos + chunkBytes);
        await onWriteChunk(slice);
        written += slice.length;
        pos += chunkBytes;
      }
      if (pos < data.length) {
        pending = data.slice(pos);
      }
    }
    async function flush() {
      if (pending.length > 0) {
        checkAbort(signal, 'Backup cancelled.');
        await onWriteChunk(pending);
        written += pending.length;
        pending = new Uint8Array(0);
      }
      return written;
    }
    return { emit, flush, size: () => written + pending.length };
  }

  function buildLocalHeader(nameBytes, crc, size) {
    const lh = new ArrayBuffer(30);
    const lv = new DataView(lh);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc >>> 0, true);
    lv.setUint32(18, size >>> 0, true);
    lv.setUint32(22, size >>> 0, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    return new Uint8Array(lh);
  }

  function buildCentralHeader(nameBytes, crc, size, offset) {
    const ch = new ArrayBuffer(46);
    const cv = new DataView(ch);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc >>> 0, true);
    cv.setUint32(20, size >>> 0, true);
    cv.setUint32(24, size >>> 0, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset >>> 0, true);
    return new Uint8Array(ch);
  }

  function buildEocd(entryCount, cdSize, cdOffset) {
    const eocd = new ArrayBuffer(22);
    const ev = new DataView(eocd);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entryCount, true);
    ev.setUint16(10, entryCount, true);
    ev.setUint32(12, cdSize >>> 0, true);
    ev.setUint32(16, cdOffset >>> 0, true);
    ev.setUint16(20, 0, true);
    return new Uint8Array(eocd);
  }

  async function hashBlobSliced(blob, chunkBytes, signal, onChunk) {
    const crc = createCrc32();
    const sha = createSha256();
    let total = 0;
    for (let pos = 0; pos < blob.size; pos += chunkBytes) {
      checkAbort(signal, 'Backup cancelled.');
      const end = Math.min(blob.size, pos + chunkBytes);
      const part = await readSlice(blob, pos, end);
      crc.update(part);
      sha.update(part);
      total += part.length;
      if (onChunk) onChunk(part.length, total);
    }
    return { crc: crc.digest(), sha256: sha.digestHex(), bytes: total };
  }

  /**
   * Streams a standard STORE .zip backup (DAMPY_BIN_BACKUP_V1) through onWriteChunk in <= chunkBytes slices.
   * Each entry is hashed via bounded slices before emitting its header so local headers carry exact CRC & size.
   */
  async function exportStreamingBackup(opts) {
    const {
      workspace,
      assets = [],
      createdAt = new Date().toISOString(),
      onWriteChunk,
      onProgress,
      signal,
      chunkBytes = CHUNK_BYTES,
      maxArchiveBytes = MAX_ARCHIVE_BYTES
    } = opts || {};
    if (typeof onWriteChunk !== 'function') throw new Error('Missing backup stream writer.');
    if (!workspace || typeof workspace !== 'object') throw new Error('Missing workspace metadata.');
    if (!Array.isArray(assets)) throw new Error('Invalid backup asset list.');
    if (assets.length + 2 > MAX_ENTRIES) throw new Error('Backup exceeds the maximum entry count.');

    const workspaceJsonBytes = UTF8_ENC.encode(JSON.stringify(workspace));
    if (workspaceJsonBytes.length > MAX_JSON_BYTES) throw new Error('Workspace metadata exceeds the 24 MB limit.');
    const workspaceBlob = new (root.Blob || Blob)([workspaceJsonBytes], { type: 'application/json' });

    const seen = new Set([MANIFEST_PATH, WORKSPACE_PATH]);
    const allEntries = [{ path: WORKSPACE_PATH, role: 'workspace', mime: 'application/json', blob: workspaceBlob }];
    let estBytes = workspaceBlob.size;
    for (const asset of assets) {
      if (!asset || !safeEntryPath(asset.path) || seen.has(asset.path)) {
        throw new Error('Invalid or duplicate backup entry path: ' + String(asset?.path || ''));
      }
      if (!asset.blob || typeof asset.blob.slice !== 'function' || typeof asset.blob.size !== 'number' || asset.blob.size <= 0) {
        throw new Error('Missing or empty backup asset: ' + asset.path);
      }
      seen.add(asset.path);
      estBytes += asset.blob.size;
      if (estBytes > maxArchiveBytes) {
        throw new Error('Backup exceeds the ' + Math.round(maxArchiveBytes / 1048576) + ' MB streaming archive limit.');
      }
      allEntries.push(asset);
    }

    const totalPayloadBytes = estBytes;
    const writer = createChunkedWriter(onWriteChunk, chunkBytes, signal);
    const centralParts = [];
    const manifestEntries = [];
    let offset = 0;
    let payloadDone = 0;

    for (let i = 0; i < allEntries.length; i++) {
      checkAbort(signal, 'Backup cancelled.');
      const item = allEntries[i];
      const nameBytes = UTF8_ENC.encode(item.path);
      const hashed = await hashBlobSliced(item.blob, chunkBytes, signal);
      if (hashed.bytes !== item.blob.size || hashed.bytes <= 0) {
        throw new Error('Asset size changed while preparing backup: ' + item.path);
      }
      if (offset + 30 + nameBytes.length + hashed.bytes > MAX_ZIP32 || offset + 30 + nameBytes.length + hashed.bytes > maxArchiveBytes) {
        throw new Error('Backup archive exceeds the size limit.');
      }
      await writer.emit(buildLocalHeader(nameBytes, hashed.crc, hashed.bytes));
      await writer.emit(nameBytes);
      for (let pos = 0; pos < item.blob.size; pos += chunkBytes) {
        checkAbort(signal, 'Backup cancelled.');
        const part = await readSlice(item.blob, pos, Math.min(item.blob.size, pos + chunkBytes));
        await writer.emit(part);
        payloadDone += part.length;
        if (onProgress) {
          onProgress({
            step: i + 1,
            totalSteps: allEntries.length + 1,
            entry: item.path,
            bytesDone: payloadDone,
            totalBytes: totalPayloadBytes,
            percent: totalPayloadBytes ? Math.min(99, Math.floor((payloadDone / totalPayloadBytes) * 100)) : 50
          });
        }
      }
      centralParts.push(buildCentralHeader(nameBytes, hashed.crc, hashed.bytes, offset), nameBytes);
      offset += 30 + nameBytes.length + hashed.bytes;
      manifestEntries.push({
        path: item.path,
        role: String(item.role || 'asset'),
        mime: String(item.mime || 'application/octet-stream'),
        bytes: hashed.bytes,
        sha256: hashed.sha256,
        crc32: hex32(hashed.crc)
      });
    }

    checkAbort(signal, 'Backup cancelled.');
    const manifest = {
      app: 'DAMPY History Studio',
      schema: SCHEMA,
      version: VERSION,
      createdAt,
      entries: manifestEntries
    };
    const manifestBytes = UTF8_ENC.encode(JSON.stringify(manifest, null, 2));
    if (manifestBytes.length > MAX_MANIFEST_BYTES) throw new Error('Backup manifest exceeds the size limit.');
    const manifestName = UTF8_ENC.encode(MANIFEST_PATH);
    const manifestCrc = createCrc32(); manifestCrc.update(manifestBytes);
    const mCrc = manifestCrc.digest();
    if (offset + 30 + manifestName.length + manifestBytes.length > maxArchiveBytes) {
      throw new Error('Backup archive exceeds the size limit.');
    }
    await writer.emit(buildLocalHeader(manifestName, mCrc, manifestBytes.length));
    await writer.emit(manifestName);
    await writer.emit(manifestBytes);
    centralParts.push(buildCentralHeader(manifestName, mCrc, manifestBytes.length, offset), manifestName);
    offset += 30 + manifestName.length + manifestBytes.length;

    const cdBytes = concatU8(centralParts);
    if (offset + cdBytes.length + 22 > maxArchiveBytes || offset + cdBytes.length + 22 > MAX_ZIP32) {
      throw new Error('Backup archive exceeds the size limit.');
    }
    await writer.emit(cdBytes);
    await writer.emit(buildEocd(allEntries.length + 1, cdBytes.length, offset));
    const archiveBytes = await writer.flush();
    if (onProgress) {
      onProgress({
        step: allEntries.length + 1,
        totalSteps: allEntries.length + 1,
        entry: MANIFEST_PATH,
        bytesDone: totalPayloadBytes,
        totalBytes: totalPayloadBytes,
        percent: 100
      });
    }
    return { bytes: archiveBytes, entryCount: allEntries.length + 1, manifest };
  }

  function parseEocd(tail, tailStart, fileSize) {
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 0x05 && tail[i + 3] === 0x06) {
        const dv = new DataView(tail.buffer, tail.byteOffset + i, 22);
        const diskNo = dv.getUint16(4, true);
        const cdDisk = dv.getUint16(6, true);
        const diskEntries = dv.getUint16(8, true);
        const totalEntries = dv.getUint16(10, true);
        const cdSize = dv.getUint32(12, true);
        const cdOffset = dv.getUint32(16, true);
        const commentLen = dv.getUint16(20, true);
        const eocdOffset = tailStart + i;
        if (eocdOffset + 22 + commentLen !== fileSize) continue;
        if (diskNo !== 0 || cdDisk !== 0 || diskEntries !== totalEntries) {
          throw new Error('Multi-disk backup archives are not supported.');
        }
        if (totalEntries === 0xFFFF || cdSize === 0xFFFFFFFF || cdOffset === 0xFFFFFFFF) {
          throw new Error('ZIP64 backup archives are not supported.');
        }
        if (totalEntries < 2 || totalEntries > MAX_ENTRIES) {
          throw new Error('Backup entry count is outside safe limits.');
        }
        if (cdSize > MAX_CD_BYTES || cdOffset + cdSize !== eocdOffset) {
          throw new Error('Backup directory is damaged or truncated.');
        }
        return { totalEntries, cdSize, cdOffset, eocdOffset };
      }
    }
    throw new Error('This file is not a valid DAMPY binary backup ZIP.');
  }

  function parseCentralDirectory(cdBytes, totalEntries, cdOffset) {
    const entries = [];
    const seen = new Set();
    let pos = 0;
    for (let i = 0; i < totalEntries; i++) {
      if (pos + 46 > cdBytes.length) throw new Error('Backup directory is truncated.');
      const dv = new DataView(cdBytes.buffer, cdBytes.byteOffset + pos, 46);
      if (dv.getUint32(0, true) !== 0x02014b50) throw new Error('Backup directory entry is damaged.');
      const flags = dv.getUint16(8, true);
      const method = dv.getUint16(10, true);
      const crc = dv.getUint32(16, true);
      const compSize = dv.getUint32(20, true);
      const size = dv.getUint32(24, true);
      const nameLen = dv.getUint16(28, true);
      const extraLen = dv.getUint16(30, true);
      const commentLen = dv.getUint16(32, true);
      const localOffset = dv.getUint32(42, true);
      if (flags & 1) throw new Error('Encrypted backup archives are not supported.');
      if ((flags & ~0x0800) !== 0) throw new Error('Unsupported ZIP flags in backup archive.');
      if (method !== 0) throw new Error('Backup archive must use uncompressed STORE entries.');
      if (compSize !== size) throw new Error('Backup entry size mismatch in directory.');
      if (pos + 46 + nameLen + extraLen + commentLen > cdBytes.length) {
        throw new Error('Backup directory entry extends past directory end.');
      }
      let name;
      try { name = UTF8_DEC.decode(cdBytes.subarray(pos + 46, pos + 46 + nameLen)); }
      catch { throw new Error('Backup contains an invalid UTF-8 entry name.'); }
      if (!safeEntryPath(name)) throw new Error('Backup contains an unsafe entry path.');
      if (seen.has(name)) throw new Error('Backup contains duplicate entry path: ' + name);
      if (localOffset + 30 > cdOffset) throw new Error('Backup entry offset is out of range.');
      seen.add(name);
      entries.push({ path: name, flags, method, crc, size, localOffset, nameLen });
      pos += 46 + nameLen + extraLen + commentLen;
    }
    if (pos !== cdBytes.length) throw new Error('Backup directory has unexpected trailing bytes.');
    return entries;
  }

  /**
   * Streams and verifies a DAMPY_BIN_BACKUP_V1 archive using file.slice() ONLY (never file.arrayBuffer()).
   * Verifies EOCD, Central Directory, Local File Headers, entry bounds, non-overlap, CRC-32, SHA-256,
   * and manifest completeness before returning a handle whose readAssetBlob() re-verifies slices on apply.
   */
  async function inspectStreamingBackup(file, opts) {
    const { signal, onProgress, onValidateAsset, chunkBytes = CHUNK_BYTES, maxArchiveBytes = MAX_ARCHIVE_BYTES } = opts || {};
    checkAbort(signal, 'Restore cancelled.');
    if (!file || typeof file.slice !== 'function' || typeof file.size !== 'number') {
      throw new Error('Choose a valid backup archive file.');
    }
    if (file.size < 22) throw new Error('This file is too small to be a DAMPY binary backup.');
    if (file.size > maxArchiveBytes) {
      throw new Error('This backup exceeds the ' + Math.round(maxArchiveBytes / 1048576) + ' MB streaming archive limit.');
    }

    const tailLen = Math.min(file.size, 65557);
    const tailStart = file.size - tailLen;
    const tail = await readSlice(file, tailStart, file.size);
    const eocd = parseEocd(tail, tailStart, file.size);
    const cdBytes = await readSlice(file, eocd.cdOffset, eocd.cdOffset + eocd.cdSize);
    const entries = parseCentralDirectory(cdBytes, eocd.totalEntries, eocd.cdOffset);

    // Verify local headers and non-overlapping physical order.
    entries.sort((a, b) => a.localOffset - b.localOffset);
    let cursor = 0;
    let totalPayload = 0;
    for (const entry of entries) {
      checkAbort(signal, 'Restore cancelled.');
      if (entry.localOffset < cursor) throw new Error('Backup archive contains overlapping entries.');
      const lfh = await readSlice(file, entry.localOffset, entry.localOffset + 30);
      const lv = new DataView(lfh.buffer, lfh.byteOffset, 30);
      if (lv.getUint32(0, true) !== 0x04034b50) throw new Error('Backup local header is damaged for ' + entry.path);
      const lFlags = lv.getUint16(6, true);
      const lMethod = lv.getUint16(8, true);
      const lCrc = lv.getUint32(14, true);
      const lComp = lv.getUint32(18, true);
      const lSize = lv.getUint32(22, true);
      const lNameLen = lv.getUint16(26, true);
      const lExtraLen = lv.getUint16(28, true);
      if (lFlags !== entry.flags || lMethod !== 0 || lCrc !== entry.crc || lComp !== entry.size || lSize !== entry.size || lNameLen !== entry.nameLen) {
        throw new Error('Backup header mismatch for ' + entry.path);
      }
      const nameStart = entry.localOffset + 30;
      const dataStart = nameStart + lNameLen + lExtraLen;
      const dataEnd = dataStart + entry.size;
      if (dataEnd > eocd.cdOffset) throw new Error('Backup entry is truncated: ' + entry.path);
      let lName;
      try { lName = UTF8_DEC.decode(await readSlice(file, nameStart, nameStart + lNameLen)); }
      catch { throw new Error('Backup local entry name is invalid UTF-8.'); }
      if (lName !== entry.path) throw new Error('Backup local entry name does not match directory.');
      entry.dataStart = dataStart;
      entry.dataEnd = dataEnd;
      cursor = dataEnd;
      totalPayload += entry.size;
    }

    const byPath = new Map(entries.map(e => [e.path, e]));
    if (!byPath.has(MANIFEST_PATH) || !byPath.has(WORKSPACE_PATH)) {
      throw new Error('Backup is missing required manifest or workspace metadata.');
    }
    const manifestZip = byPath.get(MANIFEST_PATH);
    const workspaceZip = byPath.get(WORKSPACE_PATH);
    if (manifestZip.size <= 0 || manifestZip.size > MAX_MANIFEST_BYTES) {
      throw new Error('Backup manifest size is out of bounds.');
    }
    if (workspaceZip.size <= 0 || workspaceZip.size > MAX_JSON_BYTES) {
      throw new Error('Backup workspace metadata size is out of bounds.');
    }

    // Stream-verify CRC-32 and SHA-256 of EVERY entry in bounded slices.
    let bytesDone = 0;
    const computed = new Map();
    const textPayloads = new Map();
    for (let i = 0; i < entries.length; i++) {
      checkAbort(signal, 'Restore cancelled.');
      const entry = entries[i];
      const crc = createCrc32();
      const sha = createSha256();
      const captureText = entry.path === MANIFEST_PATH || entry.path === WORKSPACE_PATH;
      if (!captureText && entry.size > MAX_WRAP_BYTES) {
        throw new Error('Backup asset exceeds the 45 MB per-file limit: ' + entry.path);
      }
      const textParts = captureText ? [] : null;
      const validateParts = (!captureText && typeof onValidateAsset === 'function') ? [] : null;
      let readCount = 0;
      for (let pos = entry.dataStart; pos < entry.dataEnd; pos += chunkBytes) {
        checkAbort(signal, 'Restore cancelled.');
        const part = await readSlice(file, pos, Math.min(entry.dataEnd, pos + chunkBytes));
        crc.update(part);
        sha.update(part);
        readCount += part.length;
        bytesDone += part.length;
        if (textParts) textParts.push(part);
        if (validateParts) validateParts.push(part);
        if (onProgress) {
          onProgress({
            step: i + 1,
            totalSteps: entries.length,
            entry: entry.path,
            bytesDone,
            totalBytes: totalPayload,
            percent: totalPayload ? Math.min(100, Math.floor((bytesDone / totalPayload) * 100)) : 50
          });
        }
      }
      const cVal = crc.digest();
      if (readCount !== entry.size || cVal !== entry.crc) {
        throw new Error('Checksum mismatch (CRC-32) in ' + entry.path + '. File may be corrupted.');
      }
      const shaHex = sha.digestHex();
      computed.set(entry.path, { bytes: readCount, sha256: shaHex, crc32: hex32(cVal) });
      if (textParts) textPayloads.set(entry.path, concatU8(textParts));
      if (validateParts) {
        const raw = concatU8(validateParts);
        await onValidateAsset(entry.path, raw, shaHex);
      }
    }

    let manifest, workspace;
    try { manifest = JSON.parse(UTF8_DEC.decode(textPayloads.get(MANIFEST_PATH))); }
    catch { throw new Error('Backup manifest is not valid JSON.'); }
    try { workspace = JSON.parse(UTF8_DEC.decode(textPayloads.get(WORKSPACE_PATH))); }
    catch { throw new Error('Backup workspace metadata is not valid JSON.'); }

    if (!manifest || typeof manifest !== 'object' || manifest.schema !== SCHEMA || manifest.version !== VERSION || !Array.isArray(manifest.entries)) {
      throw new Error('This file is not a supported DAMPY_BIN_BACKUP_V1 archive.');
    }
    const manifestMap = new Map();
    for (const me of manifest.entries) {
      if (!me || typeof me !== 'object' || !safeEntryPath(me.path) || manifestMap.has(me.path)) {
        throw new Error('Backup manifest contains an invalid or duplicate entry.');
      }
      if (!Number.isInteger(me.bytes) || me.bytes < 0 || typeof me.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(me.sha256)) {
        throw new Error('Backup manifest entry is missing valid size or SHA-256: ' + me.path);
      }
      if (me.crc32 !== undefined && (typeof me.crc32 !== 'string' || !/^[0-9a-f]{8}$/.test(me.crc32))) {
        throw new Error('Backup manifest entry has an invalid CRC-32: ' + me.path);
      }
      manifestMap.set(me.path, me);
    }
    if (manifestMap.size !== entries.length - 1) {
      throw new Error('Backup manifest does not match the archive contents.');
    }
    for (const entry of entries) {
      if (entry.path === MANIFEST_PATH) continue;
      const me = manifestMap.get(entry.path);
      const calc = computed.get(entry.path);
      if (!me || !calc) throw new Error('Archive entry missing from manifest: ' + entry.path);
      if (me.bytes !== calc.bytes || me.sha256 !== calc.sha256 || (me.crc32 && me.crc32 !== calc.crc32)) {
        throw new Error('Integrity check failed (SHA-256) for ' + entry.path + '. File may be corrupted.');
      }
    }

    async function readAssetBlob(entryPath, readSignal) {
      const zip = byPath.get(entryPath);
      const me = manifestMap.get(entryPath);
      if (!zip || !me) throw new Error('Missing asset in backup archive: ' + entryPath);
      const crc = createCrc32();
      const sha = createSha256();
      const parts = [];
      let total = 0;
      for (let pos = zip.dataStart; pos < zip.dataEnd; pos += chunkBytes) {
        checkAbort(readSignal, 'Restore cancelled.');
        const part = await readSlice(file, pos, Math.min(zip.dataEnd, pos + chunkBytes));
        crc.update(part);
        sha.update(part);
        parts.push(part);
        total += part.length;
      }
      if (total !== me.bytes || crc.digest() !== zip.crc || sha.digestHex() !== me.sha256) {
        throw new Error('Backup file changed or became corrupted while restoring ' + entryPath + '.');
      }
      return new (root.Blob || Blob)(parts, { type: me.mime || 'application/octet-stream' });
    }

    return {
      manifest,
      workspace,
      entriesByPath: manifestMap,
      totalBytes: totalPayload,
      readAssetBlob
    };
  }

  const api = {
    SCHEMA,
    VERSION,
    WORKSPACE_KIND,
    MANIFEST_PATH,
    WORKSPACE_PATH,
    CHUNK_BYTES,
    MAX_WRAP_BYTES,
    MAX_ARCHIVE_BYTES,
    MAX_JSON_BYTES,
    MAX_ENTRIES,
    createCrc32,
    createSha256,
    sha256Bytes,
    sha256Utf8,
    safeEntryPath,
    isPdfEnvelope,
    computeWrapContext,
    evaluateWrapStaleness,
    exportStreamingBackup,
    inspectStreamingBackup
  };

  root.DampyWrapBackup = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
