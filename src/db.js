/** 本地书库：IndexedDB 保存生成的电子书、阅读进度与书签，数据不离开这台设备 */
const DB_NAME = 'moyue-reader';
const DB_VERSION = 2;
const BOOKS = 'books';
const PROGRESS = 'progress';
const BOOKMARKS = 'bookmarks';

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('当前浏览器不支持本地书库'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(BOOKS)) db.createObjectStore(BOOKS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(PROGRESS)) db.createObjectStore(PROGRESS, { keyPath: 'bookId' });
      if (!db.objectStoreNames.contains(BOOKMARKS)) db.createObjectStore(BOOKMARKS, { keyPath: 'bookId' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('无法打开本地书库'));
    request.onblocked = () => reject(new Error('本地书库被其他页面占用'));
  });
  return dbPromise;
}

async function withStore(storeName, mode, runner) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    let tx;
    try {
      tx = db.transaction(storeName, mode);
    } catch (error) {
      reject(error);
      return;
    }
    const store = tx.objectStore(storeName);
    let result;
    try {
      result = runner(store);
    } catch (error) {
      reject(error);
      return;
    }
    tx.oncomplete = () => resolve(result && typeof result === 'object' && 'result' in result ? result.result : result);
    tx.onerror = () => reject(tx.error || new Error('书库操作失败'));
    tx.onabort = () => reject(tx.error || new Error('书库操作已取消'));
  });
}

export async function getAllBooks() {
  const books = await withStore(BOOKS, 'readonly', (store) => store.getAll());
  return (books || []).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

export async function getBook(id) {
  return withStore(BOOKS, 'readonly', (store) => store.get(id));
}

export async function saveBook(book) {
  await withStore(BOOKS, 'readwrite', (store) => store.put(book));
  return book;
}

export async function removeBook(id) {
  await withStore(BOOKS, 'readwrite', (store) => store.delete(id));
  await withStore(PROGRESS, 'readwrite', (store) => store.delete(id));
  await withStore(BOOKMARKS, 'readwrite', (store) => store.delete(id));
}

export async function getAllProgress() {
  const rows = await withStore(PROGRESS, 'readonly', (store) => store.getAll());
  const map = {};
  for (const row of rows || []) map[row.bookId] = row;
  return map;
}

export async function saveProgress(record) {
  await withStore(PROGRESS, 'readwrite', (store) => store.put(record));
  return record;
}

export async function removeProgress(bookId) {
  await withStore(PROGRESS, 'readwrite', (store) => store.delete(bookId));
}

/** 全部书签：{ [bookId]: [{ id, chapterIndex, ratio, createdAt }] } */
export async function getAllBookmarks() {
  const rows = await withStore(BOOKMARKS, 'readonly', (store) => store.getAll());
  const map = {};
  for (const row of rows || []) {
    if (Array.isArray(row.items) && row.items.length) map[row.bookId] = row.items;
  }
  return map;
}

export async function saveBookmarks(bookId, items) {
  const list = Array.isArray(items) ? items : [];
  await withStore(BOOKMARKS, 'readwrite', (store) => store.put({ bookId, items: list }));
  return list;
}

export async function removeBookmarks(bookId) {
  await withStore(BOOKMARKS, 'readwrite', (store) => store.delete(bookId));
}

/** 仅在首次打开、书架为空时写入内置示例书；用户删除后不会再强行塞回 */
export async function seedDemoIfNeeded(demoBook, markerKey = 'moyue:seeded:v1') {
  try {
    if (localStorage.getItem(markerKey) === '1') return false;
    const existing = await getAllBooks();
    if (existing.length) {
      localStorage.setItem(markerKey, '1');
      return false;
    }
    if (!demoBook || !demoBook.chapters || !demoBook.chapters.length) return false;
    await saveBook({ ...demoBook, isDemo: true });
    localStorage.setItem(markerKey, '1');
    return true;
  } catch (error) {
    console.warn('[墨阅] 写入示例书失败', error);
    return false;
  }
}
