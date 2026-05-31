export async function downloadFile(url, fileName) {
  if (!url) return;
  const isImage = url.includes('/image/upload/');
  if (isImage) {
    try {
      const res = await fetch(url);
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl; a.download = fileName || 'image.jpg';
      document.body.appendChild(a); a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(blobUrl);
      return;
    } catch {}
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export async function copyImageToClipboard(url) {
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = url + (url.includes('?') ? '&' : '?') + 'cb=' + Date.now();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
    canvas.getContext('2d').drawImage(img, 0, 0);
    const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
    if (!blob) throw new Error('toBlob failed');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    await navigator.clipboard.writeText(url).catch(() => {});
    return false;
  }
}
