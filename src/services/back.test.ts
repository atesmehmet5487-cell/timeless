import { expect, it, vi } from 'vitest';
import { goBack, pushBack } from './back';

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
