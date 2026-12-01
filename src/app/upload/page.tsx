import type { Metadata } from "next";
import UploadPage from "./upload-page";

export const metadata: Metadata = {
  title: "Upload files | RagApp",
  description: "Upload a PDF to your RagApp knowledge base.",
};

export default function Page() {
  return <UploadPage />;
}
