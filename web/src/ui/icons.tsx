import type { ReactNode } from 'react';

function Svg({ children, fill = false, size }: { children: ReactNode; fill?: boolean; size?: number }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      style={size ? { width: size, height: size } : undefined}
      fill={fill ? 'currentColor' : 'none'}
      stroke={fill ? 'none' : 'currentColor'}
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

type P = { size?: number };

export const HEART_PATH =
  'M12 20.5s-7.5-4.6-9.4-9.3C1.3 7.9 3.2 4.5 6.6 4.5c2.1 0 3.6 1.1 5.4 3.2 1.8-2.1 3.3-3.2 5.4-3.2 3.4 0 5.3 3.4 4 6.7-1.9 4.7-9.4 9.3-9.4 9.3z';

export const IconHeart = ({ size }: P) => (
  <Svg fill size={size}>
    <path d={HEART_PATH} />
  </Svg>
);
export const IconChat = ({ size }: P) => (
  <Svg size={size}>
    <path d="M20 12.5a7.5 7.5 0 0 1-11 6.6L4 20.5l1.4-4.6A7.5 7.5 0 1 1 20 12.5z" />
  </Svg>
);
export const IconFilm = ({ size }: P) => (
  <Svg size={size}>
    <rect x="3" y="5" width="18" height="14" rx="3" />
    <path d="M10 9.5v5l4.5-2.5z" fill="currentColor" stroke="none" />
  </Svg>
);
export const IconSettings = ({ size }: P) => (
  <Svg size={size}>
    <path d="M4 7h10M18 7h2M4 17h2M10 17h10M4 12h4M12 12h8" />
    <circle cx="16" cy="7" r="2" />
    <circle cx="8" cy="17" r="2" />
    <circle cx="10" cy="12" r="2" />
  </Svg>
);
export const IconPhone = ({ size }: P) => (
  <Svg size={size}>
    <path d="M6.5 3.5h3l1.5 4-2 1.5a12 12 0 0 0 6 6l1.5-2 4 1.5v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.5 5.700a2 2 0 0 1 2-2.200z" />
  </Svg>
);
export const IconPhoneOff = ({ size }: P) => (
  <Svg size={size}>
    <path d="M3 14.500c5-4.700 13-4.700 18 0l-1.800 2.600-3.700-1.300v-2.300a9.500 9.500 0 0 0-7 0v2.300l-3.700 1.300z" fill="currentColor" stroke="none" />
  </Svg>
);
export const IconVideo = ({ size }: P) => (
  <Svg size={size}>
    <rect x="3" y="6.5" width="12" height="11" rx="2.500" />
    <path d="M15 10.500l5.500-3v9l-5.500-3z" />
  </Svg>
);
export const IconVideoOff = ({ size }: P) => (
  <Svg size={size}>
    <path d="M15 13.500l5.500 3v-9l-5.500 3M9.500 6.500H12.500A2.500 2.500 0 0 1 15 9v3M15 15a2.500 2.500 0 0 1-2.500 2.500h-7A2.500 2.500 0 0 1 3 15V9a2.500 2.500 0 0 1 2-2.400M3.500 3.500l17 17" />
  </Svg>
);
export const IconMic = ({ size }: P) => (
  <Svg size={size}>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3" />
  </Svg>
);
export const IconMicOff = ({ size }: P) => (
  <Svg size={size}>
    <path d="M15 10V6a3 3 0 0 0-5.700-1.300M9 9v2a3 3 0 0 0 4.500 2.600M5.500 11.500a6.500 6.500 0 0 0 10.800 4.900M18.500 11.500c0 .800-.100 1.500-.400 2.200M12 18v3M3.500 3.500l17 17" />
  </Svg>
);
export const IconCamera = ({ size }: P) => (
  <Svg size={size}>
    <path d="M4 8.500A2.500 2.500 0 0 1 6.500 6h1L9 4h6l1.500 2h1A2.500 2.500 0 0 1 20 8.500v8A2.500 2.500 0 0 1 17.500 19h-11A2.500 2.500 0 0 1 4 16.500z" />
    <circle cx="12" cy="12.500" r="3.200" />
  </Svg>
);
export const IconFlip = ({ size }: P) => (
  <Svg size={size}>
    <path d="M4 12a8 8 0 0 1 13.700-5.700L20 8.500M20 4v4.500h-4.500M20 12a8 8 0 0 1-13.700 5.700L4 15.500M4 20v-4.500h4.500" />
  </Svg>
);
export const IconSend = ({ size }: P) => (
  <Svg fill size={size}>
    <path d="M3.400 20.300l17.500-7.500a.900.900 0 0 0 0-1.600L3.400 3.700a.700.700 0 0 0-1 .800l1.900 6.300 8.200 1.200-8.200 1.200-1.900 6.300a.700.700 0 0 0 1 .800z" />
  </Svg>
);
export const IconSmile = ({ size }: P) => (
  <Svg size={size}>
    <circle cx="12" cy="12" r="9" />
    <path d="M8.500 14.500a4.500 4.500 0 0 0 7 0M9 9.800v.400M15 9.800v.400" />
  </Svg>
);
export const IconKeyboard = ({ size }: P) => (
  <Svg size={size}>
    <rect x="3" y="6" width="18" height="12" rx="2.500" />
    <path d="M7 10h.01M11 10h.01M15 10h.01M17.500 10h.01M7 14h10" />
  </Svg>
);
export const IconPlay = ({ size }: P) => (
  <Svg fill size={size}>
    <path d="M8 5.200v13.600a.800.800 0 0 0 1.200.700l11-6.800a.800.800 0 0 0 0-1.400l-11-6.800A.800.800 0 0 0 8 5.200z" />
  </Svg>
);
export const IconPause = ({ size }: P) => (
  <Svg fill size={size}>
    <rect x="6" y="5" width="4.500" height="14" rx="1.200" />
    <rect x="13.500" y="5" width="4.500" height="14" rx="1.200" />
  </Svg>
);
export const IconBack = ({ size }: P) => (
  <Svg size={size}>
    <path d="M14.500 5.500L8 12l6.500 6.500" />
  </Svg>
);
export const IconChevron = ({ size }: P) => (
  <Svg size={size}>
    <path d="M9.500 5.500L16 12l-6.500 6.500" />
  </Svg>
);
export const IconClose = ({ size }: P) => (
  <Svg size={size}>
    <path d="M6 6l12 12M18 6L6 18" />
  </Svg>
);
export const IconCheck = ({ size }: P) => (
  <Svg size={size}>
    <path d="M5 12.500l4.500 4.500L19 7.500" />
  </Svg>
);
export const IconChecks = ({ size }: P) => (
  <Svg size={size}>
    <path d="M2.500 12.500L7 17l9-9.500M11.500 15.500L13 17l9-9.500" />
  </Svg>
);
export const IconClock = ({ size }: P) => (
  <Svg size={size}>
    <circle cx="12" cy="12" r="8.500" />
    <path d="M12 7.500V12l3 2" />
  </Svg>
);
export const IconLock = ({ size }: P) => (
  <Svg size={size}>
    <rect x="5" y="10.500" width="14" height="10" rx="2.500" />
    <path d="M8 10.500V8a4 4 0 0 1 8 0v2.500" />
  </Svg>
);
export const IconTrash = ({ size }: P) => (
  <Svg size={size}>
    <path d="M4.500 7h15M9.500 7V4.500h5V7M6.500 7l.800 11.500a2 2 0 0 0 2 1.900h5.400a2 2 0 0 0 2-1.900L17.500 7" />
  </Svg>
);
export const IconCopy = ({ size }: P) => (
  <Svg size={size}>
    <rect x="8.500" y="8.500" width="11" height="11" rx="2.500" />
    <path d="M15.500 5.500v-.500a2 2 0 0 0-2-2H6.500a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h.500" />
  </Svg>
);
export const IconShare = ({ size }: P) => (
  <Svg size={size}>
    <path d="M12 15V3.500M7.500 7.500L12 3l4.500 4.500M5 12.500v5.500a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5.500" />
  </Svg>
);
export const IconVolume = ({ size }: P) => (
  <Svg size={size}>
    <path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15.500 9a4 4 0 0 1 0 6M18 6.500a7.500 7.500 0 0 1 0 11" />
  </Svg>
);
export const IconMinimize = ({ size }: P) => (
  <Svg size={size}>
    <path d="M6 9.500L12 15.500l6-6" />
  </Svg>
);
export const IconBell = ({ size }: P) => (
  <Svg size={size}>
    <path d="M6 16.500V11a6 6 0 0 1 12 0v5.500l1.500 2h-15zM10 20.500a2.200 2.200 0 0 0 4 0" />
  </Svg>
);
export const IconShield = ({ size }: P) => (
  <Svg size={size}>
    <path d="M12 3l7.500 3v5.500c0 4.500-3.200 8-7.500 9.500-4.300-1.500-7.500-5-7.500-9.500V6z" />
    <path d="M9 12l2.200 2.200L15.200 10" />
  </Svg>
);
export const IconUser = ({ size }: P) => (
  <Svg size={size}>
    <circle cx="12" cy="8.500" r="4" />
    <path d="M4.500 20a7.500 7.500 0 0 1 15 0" />
  </Svg>
);
export const IconUsers = ({ size }: P) => (
  <Svg size={size}>
    <circle cx="9" cy="9" r="3.500" />
    <path d="M2.500 19.500a6.500 6.500 0 0 1 13 0M15.500 5.700a3.500 3.500 0 0 1 0 6.600M17.500 14.200a6.500 6.500 0 0 1 4 5.300" />
  </Svg>
);
export const IconPalette = ({ size }: P) => (
  <Svg size={size}>
    <circle cx="12" cy="12" r="8.500" />
    <path d="M12 3.500a8.500 8.500 0 0 0 0 17z" fill="currentColor" stroke="none" />
  </Svg>
);
export const IconDownload = ({ size }: P) => (
  <Svg size={size}>
    <path d="M12 4v11M7.500 11L12 15.500 16.500 11M5 19.500h14" />
  </Svg>
);
export const IconLogout = ({ size }: P) => (
  <Svg size={size}>
    <path d="M14 4.500H7A2.500 2.500 0 0 0 4.500 7v10A2.500 2.500 0 0 0 7 19.500h7M10.500 12H20M16.500 8.500L20 12l-3.500 3.500" />
  </Svg>
);
export const IconHeadphones = ({ size }: P) => (
  <Svg size={size}>
    <path d="M4.500 15v-3a7.500 7.500 0 0 1 15 0v3" />
    <rect x="3.500" y="14" width="4" height="6" rx="1.800" />
    <rect x="16.500" y="14" width="4" height="6" rx="1.800" />
  </Svg>
);
export const IconLink = ({ size }: P) => (
  <Svg size={size}>
    <path d="M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1" />
  </Svg>
);
export const IconSticker = ({ size }: P) => (
  <Svg size={size}>
    <path d="M13.500 20.500H7.500a4 4 0 0 1-4-4v-9a4 4 0 0 1 4-4h9a4 4 0 0 1 4 4v6z" />
    <path d="M20.500 13.500h-3a4 4 0 0 0-4 4v3M8.500 9.800v.400M14 9.800v.400M8.500 13.500a3.500 3.500 0 0 0 3 1.500" />
  </Svg>
);
export const IconSync = ({ size }: P) => (
  <Svg size={size}>
    <path d="M4.2 12a7.8 7.8 0 0 1 13.2-5.5L19.8 8.4" />
    <path d="M19.8 4.2v4.2h-4.2" />
    <path d="M19.8 12a7.8 7.8 0 0 1-13.2 5.5L4.2 15.6" />
    <path d="M4.2 19.8v-4.2h4.2" />
  </Svg>
);
export const IconStop = ({ size }: P) => (
  <Svg fill size={size}>
    <rect x="6" y="6" width="12" height="12" rx="2.500" />
  </Svg>
);
export const IconExpand = ({ size }: P) => (
  <Svg size={size}>
    <path d="M4.500 9.500v-5h5M19.500 14.500v5h-5M4.500 4.500l6 6M19.500 19.500l-6-6" />
  </Svg>
);
export const IconShrink = ({ size }: P) => (
  <Svg size={size}>
    <path d="M9.500 4.500v5h-5M14.500 19.500v-5h5M9.500 9.500l-6-6M14.500 14.500l6 6" />
  </Svg>
);
export const IconClip = ({ size }: P) => (
  <Svg size={size}>
    <path d="M20 11.500l-7.800 7.800a5 5 0 0 1-7.100-7.100l8.300-8.300a3.400 3.400 0 0 1 4.800 4.800l-8.200 8.200a1.700 1.700 0 0 1-2.400-2.400L15 7" />
  </Svg>
);
export const IconImage = ({ size }: P) => (
  <Svg size={size}>
    <rect x="3.500" y="4.500" width="17" height="15" rx="3" />
    <circle cx="9" cy="10" r="1.800" />
    <path d="M20.500 15.500l-4.500-4.500-9 8.500" />
  </Svg>
);
export const IconFile = ({ size }: P) => (
  <Svg size={size}>
    <path d="M13.500 3.500H7.500a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8.500z" />
    <path d="M13.500 3.500v5h5" />
  </Svg>
);
export const IconPhoto = ({ size }: P) => (
  <Svg size={size}>
    <path d="M4 8.500A2.500 2.500 0 0 1 6.500 6h1.800l1.500-2h4.400l1.500 2h1.800A2.500 2.500 0 0 1 20 8.500v8A2.500 2.500 0 0 1 17.500 19h-11A2.500 2.500 0 0 1 4 16.500z" />
    <circle cx="12" cy="12.500" r="3.300" />
  </Svg>
);
export const IconPlus = ({ size }: P) => (
  <Svg size={size}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
);
export const IconBrush = ({ size }: P) => (
  <Svg size={size}>
    <path d="M14.500 4.500l5 5-8 8-5-5zM6.500 12.500l-2.300 2.300a2.500 2.500 0 0 0 0 3.500l.500.500 1.500-1.500M11.500 17.500l-2 2" />
  </Svg>
);
