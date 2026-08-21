import { useColorScheme } from 'react-native';

/** The same palette the web app and the extension use, as plain values. */
export interface Theme {
  bg: string;
  surface: string;
  border: string;
  text: string;
  muted: string;
  faint: string;
  accent: string;
  accentSoft: string;
  good: string;
  goodSoft: string;
  caution: string;
  cautionSoft: string;
  bad: string;
  badSoft: string;
  isDark: boolean;
}

const LIGHT: Theme = {
  bg: '#f6f7fb', surface: '#ffffff', border: '#e3e6ef',
  text: '#12172b', muted: '#5a6280', faint: '#868da8',
  accent: '#2f5bd7', accentSoft: '#eaefff',
  good: '#0f7a4a', goodSoft: '#e3f6ec',
  caution: '#96590a', cautionSoft: '#fdf1dd',
  bad: '#b3261e', badSoft: '#fdeceb',
  isDark: false,
};

const DARK: Theme = {
  bg: '#0b1120', surface: '#141b2d', border: '#263149',
  text: '#eef1f8', muted: '#a3abc4', faint: '#7b839c',
  accent: '#7fa0ff', accentSoft: '#1c2748',
  good: '#5ddba0', goodSoft: '#13301f',
  caution: '#edb968', cautionSoft: '#33260f',
  bad: '#ff9d96', badSoft: '#35191a',
  isDark: true,
};

export function useTheme(): Theme {
  return useColorScheme() === 'dark' ? DARK : LIGHT;
}
