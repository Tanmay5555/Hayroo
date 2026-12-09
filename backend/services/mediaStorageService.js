import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { supabaseAdmin, isSupabaseConfigured } from '../config/supabase.js';
import { firebaseStorage, isFirebaseConfigured } from '../config/firebase.js';

const getUploadDir = () => {
  const dir = fs.existsSync(path.join(process.cwd(), 'backend'))
    ? path.join(process.cwd(), 'backend', 'uploads')
    : path.join(process.cwd(), 'uploads');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
};

const buildSafeFilename = (originalName) => {
  const ext = (path.extname(originalName || '') || '.png').toLowerCase();
  const safeExt = ['.jpg', '.jpeg', '.png', '.webp'].includes(ext) ? ext : '.png';
  const rand = crypto.randomBytes(6).toString('hex');
  return `img-${Date.now()}-${rand}${safeExt}`;
};

const uploadToCloudinary = async (file, safeFilename) => {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
  if (!cloudName || !apiKey || !apiSecret) return null;

  const timestamp = Math.floor(Date.now() / 1000);
  const publicId = safeFilename.replace(/\.[^.]+$/, '');
  const folder = 'hayroo-media';
  const signatureBase = `folder=${folder}&public_id=${publicId}&timestamp=${timestamp}${apiSecret}`;
  const signature = crypto.createHash('sha1').update(signatureBase).digest('hex');

  const formData = new FormData();
  const blob = new Blob([file.buffer], { type: file.mimetype || 'image/png' });
  formData.append('file', blob, safeFilename);
  formData.append('api_key', apiKey);
  formData.append('timestamp', String(timestamp));
  formData.append('folder', folder);
  formData.append('public_id', publicId);
  formData.append('signature', signature);

  const response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
    method: 'POST',
    body: formData,
  });
  const data = await response.json();
  if (!response.ok || !data?.secure_url) {
    throw new Error(data?.error?.message || 'Cloudinary upload failed');
  }
  return {
    url: data.secure_url,
    filename: safeFilename,
    storageProvider: 'cloudinary',
  };
};

const uploadToSupabase = async (file, safeFilename) => {
  if (!isSupabaseConfigured() || !supabaseAdmin?.storage) return null;
  const bucket = process.env.SUPABASE_STORAGE_BUCKET || 'hayroo-media';
  const objectPath = `uploads/${safeFilename}`;
  const { error } = await supabaseAdmin.storage
    .from(bucket)
    .upload(objectPath, file.buffer, {
      contentType: file.mimetype || 'image/png',
      upsert: false,
    });
  if (error) {
    throw new Error(error.message || 'Supabase storage upload failed');
  }
  const { data } = supabaseAdmin.storage.from(bucket).getPublicUrl(objectPath);
  return {
    url: data.publicUrl,
    filename: safeFilename,
    storageProvider: 'supabase',
  };
};

const uploadToFirebase = async (file, safeFilename) => {
  const bucketName = process.env.FIREBASE_STORAGE_BUCKET?.trim();
  if (!isFirebaseConfigured() || !firebaseStorage || !bucketName) return null;

  const bucket = firebaseStorage.bucket(bucketName);
  const fileRef = bucket.file(`uploads/${safeFilename}`);
  await fileRef.save(file.buffer, {
    metadata: { contentType: file.mimetype || 'image/png' },
    public: true,
  });
  return {
    url: `https://storage.googleapis.com/${bucketName}/uploads/${safeFilename}`,
    filename: safeFilename,
    storageProvider: 'firebase',
  };
};

/**
 * Persists uploaded image bytes to configured cloud object storage (Cloudinary -> Supabase -> Firebase)
 * with local `/uploads` disk fallback for development and automated tests.
 */
export const uploadMediaBuffer = async (file) => {
  const safeFilename = buildSafeFilename(file.originalname);
  const isTest = process.env.NODE_ENV === 'test';
  const isProd = process.env.NODE_ENV === 'production';

  if (!isTest) {
    const cloudProviders = [uploadToCloudinary, uploadToSupabase, uploadToFirebase];
    for (const uploader of cloudProviders) {
      try {
        const result = await uploader(file, safeFilename);
        if (result) return result;
      } catch (err) {
        if (isProd) throw err;
        console.warn(`Cloud upload fallback triggered (${err.message})`);
      }
    }
  }

  const targetPath = path.join(getUploadDir(), safeFilename);
  await fs.promises.writeFile(targetPath, file.buffer);
  return {
    url: `/uploads/${safeFilename}`,
    filename: safeFilename,
    storageProvider: 'local',
  };
};
