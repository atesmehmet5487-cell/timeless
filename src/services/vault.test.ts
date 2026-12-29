import { describe, expect, it } from 'vitest';
import { migrateVaultToCloud } from './migrate';
import type { Repository } from './repo';
import {
  changeVaultPassword,
  createVault,
  exportVaultKey,
  mergeVault,
  openSecret,
  openVault,
  recoverVault,
  sealSecret,
  VaultExistsError,
  vaultTombstone,
  type VaultData,
  type VaultStore,
} from './vault';

const SECRET = { title: 'e-Devlet', username: '123', password: 'çok-Gizli1', note: 'ğüşı' };

function memoryVault(data: VaultData = { meta: null, entries: [] }): VaultStore {
  return {
    read: async () => ({ ...data }),
    saveMeta: async (meta) => {
      if (data.meta && data.meta.id !== meta.id) throw new VaultExistsError();
      data.meta = meta;
    },
    saveEntry: async (entry) => {
      data.entries = [...data.entries.filter((e) => e.id !== entry.id), entry];
    },
    clear: async () => {
      data.meta = null;
      data.entries = [];
    },
  };
}

const repoWith = (vault: VaultStore) => ({ vault }) as unknown as Repository;

describe('kasa şifrelemesi', () => {
  it('doğru şifreyle açılır, yanlış şifreyle açılmaz', async () => {
    const { meta, key } = await createVault('kasa-şifrem');
    const entry = await sealSecret(key, SECRET);
    expect(JSON.stringify({ meta, entry })).not.toMatch(/Gizli|Devlet|kasa-/);

    expect(await openVault(meta, 'başka-şifre')).toBeNull();
    const opened = await openVault(meta, 'kasa-şifrem');
    expect(await openSecret(opened!, entry)).toEqual(SECRET);
  });

  it('şifre değişince eski kayıtlar yeni şifreyle açılır, eskisi geçmez', async () => {
    const { meta, key } = await createVault('eski-şifre');
    const entry = await sealSecret(key, SECRET);
    expect(await changeVaultPassword(meta, 'yanlış', 'yeni-şifre')).toBeNull();

    const next = (await changeVaultPassword(meta, 'eski-şifre', 'yeni-şifre'))!;
    expect(await openVault(next, 'eski-şifre')).toBeNull();
    expect(await openSecret((await openVault(next, 'yeni-şifre'))!, entry)).toEqual(SECRET);
  });
});

describe('mail ile kurtarma', () => {
  it('saklanan anahtarla yeni şifre verilir, kayıtlar ve kurtarma ayarı durur', async () => {
    const created = await createVault('eski-şifre');
    const entry = await sealSecret(created.key, SECRET);
    expect(await exportVaultKey(created.meta, 'yanlış')).toBeNull();
    const exported = (await exportVaultKey(created.meta, 'eski-şifre'))!;

    // Anahtar saklandıktan sonra şifre değişse de kurtarma çalışır
    const enabled = { ...created.meta, recoveryUid: 'u1' };
    const changed = (await changeVaultPassword(enabled, 'eski-şifre', 'ara-şifre'))!;
    expect(changed.recoveryUid).toBe('u1');

    const recovered = await recoverVault(changed, exported, 'yeni-şifre');
    expect(recovered.meta).toMatchObject({ id: created.meta.id, recoveryUid: 'u1' });
    expect(await openSecret(recovered.key, entry)).toEqual(SECRET);
    expect(await openVault(recovered.meta, 'ara-şifre')).toBeNull();
    expect(await openSecret((await openVault(recovered.meta, 'yeni-şifre'))!, entry)).toEqual(SECRET);
  });
});

describe('kasanın taşınması', () => {
  it('boş buluta taşınır ve cihazdaki kopya silinir', async () => {
    const { meta, key } = await createVault('kasa-şifrem');
    const local = memoryVault({ meta, entries: [await sealSecret(key, SECRET)] });
    const cloud = memoryVault();
    expect(await migrateVaultToCloud(repoWith(local), repoWith(cloud))).toBe(false);
    expect((await cloud.read()).entries).toHaveLength(1);
    expect((await local.read()).meta).toBeNull();
  });

  it('bulutta başka kasa varsa ikisine de dokunmaz', async () => {
    const a = await createVault('birinci');
    const b = await createVault('ikinci');
    const local = memoryVault({ meta: a.meta, entries: [await sealSecret(a.key, SECRET)] });
    const cloud = memoryVault({ meta: b.meta, entries: [] });
    expect(await migrateVaultToCloud(repoWith(local), repoWith(cloud))).toBe(true);
    expect(await cloud.read()).toEqual({ meta: b.meta, entries: [] });
    expect((await local.read()).entries).toHaveLength(1);
  });

  it('eski yedek, sonradan silinen kaydı geri diriltmez', async () => {
    const { meta, key } = await createVault('kasa-şifrem');
    const entry = { ...(await sealSecret(key, SECRET)), updatedAt: '2026-01-01T00:00:00.000Z' };
    const target = memoryVault({ meta, entries: [vaultTombstone(entry.id)] });
    await mergeVault({ meta, entries: [entry] }, target);
    expect((await target.read()).entries[0].deletedAt).toBeTruthy();
  });
});
