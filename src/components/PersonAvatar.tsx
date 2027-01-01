import { useEffect, useState } from 'react';
import type { PersonInfo } from '../types';
import { isSafeExternalUrl } from '../utils/formatters';

interface PersonAvatarProps {
  person: PersonInfo;
  size?: 'xs' | 'sm' | 'md';
}

const SIZE_CLASSES: Record<NonNullable<PersonAvatarProps['size']>, string> = {
  xs: 'w-5 h-5 text-[9.5px]',
  sm: 'w-6 h-6 text-[10.5px]',
  md: 'w-8 h-8 text-[11.5px]',
};

const TINT_PALETTE = [
  'sem-blue',
  'sem-emerald',
  'sem-amber',
  'sem-violet',
  'sem-coral',
  'sem-neutral',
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
      className={`${sizeClass} relative rounded-full shrink-0 inline-flex items-center justify-center font-semibold overflow-hidden select-none ${tintClass}`}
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
