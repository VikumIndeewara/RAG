import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "RagApp | Your knowledge, in conversation",
  description: "Ask questions and explore the resources in your RagApp workspace.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className="h-full antialiased"
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
