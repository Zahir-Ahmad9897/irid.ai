const DEFAULT_MAX_DIMENSION = 1280;
const DEFAULT_MAX_SOURCE_BYTES = 10 * 1024 * 1024;
const DEFAULT_MAX_ENCODED_BYTES = 2.8 * 1024 * 1024;

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('The selected file could not be decoded as an image.'));
    };
    image.src = url;
  });
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('The image could not be prepared.'))),
      type,
      quality
    );
  });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('The prepared image could not be encoded.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Decode, resize and rewrite an image before transport. Rewriting strips most
 * metadata and avoids sending the original biometric image to the API.
 */
export async function prepareImageForUpload(
  file,
  {
    maxDimension = DEFAULT_MAX_DIMENSION,
    maxSourceBytes = DEFAULT_MAX_SOURCE_BYTES,
    maxEncodedBytes = DEFAULT_MAX_ENCODED_BYTES,
  } = {}
) {
  if (!(file instanceof Blob)) throw new Error('Select a valid image file.');
  if (file.size > maxSourceBytes) throw new Error('The image must be 10 MB or smaller.');
  if (file.type && !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Use a JPG, PNG, or WebP image.');
  }

  const image = await loadImage(file);
  const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('Image processing is not available in this browser.');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);

  let quality = 0.88;
  let blob = await canvasToBlob(canvas, 'image/jpeg', quality);
  while (blob.size > maxEncodedBytes && quality > 0.5) {
    quality -= 0.08;
    blob = await canvasToBlob(canvas, 'image/jpeg', quality);
  }
  if (blob.size > maxEncodedBytes) {
    throw new Error('The prepared image is still too large. Try a smaller image.');
  }

  return { blob, media_type: 'image/jpeg', width, height };
}

export async function prepareImagePayload(file, options = {}) {
  const prepared = await prepareImageForUpload(file, options);
  return {
    image_base64: await blobToBase64(prepared.blob),
    media_type: prepared.media_type,
    width: prepared.width,
    height: prepared.height,
  };
}
