/* global __dirname */
const fs = require('fs');
const path = require('path');
const https = require('https');

const MODEL_DIR = path.join(__dirname, '..', 'public', 'models');
const ASSETS_MODEL_DIR = path.join(__dirname, '..', 'assets', 'models');
const MODNET_PATH = path.join(MODEL_DIR, 'modnet.onnx');
const MODNET_URL = 'https://huggingface.co/Xenova/modnet/resolve/main/onnx/model.onnx';
const VITTRACK_PATH = path.join(MODEL_DIR, 'vittrack.onnx');
const VITTRACK_URL = 'https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/object_tracking_vittrack/object_tracking_vittrack_2023sep.onnx';

function verifyModnetModel() {
  if (!fs.existsSync(MODNET_PATH)) return false;
  const stats = fs.statSync(MODNET_PATH);
  return stats.size >= 25000000;
}

function verifyVitTrackModel() {
  if (!fs.existsSync(VITTRACK_PATH)) return false;
  const stats = fs.statSync(VITTRACK_PATH);
  return stats.size >= 500000;
}

function downloadFile(url, destPath) {
  return new Promise((resolve, reject) => {
    https.get(url, { agent: false }, (res) => {
      // Follow HTTP 301 / 302 / 307 redirects
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return downloadFile(res.headers.location, destPath).then(resolve).catch(reject);
      }

      if (res.statusCode !== 200) {
        return reject(new Error(`HTTP ${res.statusCode} from ${url}`));
      }

      const totalBytes = parseInt(res.headers['content-length'] || '0', 10);
      let downloaded = 0;
      let lastReport = 0;

      const fileStream = fs.createWriteStream(destPath);

      res.on('data', (chunk) => {
        downloaded += chunk.length;
        if (totalBytes > 0) {
          const pct = Math.floor((downloaded / totalBytes) * 100);
          if (pct >= lastReport + 10 || pct === 100) {
            lastReport = pct;
            const mb = (downloaded / (1024 * 1024)).toFixed(1);
            const totalMb = (totalBytes / (1024 * 1024)).toFixed(1);
            process.stdout.write(`\r[download-models] Progress: ${pct}% (${mb}MB / ${totalMb}MB)`);
          }
        }
      });

      res.pipe(fileStream);

      fileStream.on('finish', () => {
        fileStream.close(() => {
          console.log('\n[download-models] Download complete!');
          resolve();
        });
      });

      fileStream.on('error', (err) => {
        fs.unlink(destPath, () => { });
        reject(err);
      });
    }).on('error', reject);
  });
}

async function main() {
  if (!fs.existsSync(MODEL_DIR)) {
    fs.mkdirSync(MODEL_DIR, { recursive: true });
  }
  if (!fs.existsSync(ASSETS_MODEL_DIR)) {
    fs.mkdirSync(ASSETS_MODEL_DIR, { recursive: true });
  }

  // Ensure Studio MODNet human matting model is downloaded and copied
  if (!verifyModnetModel()) {
    console.log('[download-models] Downloading Studio MODNet human matting model (25 MB)...');
    try {
      await downloadFile(MODNET_URL, MODNET_PATH);
      console.log('[download-models] Verified modnet.onnx');
    } catch (err) {
      console.warn('[download-models] Could not download MODNet model:', err.message);
    }
  } else {
    console.log('[download-models] MODNet model already present.');
  }

  // Ensure VitTrack AI single-object tracking model (698 KB) is downloaded
  if (!verifyVitTrackModel()) {
    console.log('[download-models] Downloading VitTrack AI tracking model (~700 KB)...');
    try {
      await downloadFile(VITTRACK_URL, VITTRACK_PATH);
      console.log('[download-models] Verified vittrack.onnx');
    } catch (err) {
      console.warn('[download-models] Could not download VitTrack model:', err.message);
    }
  } else {
    console.log('[download-models] VitTrack model already present.');
  }

  if (fs.existsSync(MODNET_PATH)) {
    fs.copyFileSync(MODNET_PATH, path.join(ASSETS_MODEL_DIR, 'modnet.onnx'));
    const moduleAssetsDir = path.join(__dirname, '..', 'modules', 'fastart-rust', 'android', 'src', 'main', 'assets', 'models');
    if (!fs.existsSync(moduleAssetsDir)) fs.mkdirSync(moduleAssetsDir, { recursive: true });
    fs.copyFileSync(MODNET_PATH, path.join(moduleAssetsDir, 'modnet.onnx'));
    const iosResourcesDir = path.join(__dirname, '..', 'modules', 'fastart-rust', 'ios', 'Resources');
    if (!fs.existsSync(iosResourcesDir)) fs.mkdirSync(iosResourcesDir, { recursive: true });
    fs.copyFileSync(MODNET_PATH, path.join(iosResourcesDir, 'modnet.onnx'));
    const appAssetsDir = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'assets', 'models');
    if (fs.existsSync(path.dirname(appAssetsDir))) {
      if (!fs.existsSync(appAssetsDir)) fs.mkdirSync(appAssetsDir, { recursive: true });
      fs.copyFileSync(MODNET_PATH, path.join(appAssetsDir, 'modnet.onnx'));
    }
    const distModelDir = path.join(__dirname, '..', 'dist', 'models');
    if (fs.existsSync(path.dirname(distModelDir))) {
      if (!fs.existsSync(distModelDir)) fs.mkdirSync(distModelDir, { recursive: true });
      fs.copyFileSync(MODNET_PATH, path.join(distModelDir, 'modnet.onnx'));
    }
  }
}

main()
  .then(() => {
    console.log('[download-models] All models ready.');
    process.exit(0);
  })
  .catch((err) => {
    console.error('[download-models] Error:', err);
    process.exit(1);
  });
