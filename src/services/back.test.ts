import { expect, it, vi } from 'vitest';
import { goBack, listenBackButton, pushBack } from './back';

it('geri tuşu en üstteki katmanı kapatır, katman kalmayınca çıkışa izin verir', () => {
  const tab = vi.fn();
  const sheet = vi.fn();
  const removeTab = pushBack(tab);
  const removeSheet = pushBack(sheet);

  expect(goBack()).toBe(true);
  expect(sheet).toHaveBeenCalledOnce();
  expect(tab).not.toHaveBeenCalled();

  removeSheet();
  expect(goBack()).toBe(true);
  expect(tab).toHaveBeenCalledOnce();

  removeTab();
  expect(goBack()).toBe(false);
});

it('Android kabuğu geri tuşunu window.timelessBack ile sorar', () => {
  const target: { timelessBack?: () => boolean } = {};
  vi.stubGlobal('window', target);
  const stop = listenBackButton();
  const remove = pushBack(() => undefined);
  expect(target.timelessBack?.()).toBe(true);
  remove();
  expect(target.timelessBack?.()).toBe(false);
  stop();
  expect(target.timelessBack).toBeUndefined();
  vi.unstubAllGlobals();
});
