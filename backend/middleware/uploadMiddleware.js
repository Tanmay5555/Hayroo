import multer from 'multer';
import path from 'path';

const ALLOWED_EXT = /^\.(jpe?g|png|webp)$/i;
const ALLOWED_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

const fileFilter = (req, file, cb) => {
  const ext = ALLOWED_EXT.test(path.extname(file.originalname));
  const mime = ALLOWED_MIMES.has(file.mimetype);
  if (ext && mime) {
    cb(null, true);
  } else {
    const err = new Error('Only raster image files (jpg, jpeg, png, webp) are allowed');
    err.statusCode = 400;
    cb(err);
  }
};

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter,
});
