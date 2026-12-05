function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('photo-zoom-studio', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('projects');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transact(mode, action) {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('projects', mode);
      const request = action(transaction.objectStore('projects'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export const loadProject = () => transact('readonly', store => store.get('current'));
export const saveProject = project => transact('readwrite', store => store.put(project, 'current'));
export const loadAudioLibrary = () => transact('readonly', store => store.get('montage-audio'));
export const saveAudioLibrary = files => transact('readwrite', store => store.put(files, 'montage-audio'));

export async function decodePhoto(photo) {
  const url = photo.blob ? URL.createObjectURL(photo.blob) : photo.source;
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
    return { ...photo, url, image };
  } catch (error) {
    if (photo.blob) URL.revokeObjectURL(url);
    throw error;
  }
}

export function releasePhoto(photo) {
  if (photo.blob) URL.revokeObjectURL(photo.url);
}
