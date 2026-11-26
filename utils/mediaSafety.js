export function validateMediaUrl(value, cloudName = process.env.CLOUDINARY_CLOUD_NAME) {
  const url = new URL(value);
  if (!cloudName || url.protocol !== 'https:' || url.hostname !== 'res.cloudinary.com' || url.port || url.username || url.password || !url.pathname.startsWith(`/${cloudName}/`)) {
    throw Object.assign(new Error('Media must use this account’s HTTPS Cloudinary delivery URL'), { status: 400 });
  }
  return url.href;
}
export function validateFolder(folder = 'travel') {
  if (!/^travel(?:\/[a-zA-Z0-9_-]+)*$/.test(folder) || folder.length > 150) throw Object.assign(new Error('Invalid media folder'), { status: 400 });
  return folder;
}
export async function readBoundedBody(response, maxBytes = 10 * 1024 * 1024) {
  if (Number(response.headers.get('content-length')) > maxBytes) throw new Error('Media exceeds size limit');
  const reader = response.body.getReader(); const chunks = []; let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      bytes += value.byteLength; if (bytes > maxBytes) throw new Error('Media exceeds size limit');
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  } finally { await reader.cancel(); }
}
export function validateImageBytes(file) {
  const b = file.buffer;
  const jpeg = b?.[0] === 0xff && b?.[1] === 0xd8 && b?.[2] === 0xff;
  const png = b?.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const webp = b?.toString('ascii',0,4) === 'RIFF' && b?.toString('ascii',8,12) === 'WEBP';
  const gif = /^GIF8[79]a/.test(b?.toString('ascii',0,6) || '');
  const avif = b?.toString('ascii',4,8) === 'ftyp' && /avif|avis/.test(b?.toString('ascii',8,32) || '');
  if (![jpeg,png,webp,gif,avif].some(Boolean)) throw Object.assign(new Error('Upload a valid JPEG, PNG, WebP, GIF or AVIF image'), { status: 400 });
}
