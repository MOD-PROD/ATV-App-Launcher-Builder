// api/generate.js
// Vercel Serverless Function - Generates custom ATV launcher APKs
// Strategy: load base APK (zip), patch strings.xml + banner, return new APK

const JSZip = require('jszip');
const fs = require('fs');
const path = require('path');

// ─── Constants ───────────────────────────────────────────────────────────────

const MODES = {
  url: 'atv.links.Url',         // Opens a URL directly
  apk: 'atv.links.Apk',         // Opens an APK by package name
  apkToUrl: 'atv.links.ApkToUrl' // Tries APK, falls back to URL
};

const TEMPLATE_PATH = path.join(process.cwd(), 'template', 'apk_base');

// ─── Helpers ─────────────────────────────────────────────────────────────────

function buildStringsXml(params) {
  const { appName, targetUrl, targetApk, mode, versionCode, versionName } = params;
  const mainActivity = MODES[mode] || MODES.url;

  return `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">${escapeXml(appName)}</string>
    <string name="MainActivity">${mainActivity}</string>
    <string name="versionCode">${versionCode || '20261231'}</string>
    <string name="versionName">${escapeXml(versionName || '1.0')}</string>
    <string name="isGame">false</string>
    <string name="target_url">${escapeXml(targetUrl || '')}</string>
    <string name="target_apk">${escapeXml(targetApk || '')}</string>
</resources>`;
}

function escapeXml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function validateParams(params) {
  const errors = [];
  const { mode, targetUrl, targetApk, appName } = params;

  if (!appName || appName.trim().length === 0) {
    errors.push('appName is required');
  }
  if (appName && appName.length > 50) {
    errors.push('appName must be 50 chars max');
  }
  if (!mode || !MODES[mode]) {
    errors.push(`mode must be one of: ${Object.keys(MODES).join(', ')}`);
  }
  if ((mode === 'url' || mode === 'apkToUrl') && !targetUrl) {
    errors.push('targetUrl is required for mode "url" and "apkToUrl"');
  }
  if ((mode === 'apk' || mode === 'apkToUrl') && !targetApk) {
    errors.push('targetApk is required for mode "apk" and "apkToUrl"');
  }

  return errors;
}

function sanitizeFilename(name) {
  return name.replace(/[^a-z0-9_\-]/gi, '_').toLowerCase();
}

// ─── Main Handler ─────────────────────────────────────────────────────────────

module.exports = async function handler(req, res) {
  // CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    // ── 1. Parse & validate params ──────────────────────────────────────────
    const params = req.body;

    if (!params || typeof params !== 'object') {
      return res.status(400).json({ error: 'Invalid JSON body' });
    }

    const errors = validateParams(params);
    if (errors.length > 0) {
      return res.status(400).json({ error: 'Validation failed', details: errors });
    }

    const { appName, bannerBase64 } = params;

    // ── 2. Load base APK template ───────────────────────────────────────────
    // The base APK is stored as a zip in the template folder
    // In Vercel, we read it from the filesystem (bundled at deploy time)
    const templateApkPath = path.join(TEMPLATE_PATH, '..', 'base.apk');

    let baseApkBuffer;
    if (fs.existsSync(templateApkPath)) {
      baseApkBuffer = fs.readFileSync(templateApkPath);
    } else {
      // Fallback: reconstruct from extracted source
      baseApkBuffer = await buildApkFromSource();
    }

    const zip = await JSZip.loadAsync(baseApkBuffer);

    // ── 3. Patch strings.xml ────────────────────────────────────────────────
    const newStrings = buildStringsXml(params);
    zip.file('res/values/strings.xml', newStrings);

    // ── 4. Patch banner image (optional) ───────────────────────────────────
    if (bannerBase64) {
      try {
        // Validate it's a real image by checking base64 header
        const match = bannerBase64.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/);
        if (match) {
          const imgBuffer = Buffer.from(match[2], 'base64');

          // Resize to ATV banner size: 320x180 px
          let bannerBuffer;
          try {
            const sharp = require('sharp');
            bannerBuffer = await sharp(imgBuffer)
              .resize(320, 180, { fit: 'cover' })
              .png()
              .toBuffer();
          } catch (e) {
            // If sharp fails, use image as-is
            bannerBuffer = imgBuffer;
          }

          zip.file('res/drawable/ic_banner.png', bannerBuffer);
        }
      } catch (imgErr) {
        console.warn('Banner image error (non-fatal):', imgErr.message);
      }
    }

    // ── 5. Generate APK (zip) ───────────────────────────────────────────────
    const apkBuffer = await zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 }
    });

    // ── 6. Return APK file ──────────────────────────────────────────────────
    const filename = `atv_${sanitizeFilename(appName)}.apk`;

    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', apkBuffer.length);
    res.setHeader('X-APK-Mode', params.mode);
    res.setHeader('X-APK-Name', encodeURIComponent(appName));

    return res.status(200).send(apkBuffer);

  } catch (err) {
    console.error('APK generation error:', err);
    return res.status(500).json({
      error: 'APK generation failed',
      message: err.message
    });
  }
};

// ─── Build APK from extracted source (fallback) ───────────────────────────────
async function buildApkFromSource() {
  const zip = new JSZip();
  const base = TEMPLATE_PATH;

  // Add AndroidManifest.xml
  zip.file('AndroidManifest.xml', fs.readFileSync(path.join(base, 'AndroidManifest.xml')));

  // Add strings.xml (will be overwritten later)
  zip.file('res/values/strings.xml', fs.readFileSync(path.join(base, 'res', 'values', 'strings.xml')));
  zip.file('res/values/public.xml', fs.readFileSync(path.join(base, 'res', 'values', 'public.xml')));

  // Add images
  const mipmaps = ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'];
  for (const dpi of mipmaps) {
    const p = path.join(base, 'res', `mipmap-${dpi}`, 'ic_launcher.png');
    if (fs.existsSync(p)) {
      zip.file(`res/mipmap-${dpi}/ic_launcher.png`, fs.readFileSync(p));
    }
  }

  const bannerPath = path.join(base, 'res', 'drawable', 'ic_banner.png');
  if (fs.existsSync(bannerPath)) {
    zip.file('res/drawable/ic_banner.png', fs.readFileSync(bannerPath));
  }

  // Add smali classes
  const smaliFiles = ['Apk', 'ApkToUrl', 'Url'];
  for (const cls of smaliFiles) {
    const p = path.join(base, 'smali', 'atv', 'links', `${cls}.smali`);
    if (fs.existsSync(p)) {
      zip.file(`smali/atv/links/${cls}.smali`, fs.readFileSync(p));
    }
  }

  return zip.generateAsync({ type: 'nodebuffer' });
}
