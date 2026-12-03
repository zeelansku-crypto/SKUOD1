/**
 * Secure File Upload Configuration (Multer v2 + Magic-Byte Validation)
 * Stores student photos & optional signatures outside public/ directory.
 * Zero native C++ dependencies for seamless Hostinger Web App deployment.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');

const PHOTO_DIR = path.resolve(process.cwd(), 'uploads', 'photos');
const SIGNATURE_DIR = path.resolve(process.cwd(), 'uploads', 'signatures');
const TEMP_DIR = path.resolve(process.cwd(), 'uploads', 'temp');

for (const dir of [PHOTO_DIR, SIGNATURE_DIR, TEMP_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png']);

/**
 * Inspect actual file magic bytes to prevent spoofed Content-Type uploads.
 * @param {Buffer} buf
 * @returns {'image/jpeg' | 'image/png' | null}
 */
function detectImageMagic(buf) {
  if (!buf || buf.length < 8) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  return null;
}

const memoryImageUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 500 * 1024 // 500 KB max for passport photo/signature
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_IMAGE_MIMES.has(file.mimetype.toLowerCase())) {
      const err = new Error('Only JPG, JPEG, and PNG image files are allowed.');
      err.statusCode = 400;
      return cb(err);
    }
    return cb(null, true);
  }
});

const excelImportUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, TEMP_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      cb(null, `import_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`);
    }
  }),
  limits: {
    fileSize: 15 * 1024 * 1024 // 15 MB max for bulk import files
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!['.xlsx', '.csv'].includes(ext)) {
      const err = new Error('Only .xlsx and .csv files are allowed for bulk import.');
      err.statusCode = 400;
      return cb(err);
    }
    return cb(null, true);
  }
});

/**
 * Validate magic bytes and persist uploaded image safely to uploads/photos or uploads/signatures.
 */
function saveValidatedImage(file, docType = 'PHOTO', applicationId = 'APP') {
  const realMime = detectImageMagic(file.buffer);
  if (!realMime) {
    const err = new Error('Invalid image file. The file content must be a valid JPG or PNG image.');
    err.statusCode = 400;
    throw err;
  }
  const ext = realMime === 'image/png' ? '.png' : '.jpg';
  const safeAppId = String(applicationId).replace(/[^A-Za-z0-9_-]/g, '');
  const storedFilename = `${safeAppId}_${docType.toLowerCase()}_${Date.now()}_${crypto
    .randomBytes(4)
    .toString('hex')}${ext}`;
  const targetDir = docType === 'SIGNATURE' ? SIGNATURE_DIR : PHOTO_DIR;
  const fullPath = path.join(targetDir, storedFilename);

  fs.writeFileSync(fullPath, file.buffer, { mode: 0o640 });

  return {
    storedFilename,
    relativePath: path.join('uploads', docType === 'SIGNATURE' ? 'signatures' : 'photos', storedFilename).replace(/\\/g, '/'),
    fullPath,
    mimeType: realMime,
    fileSizeBytes: file.buffer.length
  };
}

module.exports = {
  PHOTO_DIR,
  SIGNATURE_DIR,
  TEMP_DIR,
  memoryImageUpload,
  excelImportUpload,
  detectImageMagic,
  saveValidatedImage
};
