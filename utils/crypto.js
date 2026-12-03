/**
 * Cryptographic helpers for Aadhaar encryption (AES-256-GCM),
 * secure tokens, OTP hashing, and timing-safe comparisons.
 */
const crypto = require('crypto');

function getEncryptionKey() {
  const hexKey = process.env.AADHAAR_ENCRYPTION_KEY;
  if (hexKey && /^[0-9a-fA-F]{64}$/.test(hexKey)) {
    return Buffer.from(hexKey, 'hex');
  }
  // Derive 32-byte key from SESSION_SECRET as fallback so app never crashes in dev
  const seed = process.env.SESSION_SECRET || 'sku-od-dev-fallback-key-change-in-prod';
  return crypto.createHash('sha256').update(seed).digest();
}

function encryptAadhaar(aadhaarPlain) {
  if (!aadhaarPlain) return { encrypted: null, last4: null };
  const cleaned = String(aadhaarPlain).replace(/\D/g, '');
  if (!cleaned) return { encrypted: null, last4: null };

  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(cleaned, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    encrypted: `enc:v1:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`,
    last4: cleaned.slice(-4)
  };
}

function decryptAadhaar(storedValue) {
  if (!storedValue) return '';
  if (!String(storedValue).startsWith('enc:v1:')) {
    return String(storedValue);
  }
  const parts = String(storedValue).split(':');
  if (parts.length !== 5) return '';
  const [, , ivHex, tagHex, dataHex] = parts;
  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final()
  ]);
  return decrypted.toString('utf8');
}

function maskAadhaar(last4) {
  if (!last4) return 'Not Provided';
  return `XXXX-XXXX-${String(last4).slice(-4)}`;
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function generateSecureToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

function generateNumericOtp(digits = 6) {
  const max = 10 ** digits;
  const num = crypto.randomInt(0, max);
  return String(num).padStart(digits, '0');
}

function timingSafeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

module.exports = {
  encryptAadhaar,
  decryptAadhaar,
  maskAadhaar,
  sha256Hex,
  generateSecureToken,
  generateNumericOtp,
  timingSafeEqualHex
};
