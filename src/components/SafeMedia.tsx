import React, { useState } from 'react';
import avatarMarina from '../assets/images/avatar_marina_admin_1796573090066.jpg';
import avatarCarlos from '../assets/images/avatar_carlos_lead_1796573090643.jpg';
import catalogSuite from '../assets/images/catalog_enterprise_suite_1796573091097.jpg';
import catalogKit from '../assets/images/catalog_automation_kit_1796573091848.jpg';

export const LOCAL_ASSETS = {
  avatarMarina,
  avatarCarlos,
  catalogSuite,
  catalogKit,
};

const isFragileExternalUrl = (url?: string): boolean => {
  if (!url) return true;
  return /images\.unsplash\.com|picsum\.photos|placeholder\.com|via\.placeholder\.com/i.test(url);
};

export function resolveAvatarSrc(name: string, rawUrl?: string): string | null {
  const lower = (name || '').toLowerCase();
  if (!rawUrl || isFragileExternalUrl(rawUrl)) {
    if (lower.includes('marina')) return avatarMarina;
    if (lower.includes('carlos')) return avatarCarlos;
    return null;
  }
  return rawUrl;
}

export function resolveProductImageSrc(seedKey: string, rawUrl?: string): string {
  if (!rawUrl || isFragileExternalUrl(rawUrl)) {
    let hash = 0;
    for (let i = 0; i < seedKey.length; i++) {
      hash = (hash * 31 + seedKey.charCodeAt(i)) | 0;
    }
    return Math.abs(hash) % 2 === 0 ? catalogSuite : catalogKit;
  }
  return rawUrl;
}

const getInitials = (name: string): string => {
  const parts = (name || '?').trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
};

const TONE_CLASSES = [
  'bg-zinc-800 text-zinc-200 border-zinc-700',
  'bg-emerald-950/70 text-emerald-200 border-emerald-800/60',
  'bg-stone-800 text-stone-200 border-stone-700',
  'bg-neutral-800 text-neutral-200 border-neutral-700',
];

interface SafeAvatarProps {
  name: string;
  src?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_MAP = {
  xs: 'w-5 h-5 text-[10px]',
  sm: 'w-7 h-7 text-[11px]',
  md: 'w-8 h-8 text-xs',
  lg: 'w-10 h-10 text-sm',
};

export const SafeAvatar: React.FC<SafeAvatarProps> = ({
  name,
  src,
  size = 'md',
  className = '',
}) => {
  const [failed, setFailed] = useState(false);
  const resolved = resolveAvatarSrc(name, src);

  if (resolved && !failed) {
    return (
      <img
        src={resolved}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${SIZE_MAP[size]} rounded-full object-cover border border-zinc-800 shrink-0 ${className}`}
      />
    );
  }

  let hash = 0;
  for (let i = 0; i < (name || '').length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  const tone = TONE_CLASSES[Math.abs(hash) % TONE_CLASSES.length];

  return (
    <span
      aria-label={name}
      className={`${SIZE_MAP[size]} ${tone} rounded-full border font-medium inline-flex items-center justify-center shrink-0 select-none ${className}`}
    >
      {getInitials(name)}
    </span>
  );
};
