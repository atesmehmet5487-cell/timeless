import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { License, machineCode, parseKey, type PublicKeyXY } from './license';

const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const publicKey = pair.publicKey.export({ format: 'jwk' }) as unknown as PublicKeyXY;
const MACHINE = machineCode('11111111-2222-3333-4444-555555555555');

function makeKey(expires: string, issued = '20270101', machine = MACHINE, key: KeyObject = pair.privateKey) {
  const body = `TL1-${machine}-${issued}-${expires}`;
  const signature = sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' });
  return `${body}-${signature.toString('hex').toUpperCase()}`;
}

describe('lisans', () => {
  let dir: string;
  let time: Date;
  let files: string[];
  const license = () =>
    new License({ machine: MACHINE, files, now: () => time.getTime(), publicKey });
  const on = (day: number, month = 1, year = 2027) => (time = new Date(year, month - 1, day, 10));

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'tl-'));
    files = [join(dir, 'a', 'lisans.json'), join(dir, 'b', 'durum.json')];
    on(1);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('15 gün deneme, 16. gün kilit', () => {
    expect(license().status()).toMatchObject({ state: 'trial', daysLeft: 15 });
    on(15);
    expect(license().status()).toMatchObject({ state: 'trial', daysLeft: 1 });
    on(16);
    expect(license().status()).toMatchObject({ state: 'expired', hadLicense: false });
  });

  it('dosyalardan biri silinince ya da saat geri alınınca deneme uzamaz', () => {
    license().status();
    on(16);
    license().status();
    rmSync(files[0]);
    on(2);
    expect(license().status().state).toBe('expired');
  });

  it('tarihli anahtar son gün dahil çalışır, sonra kilitlenir', () => {
    expect(license().activate(makeKey('20270130'))).toMatchObject({ ok: true });
    on(30);
    expect(license().status()).toMatchObject({ state: 'licensed', daysLeft: 1, expires: '2027-01-30' });
    on(31);
    expect(license().status()).toMatchObject({ state: 'expired', hadLicense: true });
    on(5);
    expect(license().status().state).toBe('expired');
    on(31);
    expect(license().activate(makeKey('20270130'))).toMatchObject({ ok: false });
    expect(license().activate(makeKey('20280131', '20270131'))).toMatchObject({ ok: true });
  });

  it('süresiz anahtar hep çalışır', () => {
    license().activate(makeKey('00000000'));
    on(1, 1, 2050);
    expect(license().status()).toMatchObject({ state: 'licensed', expires: null, daysLeft: null });
  });

  it('boşluklu ve küçük harfli yapıştırma kabul edilir', () => {
    const key = makeKey('20270130').toLowerCase();
    expect(license().activate(` ${key.slice(0, 40)}\r\n${key.slice(40)} `).ok).toBe(true);
  });

  it('değiştirilmiş, başkasının ürettiği ya da başka bilgisayarın anahtarı geçmez', () => {
    const key = makeKey('20270130');
    expect(parseKey(key.replace('20270130', '20990130'), publicKey)).toBeNull();
    const other = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
    expect(license().activate(makeKey('00000000', '20270101', MACHINE, other)).ok).toBe(false);
    const elsewhere = makeKey('00000000', '20270101', machineCode('baska'));
    expect(license().activate(elsewhere)).toMatchObject({
      ok: false,
      message: expect.stringContaining('başka bir bilgisayar'),
    });
    expect(license().status().state).toBe('trial');
  });

  it('geçersiz anahtar eldeki lisansı bozmaz', () => {
    license().activate(makeKey('00000000'));
    expect(license().activate('TL1-olmaz').ok).toBe(false);
    expect(license().status().state).toBe('licensed');
  });

  it('saat yanlışlıkla ileri gidip düzelirse yeni anahtar açar', () => {
    license().activate(makeKey('20270130'));
    on(1, 1, 2040);
    license().status();
    on(3);
    expect(license().status().state).toBe('expired');
    expect(license().activate(makeKey('20270130', '20270103')).ok).toBe(true);
    expect(license().status().state).toBe('licensed');
  });
});
