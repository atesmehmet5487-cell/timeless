import { describe, expect, it, vi } from 'vitest';
import { isHiddenStart, loginItem, PlanClock } from './startup';

const at = (time: string, day = 26) => {
  const [h, m] = time.split(':').map(Number);
  return new Date(2026, 11, day, h, m);
};
const on = { planPopupEnabled: true, planPopupAt: '09:00' };

describe('günün planı saati', () => {
  it('saatinden önce çıkmaz, saatinde bir kez çıkar, ertesi gün yine çıkar', () => {
    const save = vi.fn();
    const clock = new PlanClock(null, save);
    expect(clock.due(on, at('08:59'))).toBe(false);
    expect(clock.due(on, at('09:00'))).toBe(true);
    expect(save).toHaveBeenLastCalledWith('2026-12-26');
    expect(clock.due(on, at('09:01'))).toBe(false);
    expect(clock.due(on, at('09:00', 27))).toBe(true);
  });

  it('bilgisayar geç açılırsa ilk bakışta çıkar; o gün gösterildiyse yeniden çıkmaz', () => {
    expect(new PlanClock('2026-12-25', () => {}).due(on, at('14:00'))).toBe(true);
    expect(new PlanClock('2026-12-26', () => {}).due(on, at('14:00'))).toBe(false);
  });

  it('kapalıyken ve ayar yokken çıkmaz', () => {
    const clock = new PlanClock(null, () => {});
    expect(clock.due(null, at('10:00'))).toBe(false);
    expect(clock.due({ ...on, planPopupEnabled: false }, at('10:00'))).toBe(false);
  });

  it('ayar değişince geçmiş saat hemen açmaz, ileri saat aynı gün gösterir', () => {
    const clock = new PlanClock(null, () => {});
    clock.due({ ...on, planPopupEnabled: false }, at('10:00'));
    expect(clock.due(on, at('10:01'))).toBe(false);
    expect(clock.due({ ...on, planPopupAt: '11:00' }, at('10:02'))).toBe(false);
    expect(clock.due({ ...on, planPopupAt: '11:00' }, at('11:00'))).toBe(true);
  });
});

describe('Windows başlangıcı', () => {
  it('arka planda başlar; taşınabilir sürüm asıl dosyasını kaydeder', () => {
    const exe = 'C:\\Program Files\\Timeless\\Timeless.exe';
    expect(loginItem({}, exe)).toEqual({ path: exe, args: ['--hidden'] });
    const portable = 'D:\\Timeless-tasinabilir.exe';
    expect(loginItem({ PORTABLE_EXECUTABLE_FILE: portable }, exe).path).toBe(portable);
    expect(isHiddenStart([exe, ...loginItem({}, exe).args])).toBe(true);
    expect(isHiddenStart([exe])).toBe(false);
  });
});
