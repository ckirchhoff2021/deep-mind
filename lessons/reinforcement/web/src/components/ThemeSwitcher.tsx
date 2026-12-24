import React from 'react';
import { Palette } from 'lucide-react';

export type ThemeId = 'warm' | 'ocean' | 'forest' | 'violet' | 'midnight';

export interface ThemeOption {
  id: ThemeId;
  name: string;
  swatch: string;
  ring: string;
  bgPreview: string;
}

export const THEMES: ThemeOption[] = [
  { id: 'warm', name: '暖纸琥珀', swatch: '#D97706', ring: '#F59E0B', bgPreview: '#FAF9F6' },
  { id: 'ocean', name: '清泉靛蓝', swatch: '#2563EB', ring: '#3B82F6', bgPreview: '#F4F8FC' },
  { id: 'forest', name: '森林翡翠', swatch: '#059669', ring: '#10B981', bgPreview: '#F3F9F5' },
  { id: 'violet', name: '暮光紫韵', swatch: '#7C3AED', ring: '#8B5CF6', bgPreview: '#F8F5FC' },
  { id: 'midnight', name: '极简深空', swatch: '#0F172A', ring: '#38BDF8', bgPreview: '#0B1120' },
];

interface ThemeSwitcherProps {
  theme: ThemeId;
  onChange: (theme: ThemeId) => void;
}

/** 顶部多色彩主题一键切换条 */
export const ThemeSwitcher: React.FC<ThemeSwitcherProps> = ({ theme, onChange }) => {
  const current = THEMES.find((t) => t.id === theme) ?? THEMES[0];

  return (
    <div
      className="flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-stone-200/90 bg-white/85 shadow-xs"
      title={`当前主题：${current.name}`}
    >
      <Palette className="w-3.5 h-3.5 text-stone-500 hidden sm:block mr-0.5" />
      {THEMES.map((t) => {
        const active = t.id === theme;
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => onChange(t.id)}
            aria-label={`切换到${t.name}主题`}
            title={t.name}
            className={`relative w-5 h-5 rounded-full transition-all flex items-center justify-center cursor-pointer ${
              active ? 'scale-115 ring-2 ring-offset-1' : 'opacity-75 hover:opacity-100 hover:scale-105'
            }`}
            style={{
              backgroundColor: t.swatch,
              boxShadow: active ? `0 0 0 2px ${t.ring}` : undefined,
            }}
          >
            {t.id === 'midnight' && (
              <span className="w-2 h-2 rounded-full bg-sky-400 block" />
            )}
          </button>
        );
      })}
      <span className="hidden md:inline-block text-[11px] font-medium text-stone-600 pl-1 pr-0.5 select-none">
        {current.name}
      </span>
    </div>
  );
};
