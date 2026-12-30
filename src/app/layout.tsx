import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'TOV YOUTH 파티 미션',
  description: '성남 성결교회 TOV 청년부 팀 대항 오프라인 AR 미션 파티 게임',
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'TOV 파티',
  },
  icons: {
    icon: '/icons/icon-192.png',
    apple: '/icons/apple-touch-icon.png',
  },
};

export const viewport: Viewport = {
  themeColor: '#3D8E96',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
};

const TOV_MAIN_APP_URL = 'https://tov-youth.vercel.app';

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <head>
        <link
          rel="stylesheet"
          crossOrigin="anonymous"
          href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css"
        />
      </head>
      <body className="min-h-dvh bg-[#F5F1E3] text-[#232F34] antialiased">
        {/* 상단 공통 바: 기존 TOV YOUTH 앱으로 바로 돌아가기 */}
        <div className="w-full border-b border-[#E8E2D0] bg-white/95 backdrop-blur-md">
          <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-2">
            <a
              href={TOV_MAIN_APP_URL}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#84CCD3]/60 bg-[#E4F4F6] px-3 py-1 text-xs font-extrabold text-[#3D8E96] transition hover:bg-[#84CCD3]/25 active:scale-95"
            >
              <span>←</span>
              <span>TOV YOUTH 앱으로</span>
            </a>
            <span className="text-[11px] font-bold text-[#8D9B9F]">TOV 파티 미션</span>
          </div>
        </div>
        {children}
      </body>
    </html>
  );
}
