import type { Metadata, Viewport } from "next"
import { Inter } from "next/font/google"
import "./globals.css"

const inter = Inter({ subsets: ["latin"], display: "swap", variable: "--font-inter" })

export const metadata: Metadata = {
  title: { default: "MISEO", template: "%s · MISEO" },
  description: "Fichas técnicas, insumos e CMV do Grupo JF+",
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // tela inteira no iPhone; as barras respeitam a área segura (env(safe-area-inset-*))
  viewportFit: "cover",
  themeColor: "#0B1B33",
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="pt-BR" className={inter.variable}>
      <body className="min-h-dvh bg-background font-sans text-foreground antialiased">{children}</body>
    </html>
  )
}
