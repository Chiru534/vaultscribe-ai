import { VaultNote } from '../types';
import { INITIAL_DOSSIERS } from './sampleDossiers';

const DB_NAME = 'VaultScribeDB';
const DB_VERSION = 1;
const STORE_NAME = 'sovereign_notes';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
    request.onsuccess = () => resolve(request.result);
    request.onupgradeneeded = (e) => {
      const db = (e.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
  });
  return dbPromise;
}

export async function loadVaultNotes(): Promise<VaultNote[]> {
  try {
    const db = await openDB();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const notes = req.result as VaultNote[];
        if (notes && notes.length > 0) {
          // getAll() returns key order; show most recently edited first, as in-session
          resolve([...notes].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
        } else {
          // Seed with initial high-stakes dossiers
          saveVaultNotes(INITIAL_DOSSIERS).then(() => resolve(INITIAL_DOSSIERS));
        }
      };
      req.onerror = () => resolve(INITIAL_DOSSIERS);
    });
  } catch {
    return INITIAL_DOSSIERS;
  }
}

/**
 * Runs `work` in one readwrite transaction and resolves only once it has committed,
 * so quota errors and aborted writes are reported instead of silently dropped.
 */
async function writeTransaction(work: (store: IDBObjectStore) => void): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    work(tx.objectStore(STORE_NAME));
  });
}

export async function saveVaultNotes(notes: VaultNote[]): Promise<void> {
  try {
    await writeTransaction(store => {
      store.clear();
      for (const note of notes) {
        store.put(note);
      }
    });
  } catch (err) {
    console.warn('[VaultStorage] Failed to persist notes to IndexedDB:', err);
  }
}

export async function upsertVaultNote(note: VaultNote): Promise<void> {
  try {
    await writeTransaction(store => store.put(note));
  } catch (err) {
    console.warn('[VaultStorage] Failed to upsert note:', err);
  }
}

export async function deleteVaultNote(id: string): Promise<void> {
  try {
    await writeTransaction(store => store.delete(id));
  } catch (err) {
    console.warn('[VaultStorage] Failed to delete note:', err);
  }
}
