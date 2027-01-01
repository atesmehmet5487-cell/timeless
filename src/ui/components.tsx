/** Ortak küçük bileşenler. */
import type { ReactNode } from 'react';
import type { EntryKind } from '../domain/category';
import { useBack } from '../services/back';
import { Icon } from './icons';

export function Button({
  children,
  onClick,
  variant = 'ghost',
  size = 'md',
  disabled,
  type = 'button',
  full,
  title,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: 'primary' | 'ghost' | 'danger' | 'quiet';
  size?: 'sm' | 'md' | 'lg';
  disabled?: boolean;
  type?: 'button' | 'submit';
  full?: boolean;
  /** Fareyle üzerine gelince görünen açıklama. */
  title?: string;
}) {
  const variants = {
    primary: 'bg-accent text-white hover:brightness-105 active:brightness-95 kabarik-k',
    danger: 'bg-danger-soft text-danger hover:brightness-97 kabarik-k',
    ghost: 'bg-surface text-ink-soft hover:text-ink kabarik-k enabled:active:basik',
    quiet: 'text-ink-soft hover:bg-surface-2',
  };
  const sizes = {
    sm: 'px-2.5 py-1.5 text-xs',
    md: 'px-3.5 py-2 text-sm',
    lg: 'px-4 py-3 text-[15px]',
  };
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`${variants[variant]} ${sizes[size]} ${full ? 'w-full' : ''} rounded-xl font-medium transition disabled:cursor-not-allowed disabled:opacity-40`}
    >
      {children}
    </button>
  );
}

/** "Gelir ekle" / "Ödeme ekle": zeminden kabarır, basınca gömülür; rengi artı simgesi taşır. */
export function AddButton({
  kind,
  onClick,
  children,
}: {
  kind: EntryKind;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="kabarik-k active:basik group flex w-full items-center justify-center gap-2.5 whitespace-nowrap rounded-2xl bg-surface px-4 py-2.5 text-[15px] font-semibold text-ink transition max-[479px]:gap-1.5 max-[479px]:px-1.5"
    >
      <span
        aria-hidden
        className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-white transition group-hover:scale-110 max-[479px]:h-6 max-[479px]:w-6 ${
          kind === 'income' ? 'bg-income' : 'bg-accent'
        }`}
      >
        <Icon name="plus" className="h-4 w-4" />
      </span>
      <span>{children}</span>
    </button>
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-card border border-line bg-surface p-4 ${className}`}>{children}</div>
  );
}

/** Alttan açılan panel — mobil ve masaüstünde aynı davranır. */
export function Sheet({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useBack(open, onClose);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <button aria-label="Kapat" className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="safe-bottom relative max-h-[92vh] w-full overflow-y-auto rounded-t-3xl border border-line bg-surface p-5 shadow-2xl sm:max-w-lg sm:rounded-3xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[17px] font-semibold">{title}</h2>
          <button
            onClick={onClose}
            className="grid h-8 w-8 place-items-center rounded-lg text-muted transition hover:bg-surface-2 hover:text-ink"
            aria-label="Kapat"
          >
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="mb-3.5 block">
      <span className="mb-1.5 block text-xs font-medium text-ink-soft">{label}</span>
      {children}
    </label>
  );
}

export const inputClass =
  'w-full basik rounded-xl border border-line bg-surface px-3 py-2.5 text-sm text-ink outline-none transition focus:border-accent';

export function EmptyState({
  icon,
  title,
  hint,
  action,
}: {
  icon: string;
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-card border border-dashed border-line py-10 text-center">
      <div className="mb-3 text-3xl">{icon}</div>
      <p className="font-medium">{title}</p>
      {hint && <p className="mx-auto mt-1 max-w-xs text-sm text-muted">{hint}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

/** Dokunması kolay, erişilebilir tik kutucuğu. */
export function Checkbox({
  checked,
  label,
  onChange,
}: {
  checked: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-md border-2 text-sm font-bold transition ${
        checked
          ? 'border-ok bg-ok text-white'
          : 'border-line bg-surface-2 text-transparent hover:border-ok/60'
      }`}
    >
      ✓
    </button>
  );
}
