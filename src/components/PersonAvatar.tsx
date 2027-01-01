import { useEffect, useState } from 'react';
import type { PersonInfo } from '../types';
import { isSafeExternalUrl } from '../utils/formatters';

interface PersonAvatarProps {
  person: PersonInfo;
  size?: 'xs' | 'sm' | 'md';
}

const SIZE_CLASSES: Record<NonNullable<PersonAvatarProps['size']>, string> = {
  xs: 'w-5 h-5 text-[10px]',
  sm: 'w-7 h-7 text-[11px]',
  md: 'w-9 h-9 text-xs',
};

const TINT_PALETTE = [
  'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200',
  'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200',
  'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200',
  'bg-violet-100 text-violet-800 dark:bg-violet-900/50 dark:text-violet-200',
  'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200',
  'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200',
  'bg-teal-100 text-teal-800 dark:bg-teal-900/50 dark:text-teal-200',
];

function getInitials(name: string): string {
  const cleaned = name.replace(/^@/, '').trim();
  if (!cleaned) return '؟';
  const parts = cleaned.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

function getTintClass(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return TINT_PALETTE[hash % TINT_PALETTE.length];
}

export function PersonAvatar({ person, size = 'sm' }: PersonAvatarProps) {
  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgLoaded(false);
    setImgFailed(false);
  }, [person.avatarUrl]);

  const sizeClass = SIZE_CLASSES[size];
  const tintClass = getTintClass(person.id || person.displayName);
  const canShowImage = isSafeExternalUrl(person.avatarUrl) && !imgFailed;

  return (
    <span
      className={`${sizeClass} relative rounded-full shrink-0 inline-flex items-center justify-center font-semibold border border-slate-200/80 dark:border-slate-700/80 overflow-hidden select-none ${tintClass}`}
      title={person.displayName}
    >
      <span aria-hidden="true" className="leading-none">
        {getInitials(person.displayName)}
      </span>
      {canShowImage && (
        <img
          src={person.avatarUrl!}
          alt={person.displayName}
          referrerPolicy="no-referrer"
          loading="lazy"
          onLoad={() => setImgLoaded(true)}
          onError={() => setImgFailed(true)}
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-150 ${
            imgLoaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}
    </span>
  );
}
