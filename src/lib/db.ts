// On-phone storage (IndexedDB): the last synced data, so the app opens
// instantly and works offline, and the outbox of logs waiting to upload.
import { openDB, type IDBPDatabase } from 'idb';
import type { DataState, OutboxItem } from './types';

const DB_NAME = 'beer1000';
const VERSION = 1;

let dbp: Promise<IDBPDatabase> | null = null;

function db(): Promise<IDBPDatabase> {
  if (!dbp) {
    dbp = openDB(DB_NAME, VERSION, {
      upgrade(d) {
        d.createObjectStore('kv');
        d.createObjectStore('outbox', { keyPath: 'id' });
      },
    });
  }
  return dbp;
}

export async function loadData(): Promise<DataState | undefined> {
  return (await db()).get('kv', 'data');
}

export async function saveData(data: DataState): Promise<void> {
  await (await db()).put('kv', data, 'data');
}

export async function loadOutbox(): Promise<OutboxItem[]> {
  const items = (await (await db()).getAll('outbox')) as OutboxItem[];
  return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function putOutbox(item: OutboxItem): Promise<void> {
  await (await db()).put('outbox', item);
}

export async function deleteOutbox(id: string): Promise<void> {
  await (await db()).delete('outbox', id);
}

export async function getKv<T>(key: string): Promise<T | undefined> {
  return (await db()).get('kv', key);
}

export async function setKv(key: string, value: unknown): Promise<void> {
  await (await db()).put('kv', value, key);
}

export async function clearAll(): Promise<void> {
  const d = await db();
  await d.clear('kv');
  await d.clear('outbox');
}
