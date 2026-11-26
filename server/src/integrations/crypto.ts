import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTE_LENGTH = 12;
const AUTH_TAG_BYTE_LENGTH = 16;

export interface EncryptedBlob {
  encryptedPayload: string;
  iv: string;
  authTag: string;
}

function deriveKey(secretKey: string): Buffer {
  if (!secretKey || secretKey.trim().length === 0) {
    throw new Error('Encryption secret key must be a non-empty string.');
  }
  return createHash('sha256').update(secretKey, 'utf8').digest();
}

export function encryptSecret(plaintext: string, secretKey: string): EncryptedBlob {
  const key = deriveKey(secretKey);
  const iv = randomBytes(IV_BYTE_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_BYTE_LENGTH,
  });

  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    encryptedPayload: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
  };
}

export function decryptSecret(blob: EncryptedBlob, secretKey: string): string {
  const key = deriveKey(secretKey);
  const iv = Buffer.from(blob.iv, 'base64');
  const authTag = Buffer.from(blob.authTag, 'base64');
  const ciphertext = Buffer.from(blob.encryptedPayload, 'base64');

  if (iv.length !== IV_BYTE_LENGTH) {
    throw new Error('Invalid encrypted secret: unexpected IV length.');
  }
  if (authTag.length !== AUTH_TAG_BYTE_LENGTH) {
    throw new Error('Invalid encrypted secret: unexpected authentication tag length.');
  }

  const decipher = createDecipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_BYTE_LENGTH,
  });
  decipher.setAuthTag(authTag);

  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plaintext.toString('utf8');
}
