const DATABASE = 'jamath-hisab-local-files';
const VERSION = 1;
const STORE = 'khidmat-receipts';
export const MAX_RECEIPT_BYTES = 3 * 1024 * 1024;

function openDatabase() {
  if (!globalThis.indexedDB) {
    return Promise.reject(new Error('Receipt storage is not available in this browser.'));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE)) {
        database.createObjectStore(STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open receipt storage.'));
    request.onblocked = () => reject(new Error('Receipt storage is busy in another tab. Close other Jamath Hisab tabs and retry.'));
  });
}

export async function saveKhidmatReceipt(file) {
  if (!file) return null;
  if (!file.type?.startsWith('image/')) {
    throw new Error('Please choose a receipt photo (JPG, PNG or WebP).');
  }
  if (file.size > MAX_RECEIPT_BYTES) {
    throw new Error('Receipt photo must be 3 MB or smaller. Please compress it first.');
  }
  const id = globalThis.crypto?.randomUUID?.() ??
    `receipt-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const database = await openDatabase();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE, 'readwrite');
    transaction.objectStore(STORE).put({
      id,
      blob: file,
      name: file.name || 'Khidmat receipt',
      type: file.type,
      size: file.size,
      savedAt: new Date().toISOString(),
    });
    transaction.oncomplete = () => {
      database.close();
      resolve({ id, name: file.name || 'Khidmat receipt', type: file.type, size: file.size });
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error('Could not save the receipt photo.'));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error || new Error('Receipt photo save was cancelled.'));
    };
  });
}

export async function getKhidmatReceipt(id) {
  if (!id) throw new Error('No receipt is attached to this transaction.');
  const database = await openDatabase();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE, 'readonly');
    const request = transaction.objectStore(STORE).get(id);
    request.onsuccess = () => {
      const record = request.result;
      if (!record?.blob) {
        reject(new Error('This receipt is not available on this device. It may have been cleared or the data was restored without its photo.'));
        return;
      }
      resolve(record.blob);
    };
    request.onerror = () => reject(request.error || new Error('Could not read the receipt photo.'));
    transaction.oncomplete = () => database.close();
    transaction.onerror = () => database.close();
  });
}

export async function deleteKhidmatReceipt(id) {
  if (!id || !globalThis.indexedDB) return;
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE, 'readwrite');
    transaction.objectStore(STORE).delete(id);
    transaction.oncomplete = () => { database.close(); resolve(); };
    transaction.onerror = () => { database.close(); reject(transaction.error || new Error('Could not remove the unused receipt.')); };
    transaction.onabort = () => { database.close(); reject(transaction.error || new Error('Receipt cleanup was cancelled.')); };
  });
}
