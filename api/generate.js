// api/generate.js
// Vercel Serverless Function
// Strategy: load base.apk (real signed APK), patch resources.arsc in-memory,
// replace banner image, return new APK — no Java, no APKTool needed.

const JSZip = require('jszip');
const fs = require('fs');
const path = require('path');

// ─── Activity class names per mode ───────────────────────────────────────────
const MODES = {
  url:      'atv.links.Url',
  apk:      'atv.links.Apk',
  apkToUrl: 'atv.links.ApkToUrl',
};

// ─── String map in resources.arsc ────────────────────────────────────────────
// Each entry: block_start = offset of the first length byte
// Format: [len_byte][len_byte][...utf8_string...][00]
// Offsets verified against Atv_Links_signed.apk
const ARSC_STRINGS = {
  app_name:     { block_start: 297,  original_length: 50  },  // slot: 50 chars
  MainActivity: { block_start: 350,  original_length: 30  },  // slot: 30 chars
  versionCode:  { block_start: 383,  original_length: 20  },  // slot: 20 chars
  versionName:  { block_start: 406,  original_length: 20  },  // slot: 20 chars
  isGame:       { block_start: 429,  original_length: 5   },  // slot:  5 chars (always 'false')
  target_url:   { block_start: 437,  original_length: 200 },  // slot: 200 chars
  target_apk:   { block_start: 640,  original_length: 60  },  // slot:  60 chars
};

// ─── Patch resources.arsc ────────────────────────────────────────────────────
function patchArsc(arscBuffer, values) {
  const buf = Buffer.from(arscBuffer);

  for (const [key, newValue] of Object.entries(values)) {
    const info = ARSC_STRINGS[key];
    if (!info) continue;

    const newBytes   = Buffer.from(String(newValue), 'utf8');
    const origLen    = info.original_length;
    const blockStart = info.block_start;
    const strOffset  = blockStart + 2;

    if (newBytes.length <= origLen) {
      // Fits: write string, null-terminate, zero-pad rest, update length bytes
      buf.fill(0x00, strOffset, strOffset + origLen + 1);
      newBytes.copy(buf, strOffset);
      buf[blockStart]     = newBytes.length;
      buf[blockStart + 1] = newBytes.length;
    } else {
      // Too long: truncate to original slot size
      const truncated = newBytes.slice(0, origLen);
      truncated.copy(buf, strOffset);
      buf[strOffset + origLen] = 0x00;
      buf[blockStart]     = origLen;
      buf[blockStart + 1] = origLen;
    }
  }

  return buf;
}

// ─── Validation ──────────────────────────────────────────────────────────────
function validateParams(p) {
  const errors = [];
  if (!p.appName || p.appName.trim().length === 0) errors.push('appName is required');
  if (p.appName && p.appName.length > 45) errors.push('appName max 45 chars');
  if (!p.mode || !MODES[p.mode]) errors.push(`mode must be: ${Object.keys(MODES).join(', ')}`);
  if ((p.mode === 'url' || p.mode === 'apkToUrl') && !p.targetUrl) errors.push('targetUrl required for this mode');
  if ((p.mode === 'apk' || p.mode === 'apkToUrl') && !p.targetApk) errors.push('targetApk required for this mode');
  return errors;
}

function sanitizeFilename(name) {
  return name.replace(/[^a-z0-9_\-]/gi, '_').toLowerCase();
}

// ─── Main Handler ─────────────────────────────────────────────────────────────
module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const p = req.body;
    if (!p || typeof p !== 'object') return res.status(400).json({ error: 'Invalid JSON body' });

    const errors = validateParams(p);
    if (errors.length) return res.status(400).json({ error: 'Validation failed', details: errors });

    // Load base APK
    const apkPath = path.join(process.cwd(), 'template', 'base.apk');
    if (!fs.existsSync(apkPath)) {
      return res.status(500).json({ error: 'Base APK template not found' });
    }
    const zip = await JSZip.loadAsync(fs.readFileSync(apkPath));

    // Patch resources.arsc
    const arscRaw = await zip.file('resources.arsc').async('nodebuffer');
    const arscPatched = patchArsc(arscRaw, {
      app_name:     p.appName.trim(),
      MainActivity: MODES[p.mode],
      versionName:  (p.versionName || '1.0').trim(),
      target_url:   p.targetUrl  || '',
      target_apk:   p.targetApk  || '',
    });
    zip.file('resources.arsc', arscPatched);

    // Patch banner image (optional)
    if (p.bannerBase64) {
      const match = p.bannerBase64.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/);
      if (match) {
        const imgBuffer = Buffer.from(match[2], 'base64');
        let bannerBuffer = imgBuffer;
        try {
          const sharp = require('sharp');
          bannerBuffer = await sharp(imgBuffer).resize(320, 180, { fit: 'cover' }).png().toBuffer();
        } catch (e) { /* sharp unavailable, use as-is */ }
        zip.file('res/drawable/ic_banner.png', bannerBuffer);
      }
    }

    // Remove old signature — required after any modification
    // Android allows installing unsigned APKs via sideload (ADB / Downloader)
    zip.remove('META-INF/CERT.SF');
    zip.remove('META-INF/CERT.RSA');
    zip.remove('META-INF/MANIFEST.MF');

    // Generate APK
    const outBuffer = await zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });

    const filename = `atv_${sanitizeFilename(p.appName)}.apk`;
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', outBuffer.length);
    return res.status(200).send(outBuffer);

  } catch (err) {
    console.error('APK generation error:', err);
    return res.status(500).json({ error: 'APK generation failed', message: err.message });
  }
};
