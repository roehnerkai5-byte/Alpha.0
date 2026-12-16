#!/usr/bin/env node
import { execSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const DIST_DIR = path.join(ROOT_DIR, 'dist');
const ANDROID_WWW_DIR = path.join(ROOT_DIR, 'android-apks', 'app', 'src', 'main', 'assets', 'www');
const AAA_DIR = path.join(ROOT_DIR, 'aaa');
const UPLOADS_APK_DIR = path.join(ROOT_DIR, 'uploads', 'apk');
const SIGNING_DIR = path.join(UPLOADS_APK_DIR, 'signing');
const BUILD_GRADLE_PATH = path.join(ROOT_DIR, 'android-apks', 'app', 'build.gradle');

const TARGETS = [
  {
    target: 'scanner',
    aaaFile: 'LernOS-Scanner.apk',
    minAndroid: 'Android 7.0+',
    label: '$coolZz.HooD Scanner',
  },
  {
    target: 'tablet',
    aaaFile: 'LernOS-Tablet.apk',
    minAndroid: 'Android 7.0+',
    label: '$coolZz.HooD Tablet',
  },
  {
    target: 'handy',
    aaaFile: 'LernOS-Handy.apk',
    minAndroid: 'Android 7.0+',
    label: '$coolZz.HooD Handy',
  },
  {
    target: 'watch',
    aaaFile: 'LernOS-Watch.apk',
    baseFallbackFile: 'LernOS-Scanner.apk',
    minAndroid: 'Android 7.0+',
    label: '$coolZz.HooD Watch',
  },
  {
    target: 'netffly',
    aaaFile: 'netffly.apk',
    minAndroid: 'Android 9.0+',
    label: '$coolZz.HooD Portal',
  },
];

// ==========================================
// 1. CRC32 & ZIP PARSING / REBUILDING HELPERS
// ==========================================

const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function findEocdOffset(buf) {
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (
      buf[i] === 0x50 &&
      buf[i + 1] === 0x4b &&
      buf[i + 2] === 0x05 &&
      buf[i + 3] === 0x06
    ) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) {
        return i;
      }
    }
  }
  throw new Error('Ungültige APK/ZIP-Datei: EOCD-Header nicht gefunden.');
}

function parseZipEntries(buf) {
  const eocdOff = findEocdOffset(buf);
  const totalEntries = buf.readUInt16LE(eocdOff + 10);
  const cdSize = buf.readUInt32LE(eocdOff + 12);
  const cdOffset = buf.readUInt32LE(eocdOff + 16);

  const entries = [];
  let pos = cdOffset;
  for (let i = 0; i < totalEntries && pos < cdOffset + cdSize; i++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error(`Ungültiger Central-Directory-Header bei Offset ${pos}.`);
    }
    const flags = buf.readUInt16LE(pos + 8);
    const method = buf.readUInt16LE(pos + 10);
    const modTime = buf.readUInt16LE(pos + 12);
    const modDate = buf.readUInt16LE(pos + 14);
    const expectedCrc = buf.readUInt32LE(pos + 16);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const externalAttrs = buf.readUInt32LE(pos + 38);
    const localOff = buf.readUInt32LE(pos + 42);

    const name = buf.slice(pos + 46, pos + 46 + nameLen).toString('utf8');

    // Read raw compressed payload from local header
    if (buf.readUInt32LE(localOff) !== 0x04034b50) {
      throw new Error(`Ungültiger Local-File-Header bei Offset ${localOff} (${name}).`);
    }
    const localNameLen = buf.readUInt16LE(localOff + 26);
    const localExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + localNameLen + localExtraLen;
    const rawData = buf.slice(dataStart, dataStart + compSize);

    let uncompressed = null;
    if (method === 0) {
      uncompressed = rawData;
    } else if (method === 8) {
      uncompressed = zlib.inflateRawSync(rawData);
    }

    entries.push({
      name,
      flags,
      method,
      modTime,
      modDate,
      crc: expectedCrc,
      compSize,
      uncompSize,
      externalAttrs,
      rawData,
      uncompressed,
    });

    pos += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}

function walkFiles(dir, baseDir = dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) {
      results.push(...walkFiles(full, baseDir));
    } else if (item.isFile()) {
      const rel = path.relative(baseDir, full).split(path.sep).join('/');
      results.push({ relPath: rel, fullPath: full });
    }
  }
  return results.sort((a, b) => a.relPath.localeCompare(b.relPath));
}

function syncDistToAndroidAssets() {
  if (!fs.existsSync(DIST_DIR)) {
    throw new Error('dist/ Verzeichnis nicht gefunden. Bitte zuerst npm run build ausführen.');
  }
  fs.rmSync(ANDROID_WWW_DIR, { recursive: true, force: true });
  fs.mkdirSync(ANDROID_WWW_DIR, { recursive: true });
  fs.cpSync(DIST_DIR, ANDROID_WWW_DIR, {
    recursive: true,
    filter: (srcPath) => {
      const rel = path.relative(DIST_DIR, srcPath).split(path.sep).join('/');
      if (!rel) return true;
      if (rel === 'aaa' || rel.startsWith('aaa/')) return false;
      if (rel === 'downloads' || rel.startsWith('downloads/')) return false;
      if (rel === 'apk-status.json' || rel === 'README.txt') return false;
      if (rel.toLowerCase().endsWith('.apk')) return false;
      return true;
    },
  });
  const files = walkFiles(ANDROID_WWW_DIR);
  console.log(`Synced ${files.length} Web-Build-Dateien nach android-apks/.../assets/www/`);
  return files;
}

// ==========================================
// 2. ANDROID MANIFEST & SIGNING CREDENTIALS
// ==========================================

function encodeResLengthUtf8(len, twoByte = false) {
  if (!twoByte && len < 0x80) return Buffer.from([len]);
  return Buffer.from([((len >> 8) & 0x7f) | 0x80, len & 0xff]);
}

function decodeResLengthUtf8(buf, pos) {
  const b0 = buf[pos];
  if ((b0 & 0x80) === 0) return [b0, pos + 1];
  const b1 = buf[pos + 1];
  return [((b0 & 0x7f) << 8) | b1, pos + 2];
}

function decodeResLengthUtf16(buf, pos) {
  const v0 = buf.readUInt16LE(pos);
  if ((v0 & 0x8000) === 0) return [v0, pos + 2];
  const v1 = buf.readUInt16LE(pos + 2);
  return [((v0 & 0x7fff) << 16) | v1, pos + 4];
}

function rewriteResStringPool(fileBuf, poolOffset, transformString) {
  const type = fileBuf.readUInt16LE(poolOffset);
  const headerSize = fileBuf.readUInt16LE(poolOffset + 2);
  const oldChunkSize = fileBuf.readUInt32LE(poolOffset + 4);
  if (type !== 0x0001) {
    throw new Error(`Unerwarteter ResStringPool Chunk-Typ 0x${type.toString(16)}`);
  }
  const stringCount = fileBuf.readUInt32LE(poolOffset + 8);
  const styleCount = fileBuf.readUInt32LE(poolOffset + 12);
  const flags = fileBuf.readUInt32LE(poolOffset + 16);
  const stringsStart = fileBuf.readUInt32LE(poolOffset + 20);
  if (styleCount !== 0) {
    throw new Error('ResStringPool mit Styles wird hier nicht erwartet.');
  }

  const isUtf8 = (flags & 0x100) !== 0;
  const offsetsBase = poolOffset + headerSize;
  const dataBase = poolOffset + stringsStart;
  const decodedStrings = [];

  for (let i = 0; i < stringCount; i++) {
    const strRelOff = fileBuf.readUInt32LE(offsetsBase + i * 4);
    let p = dataBase + strRelOff;
    if (isUtf8) {
      const [, pAfterChars] = decodeResLengthUtf8(fileBuf, p);
      const [byteLen, pBytes] = decodeResLengthUtf8(fileBuf, pAfterChars);
      decodedStrings.push(fileBuf.slice(pBytes, pBytes + byteLen).toString('utf8'));
    } else {
      const [charLen, pChars] = decodeResLengthUtf16(fileBuf, p);
      decodedStrings.push(fileBuf.slice(pChars, pChars + charLen * 2).toString('utf16le'));
    }
  }

  const newOffsets = Buffer.alloc(stringCount * 4);
  const encodedParts = [];
  let cursor = 0;
  for (let i = 0; i < stringCount; i++) {
    newOffsets.writeUInt32LE(cursor, i * 4);
    const nextStr = transformString(decodedStrings[i]);
    if (isUtf8) {
      const charCount = nextStr.length;
      const bytes = Buffer.from(nextStr, 'utf8');
      const len1 = encodeResLengthUtf8(charCount);
      const len2 = encodeResLengthUtf8(bytes.length);
      const entry = Buffer.concat([len1, len2, bytes, Buffer.from([0x00])]);
      encodedParts.push(entry);
      cursor += entry.length;
    } else {
      const bytes = Buffer.from(nextStr, 'utf16le');
      const charCount = nextStr.length;
      const lenBuf = Buffer.alloc(2);
      lenBuf.writeUInt16LE(charCount, 0);
      const entry = Buffer.concat([lenBuf, bytes, Buffer.from([0x00, 0x00])]);
      encodedParts.push(entry);
      cursor += entry.length;
    }
  }

  const rawData = Buffer.concat(encodedParts);
  const padLen = (4 - ((stringsStart + rawData.length) % 4)) % 4;
  const paddedData = padLen > 0 ? Buffer.concat([rawData, Buffer.alloc(padLen)]) : rawData;
  const newChunkSize = stringsStart + paddedData.length;

  const newPoolHeader = Buffer.from(fileBuf.slice(poolOffset, poolOffset + headerSize));
  newPoolHeader.writeUInt32LE(newChunkSize, 4);

  const prefix = fileBuf.slice(0, poolOffset);
  const suffix = fileBuf.slice(poolOffset + oldChunkSize);
  const rebuilt = Buffer.concat([prefix, newPoolHeader, newOffsets, paddedData, suffix]);
  rebuilt.writeUInt32LE(rebuilt.length, 4);
  return { buffer: rebuilt, nextChunkOffset: poolOffset + newChunkSize };
}

function adler32Dex(buf) {
  const MOD = 65521;
  let a = 1;
  let b = 0;
  for (let i = 0; i < buf.length; i++) {
    a = (a + buf[i]) % MOD;
    b = (b + a) % MOD;
  }
  return ((b << 16) | a) >>> 0;
}

function patchDexForWatch(dexBuf) {
  const out = Buffer.from(dexBuf);

  // 1. Replace START_URL (?mode=scanner -> ?mode=watch&1, exact 44 chars so string_ids order & length stay intact)
  const oldUrl = Buffer.from('https://appassets.lernos.local/?mode=scanner', 'utf8');
  const newUrl = Buffer.from('https://appassets.lernos.local/?mode=watch&1', 'utf8');
  if (oldUrl.length !== newUrl.length) {
    throw new Error('Watch START_URL Länge stimmt nicht überein.');
  }
  const urlIdx = out.indexOf(oldUrl);
  if (urlIdx === -1) {
    throw new Error('START_URL in classes.dex nicht gefunden.');
  }
  newUrl.copy(out, urlIdx);

  // 2. Replace BuildConfig.APPLICATION_ID ("de.lernos.scanner" -> "de.lernos.watch", update ULEB128 utf16 length 17 -> 15)
  const oldPkg = Buffer.from('\x11de.lernos.scanner\x00', 'utf8');
  const newPkg = Buffer.from('\x0fde.lernos.watch\x00\x00\x00', 'utf8');
  const pkgIdx = out.indexOf(oldPkg);
  if (pkgIdx !== -1) {
    newPkg.copy(out, pkgIdx);
  }

  // 3. Recompute DEX SHA-1 signature (bytes 12..31 over bytes 32..end) and Adler-32 checksum (bytes 8..11 over bytes 12..end)
  const sig = crypto.createHash('sha1').update(out.slice(32)).digest();
  sig.copy(out, 12);
  const csum = adler32Dex(out.slice(12));
  out.writeUInt32LE(csum, 8);
  return out;
}

function mapBrandLabel(str, isWatchFromScanner) {
  let out = str;
  if (isWatchFromScanner) {
    out = out
      .replace(/de\.lernos\.scanner/g, 'de.lernos.watch')
      .replace(/LernOS Scanner/g, '$coolZz.HooD Watch')
      .replace(/\$coolZz\.HooD Scanner/g, '$coolZz.HooD Watch');
  }
  if (out === '2-beta-gzba.netlify.app') {
    return 'schoolzzhood.netlify.app';
  }
  if (
    out === 'ais-pre-tu6tiwmwz2clxinmoujca3-277607258178.europe-west2.run.app' ||
    out === 'ais-dev-tu6tiwmwz2clxinmoujca3-277607258178.europe-west2.run.app'
  ) {
    return 'ais-pre-rvkt4ioj76inbxuhuil6ck-560842682919.europe-west2.run.app';
  }
  if (out === 'Netffly') return '$coolZz.HooD';
  if (out === 'LernOS Scanner') return '$coolZz.HooD Scanner';
  if (out === 'LernOS Tablet') return '$coolZz.HooD Tablet';
  if (out === 'LernOS Handy') return '$coolZz.HooD Handy';
  if (out === 'LernOS Watch') return '$coolZz.HooD Watch';
  return out;
}

function patchDexRemoteUrl(dexBuf) {
  const out = Buffer.from(dexBuf);
  const oldRemotes = [
    Buffer.from(
      'https://ais-dev-gjxct3nt75g6e3z3amfdl6-560842682919.europe-west2.run.app',
      'utf8'
    ),
    Buffer.from(
      'https://ais-dev-tu6tiwmwz2clxinmoujca3-277607258178.europe-west2.run.app',
      'utf8'
    ),
    Buffer.from(
      'https://ais-pre-tu6tiwmwz2clxinmoujca3-277607258178.europe-west2.run.app',
      'utf8'
    ),
    Buffer.from(
      'https://ais-dev-rvkt4ioj76inbxuhuil6ck-560842682919.europe-west2.run.app',
      'utf8'
    ),
  ];
  const newRemote = Buffer.from(
    'https://ais-pre-rvkt4ioj76inbxuhuil6ck-560842682919.europe-west2.run.app',
    'utf8'
  );
  let patched = false;
  for (const oldRemote of oldRemotes) {
    if (oldRemote.length === newRemote.length) {
      let idx = out.indexOf(oldRemote);
      while (idx !== -1) {
        newRemote.copy(out, idx);
        patched = true;
        idx = out.indexOf(oldRemote, idx + newRemote.length);
      }
    }
  }
  if (patched) {
    const sig = crypto.createHash('sha1').update(out.slice(32)).digest();
    sig.copy(out, 12);
    const csum = adler32Dex(out.slice(12));
    out.writeUInt32LE(csum, 8);
  }
  return out;
}

function patchResourcesArsc(arscBuf, targetName = '', isWatchFromScanner = false) {
  const { buffer: withPool, nextChunkOffset } = rewriteResStringPool(arscBuf, 12, (str) =>
    mapBrandLabel(str, isWatchFromScanner)
  );
  const out = Buffer.from(withPool);
  // Update fixed 256-byte ResTable_package::name (UTF-16LE at pkgChunk + 12) when deriving Watch from Scanner
  if (isWatchFromScanner && out.readUInt16LE(nextChunkOffset) === 0x0200) {
    const nameField = out.slice(nextChunkOffset + 12, nextChunkOffset + 12 + 256);
    const currentPkg = nameField.toString('utf16le').replace(/\0.*$/, '');
    if (currentPkg.includes('de.lernos.scanner')) {
      nameField.fill(0);
      Buffer.from('de.lernos.watch', 'utf16le').copy(nameField, 0);
    }
  }
  // Upgrade netffly launcher_bg color from legacy #FFE11D48 (rose) to #FF07080C (dark studio)
  if (targetName === 'netffly') {
    const oldColorLe = Buffer.from([0x48, 0x1d, 0xe1, 0xff]);
    const newColorLe = Buffer.from([0x0c, 0x08, 0x07, 0xff]);
    let searchFrom = 0;
    while (searchFrom < out.length) {
      const idx = out.indexOf(oldColorLe, searchFrom);
      if (idx === -1) break;
      newColorLe.copy(out, idx);
      searchFrom = idx + 4;
    }
  }
  return out;
}

function patchAndroidManifest(manifestBuf, targetVersionName, targetVersionCode, isWatch = false) {
  const versionPattern = /^(?:1\.\d+\.\d+|2\.\d+\.\d+(?:-[a-z0-9.]+)?)$/i;
  let out = rewriteResStringPool(Buffer.from(manifestBuf), 8, (str) => {
    const mapped = mapBrandLabel(str, isWatch);
    if (versionPattern.test(mapped)) {
      return targetVersionName;
    }
    return mapped;
  }).buffer;

  // Patch manifest versionCode (first int_dec 0x10000008 attribute before compileSdk/platformBuildVersionCode 34)
  if (Number.isInteger(targetVersionCode) && targetVersionCode > 0) {
    for (let i = 4; i < out.length - 12; i += 4) {
      if (
        out.readUInt32LE(i) === 0x10000008 &&
        out.readUInt32LE(i - 4) === 0xffffffff
      ) {
        const currentVal = out.readUInt32LE(i + 4);
        if (currentVal >= 1 && currentVal <= 100 && currentVal !== 24 && currentVal !== 34) {
          out.writeUInt32LE(targetVersionCode, i + 4);
          break;
        }
      }
    }
  }

  return out;
}

function ensureSigningCredentials() {
  fs.mkdirSync(SIGNING_DIR, { recursive: true });
  const keyPath = path.join(SIGNING_DIR, 'lernos-signing-key.pem');
  const certPemPath = path.join(SIGNING_DIR, 'lernos-signing-cert.pem');
  const certDerPath = path.join(SIGNING_DIR, 'lernos-signing-cert.der');

  if (!fs.existsSync(keyPath) || !fs.existsSync(certDerPath)) {
    console.log('Erzeuge persistenten RSA-2048 Signing-Key & X.509 Zertifikat...');
    execSync(
      `openssl req -x509 -newkey rsa:2048 -nodes -keyout "${keyPath}" -out "${certPemPath}" -days 10000 -subj "/CN=LernOS/OU=Mobile/O=LernOS/L=Berlin/C=DE"`,
      { stdio: 'pipe' }
    );
    execSync(
      `openssl x509 -in "${certPemPath}" -outform DER -out "${certDerPath}"`,
      { stdio: 'pipe' }
    );
  }

  const privateKeyPem = fs.readFileSync(keyPath, 'utf8');
  const certDer = fs.readFileSync(certDerPath);
  const certObj = new crypto.X509Certificate(certDer);
  const spkiDer = certObj.publicKey.export({ type: 'spki', format: 'der' });

  return { privateKeyPem, certDer, spkiDer };
}

// ==========================================
// 3. APK v2 SIGNATURE BLOCK GENERATOR
// ==========================================

function uint32Buf(v) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(v >>> 0, 0);
  return b;
}

function uint64Buf(v) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(v), 0);
  return b;
}

function lenPrefixed(buf) {
  return Buffer.concat([uint32Buf(buf.length), buf]);
}

function computeApkV2Digest(section1, section3, section4WithBlkOffset) {
  const CHUNK_SIZE = 1048576; // 1 MiB
  const chunkDigests = [];

  for (const sec of [section1, section3, section4WithBlkOffset]) {
    if (sec.length === 0) continue;
    for (let off = 0; off < sec.length; off += CHUNK_SIZE) {
      const end = Math.min(sec.length, off + CHUNK_SIZE);
      const slice = sec.slice(off, end);
      const prefix = Buffer.alloc(5);
      prefix[0] = 0xa5;
      prefix.writeUInt32LE(slice.length, 1);
      chunkDigests.push(crypto.createHash('sha256').update(prefix).update(slice).digest());
    }
  }

  const topPrefix = Buffer.alloc(5);
  topPrefix[0] = 0x5a;
  topPrefix.writeUInt32LE(chunkDigests.length, 1);
  return crypto
    .createHash('sha256')
    .update(topPrefix)
    .update(Buffer.concat(chunkDigests))
    .digest();
}

function buildApkSigningBlock(section1, section3, section4Raw, creds) {
  const section4ForDigest = Buffer.from(section4Raw);
  section4ForDigest.writeUInt32LE(section1.length, 16);

  const ALGO_RSA_PKCS1_SHA256 = 0x0103;
  const contentDigest = computeApkV2Digest(section1, section3, section4ForDigest);

  // signed-data = length-prefixed digests | length-prefixed certificates | length-prefixed additional attributes
  const digestEntry = Buffer.concat([
    uint32Buf(ALGO_RSA_PKCS1_SHA256),
    lenPrefixed(contentDigest),
  ]);
  const digestsList = lenPrefixed(digestEntry);
  const certsList = lenPrefixed(creds.certDer);
  const addAttrsList = Buffer.alloc(0);

  const signedData = Buffer.concat([
    lenPrefixed(digestsList),
    lenPrefixed(certsList),
    lenPrefixed(addAttrsList),
  ]);

  const sigBytes = crypto.sign('sha256', signedData, {
    key: creds.privateKeyPem,
    padding: crypto.constants.RSA_PKCS1_PADDING,
  });

  const sigEntry = Buffer.concat([
    uint32Buf(ALGO_RSA_PKCS1_SHA256),
    lenPrefixed(sigBytes),
  ]);
  const signaturesList = lenPrefixed(sigEntry);
  const publicKeyPrefixed = lenPrefixed(creds.spkiDer);

  const signerBlock = Buffer.concat([
    lenPrefixed(signedData),
    lenPrefixed(signaturesList),
    publicKeyPrefixed,
  ]);
  const signersBlock = lenPrefixed(signerBlock);
  const v2Value = lenPrefixed(signersBlock);

  const v2Pair = Buffer.concat([
    uint64Buf(4 + v2Value.length),
    uint32Buf(0x7109871a),
    v2Value,
  ]);

  // Align end of APK Signing Block to 4096-byte boundary using padding pair 0x42726577
  const baseBlockTotal = 8 + v2Pair.length + 8 + 16;
  const unalignedEnd = section1.length + baseBlockTotal;
  const rem = unalignedEnd % 4096;
  let paddingPair = Buffer.alloc(0);
  if (rem !== 0) {
    let padNeeded = 4096 - rem;
    if (padNeeded < 12) padNeeded += 4096;
    const padPayload = Buffer.alloc(padNeeded - 12);
    paddingPair = Buffer.concat([
      uint64Buf(4 + padPayload.length),
      uint32Buf(0x42726577),
      padPayload,
    ]);
  }

  const pairsBuf = Buffer.concat([v2Pair, paddingPair]);
  const sizeOfBlock = pairsBuf.length + 8 + 16;
  const magic = Buffer.from('APK Sig Block 42', 'ascii');

  return Buffer.concat([
    uint64Buf(sizeOfBlock),
    pairsBuf,
    uint64Buf(sizeOfBlock),
    magic,
  ]);
}

// ==========================================
// 4. REBUILD & SIGN SINGLE APK
// ==========================================

function rebuildAndSignApk(baseApkPath, wwwFiles, targetVersionName, targetVersionCode, creds, targetName = '') {
  const baseBuf = fs.readFileSync(baseApkPath);
  const baseEntries = parseZipEntries(baseBuf);
  const isWatchFromScanner =
    targetName === 'watch' && baseApkPath.endsWith('LernOS-Scanner.apk');

  const outEntries = [];

  for (const entry of baseEntries) {
    // Strip old signatures & old assets/www/*
    if (entry.name.startsWith('assets/www/')) continue;
    if (/^META-INF\/.*\.(SF|RSA|DSA|EC|MF)$/i.test(entry.name)) continue;

    if (entry.name === 'AndroidManifest.xml') {
      const patchedManifest = patchAndroidManifest(
        entry.uncompressed,
        targetVersionName,
        targetVersionCode,
        isWatchFromScanner
      );
      const compressed = zlib.deflateRawSync(patchedManifest, { level: 9 });
      outEntries.push({
        name: entry.name,
        method: 8,
        crc: crc32(patchedManifest),
        uncompressedSize: patchedManifest.length,
        compressedData: compressed,
        align4: false,
      });
      continue;
    }

    if (entry.name === 'resources.arsc') {
      const patchedArsc = patchResourcesArsc(entry.uncompressed, targetName, isWatchFromScanner);
      outEntries.push({
        name: entry.name,
        method: 0,
        crc: crc32(patchedArsc),
        uncompressedSize: patchedArsc.length,
        compressedData: patchedArsc,
        align4: true,
      });
      continue;
    }

    if (entry.name === 'classes.dex') {
      const baseDex = isWatchFromScanner ? patchDexForWatch(entry.uncompressed) : entry.uncompressed;
      const patchedDex = patchDexRemoteUrl(baseDex);
      const compressed = zlib.deflateRawSync(patchedDex, { level: 9 });
      outEntries.push({
        name: entry.name,
        method: 8,
        crc: crc32(patchedDex),
        uncompressedSize: patchedDex.length,
        compressedData: compressed,
        align4: false,
      });
      continue;
    }

    const align4 = entry.name === 'resources.arsc' || entry.method === 0;
    outEntries.push({
      name: entry.name,
      method: entry.method,
      crc: entry.crc,
      uncompressedSize: entry.uncompSize,
      compressedData: entry.rawData,
      align4,
    });
  }

  // Append fresh Web assets under assets/www/
  for (const wf of wwwFiles) {
    const raw = fs.readFileSync(wf.fullPath);
    const compressed = zlib.deflateRawSync(raw, { level: 9 });
    outEntries.push({
      name: `assets/www/${wf.relPath}`,
      method: 8,
      crc: crc32(raw),
      uncompressedSize: raw.length,
      compressedData: compressed,
      align4: false,
    });
  }

  // Build Section 1 (Local Headers + File Data) with 4-byte alignment for stored/resources.arsc
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const item of outEntries) {
    const nameBuf = Buffer.from(item.name, 'utf8');
    let extraLen = 0;
    if (item.align4) {
      const dataPos = offset + 30 + nameBuf.length;
      const mod = dataPos % 4;
      if (mod !== 0) {
        extraLen = 4 - mod;
      }
    }
    const extraBuf = extraLen > 0 ? Buffer.alloc(extraLen) : Buffer.alloc(0);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(item.method, 8);
    localHeader.writeUInt16LE(0x0821, 10); // fixed DOS time
    localHeader.writeUInt16LE(0x0221, 12); // fixed DOS date (1981-01-01)
    localHeader.writeUInt32LE(item.crc >>> 0, 14);
    localHeader.writeUInt32LE(item.compressedData.length >>> 0, 18);
    localHeader.writeUInt32LE(item.uncompressedSize >>> 0, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(extraBuf.length, 28);

    localParts.push(localHeader, nameBuf, extraBuf, item.compressedData);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(item.method, 10);
    centralHeader.writeUInt16LE(0x0821, 12);
    centralHeader.writeUInt16LE(0x0221, 14);
    centralHeader.writeUInt32LE(item.crc >>> 0, 16);
    centralHeader.writeUInt32LE(item.compressedData.length >>> 0, 20);
    centralHeader.writeUInt32LE(item.uncompressedSize >>> 0, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset >>> 0, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + extraBuf.length + item.compressedData.length;
  }

  const section1 = Buffer.concat(localParts);
  const section3 = Buffer.concat(centralParts);

  const eocdDraft = Buffer.alloc(22);
  eocdDraft.writeUInt32LE(0x06054b50, 0);
  eocdDraft.writeUInt16LE(0, 4);
  eocdDraft.writeUInt16LE(0, 6);
  eocdDraft.writeUInt16LE(outEntries.length, 8);
  eocdDraft.writeUInt16LE(outEntries.length, 10);
  eocdDraft.writeUInt32LE(section3.length >>> 0, 12);
  eocdDraft.writeUInt32LE(section1.length >>> 0, 16);
  eocdDraft.writeUInt16LE(0, 20);

  const signingBlock = buildApkSigningBlock(section1, section3, eocdDraft, creds);
  const finalCdOffset = section1.length + signingBlock.length;

  const finalEocd = Buffer.from(eocdDraft);
  finalEocd.writeUInt32LE(finalCdOffset >>> 0, 16);

  return Buffer.concat([section1, signingBlock, section3, finalEocd]);
}

function verifyApkBuffer(apkBuf, creds, expectedVersion) {
  const eocdOff = findEocdOffset(apkBuf);
  const cdOff = apkBuf.readUInt32LE(eocdOff + 16);
  const magic = apkBuf.slice(cdOff - 16, cdOff).toString('ascii');
  if (magic !== 'APK Sig Block 42') {
    throw new Error('APK v2 Signing Block Magic fehlt!');
  }

  const blkSize = Number(apkBuf.readBigUInt64LE(cdOff - 24));
  const blkStart = cdOff - 8 - blkSize;
  const blkSizeStart = Number(apkBuf.readBigUInt64LE(blkStart));
  if (blkSize !== blkSizeStart) {
    throw new Error('APK Signing Block Größenangabe inkonsistent!');
  }

  // Re-verify digest & RSA signature
  const section1 = apkBuf.slice(0, blkStart);
  const section3 = apkBuf.slice(cdOff, eocdOff);
  const section4 = Buffer.from(apkBuf.slice(eocdOff));
  section4.writeUInt32LE(blkStart, 16);

  const pairLen = Number(apkBuf.readBigUInt64LE(blkStart + 8));
  const pairId = apkBuf.readUInt32LE(blkStart + 16);
  if (pairId !== 0x7109871a) {
    throw new Error('APK v2 Signature Scheme Block ID fehlt!');
  }

  const val = apkBuf.slice(blkStart + 20, blkStart + 16 + pairLen);
  const signedDataLen = val.readUInt32LE(8);
  const signedData = val.slice(12, 12 + signedDataLen);
  const sigsPos = 12 + signedDataLen;
  const sigsLen = val.readUInt32LE(sigsPos);
  const sigBytesLen = val.readUInt32LE(sigsPos + 12);
  const sigBytes = val.slice(sigsPos + 16, sigsPos + 16 + sigBytesLen);
  const pkPos = sigsPos + 4 + sigsLen;
  const pkLen = val.readUInt32LE(pkPos);
  const pubKey = crypto.createPublicKey({
    key: val.slice(pkPos + 4, pkPos + 4 + pkLen),
    format: 'der',
    type: 'spki',
  });

  const sigOk = crypto.verify(
    'sha256',
    signedData,
    { key: pubKey, padding: crypto.constants.RSA_PKCS1_PADDING },
    sigBytes
  );
  if (!sigOk) {
    throw new Error('RSA-SHA256 Signaturprüfung fehlgeschlagen!');
  }

  const expectedDigest = computeApkV2Digest(section1, section3, section4);
  if (!signedData.includes(expectedDigest)) {
    throw new Error('APK v2 Content-Digest stimmt nicht überein!');
  }

  // Verify embedded versionName & resources.arsc alignment
  const entries = parseZipEntries(apkBuf);
  const arscEntry = entries.find((e) => e.name === 'resources.arsc');
  if (!arscEntry || arscEntry.method !== 0) {
    throw new Error('resources.arsc muss unkomprimiert (STORED) bleiben!');
  }
  const manifestEntry = entries.find((e) => e.name === 'AndroidManifest.xml');
  if (!manifestEntry || !manifestEntry.uncompressed?.includes(Buffer.from(expectedVersion, 'utf16le'))) {
    throw new Error(`AndroidManifest.xml enthält nicht Version ${expectedVersion}!`);
  }
}

// ==========================================
// 5. MAIN EXECUTION
// ==========================================

function resolveVersionInfo() {
  const gradleTxt = fs.readFileSync(BUILD_GRADLE_PATH, 'utf8');
  const gradleVersionMatch = gradleTxt.match(/versionName\s+"([^"]+)"/);
  const gradleCodeMatch = gradleTxt.match(/versionCode\s+(\d+)/);

  const cliVersion = process.argv[2]?.trim();
  const versionName = cliVersion || gradleVersionMatch?.[1] || '2.0.0-alpha';
  const gradleCode = Number(gradleCodeMatch?.[1] || 20);
  const semverMatch = versionName.match(/^(\d+)\.(\d+)\.(\d+)/);
  const computedCode = semverMatch
    ? Number(semverMatch[1]) * 10 + Number(semverMatch[2]) + Number(semverMatch[3])
    : gradleCode;
  const versionCode = cliVersion ? computedCode : gradleCode;

  return { versionName, versionCode };
}

function writeStaticApkStatus(builtMetas) {
  const aaaFiles = [];
  for (const entry of fs.readdirSync(AAA_DIR, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const lower = entry.name.toLowerCase();
    if (!lower.endsWith('.apk') && !lower.endsWith('.zip') && lower !== 'readme.txt') continue;
    const fullPath = path.join(AAA_DIR, entry.name);
    const stat = fs.statSync(fullPath);
    if (stat.size <= 0) continue;
    const buf = fs.readFileSync(fullPath);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    aaaFiles.push({
      name: entry.name,
      sizeBytes: stat.size,
      sha256,
      updatedAt: stat.mtimeMs,
      downloadUrl: `/aaa/${encodeURIComponent(entry.name)}`,
    });
  }
  aaaFiles.sort((a, b) => b.updatedAt - a.updatedAt);

  const statusPayload = {
    version: builtMetas[0]?.version || '2.0.0-alpha',
    aaaFiles,
  };
  for (const meta of builtMetas) {
    statusPayload[meta.target] = {
      ...meta,
      available: true,
      downloadUrl: `/downloads/${meta.target}.apk`,
    };
  }

  const jsonContent = JSON.stringify(statusPayload, null, 2) + '\n';
  const publicDir = path.join(ROOT_DIR, 'public');
  fs.mkdirSync(publicDir, { recursive: true });
  fs.writeFileSync(path.join(publicDir, 'apk-status.json'), jsonContent);

  const aaaReadmePath = path.join(AAA_DIR, 'README.txt');
  if (fs.existsSync(aaaReadmePath)) {
    fs.copyFileSync(aaaReadmePath, path.join(publicDir, 'README.txt'));
    if (fs.existsSync(DIST_DIR)) {
      fs.copyFileSync(aaaReadmePath, path.join(DIST_DIR, 'README.txt'));
    }
  }

  if (fs.existsSync(DIST_DIR)) {
    fs.writeFileSync(path.join(DIST_DIR, 'apk-status.json'), jsonContent);
    const distDownloadsDir = path.join(DIST_DIR, 'downloads');
    fs.mkdirSync(distDownloadsDir, { recursive: true });
    for (const targetApk of ['tablet.apk', 'handy.apk', 'scanner.apk', 'watch.apk', 'netffly.apk']) {
      const srcApk = path.join(UPLOADS_APK_DIR, targetApk);
      if (fs.existsSync(srcApk)) {
        fs.copyFileSync(srcApk, path.join(distDownloadsDir, targetApk));
      }
    }
  }
  console.log('✓ public/apk-status.json, README.txt & dist/downloads/*.apk aktualisiert');
}

function main() {
  const { versionName, versionCode } = resolveVersionInfo();
  console.log(`\n=== Baue alle ${TARGETS.length} Android APKs (v${versionName}, versionCode=${versionCode}) ===`);

  const wwwFiles = syncDistToAndroidAssets();
  const creds = ensureSigningCredentials();
  fs.mkdirSync(UPLOADS_APK_DIR, { recursive: true });
  fs.mkdirSync(AAA_DIR, { recursive: true });

  const changelogText =
    `Update v${versionName}: Watch-APK & Live-Server-URL-Fix (ohne Weiterleitungsfehler), Supabase v2.0 Echtzeit-Sync, bereinigte Assets, Google-Anmeldung in Scanner/Tablet/Handy, Hausaufgaben-Scanner (.DOC & Bild), Schulkalender & Watch-Widget.`;

  const builtMetas = [];

  for (const item of TARGETS) {
    const aaaPath = path.join(AAA_DIR, item.aaaFile);
    const sourcePath = fs.existsSync(aaaPath)
      ? aaaPath
      : item.baseFallbackFile
      ? path.join(AAA_DIR, item.baseFallbackFile)
      : aaaPath;
    if (!fs.existsSync(sourcePath)) {
      throw new Error(`Basis-APK nicht gefunden: ${sourcePath}`);
    }

    const builtApk = rebuildAndSignApk(
      sourcePath,
      wwwFiles,
      versionName,
      versionCode,
      creds,
      item.target
    );
    verifyApkBuffer(builtApk, creds, versionName);

    // Write back to /aaa and mirror to /uploads/apk/
    fs.writeFileSync(aaaPath, builtApk);

    // Run unzip -t validation
    execSync(`unzip -tq "${aaaPath}"`, { stdio: 'pipe' });

    const targetApkPath = path.join(UPLOADS_APK_DIR, `${item.target}.apk`);
    const targetMetaPath = path.join(UPLOADS_APK_DIR, `${item.target}.meta.json`);
    const sha256 = crypto.createHash('sha256').update(builtApk).digest('hex');

    fs.writeFileSync(targetApkPath, builtApk);
    const meta = {
      target: item.target,
      fileName: item.aaaFile,
      version: versionName,
      minAndroid: item.minAndroid,
      changelog: changelogText,
      sizeBytes: builtApk.length,
      sha256,
      uploadedAt: Date.now(),
    };
    fs.writeFileSync(targetMetaPath, JSON.stringify(meta, null, 2) + '\n');
    builtMetas.push(meta);

    console.log(
      `✓ ${item.aaaFile} (${(builtApk.length / (1024 * 1024)).toFixed(2)} MB) | SHA-256: ${sha256.slice(0, 16)}...`
    );
  }

  writeStaticApkStatus(builtMetas);
  console.log(`\nAlle ${TARGETS.length} APKs erfolgreich für v${versionName} gebaut, signiert und verifiziert.\n`);
}

main();
