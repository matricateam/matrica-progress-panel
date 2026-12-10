import { useState } from 'react';
import type { PersonInfo } from '../types';
import { isSafeExternalUrl } from '../utils/formatters';

interface PersonAvatarProps {
  person: PersonInfo;
  size?: 'xs' | 'sm' | 'md';
}

const SIZE_CLASSES: Record<NonNullable<PersonAvatarProps['size']>, string> = {
  xs: 'w-5 h-5 text-[10px]',
  sm: 'w-7 h-7 text-xs',
  md: 'w-9 h-9 text-sm',
};

function getInitials(name: string): string {
  const cleaned = name.replace(/^@/, '').trim();
  if (!cleaned) return '؟';
  const parts = cleaned.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

export function PersonAvatar({ person, size = 'sm' }: PersonAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const sizeClass = SIZE_CLASSES[size];
  const canShowImage = isSafeExternalUrl(person.avatarUrl) && !imgFailed;

  if (canShowImage) {
    return (
      <img
        src={person.avatarUrl!}
        alt={person.displayName}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${sizeClass} rounded-full object-cover shrink-0 border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800`}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`${sizeClass} rounded-full shrink-0 inline-flex items-center justify-center font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 select-none`}
    >
      {getInitials(person.displayName)}
    </span>
  );
}
