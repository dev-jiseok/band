import "./globals.css";
export const metadata = {
  title: "Band Archive",
  description: "우리 밴드의 합주 영상과 악보, 일정",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/favicon.svg", apple: "/icon-180.png" },
  appleWebApp: {
    capable: true,
    title: "Band Archive",
    statusBarStyle: "black-translucent",
  },
};
export const viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0e0e11",
};
export default function Root({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
